# Despliegue de SaludYA CRM en Supabase

La aplicación ya usa el proyecto `spefixwemgfbndnofzei`. La migración crea el
modelo relacional, las restricciones, las políticas RLS, las funciones de
reserva atómica y Realtime.

## Aplicar el esquema

1. Instala e inicia sesión en la CLI: `npx supabase login`.
2. Desde esta carpeta ejecuta:

   ```powershell
     npx supabase link --project-ref spefixwemgfbndnofzei
   npx supabase db push
   ```

   Como alternativa, abre el **SQL Editor** de Supabase y ejecuta el contenido
   de `migrations/20261103160000_crm_saludya.sql` una única vez.

3. En **Authentication > URL Configuration**, agrega las URLs de desarrollo y
   producción de tu aplicación a `Site URL` y `Redirect URLs`.

4. Crea la cuenta administradora mediante un registro normal y, desde SQL
   Editor (sustituye el correo), ejecuta:

   ```sql
   update public.profiles
   set role = 'admin'
   where email = 'admin@tudominio.com';
   ```

   Nunca habilites el rol `admin` desde el formulario público. La migración lo
   impide expresamente.

## Modelo resultante

`auth.users` → `profiles` → `doctors` → `doctor_availability` / `doctor_slots`

`profiles (patient)` → `appointments` ← `doctors`

Cada cita tiene `appointment_changes`, puede tener `messages` y como máximo un
`medical_records`. El administrador puede ver la agenda y gestionar médicos;
no obtiene acceso al contenido clínico del paciente.

Las funciones `book_appointment`, `reschedule_appointment` y
`change_appointment_status` bloquean el slot durante la operación para impedir
reservas dobles incluso si dos pacientes intentan elegir la misma hora.

## Verificación de médicos y aviso al administrador

La migración `20261109090000_doctor_verification.sql` añade el proceso de
verificación profesional. Un médico adjunta de una a cuatro imágenes de su
licencia, tarjeta profesional o credencial; estas se almacenan de forma
privada. No aparece en el directorio hasta que un administrador aprueba la
solicitud desde `/admin`.

Después de aplicar esa migración, despliega la función de notificación:

```powershell
npx supabase functions deploy notify-doctor-verification
```

El correo se envía por Resend. Crea una cuenta en Resend, verifica un dominio o
una dirección remitente y configura los secretos **sin incluirlos en Angular ni
en Git**:

```powershell
npx supabase secrets set RESEND_API_KEY=re_xxxxxxxxx
npx supabase secrets set NOTIFICATION_FROM="SaludYA <verificaciones@tu-dominio.com>"
npx supabase secrets set ADMIN_NOTIFICATION_EMAIL=rosalesnacho914@gmail.com
```

Sin esos tres secretos, la solicitud y los documentos sí se guardan y aparecen
en el panel administrativo, pero el aviso automático por email no se enviará.

## Chat privado y videollamadas Jitsi

El chat usa la tabla `messages` existente y Realtime de Supabase. Para activarlo,
aplica las migraciones en orden, incluida
`20261201090000_secure_appointment_messages.sql`. Esta migración limita cada
conversación a una cita y a sus dos participantes (paciente y médico); el panel
administrativo no obtiene acceso a los mensajes. No permite adjuntar archivos.

Las videollamadas usan Jitsi as a Service (JaaS) incrustado en SaludYA. En
`https://jaas.8x8.vc/`, crea una aplicación y una API key; registra la clave
pública en JaaS y conserva la privada solo para el backend. La app crea un JWT
de corta duración en la Edge Function `create-jaas-token`, después de comprobar
la sesión, la cita, sus participantes y la ventana horaria. Las llamadas están
disponibles para citas virtuales y presenciales. El secreto
privado nunca se guarda en Angular ni en Git.

Configura en Supabase los secretos `JAAS_APP_ID`, `JAAS_KEY_ID` y
`JAAS_PRIVATE_KEY_PKCS8_BASE64`. Para el último, puedes pegar directamente el
archivo PEM PKCS#8 descargado (incluidos los marcadores `BEGIN/END PRIVATE KEY`)
en el campo de valor; la función elimina los marcadores antes de firmar. También
se acepta el DER PKCS#8 codificado en Base64 en una sola línea. Si prefieres esa
forma, en PowerShell, desde la carpeta donde guardaste la clave privada:

```powershell
$rsa = [System.Security.Cryptography.RSA]::Create()
$rsa.ImportFromPem((Get-Content -Raw .\jaas.key))
$privateKey = [Convert]::ToBase64String($rsa.ExportPkcs8PrivateKey())
npx supabase secrets set JAAS_APP_ID=tu-app-id JAAS_KEY_ID=tu-key-id-completo JAAS_PRIVATE_KEY_PKCS8_BASE64=$privateKey
Remove-Variable privateKey, rsa
```

Despliega la función:

```powershell
npx supabase functions deploy create-jaas-token
```

Las llamadas se habilitan desde el chat para los participantes de una cita
virtual o presencial aunque aún esté pendiente de confirmación. Se bloquean las citas
canceladas o marcadas como inasistencia, y la llamada solo puede iniciarse
desde 15 minutos antes del horario reservado hasta una hora después de su
duración. JaaS requiere una cuenta y sus cuotas gratuitas vigentes; el código
no registra reuniones ni habilita grabación o transcripción.
