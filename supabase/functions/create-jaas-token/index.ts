import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

function encodeBase64Url(value: Uint8Array | string): string {
  const bytes = typeof value === 'string' ? new TextEncoder().encode(value) : value;
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/=/g, '').replace(/\+/g, '-').replace(/\//g, '_');
}

function decodeBase64(value: string): Uint8Array {
  const base64 = value
    .replace(/-----BEGIN PRIVATE KEY-----|-----END PRIVATE KEY-----/g, '')
    .replace(/\s/g, '');
  const binary = atob(base64);
  return Uint8Array.from(binary, (character) => character.charCodeAt(0));
}

async function signJaasToken(
  appId: string,
  keyId: string,
  privateKeyBase64: string,
  room: string,
  expiresAt: number,
  user: { id: string; name: string; email: string; moderator: boolean },
): Promise<string> {
  const key = await crypto.subtle.importKey(
    'pkcs8',
    decodeBase64(privateKeyBase64),
    { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const now = Math.floor(Date.now() / 1000);
  const header = encodeBase64Url(JSON.stringify({ alg: 'RS256', kid: keyId, typ: 'JWT' }));
  const payload = encodeBase64Url(JSON.stringify({
    aud: 'jitsi',
    iss: 'chat',
    sub: appId,
    room,
    nbf: now - 5,
    exp: Math.min(now + 2 * 60 * 60, expiresAt),
    context: {
      user: { id: user.id, name: user.name, email: user.email, moderator: user.moderator ? 'true' : 'false' },
      features: { livestreaming: false, recording: false, transcription: false, 'outbound-call': false },
      room: { regex: false },
    },
  }));
  const unsigned = `${header}.${payload}`;
  const signature = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', key, new TextEncoder().encode(unsigned));
  return `${unsigned}.${encodeBase64Url(new Uint8Array(signature))}`;
}

Deno.serve(async (request) => {
  if (request.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  if (request.method !== 'POST') return Response.json({ error: 'Método no permitido' }, { status: 405, headers: corsHeaders });

  try {
    const bearer = request.headers.get('Authorization');
    if (!bearer?.startsWith('Bearer ')) throw new Error('Inicia sesión para continuar.');
    const { appointmentId } = await request.json();
    if (typeof appointmentId !== 'string' || !/^[0-9a-f-]{36}$/i.test(appointmentId)) {
      throw new Error('La cita indicada no es válida.');
    }

    const supabaseUrl = Deno.env.get('SUPABASE_URL');
    const anonKey = Deno.env.get('SUPABASE_ANON_KEY');
    const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
    const appId = Deno.env.get('JAAS_APP_ID');
    const keyId = Deno.env.get('JAAS_KEY_ID');
    const privateKey = Deno.env.get('JAAS_PRIVATE_KEY_PKCS8_BASE64');
    if (!supabaseUrl || !anonKey || !serviceKey || !appId || !keyId || !privateKey) {
      throw new Error('Las llamadas aún no están configuradas.');
    }
    if (!keyId.startsWith(`${appId}/`)) throw new Error('La clave API de JaaS no corresponde a esta aplicación.');

    const token = bearer.slice('Bearer '.length);
    const authClient = createClient(supabaseUrl, anonKey, { global: { headers: { Authorization: `Bearer ${token}` } } });
    const { data: { user }, error: authError } = await authClient.auth.getUser();
    if (authError || !user) throw new Error('Tu sesión venció. Vuelve a iniciar sesión.');

    const admin = createClient(supabaseUrl, serviceKey);
    const { data: appointment, error: appointmentError } = await admin
      .from('appointments')
      .select('id, patient_id, doctor_id, status, modality, date, time, duration_minutes, doctor:doctors!appointments_doctor_id_fkey(profile_id)')
      .eq('id', appointmentId)
      .single();
    if (appointmentError || !appointment) throw new Error('No se encontró la cita.');

    const doctor = appointment.doctor as unknown as { profile_id: string } | null;
    const isDoctor = doctor?.profile_id === user.id;
    const isPatient = appointment.patient_id === user.id;
    if (!isPatient && !isDoctor) throw new Error('No tienes acceso a esta llamada.');
    if (appointment.status === 'cancelada' || appointment.status === 'no-asistio') {
      throw new Error('Esta cita ya no admite llamadas.');
    }
    if (appointment.modality !== 'virtual') throw new Error('La videollamada solo está disponible para citas virtuales.');

    const appointmentStart = new Date(`${appointment.date}T${appointment.time}-05:00`).getTime();
    if (!Number.isFinite(appointmentStart)) throw new Error('No se pudo validar el horario de la cita.');
    const durationMinutes = Number(appointment.duration_minutes);
    if (!Number.isFinite(durationMinutes) || durationMinutes <= 0) throw new Error('La cita no tiene una duración válida.');
    const callWindowStart = appointmentStart - 15 * 60 * 1000;
    const callWindowEnd = appointmentStart + (durationMinutes + 60) * 60 * 1000;
    const now = Date.now();
    if (now < callWindowStart || now >= callWindowEnd) {
      throw new Error('La videollamada estará disponible desde 15 minutos antes de la cita y hasta una hora después de su duración.');
    }

    const { data: profile, error: profileError } = await admin
      .from('profiles')
      .select('id, full_name, email')
      .eq('id', user.id)
      .single();
    if (profileError || !profile) throw new Error('No se pudo cargar tu perfil.');

    const room = appointment.id.replaceAll('-', '');
    const jwt = await signJaasToken(appId, keyId, privateKey, room, Math.floor(callWindowEnd / 1000), {
      id: user.id,
      name: profile.full_name,
      email: profile.email,
      moderator: isDoctor,
    });
    return Response.json({ appId, room, token: jwt, displayName: profile.full_name }, { headers: corsHeaders });
  } catch (error) {
    return Response.json({ error: error instanceof Error ? error.message : 'No se pudo iniciar la llamada.' }, { status: 400, headers: corsHeaders });
  }
});
