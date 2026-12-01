-- El cliente elige dónde recibir la confirmación de su cita: correo, WhatsApp
-- o ambos.
--
-- 1. appointments.notify_email / notify_whatsapp: canales elegidos al reservar.
--    Viven en la cita (no en el cliente) para que la reprogramación avise por
--    el mismo canal. Al menos uno debe estar activo.
-- 2. book_appointment recibe los dos canales (por defecto solo correo, así el
--    staff y la API siguen igual) y devuelve el teléfono y los canales.
--    WhatsApp sin teléfono se rechaza (PHONE_REQUIRED).
-- 3. notification_log acepta el canal 'whatsapp'.

-- ---------------------------------------------------------------------------
-- 1. Canales de confirmación de la cita
-- ---------------------------------------------------------------------------
alter table public.appointments
  add column notify_email    boolean not null default true,
  add column notify_whatsapp boolean not null default false,
  add constraint appointments_notify_channel check (notify_email or notify_whatsapp);

-- ---------------------------------------------------------------------------
-- 2. book_appointment con canales
-- La firma cambia (dos parámetros más), así que se reemplaza la función: dejar
-- la anterior crearía una sobrecarga ambigua para las llamadas con defaults.
-- ---------------------------------------------------------------------------
drop function public.book_appointment(uuid, uuid, timestamptz, text, text, uuid, text, public.booking_source);

create function public.book_appointment(
  p_shop            uuid,
  p_service         uuid,
  p_starts_at       timestamptz,
  p_customer_name   text,
  p_customer_email  text,
  p_barber          uuid default null,
  p_customer_phone  text default null,
  p_source          public.booking_source default 'web',
  p_notify_email    boolean default true,
  p_notify_whatsapp boolean default false
)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_shop       public.barbershops%rowtype;
  v_service    public.services%rowtype;
  v_local_date date;
  v_candidates uuid[];
  v_barber     uuid;
  v_customer   uuid;
  v_phone      text;
  v_token      text;
  v_appt       public.appointments%rowtype;
  v_booked     boolean := false;
begin
  if (select auth.uid()) is not null and not public.has_role(p_shop) then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;

  if not (coalesce(p_notify_email, true) or coalesce(p_notify_whatsapp, false)) then
    raise exception 'NOTIFY_CHANNEL_REQUIRED' using errcode = 'P0001';
  end if;
  if coalesce(p_notify_whatsapp, false) and nullif(trim(p_customer_phone), '') is null then
    raise exception 'PHONE_REQUIRED' using errcode = 'P0001';
  end if;

  select * into v_shop from public.barbershops where id = p_shop;
  if not found then
    raise exception 'SHOP_NOT_FOUND' using errcode = 'P0001';
  end if;

  select * into v_service
  from public.services
  where id = p_service and barbershop_id = p_shop and active;
  if not found then
    raise exception 'SERVICE_NOT_FOUND' using errcode = 'P0001';
  end if;

  v_local_date := (p_starts_at at time zone v_shop.timezone)::date;

  select s.barber_ids into v_candidates
  from public.get_available_slots(p_shop, p_service, v_local_date, p_barber) s
  where s.slot_start = p_starts_at;

  if v_candidates is null then
    raise exception 'SLOT_UNAVAILABLE' using errcode = 'P0001';
  end if;

  insert into public.customers as c (barbershop_id, name, email, phone)
  values (p_shop, trim(p_customer_name), lower(trim(p_customer_email)), nullif(trim(p_customer_phone), ''))
  on conflict (barbershop_id, email) do update
    set name  = excluded.name,
        phone = coalesce(excluded.phone, c.phone)
  returning c.id, c.phone into v_customer, v_phone;

  v_token := replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '');

  for v_barber in
    select c.id
    from unnest(v_candidates) as c(id)
    order by (
      select count(*) from public.appointments a
      where a.barber_id = c.id
        and a.status in ('pending', 'confirmed')
        and (a.starts_at at time zone v_shop.timezone)::date = v_local_date
    ), c.id
  loop
    begin
      insert into public.appointments (
        barbershop_id, barber_id, service_id, customer_id,
        starts_at, ends_at, status, service_name, price_cop, source, cancel_token_hash,
        notify_email, notify_whatsapp
      ) values (
        p_shop, v_barber, v_service.id, v_customer,
        p_starts_at, p_starts_at + make_interval(mins => v_service.duration_min),
        'confirmed', v_service.name, v_service.price_cop, p_source,
        encode(sha256(convert_to(v_token, 'UTF8')), 'hex'),
        coalesce(p_notify_email, true), coalesce(p_notify_whatsapp, false)
      )
      returning * into v_appt;
      v_booked := true;
      exit;
    exception when exclusion_violation then
      -- Otra reserva concurrente tomó a este barbero: probar el siguiente.
      null;
    end;
  end loop;

  if not v_booked then
    raise exception 'SLOT_TAKEN' using errcode = 'P0001';
  end if;

  return jsonb_build_object(
    'appointment_id',  v_appt.id,
    'barbershop_id',   v_shop.id,
    'shop_name',       v_shop.name,
    'timezone',        v_shop.timezone,
    'barber_id',       v_appt.barber_id,
    'barber_name',     (select display_name from public.barbers where id = v_appt.barber_id),
    'service_name',    v_appt.service_name,
    'price_cop',       v_appt.price_cop,
    'starts_at',       v_appt.starts_at,
    'ends_at',         v_appt.ends_at,
    'customer_name',   trim(p_customer_name),
    'customer_email',  lower(trim(p_customer_email)),
    'customer_phone',  v_phone,
    'notify_email',    v_appt.notify_email,
    'notify_whatsapp', v_appt.notify_whatsapp,
    'cancel_token',    v_token
  );
end;
$$;

revoke all on function public.book_appointment(uuid, uuid, timestamptz, text, text, uuid, text, public.booking_source, boolean, boolean) from public, anon, authenticated;
grant execute on function public.book_appointment(uuid, uuid, timestamptz, text, text, uuid, text, public.booking_source, boolean, boolean) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 3. notification_log: canal 'whatsapp'
-- ---------------------------------------------------------------------------
alter table public.notification_log drop constraint notification_log_channel_check;
alter table public.notification_log
  add constraint notification_log_channel_check check (channel in ('email', 'push', 'whatsapp'));
