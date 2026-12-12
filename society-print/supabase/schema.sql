-- =====================================================================
-- Society Print Desk — Supabase schema (DPDP Act 2023 aligned)
-- Run once in Supabase Dashboard → SQL Editor. Safe to re-run.
-- After running:
--   1) insert into public.admins(email) values ('your-admin@gmail.com');
--   2) Set vault secrets at the bottom (site URL + cron secret).
-- =====================================================================

create extension if not exists pgcrypto;
create extension if not exists pg_cron;
create extension if not exists pg_net;

-- ---------------------------------------------------------------------
-- 1. Admin whitelist (single owner)
-- ---------------------------------------------------------------------
create table if not exists public.admins (
  email text primary key check (email = lower(email))
);
alter table public.admins enable row level security;
-- No policies: nobody can read/write via API. Manage via SQL editor only.

create or replace function public.is_admin()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.admins a
    where a.email = lower(coalesce(auth.jwt() ->> 'email', ''))
      and coalesce((auth.jwt() ->> 'role'), '') = 'authenticated'
  );
$$;
revoke all on function public.is_admin() from public;
grant execute on function public.is_admin() to anon, authenticated;

-- ---------------------------------------------------------------------
-- 2. Shop settings (rates + UPI) — public read, admin write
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
drop policy if exists "settings_admin_update" on public.settings;
create policy "settings_admin_update" on public.settings
  for update to authenticated using (public.is_admin()) with check (public.is_admin());

revoke insert, delete, truncate on public.settings from anon, authenticated;

-- ---------------------------------------------------------------------
-- 3. Orders
-- ---------------------------------------------------------------------
do $$ begin
  create type public.order_status as enum ('pending','printing','ready','completed');
exception when duplicate_object then null; end $$;

create table if not exists public.orders (
  id               uuid primary key default gen_random_uuid(),
  customer_name    text not null check (char_length(customer_name) between 2 and 60),
  flat_no          text not null check (char_length(flat_no) between 1 and 20),
  phone            text not null check (phone ~ '^[6-9][0-9]{9}$'),
  file_path        text not null unique check (file_path ~ '^uploads/[0-9a-f-]{36}\.(pdf|jpg|jpeg|png|docx)$'),
  file_name        text not null check (char_length(file_name) between 1 and 200),
  file_mime        text not null check (file_mime in (
                     'application/pdf','image/jpeg','image/png',
                     'application/vnd.openxmlformats-officedocument.wordprocessingml.document')),
  file_size        bigint not null check (file_size > 0 and file_size <= 26214400),
  pages            int not null check (pages between 1 and 2000),
  color_mode       text not null check (color_mode in ('bw','color')),
  sides            text not null check (sides in ('single','double')),
  copies           int not null check (copies between 1 and 100),
  binding          boolean not null default false,
  notes            text check (notes is null or char_length(notes) <= 300),
  amount           numeric(10,2) not null default 0,
  payment_method   text not null check (payment_method in ('pickup','online')),
  payment_ref      text check (payment_ref is null or payment_ref ~ '^[A-Za-z0-9]{6,30}$'),
  payment_verified boolean not null default false,
  status           public.order_status not null default 'pending',
  pin_hash         text,
  pin_attempts     int not null default 0,
  consent_given    boolean not null check (consent_given = true),
  consent_at       timestamptz not null default now(),
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  expires_at       timestamptz not null default (now() + interval '48 hours')
);
create index if not exists orders_created_idx on public.orders (created_at desc);
create index if not exists orders_expires_idx on public.orders (expires_at);

-- Server-controlled fields: price, status, timestamps cannot be tampered by clients.
create or replace function public.orders_before_insert()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  s public.settings;
begin
  select * into s from public.settings where id = 1;
  new.amount := (new.pages * new.copies *
                  case when new.color_mode = 'color' then s.color_rate else s.bw_rate end)
              + case when new.binding then s.binding_rate * new.copies else 0 end;
  new.status           := 'pending';
  new.payment_verified := false;
  new.pin_attempts     := 0;
  new.consent_at       := now();
  new.created_at       := now();
  new.updated_at       := now();
  new.expires_at       := now() + interval '48 hours';
  if new.payment_method = 'pickup' then new.payment_ref := null; end if;
  return new;
end $$;

drop trigger if exists trg_orders_before_insert on public.orders;
create trigger trg_orders_before_insert
  before insert on public.orders
  for each row execute function public.orders_before_insert();

create or replace function public.orders_before_update()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at := now();
  -- immutable after creation
  new.id := old.id; new.created_at := old.created_at; new.expires_at := old.expires_at;
  new.file_path := old.file_path; new.amount := old.amount; new.consent_at := old.consent_at;
  return new;
end $$;

drop trigger if exists trg_orders_before_update on public.orders;
create trigger trg_orders_before_update
  before update on public.orders
  for each row execute function public.orders_before_update();

-- Live status → Supabase Realtime Broadcast (public topic order:<uuid>, status only, zero PII)
create or replace function public.orders_broadcast_status()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.status is distinct from old.status then
    perform realtime.send(
      jsonb_build_object('status', new.status, 'at', now()),
      'status',
      'order:' || new.id::text,
      false
    );
  end if;
  return null;
end $$;

drop trigger if exists trg_orders_broadcast_status on public.orders;
create trigger trg_orders_broadcast_status
  after update of status on public.orders
  for each row execute function public.orders_broadcast_status();

-- ---------------------------------------------------------------------
-- 4. Storage purge queue (every deleted order queues its file for removal)
-- ---------------------------------------------------------------------
create table if not exists public.storage_purge_queue (
  path      text primary key,
  queued_at timestamptz not null default now()
);
alter table public.storage_purge_queue enable row level security;
-- No policies: service role only.

create or replace function public.orders_after_delete()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.storage_purge_queue (path) values (old.file_path)
  on conflict (path) do nothing;
  return null;
end $$;

drop trigger if exists trg_orders_after_delete on public.orders;
create trigger trg_orders_after_delete
  after delete on public.orders
  for each row execute function public.orders_after_delete();

-- ---------------------------------------------------------------------
-- 5. Strict RLS on orders
--    anon  : INSERT only (no SELECT/UPDATE/DELETE)
--    admin : full access
--    Customers read their own order ONLY via /api/track (orderId + PIN, service role)
-- ---------------------------------------------------------------------
alter table public.orders enable row level security;
alter table public.orders force row level security;

drop policy if exists "orders_anon_insert" on public.orders;
create policy "orders_anon_insert" on public.orders
  for insert to anon, authenticated
  with check (consent_given = true and status = 'pending');

drop policy if exists "orders_admin_select" on public.orders;
create policy "orders_admin_select" on public.orders
  for select to authenticated using (public.is_admin());

drop policy if exists "orders_admin_update" on public.orders;
create policy "orders_admin_update" on public.orders
  for update to authenticated using (public.is_admin()) with check (public.is_admin());

drop policy if exists "orders_admin_delete" on public.orders;
create policy "orders_admin_delete" on public.orders
  for delete to authenticated using (public.is_admin());

revoke select, update, delete, truncate on public.orders from anon;
revoke truncate on public.orders from authenticated;

-- Realtime (postgres_changes) for admin dashboard — RLS limits it to admin.
do $$ begin
  alter publication supabase_realtime add table public.orders;
exception when duplicate_object then null; end $$;

-- ---------------------------------------------------------------------
-- 6. Private storage bucket
-- ---------------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'print-files', 'print-files', false, 26214400,
  array['application/pdf','image/jpeg','image/png',
        'application/vnd.openxmlformats-officedocument.wordprocessingml.document']
)
on conflict (id) do update set
  public = false,
  file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists "print_files_anon_upload" on storage.objects;
create policy "print_files_anon_upload" on storage.objects
  for insert to anon, authenticated
  with check (
    bucket_id = 'print-files'
    and (storage.foldername(name))[1] = 'uploads'
    and name ~ '^uploads/[0-9a-f-]{36}\.(pdf|jpg|jpeg|png|docx)$'
  );

drop policy if exists "print_files_admin_read" on storage.objects;
create policy "print_files_admin_read" on storage.objects
  for select to authenticated
  using (bucket_id = 'print-files' and public.is_admin());

drop policy if exists "print_files_admin_delete" on storage.objects;
create policy "print_files_admin_delete" on storage.objects
  for delete to authenticated
  using (bucket_id = 'print-files' and public.is_admin());

-- ---------------------------------------------------------------------
-- 7. 48-hour HARD auto-purge (pg_cron)
--   Job A (hourly): DB-level backstop — deletes expired rows; trigger queues files.
--   Job B (hourly): calls Vercel /api/cron/purge-expired which removes Storage
--                   files (Storage objects must be deleted via Storage API).
-- ---------------------------------------------------------------------
-- Store secrets in Supabase Vault (run once, replace values):
-- select vault.create_secret('https://your-app.vercel.app', 'site_url');
-- select vault.create_secret('same-value-as-CRON_SECRET-env', 'cron_secret');

do $$ begin perform cron.unschedule('sp-purge-expired-rows'); exception when others then null; end $$;
select cron.schedule(
  'sp-purge-expired-rows',
  '7 * * * *',
  $$ delete from public.orders where expires_at < now(); $$
);

do $$ begin perform cron.unschedule('sp-purge-storage-files'); exception when others then null; end $$;
select cron.schedule(
  'sp-purge-storage-files',
  '12 * * * *',
  $$
  select net.http_post(
    url     := (select decrypted_secret from vault.decrypted_secrets where name = 'site_url') || '/api/cron/purge-expired',
    headers := jsonb_build_object(
                 'Content-Type', 'application/json',
                 'Authorization', 'Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name = 'cron_secret')
               ),
    body    := '{}'::jsonb,
    timeout_milliseconds := 25000
  );
  $$
);

-- Housekeeping: keep cron run history small (free tier friendly)
do $$ begin perform cron.unschedule('sp-cron-history-cleanup'); exception when others then null; end $$;
select cron.schedule(
  'sp-cron-history-cleanup',
  '30 3 * * *',
  $$ delete from cron.job_run_details where end_time < now() - interval '3 days'; $$
);
