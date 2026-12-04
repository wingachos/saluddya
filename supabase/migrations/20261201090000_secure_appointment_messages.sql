-- Conversations are scoped to an existing patient/doctor appointment.
-- Administrators do not receive access to private patient-doctor messages.

create or replace function public.is_appointment_message_participant(
  p_appointment_id uuid,
  p_sender_id uuid,
  p_receiver_id uuid
) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1
    from public.appointments a
    join public.doctors d on d.id = a.doctor_id
    where a.id = p_appointment_id
      and a.status <> 'cancelada'
      and (
        (p_sender_id = a.patient_id and p_receiver_id = d.profile_id)
        or (p_sender_id = d.profile_id and p_receiver_id = a.patient_id)
      )
      and auth.uid() in (a.patient_id, d.profile_id)
  );
$$;

revoke all on function public.is_appointment_message_participant(uuid, uuid, uuid) from public;
grant execute on function public.is_appointment_message_participant(uuid, uuid, uuid) to authenticated;

drop policy if exists "participants read messages" on public.messages;
drop policy if exists "send own messages" on public.messages;
drop policy if exists "recipient marks own messages read" on public.messages;
drop policy if exists "appointment participants read messages" on public.messages;
drop policy if exists "send messages within own appointment" on public.messages;

create policy "appointment participants read messages"
  on public.messages for select to authenticated
  using (public.is_appointment_message_participant(appointment_id, sender_id, receiver_id));

create policy "send messages within own appointment"
  on public.messages for insert to authenticated
  with check (
    sender_id = auth.uid()
    and public.is_appointment_message_participant(appointment_id, sender_id, receiver_id)
  );

-- A narrow RPC lets recipients update only the read flag; clients cannot edit
-- message content, sender, recipient, or appointment linkage.
revoke update on public.messages from anon, authenticated;
-- The API message service inserts through PostgREST; RLS limits inserts to
-- the authenticated participant in an active appointment.
grant insert on public.messages to authenticated;

create or replace function public.mark_appointment_messages_read(p_appointment_id uuid)
returns void
language plpgsql security definer set search_path = public as $$
begin
  if not exists (
    select 1 from public.appointments a
    join public.doctors d on d.id = a.doctor_id
    where a.id = p_appointment_id
      and a.status <> 'cancelada'
      and auth.uid() in (a.patient_id, d.profile_id)
  ) then
    raise exception 'No tienes acceso a esta conversación';
  end if;

  update public.messages
  set is_read = true
  where appointment_id = p_appointment_id
    and receiver_id = auth.uid()
    and is_read = false;
end;
$$;

revoke all on function public.mark_appointment_messages_read(uuid) from public;
grant execute on function public.mark_appointment_messages_read(uuid) to authenticated;
