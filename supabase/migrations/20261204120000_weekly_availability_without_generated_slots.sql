-- Keep only the weekly schedule as availability. Remove generated rows that
-- have not been booked; historical and booked appointment slots stay intact.
delete from public.doctor_slots
where not is_taken;

create or replace function public.get_available_doctor_slots(
  p_doctor_id uuid,
  p_start_date date,
  p_days smallint default 30
) returns table (
  "date" date,
  "time" time,
  modality public.modality,
  duration_minutes smallint
)
language sql stable security definer set search_path = public, pg_temp as $$
  with requested_days as (
    select (p_start_date + day_offset)::date as schedule_date
    from generate_series(
      0,
      least(greatest(coalesce(p_days, 30), 1), 60)::integer - 1
    ) as offsets(day_offset)
  )
  select
    requested_days.schedule_date,
    candidates.slot_at::time,
    availability.modality,
    availability.slot_duration_minutes
  from requested_days
  join public.doctor_availability availability
    on availability.day_of_week = extract(dow from requested_days.schedule_date)::smallint
   and availability.is_active
  cross join lateral generate_series(
    (requested_days.schedule_date + availability.start_time)::timestamp,
    (requested_days.schedule_date + availability.end_time
      - make_interval(mins => availability.slot_duration_minutes))::timestamp,
    make_interval(mins => availability.slot_duration_minutes)
  ) as candidates(slot_at)
  where availability.doctor_id = p_doctor_id
    and exists (
      select 1 from public.doctors d
      where d.id = p_doctor_id and d.is_active
    )
    and requested_days.schedule_date + candidates.slot_at::time
      > timezone('America/Lima', now())
    and not exists (
      select 1
      from public.appointments existing
      where existing.doctor_id = p_doctor_id
        and existing.date = requested_days.schedule_date
        and existing.status <> 'cancelada'
        and candidates.slot_at::time
          < existing.time + make_interval(mins => existing.duration_minutes)
        and existing.time
          < candidates.slot_at::time + make_interval(mins => availability.slot_duration_minutes)
    )
  order by requested_days.schedule_date, candidates.slot_at;
$$;

revoke all on function public.get_available_doctor_slots(uuid, date, smallint) from public;
grant execute on function public.get_available_doctor_slots(uuid, date, smallint) to authenticated;

create or replace function public.book_appointment(
  p_doctor_id uuid,
  p_date date,
  p_time time,
  p_modality public.modality,
  p_reason text,
  p_symptoms text default null,
  p_price numeric default 0,
  p_duration_minutes smallint default 30
) returns public.appointments
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_appointment public.appointments;
  v_availability public.doctor_availability;
  v_specialty_id bigint;
  v_price numeric(12,2);
begin
  if not exists (
    select 1 from public.profiles where id = auth.uid() and role = 'patient'
  ) then
    raise exception 'Solo un paciente puede reservar una cita';
  end if;

  if p_date + p_time <= timezone('America/Lima', now()) then
    raise exception 'No se puede reservar un horario pasado';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(p_doctor_id::text || ':' || p_date::text, 0));

  select a.* into v_availability
  from public.doctor_availability a
  where a.doctor_id = p_doctor_id
    and a.day_of_week = extract(dow from p_date)::smallint
    and a.is_active
    and a.modality = p_modality
    and p_time >= a.start_time
    and p_time + make_interval(mins => a.slot_duration_minutes) <= a.end_time
  order by a.slot_duration_minutes
  limit 1;
  if not found then
    raise exception 'El médico no atiende en ese horario semanal';
  end if;

  if exists (
    select 1
    from public.appointments existing
    where existing.doctor_id = p_doctor_id
      and existing.date = p_date
      and existing.status <> 'cancelada'
      and p_time < existing.time + make_interval(mins => existing.duration_minutes)
      and existing.time < p_time + make_interval(mins => v_availability.slot_duration_minutes)
  ) then
    raise exception 'El horario ya no está disponible';
  end if;

  select specialty_id, price into v_specialty_id, v_price
  from public.doctors
  where id = p_doctor_id and is_active;
  if not found then raise exception 'El médico no está disponible'; end if;
  if v_price <= 0 then raise exception 'El médico debe configurar un precio de consulta válido'; end if;

  insert into public.appointments (
    patient_id, doctor_id, specialty_id, date, time, modality, reason, symptoms, price, duration_minutes
  ) values (
    auth.uid(), p_doctor_id, v_specialty_id, p_date, p_time, p_modality,
    p_reason, nullif(p_symptoms, ''), v_price, v_availability.slot_duration_minutes
  ) returning * into v_appointment;

  insert into public.appointment_payments (appointment_id, patient_id, amount)
  values (v_appointment.id, auth.uid(), v_price);
  insert into public.appointment_changes (appointment_id, action, to_date, to_time, created_by)
  values (v_appointment.id, 'creada', p_date, p_time, auth.uid());
  return v_appointment;
end;
$$;

create or replace function public.change_appointment_status(
  p_appointment_id uuid,
  p_status public.appointment_status,
  p_note text default null
) returns public.appointments
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_appointment public.appointments;
  v_action public.appointment_action;
begin
  select * into v_appointment
  from public.appointments where id = p_appointment_id for update;
  if not found then raise exception 'Cita no encontrada'; end if;
  if not (
    v_appointment.patient_id = auth.uid()
    or public.is_own_doctor(v_appointment.doctor_id)
    or public.is_admin()
  ) then
    raise exception 'No autorizado';
  end if;
  if v_appointment.patient_id = auth.uid() and p_status <> 'cancelada' then
    raise exception 'El paciente solo puede cancelar una cita';
  end if;

  update public.appointments
  set status = p_status,
      cancel_reason = case when p_status = 'cancelada' then nullif(p_note, '') else cancel_reason end
  where id = p_appointment_id
  returning * into v_appointment;

  if p_status = 'cancelada' then v_action := 'cancelada';
  elsif p_status = 'confirmada' then v_action := 'confirmada';
  elsif p_status = 'completada' then v_action := 'completada';
  else v_action := 'creada';
  end if;
  insert into public.appointment_changes (appointment_id, action, note, created_by)
  values (p_appointment_id, v_action, nullif(p_note, ''), auth.uid());
  return v_appointment;
end;
$$;

create or replace function public.reschedule_appointment(
  p_appointment_id uuid,
  p_date date,
  p_time time
) returns public.appointments
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_appointment public.appointments;
  v_availability public.doctor_availability;
  v_old_date date;
  v_old_time time;
begin
  select * into v_appointment
  from public.appointments where id = p_appointment_id for update;
  if not found then raise exception 'Cita no encontrada'; end if;
  if not (
    v_appointment.patient_id = auth.uid()
    or public.is_own_doctor(v_appointment.doctor_id)
    or public.is_admin()
  ) then
    raise exception 'No autorizado';
  end if;
  if v_appointment.status in ('cancelada', 'completada', 'no-asistio') then
    raise exception 'Esta cita ya no se puede reprogramar';
  end if;
  if p_date + p_time <= timezone('America/Lima', now()) then
    raise exception 'No se puede reprogramar a un horario pasado';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(v_appointment.doctor_id::text || ':' || p_date::text, 0));

  select a.* into v_availability
  from public.doctor_availability a
  where a.doctor_id = v_appointment.doctor_id
    and a.day_of_week = extract(dow from p_date)::smallint
    and a.is_active
    and a.modality = v_appointment.modality
    and a.slot_duration_minutes = v_appointment.duration_minutes
    and p_time >= a.start_time
    and p_time + make_interval(mins => a.slot_duration_minutes) <= a.end_time
  order by a.slot_duration_minutes
  limit 1;
  if not found then
    raise exception 'El médico no atiende en ese horario semanal';
  end if;

  if exists (
    select 1
    from public.appointments existing
    where existing.doctor_id = v_appointment.doctor_id
      and existing.date = p_date
      and existing.id <> p_appointment_id
      and existing.status <> 'cancelada'
      and p_time < existing.time + make_interval(mins => existing.duration_minutes)
      and existing.time < p_time + make_interval(mins => v_availability.slot_duration_minutes)
  ) then
    raise exception 'El horario ya no está disponible';
  end if;

  v_old_date := v_appointment.date;
  v_old_time := v_appointment.time;
  update public.appointments
  set date = p_date, time = p_time, status = 'reprogramada'
  where id = p_appointment_id
  returning * into v_appointment;
  insert into public.appointment_changes (
    appointment_id, action, from_date, from_time, to_date, to_time, created_by
  ) values (
    p_appointment_id, 'reprogramada', v_old_date, v_old_time, p_date, p_time, auth.uid()
  );
  return v_appointment;
end;
$$;

revoke all on function public.get_available_doctor_slots(uuid, date, smallint) from public;
revoke all on function public.book_appointment(uuid, date, time, public.modality, text, text, numeric, smallint) from public;
revoke all on function public.change_appointment_status(uuid, public.appointment_status, text) from public;
revoke all on function public.reschedule_appointment(uuid, date, time) from public;
grant execute on function public.get_available_doctor_slots(uuid, date, smallint) to authenticated;
grant execute on function public.book_appointment(uuid, date, time, public.modality, text, text, numeric, smallint) to authenticated;
grant execute on function public.change_appointment_status(uuid, public.appointment_status, text) to authenticated;
grant execute on function public.reschedule_appointment(uuid, date, time) to authenticated;
