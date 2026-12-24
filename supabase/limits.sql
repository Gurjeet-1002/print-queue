-- Print Queue spam limits.
-- Run this in Supabase after setup.sql. It is safe to run again.

begin;

-- Customers can upload only while both limits have room.
create or replace function public.can_upload()
returns boolean
language sql stable security definer set search_path = ''
as $$
  select
    -- At most 60 uploads per hour, for all customers together
    count(*) filter (where created_at > now() - interval '1 hour') < 60
    -- At most 800 MB stored in total
    and coalesce(sum((metadata ->> 'size')::bigint), 0) < 800 * 1024 * 1024
  from storage.objects
  where bucket_id = 'documents';
$$;

-- Files uploaded over an hour ago that never became an order.
-- The dashboard deletes these. Anyone who is not the owner gets an empty list.
create or replace function public.leftover_files()
returns setof text
language sql stable security definer set search_path = ''
as $$
  select files.name
  from storage.objects as files
  where files.bucket_id = 'documents'
    and files.created_at < now() - interval '1 hour'
    and not exists (select 1 from public.orders where file_path = files.name)
    and (select public.is_owner())
  limit 100;
$$;

revoke all on function public.can_upload() from public, anon, authenticated;
revoke all on function public.leftover_files() from public, anon, authenticated;
grant execute on function public.can_upload() to anon, authenticated;
grant execute on function public.leftover_files() to authenticated;

drop policy if exists "Everyone can upload a document" on storage.objects;
create policy "Everyone can upload a document" on storage.objects
  for insert to anon, authenticated
  with check (bucket_id = 'documents' and (select public.can_upload()));

commit;
