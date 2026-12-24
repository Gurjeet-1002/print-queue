-- Print Queue database setup.
-- Run this once in Supabase: SQL Editor > New query > paste > Run.

begin;

-- ---------- Tables ----------

-- Shop prices in rupees: per page for single-sided, per sheet for double-sided.
create table public.prices (
  color text not null check (color in ('bw', 'color')),
  sides text not null check (sides in ('single', 'double')),
  price integer not null check (price > 0),
  primary key (color, sides)
);

insert into public.prices (color, sides, price) values
  ('bw', 'single', 2),
  ('bw', 'double', 3),
  ('color', 'single', 10),
  ('color', 'double', 18);

create table public.orders (
  id uuid primary key default gen_random_uuid(),
  token integer generated always as identity unique,
  -- Long random code used in the customer's private tracking link.
  tracking_code uuid not null unique default gen_random_uuid(),
  customer_name text not null check (length(trim(customer_name)) between 1 and 60),
  file_path text not null unique,
  file_name text not null,
  pages integer not null check (pages between 1 and 5000),
  copies integer not null check (copies between 1 and 100),
  color text not null,
  sides text not null,
  pickup text not null check (pickup in ('shop', 'later')),
  price integer not null,
  status text not null default 'new'
    check (status in ('new', 'printing', 'ready', 'collected', 'cancelled')),
  created_at timestamptz not null default now(),
  foreign key (color, sides) references public.prices (color, sides)
);

-- Logins that are allowed to manage orders.
create table public.owners (
  user_id uuid primary key references auth.users (id) on delete cascade
);

-- ---------- Functions ----------

-- Is the logged-in person the shop owner?
create function public.is_owner()
returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (select 1 from public.owners where user_id = (select auth.uid()));
$$;

-- Customers place orders through this function. The database works out the
-- price itself, so nobody can send a fake price from the browser.
create function public.place_order(
  p_customer_name text,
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
  if not exists (
    select 1 from storage.objects
    where bucket_id = 'documents' and name = p_file_path
  ) then
    raise exception 'The PDF was not uploaded';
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
    (customer_name, file_path, file_name, pages, copies, color, sides, pickup, price)
  values
    (trim(p_customer_name), p_file_path, left(p_file_name, 200), p_pages, p_copies,
     p_color, p_sides, p_pickup, units * unit_price * p_copies)
  returning * into new_order;

  return json_build_object(
    'token', new_order.token,
    'tracking_code', new_order.tracking_code,
    'price', new_order.price
  );
end;
$$;

-- Returns one order, only to someone who has its tracking code.
create function public.track_order(p_code uuid)
returns json
language sql stable security definer set search_path = ''
as $$
  select json_build_object('token', token, 'status', status, 'price', price)
  from public.orders
  where tracking_code = p_code;
$$;

-- ---------- Who can do what ----------

alter table public.prices enable row level security;
alter table public.orders enable row level security;
alter table public.owners enable row level security;

revoke all on public.prices, public.orders, public.owners from anon, authenticated;
revoke all on function public.is_owner() from public, anon, authenticated;
revoke all on function public.place_order(text, text, text, integer, integer, text, text, text)
  from public, anon, authenticated;
revoke all on function public.track_order(uuid) from public, anon, authenticated;

-- Everyone can see prices, place an order and track with a code.
grant select on public.prices to anon, authenticated;
grant execute on function public.place_order(text, text, text, integer, integer, text, text, text)
  to anon, authenticated;
grant execute on function public.track_order(uuid) to anon, authenticated;

create policy "Everyone can see prices" on public.prices
  for select to anon, authenticated using (true);

-- Only the owner can see orders, and can change nothing except the status.
grant select, update (status) on public.orders to authenticated;
grant execute on function public.is_owner() to authenticated;

create policy "Owner can see orders" on public.orders
  for select to authenticated using ((select public.is_owner()));

create policy "Owner can change order status" on public.orders
  for update to authenticated
  using ((select public.is_owner()))
  with check ((select public.is_owner()));

-- ---------- Private PDF storage ----------

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('documents', 'documents', false, 20971520, array['application/pdf']);

create policy "Everyone can upload a document" on storage.objects
  for insert to anon, authenticated
  with check (bucket_id = 'documents');

create policy "Owner can open documents" on storage.objects
  for select to authenticated
  using (bucket_id = 'documents' and (select public.is_owner()));

create policy "Owner can delete documents" on storage.objects
  for delete to authenticated
  using (bucket_id = 'documents' and (select public.is_owner()));

commit;
