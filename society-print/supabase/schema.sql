-- =====================================================================
-- Society Print Desk — Supabase schema (hardened, DPDP Act 2023 aligned)
-- Run in Supabase Dashboard → SQL Editor. Idempotent: safe to re-run and
-- safe to run over the previous (v1) schema — it removes v1's weaker policies.
--
-- SECURITY MODEL
--   * anon / authenticated roles have ZERO access to orders, files, queues.
--   * Only the server (service_role key, inside Vercel API routes) touches data.
--   * Admin identity is verified server-side on every /api/admin/* request.
--   * Public read is limited to non-sensitive shop settings (rates + UPI ID).
--
-- AFTER RUNNING (once):
--   select vault.create_secret('https://your-app.vercel.app', 'site_url');
--   select vault.create_secret('<same value as CRON_SECRET env>', 'cron_secret');
-- =====================================================================

create extension if not exists pgcrypto;
create extension if not exists pg_cron;
create extension if not exists pg_net;

-- ---------------------------------------------------------------------
-- 0. Remove v1 policies / objects that granted client-side access
-- ---------------------------------------------------------------------
drop policy if exists "orders_anon_insert"         on public.orders;
drop policy if exists "orders_admin_select"        on public.orders;
drop policy if exists "orders_admin_update"        on public.orders;
drop policy if exists "orders_admin_delete"        on public.orders;
drop policy if exists "settings_admin_update"      on public.settings;
drop policy if exists "print_files_anon_upload"    on storage.objects;
drop policy if exists "print_files_admin_read"     on storage.objects;
drop policy if exists "print_files_admin_delete"   on storage.objects;
drop function if exists public.is_admin();
drop table if exists public.admins;

-- ---------------------------------------------------------------------
-- 1. Shop settings — public read (non-sensitive), server-only write
-- ---------------------------------------------------------------------
create table if not exists public.settings (
  id            int primary key default 1 check (id = 1),
  shop_name     text not null default 'Society Print Desk' check (char_length(shop_name) between 2 and 60),
  bw_rate       numeric(6,2) not null default 2  check (bw_rate >= 0 and bw_rate <= 100),
  color_rate    numeric(6,2) not null default 10 check (color_rate >= 0 and color_rate <= 500),
  binding_rate  numeric(6,2) not null default 30 check (binding_rate >= 0 and binding_rate <= 1000),
  upi_id        text not null default 'yourname@okaxis' check (upi_id ~ '^[A-Za-z0-9._-]{2,256}@[A-Za-z]{2,64}$'),
  upi_name      text not null default 'Society Print Desk' check (char_length(upi_name) between 2 and 60),
  updated_at    timestamptz not null default now()
);
insert into public.settings (id) values (1) on conflict (id) do nothing;

alter table public.settings enable row level security;
drop policy if exists "settings_public_read" on public.settings;
create policy "settings_public_read" on public.settings
  for select to anon, authenticated using (true);

revoke all on public.settings from anon, authenticated;
grant select on public.settings to anon, authenticated;

-- ---------------------------------------------------------------------
-- 2. Orders
-- ---------------------------------------------------------------------
do $$ begin
  create type public.order_status as enum ('pending','printing','ready','completed');
exception when duplicate_object then null; end $$;

create table if not exists public.orders (
  id               uuid primary key default gen_random_uuid(),
  customer_name    text not null check (char_length(customer_name) between 2 and 60),
  flat_no          text not null check (flat_no ~ '^[A-Z0-9][A-Z0-9 /-]{0,19}$'),
  phone            text not null check (phone ~ '^[6-9][0-9]{9}$'),
  file_path        text not null unique check (file_path ~ '^uploads/[0-9a-f-]{36}\.(pdf|jpg|png|docx)$'),
  file_name        text not null check (char_length(file_name) between 1 and 100),
  file_mime        text not null check (file_mime in (
                     'application/pdf','image/jpeg','image/png',
                     'application/vnd.openxmlformats-officedocument.wordprocessingml.document')),
  file_size        bigint not null check (file_size > 0 and file_size <= 26214400),
  pages            int not null check (pages between 1 and 2000),
  pages_verified   boolean not null default false,
  color_mode       text not null check (color_mode in ('bw','color')),
  sides            text not null check (sides in ('single','double')),
  copies           int not null check (copies between 1 and 100),
  binding          boolean not null default false,
  notes            text check (notes is null or char_length(notes) <= 300),
  amount           numeric(12,2) not null default 0,
  payment_method   text not null check (payment_method in ('pickup','online')),
  payment_ref      text check (payment_ref is null or payment_ref ~ '^[A-Za-z0-9]{6,30}$'),
  payment_verified boolean not null default false,
  status           public.order_status not null default 'pending',
  pin_hash         text not null,
  pin_attempts     int not null default 0,
  consent_given    boolean not null check (consent_given = true),
  consent_at       timestamptz not null default now(),
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  completed_at     timestamptz,
  expires_at       timestamptz not null default (now() + interval '48 hours')
);

-- Upgrades from v1
alter table public.orders add column if not exists pages_verified boolean not null default false;
alter table public.orders add column if not exists completed_at timestamptz;
alter table public.orders alter column amount type numeric(12,2);
do $$ begin
  alter table public.orders add constraint orders_volume_cap check (pages * copies <= 5000);
exception when duplicate_object then null; end $$;

create index if not exists orders_created_idx on public.orders (created_at desc);
create index if not exists orders_expires_idx on public.orders (expires_at);

-- Server-controlled fields: price, status, timestamps can never come from a client.
create or replace function public.orders_before_insert()
returns trigger language plpgsql security definer set search_path = '' as $$
declare s public.settings;
begin
  select * into s from public.settings where id = 1;
  new.amount := (new.pages * new.copies *
                  case when new.color_mode = 'color' then s.color_rate else s.bw_rate end)
              + case when new.binding then s.binding_rate * new.copies else 0 end;
  new.status           := 'pending';
  new.payment_verified := false;
  new.pin_attempts     := 0;
  new.completed_at     := null;
  new.consent_at       := now();
  new.created_at       := now();
  new.updated_at       := now();
  new.expires_at       := now() + interval '48 hours';
  if new.payment_method = 'pickup' then new.payment_ref := null; end if;
  return new;
end $$;

drop trigger if exists trg_orders_before_insert on public.orders;
create trigger trg_orders_before_insert before insert on public.orders
  for each row execute function public.orders_before_insert();

-- Immutable fields + data minimisation: completed orders auto-expire 6h after hand-over.
create or replace function public.orders_before_update()
returns trigger language plpgsql set search_path = '' as $$
begin
  new.id := old.id; new.created_at := old.created_at; new.file_path := old.file_path;
  new.amount := old.amount; new.consent_at := old.consent_at; new.pin_hash := old.pin_hash;
  new.updated_at := now();
  if new.status = 'completed' and old.status <> 'completed' then
    new.completed_at := now();
    new.expires_at   := least(old.expires_at, now() + interval '6 hours');
  else
    new.completed_at := old.completed_at;
    new.expires_at   := old.expires_at;
  end if;
  return new;
end $$;

drop trigger if exists trg_orders_before_update on public.orders;
create trigger trg_orders_before_update before update on public.orders
  for each row execute function public.orders_before_update();

-- Live status → Realtime Broadcast on topic order:<uuid>. Payload = status only (no PII).
-- Clients treat it ONLY as a "refetch now" hint (broadcasts can be spoofed by anon).
create or replace function public.orders_broadcast_status()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.status is distinct from old.status then
    perform realtime.send(jsonb_build_object('status', new.status), 'status', 'order:' || new.id::text, false);
  end if;
  return null;
end $$;

drop trigger if exists trg_orders_broadcast_status on public.orders;
create trigger trg_orders_broadcast_status after update of status on public.orders
  for each row execute function public.orders_broadcast_status();

-- ---------------------------------------------------------------------
-- 3. Storage purge queue — every deleted order queues its file
-- ---------------------------------------------------------------------
create table if not exists public.storage_purge_queue (
  path      text primary key,
  queued_at timestamptz not null default now()
);

create or replace function public.orders_after_delete()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  insert into public.storage_purge_queue (path) values (old.file_path) on conflict (path) do nothing;
  return null;
end $$;

drop trigger if exists trg_orders_after_delete on public.orders;
create trigger trg_orders_after_delete after delete on public.orders
  for each row execute function public.orders_after_delete();

-- ---------------------------------------------------------------------
-- 4. Durable rate limiter (works across serverless instances)
-- ---------------------------------------------------------------------
create table if not exists public.rate_limits (
  key          text primary key,
  window_start timestamptz not null,
  hits         int not null
);

create or replace function public.rate_limit_hit(p_key text, p_limit int, p_window_seconds int)
returns boolean language plpgsql security definer set search_path = '' as $$
declare v_hits int;
begin
  insert into public.rate_limits as r (key, window_start, hits)
  values (left(p_key, 200), now(), 1)
  on conflict (key) do update set
    hits = case when r.window_start < now() - make_interval(secs => p_window_seconds) then 1 else r.hits + 1 end,
    window_start = case when r.window_start < now() - make_interval(secs => p_window_seconds) then now() else r.window_start end
  returning hits into v_hits;
  return v_hits <= p_limit;
end $$;

-- ---------------------------------------------------------------------
-- 5. Atomic PIN check (row lock serialises concurrent guesses → no race
--    past the 5-attempt lockout). Expired orders are treated as absent.
-- ---------------------------------------------------------------------
create or replace function public.check_order_pin(p_id uuid, p_hash text)
returns text language plpgsql security definer set search_path = '' as $$
declare v_ok boolean;
begin
  update public.orders
     set pin_attempts = case when pin_hash = p_hash then 0 else pin_attempts + 1 end
   where id = p_id and pin_attempts < 5 and expires_at > now()
  returning (pin_hash = p_hash) into v_ok;
  if found then
    return case when v_ok then 'ok' else 'invalid' end;
  end if;
  if exists (select 1 from public.orders where id = p_id and expires_at > now()) then
    return 'locked';
  end if;
  return 'invalid';
end $$;

-- ---------------------------------------------------------------------
-- 6. Lock down: RLS on, no client policies, explicit revokes
-- ---------------------------------------------------------------------
alter table public.orders              enable row level security;
alter table public.orders              force row level security;
alter table public.storage_purge_queue enable row level security;
alter table public.rate_limits         enable row level security;

revoke all on public.orders, public.storage_purge_queue, public.rate_limits from anon, authenticated;
grant all on public.orders, public.storage_purge_queue, public.rate_limits to service_role;

revoke all on function public.rate_limit_hit(text, int, int)   from public, anon, authenticated;
revoke all on function public.check_order_pin(uuid, text)      from public, anon, authenticated;
revoke all on function public.orders_before_insert()           from public, anon, authenticated;
revoke all on function public.orders_before_update()           from public, anon, authenticated;
revoke all on function public.orders_broadcast_status()        from public, anon, authenticated;
revoke all on function public.orders_after_delete()            from public, anon, authenticated;
grant execute on function public.rate_limit_hit(text, int, int) to service_role;
grant execute on function public.check_order_pin(uuid, text)    to service_role;

-- Orders must NOT stream over Realtime postgres_changes.
do $$ begin
  alter publication supabase_realtime drop table public.orders;
exception when undefined_object or undefined_table or others then null; end $$;

-- ---------------------------------------------------------------------
-- 7. Private storage bucket — NO client policies (signed upload/download
--    URLs are minted server-side only)
-- ---------------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('print-files', 'print-files', false, 26214400,
        array['application/pdf','image/jpeg','image/png',
              'application/vnd.openxmlformats-officedocument.wordprocessingml.document'])
on conflict (id) do update set
  public = false,
  file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

-- ---------------------------------------------------------------------
-- 8. 48-hour HARD auto-purge (pg_cron)
--   A (hourly): delete expired rows in-DB (trigger queues their files).
--   B (hourly): call /api/cron/purge-expired → removes Storage objects +
--               orphan uploads (Storage objects must go via Storage API).
--   C (daily) : trim cron history + rate-limit rows.
-- ---------------------------------------------------------------------
do $$ begin perform cron.unschedule('sp-purge-expired-rows'); exception when others then null; end $$;
select cron.schedule('sp-purge-expired-rows', '7 * * * *',
  $$ delete from public.orders where expires_at < now(); $$);

do $$ begin perform cron.unschedule('sp-purge-storage-files'); exception when others then null; end $$;
select cron.schedule('sp-purge-storage-files', '12 * * * *',
  $$
  select net.http_post(
    url     := (select decrypted_secret from vault.decrypted_secrets where name = 'site_url') || '/api/cron/purge-expired',
    headers := jsonb_build_object(
                 'Content-Type', 'application/json',
                 'Authorization', 'Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name = 'cron_secret')),
    body    := '{}'::jsonb,
    timeout_milliseconds := 25000
  );
  $$);

do $$ begin perform cron.unschedule('sp-cron-history-cleanup'); exception when others then null; end $$;
select cron.schedule('sp-cron-history-cleanup', '30 3 * * *',
  $$
  delete from cron.job_run_details where end_time < now() - interval '3 days';
  delete from public.rate_limits where window_start < now() - interval '1 day';
  $$);
