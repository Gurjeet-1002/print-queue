-- Print Queue upgrade: phone numbers, chat, missed pickups and live updates.
-- Run this in Supabase after setup.sql and limits.sql. It is safe to run again.

begin;

-- ---------- New order details ----------

alter table public.orders
  -- Empty only for orders placed before this upgrade.
  add column if not exists customer_phone text check (customer_phone ~ '^[6-9][0-9]{9}$'),
  -- How many earlier prints this phone number did not collect.
  add column if not exists missed_before integer not null default 0,
  add column if not exists finished_at timestamptz;

create index if not exists orders_customer_phone on public.orders (customer_phone);

-- "missed" means it was printed but nobody collected it.
alter table public.orders drop constraint if exists orders_status_check;
alter table public.orders add constraint orders_status_check
  check (status in ('new', 'printing', 'ready', 'collected', 'cancelled', 'missed'));

-- Remembers when an order was finished.
create or replace function public.set_finished_at()
returns trigger
language plpgsql set search_path = ''
as $$
begin
  if new.status in ('collected', 'cancelled', 'missed') then
    new.finished_at := coalesce(old.finished_at, now());
  else
    new.finished_at := null;
  end if;
  return new;
end;
$$;

drop trigger if exists orders_set_finished_at on public.orders;
create trigger orders_set_finished_at
  before update of status on public.orders
  for each row execute function public.set_finished_at();

-- ---------- Chat ----------

create table if not exists public.messages (
  id bigint generated always as identity primary key,
  order_id uuid not null references public.orders (id) on delete cascade,
  sender text not null check (sender in ('customer', 'owner')),
  body text not null check (length(trim(body)) between 1 and 500),
  created_at timestamptz not null default now()
);

create index if not exists messages_order_id on public.messages (order_id);

-- ---------- What customers can do ----------

drop function if exists public.place_order(text, text, text, integer, integer, text, text, text);

create or replace function public.place_order(
  p_customer_name text,
  p_customer_phone text,
  p_file_path text,
  p_file_name text,
  p_pages integer,
  p_copies integer,
  p_color text,
  p_sides text,
  p_pickup text
)
returns json
language plpgsql security definer set search_path = ''
as $$
declare
  unit_price integer;
  units integer;
  new_order public.orders;
begin
  if p_customer_phone is null then
    raise exception 'A phone number is needed';
  end if;

  if not exists (
    select 1 from storage.objects
    where bucket_id = 'documents' and name = p_file_path
  ) then
    raise exception 'The PDF was not uploaded';
  end if;

  if (
    select count(*) from public.orders
    where customer_phone = p_customer_phone and status in ('new', 'printing', 'ready')
  ) >= 5 then
    raise exception 'Too many active orders';
  end if;

  select price into unit_price
  from public.prices
  where color = p_color and sides = p_sides;

  if unit_price is null then
    raise exception 'Unknown print option';
  end if;

  -- Double-sided printing puts two pages on one sheet.
  units := case when p_sides = 'double' then (p_pages + 1) / 2 else p_pages end;

  insert into public.orders
    (customer_name, customer_phone, file_path, file_name, pages, copies,
     color, sides, pickup, price, missed_before)
  values
    (trim(p_customer_name), p_customer_phone, p_file_path, left(p_file_name, 200),
     p_pages, p_copies, p_color, p_sides, p_pickup, units * unit_price * p_copies,
     (select count(*) from public.orders
      where customer_phone = p_customer_phone and status = 'missed'))
  returning * into new_order;

  return json_build_object(
    'token', new_order.token,
    'tracking_code', new_order.tracking_code,
    'price', new_order.price
  );
end;
$$;

-- One order with its chat, for someone who has its tracking code.
create or replace function public.track_order(p_code uuid)
returns json
language sql stable security definer set search_path = ''
as $$
  select json_build_object(
    'token', token, 'status', status, 'price', price, 'pickup', pickup,
    'file_name', file_name, 'pages', pages, 'copies', copies, 'created_at', created_at,
    'messages', (
      select coalesce(json_agg(json_build_object(
        'id', chat.id, 'sender', chat.sender, 'body', chat.body, 'created_at', chat.created_at
      ) order by chat.id), '[]')
      from public.messages as chat
      where chat.order_id = orders.id
    )
  )
  from public.orders
  where tracking_code = p_code;
$$;

-- A short list of orders, for the "My orders" page.
create or replace function public.track_orders(p_codes uuid[])
returns json
language sql stable security definer set search_path = ''
as $$
  select coalesce(json_agg(json_build_object(
    'code', tracking_code, 'token', token, 'status', status, 'price', price,
    'file_name', file_name, 'created_at', created_at,
    'last_reply_id', (
      select max(chat.id) from public.messages as chat
      where chat.order_id = orders.id and chat.sender = 'owner'
    )
  ) order by token desc), '[]')
  from public.orders
  where tracking_code = any (p_codes[1:30]);
$$;

create or replace function public.send_message(p_code uuid, p_body text)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  found_order_id uuid;
begin
  select id into found_order_id
  from public.orders
  where tracking_code = p_code and status in ('new', 'printing', 'ready');

  if found_order_id is null then
    raise exception 'This order is closed';
  end if;

  if (
    select count(*) from public.messages
    where order_id = found_order_id and sender = 'customer'
  ) >= 50 then
    raise exception 'Too many messages';
  end if;

  insert into public.messages (order_id, sender, body)
  values (found_order_id, 'customer', trim(p_body));
end;
$$;

-- Customers can cancel only before printing starts. Returns true if it worked.
create or replace function public.cancel_order(p_code uuid)
returns boolean
language plpgsql security definer set search_path = ''
as $$
begin
  update public.orders
  set status = 'cancelled'
  where tracking_code = p_code and status = 'new';
  return found;
end;
$$;

-- ---------- Clean-up ----------

-- Old uploads that no active order needs. The dashboard deletes these.
create or replace function public.leftover_files()
returns setof text
language sql stable security definer set search_path = ''
as $$
  select files.name
  from storage.objects as files
  where files.bucket_id = 'documents'
    and files.created_at < now() - interval '1 hour'
    and not exists (
      select 1 from public.orders
      where file_path = files.name and status in ('new', 'printing', 'ready')
    )
    and (select public.is_owner())
  limit 100;
$$;

-- ---------- Who can do what ----------

revoke all on function public.set_finished_at() from public, anon, authenticated;
revoke all on function public.place_order(text, text, text, text, integer, integer, text, text, text)
  from public, anon, authenticated;
revoke all on function public.track_orders(uuid[]) from public, anon, authenticated;
revoke all on function public.send_message(uuid, text) from public, anon, authenticated;
revoke all on function public.cancel_order(uuid) from public, anon, authenticated;

grant execute on function public.place_order(text, text, text, text, integer, integer, text, text, text)
  to anon, authenticated;
grant execute on function public.track_orders(uuid[]) to anon, authenticated;
grant execute on function public.send_message(uuid, text) to anon, authenticated;
grant execute on function public.cancel_order(uuid) to anon, authenticated;

-- Only the owner can read the chat table directly, and can write only as the owner.
alter table public.messages enable row level security;
revoke all on public.messages from anon, authenticated;
grant select, insert (order_id, sender, body) on public.messages to authenticated;

drop policy if exists "Owner can see messages" on public.messages;
create policy "Owner can see messages" on public.messages
  for select to authenticated using ((select public.is_owner()));

drop policy if exists "Owner can send messages" on public.messages;
create policy "Owner can send messages" on public.messages
  for insert to authenticated
  with check (sender = 'owner' and (select public.is_owner()));

-- ---------- Live updates for the dashboard ----------

do $$
declare
  table_name text;
begin
  foreach table_name in array array['orders', 'messages'] loop
    if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
      and not exists (
        select 1 from pg_publication_tables
        where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = table_name
      )
    then
      execute format('alter publication supabase_realtime add table public.%I', table_name);
    end if;
  end loop;
end;
$$;

commit;
