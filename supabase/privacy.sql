-- Print Queue privacy: removes old customer details automatically.
-- Run this in Supabase after alerts.sql. It is safe to run again.

begin;

-- Runs jobs inside the database on a schedule.
create extension if not exists pg_cron;

-- 30 days after an order is finished, removes the name, phone number, file name
-- and chat. The token, options, price and dates stay for the shop's records.
create or replace function private.forget_old_customers()
returns void
language plpgsql set search_path = ''
as $$
declare
  old_orders uuid[];
begin
  select array_agg(id) into old_orders
  from public.orders
  where status in ('collected', 'cancelled', 'missed')
    -- Orders finished before the upgrade have no finish time.
    and coalesce(finished_at, created_at) < now() - interval '30 days'
    and (customer_name <> 'Details deleted' or customer_phone is not null);

  delete from public.messages where order_id = any (old_orders);
  update public.orders
  set customer_name = 'Details deleted', customer_phone = null, file_name = 'Details deleted'
  where id = any (old_orders);
end;
$$;

revoke all on function private.forget_old_customers() from public, anon, authenticated;

-- Every night at 2:00 am in India (8:30 pm UTC).
select cron.schedule('forget-old-customers', '30 20 * * *', 'select private.forget_old_customers()');

commit;
