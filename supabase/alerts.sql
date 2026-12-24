-- Print Queue alerts for the shop owner: phone notifications and Telegram.
-- Run this in Supabase after upgrade.sql. It is safe to run again.
--
-- Phone notifications are sent by the Edge Function "notify" (functions/notify/index.ts).
-- Telegram is optional. Its bot token is not in this file. Keep it only in the
-- Supabase Vault, as a secret with the name: telegram_bot_token

begin;

-- Lets the database send requests to other websites, such as Telegram.
create extension if not exists pg_net with schema extensions;

-- The website can't reach anything inside this schema.
create schema if not exists private;
revoke all on schema private from public, anon, authenticated;

-- ---------- Telegram ----------

-- One row: the chat that gets the alerts.
create table if not exists private.telegram (
  id boolean primary key default true check (id),
  request_id bigint,
  chat_id text
);
alter table private.telegram enable row level security;

create or replace function private.telegram_url(p_action text)
returns text
language plpgsql stable set search_path = ''
as $$
declare
  bot_token text;
begin
  -- Takes only the token, in case other text was copied with it.
  select substring(decrypted_secret from '[0-9]+:[A-Za-z0-9_-]{35}') into bot_token
  from vault.decrypted_secrets
  where name = 'telegram_bot_token';

  if bot_token is null then
    raise exception 'Save the bot token in the Supabase Vault as telegram_bot_token first';
  end if;
  return 'https://api.telegram.org/bot' || bot_token || '/' || p_action;
end;
$$;

-- Sends a text to the owner. Does nothing until Telegram is connected.
create or replace function private.send_telegram(p_text text)
returns void
language plpgsql set search_path = ''
as $$
declare
  owner_chat_id text;
begin
  select chat_id into owner_chat_id from private.telegram;
  if owner_chat_id is null then
    return;
  end if;

  perform net.http_post(
    url := private.telegram_url('sendMessage'),
    body := jsonb_build_object('chat_id', owner_chat_id, 'text', p_text)
  );
end;
$$;

-- Connecting, done once by the owner. Step 1: asks Telegram who has written to the bot.
create or replace function private.telegram_connect()
returns text
language plpgsql set search_path = ''
as $$
declare
  new_request_id bigint;
begin
  new_request_id := net.http_get(url := private.telegram_url('getUpdates'));
  insert into private.telegram (id, request_id) values (true, new_request_id)
  on conflict (id) do update set request_id = excluded.request_id;
  return 'Wait 5 seconds, then run: select private.telegram_finish();';
end;
$$;

-- Step 2: saves that chat and sends a test message to it.
create or replace function private.telegram_finish()
returns text
language plpgsql set search_path = ''
as $$
declare
  answer record;
  chat jsonb;
begin
  select response.status_code, response.content into answer
  from net._http_response as response
  join private.telegram on telegram.request_id = response.id;

  if not found then
    return 'No answer yet. Wait 5 seconds and run this again.';
  end if;
  if answer.status_code in (401, 404) then
    return 'Telegram did not accept the bot token. Check it in the Vault, then start again with telegram_connect.';
  end if;
  if answer.status_code is distinct from 200 then
    return 'Telegram could not be reached. Start again with telegram_connect.';
  end if;

  -- The newest private message to the bot is the owner's.
  select item -> 'message' -> 'chat' into chat
  from jsonb_array_elements(answer.content::jsonb -> 'result') as item
  where item -> 'message' -> 'chat' ->> 'type' = 'private'
  order by (item ->> 'update_id')::bigint desc
  limit 1;

  if chat is null then
    return 'Nobody has written to the bot. Send it "hello" in Telegram, then start again with telegram_connect.';
  end if;

  update private.telegram set chat_id = chat ->> 'id';
  perform private.send_telegram('Print Queue is connected. New orders will appear here.');
  return 'Connected to ' || coalesce(chat ->> 'first_name', 'your chat') || '. Check Telegram for a test message.';
end;
$$;

-- ---------- Phone notifications ----------

-- One row. The function "notify" creates the two push keys on its first run.
-- The send key proves to it that a request came from this database.
create table if not exists private.push_settings (
  id boolean primary key default true check (id),
  send_key uuid not null default gen_random_uuid(),
  public_key text,
  private_key text
);
alter table private.push_settings enable row level security;
insert into private.push_settings default values on conflict do nothing;

-- One row for every phone or computer that turned on alerts.
create table if not exists private.push_devices (
  endpoint text primary key check (endpoint like 'https://%' and length(endpoint) <= 1000),
  p256dh text not null check (length(p256dh) <= 200),
  auth text not null check (length(auth) <= 100),
  created_at timestamptz not null default now()
);
alter table private.push_devices enable row level security;

create or replace function private.send_push(p_text text)
returns void
language plpgsql set search_path = ''
as $$
begin
  perform net.http_post(
    url := 'https://neentdiilgtejpxogyfr.supabase.co/functions/v1/notify',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'apikey', 'sb_publishable_Y68Tc22X6s6q1l4Klw1wUA_w8FtDROo',
      'x-send-key', (select send_key from private.push_settings)
    ),
    body := jsonb_build_object('text', p_text),
    timeout_milliseconds := 15000
  );
end;
$$;

-- For the dashboard: the key that a browser needs to turn on notifications.
create or replace function public.push_public_key()
returns text
language sql stable security definer set search_path = ''
as $$
  select public_key from private.push_settings where public.is_owner();
$$;

create or replace function public.save_push_device(p_endpoint text, p_p256dh text, p_auth text)
returns void
language plpgsql security definer set search_path = ''
as $$
begin
  if not public.is_owner() then
    raise exception 'Only the shop owner can do this';
  end if;
  insert into private.push_devices (endpoint, p256dh, auth)
  values (p_endpoint, p_p256dh, p_auth)
  on conflict (endpoint) do update set p256dh = excluded.p256dh, auth = excluded.auth;
end;
$$;

create or replace function public.remove_push_device(p_endpoint text)
returns void
language plpgsql security definer set search_path = ''
as $$
begin
  if not public.is_owner() then
    raise exception 'Only the shop owner can do this';
  end if;
  delete from private.push_devices where endpoint = p_endpoint;
end;
$$;

create or replace function public.send_test_push()
returns void
language plpgsql security definer set search_path = ''
as $$
begin
  if not public.is_owner() then
    raise exception 'Only the shop owner can do this';
  end if;
  perform private.send_push(E'Print Queue alerts are on\nNew orders will appear here.');
end;
$$;

-- For the function "notify" only. A wrong send key gives nothing.
create or replace function public.push_details(p_send_key uuid)
returns jsonb
language sql stable security definer set search_path = ''
as $$
  select jsonb_build_object(
    'publicKey', public_key,
    'privateKey', private_key,
    'devices', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'endpoint', endpoint,
        'keys', jsonb_build_object('p256dh', p256dh, 'auth', auth)
      )), '[]'::jsonb)
      from private.push_devices
    )
  )
  from private.push_settings
  where send_key = p_send_key;
$$;

create or replace function public.save_push_keys(p_public_key text, p_private_key text)
returns void
language sql security definer set search_path = ''
as $$
  update private.push_settings
  set public_key = p_public_key, private_key = p_private_key
  where public_key is null;
$$;

create or replace function public.forget_push_devices(p_endpoints text[])
returns void
language sql security definer set search_path = ''
as $$
  delete from private.push_devices where endpoint = any (p_endpoints);
$$;

-- ---------- Alerts ----------

-- A problem with one kind of alert must never stop the other one, or the order.
create or replace function private.alert_owner(p_text text)
returns void
language plpgsql set search_path = ''
as $$
begin
  begin
    perform private.send_push(p_text);
  exception when others then
    raise warning 'Phone notification failed: %', sqlerrm;
  end;
  begin
    perform private.send_telegram(p_text);
  exception when others then
    raise warning 'Telegram alert failed: %', sqlerrm;
  end;
end;
$$;

-- Names, phone numbers and file names stay out of the alerts. They are in the dashboard.
create or replace function private.alert_about_order()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    perform private.alert_owner(concat_ws(E'\n',
      'New order #' || new.token || ': ₹' || new.price,
      new.pages || case when new.pages = 1 then ' page, ' else ' pages, ' end
        || new.copies || case when new.copies = 1 then ' copy, ' else ' copies, ' end
        || case when new.color = 'bw' then 'black and white, ' else 'colour, ' end
        || case when new.sides = 'single' then 'single-sided' else 'double-sided' end,
      case when new.pickup = 'shop'
        then 'Says they are at the shop. Call out the token before printing.'
        else 'Collecting later. Call or chat before printing.' end,
      case when new.missed_before > 0
        then 'Warning: this number did not collect a print before. Take payment first.' end
    ));
  -- Customers have no login, so this skips orders that the owner cancels.
  elsif new.status = 'cancelled' and old.status <> 'cancelled' and auth.uid() is null then
    perform private.alert_owner('Order #' || new.token || E' was cancelled by the customer\nDon''t print it.');
  end if;
  return null;
exception when others then
  raise warning 'Alert failed: %', sqlerrm;
  return null;
end;
$$;

create or replace function private.alert_about_message()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  -- One alert is enough when a customer sends several messages in 2 minutes.
  if new.sender = 'customer' and not exists (
    select 1 from public.messages
    where order_id = new.order_id and sender = 'customer' and id < new.id
      and created_at > now() - interval '2 minutes'
  ) then
    perform private.alert_owner(
      'New message on order #' || (select token from public.orders where id = new.order_id)
      || E'\nOpen the dashboard to reply.'
    );
  end if;
  return null;
exception when others then
  raise warning 'Alert failed: %', sqlerrm;
  return null;
end;
$$;

revoke all on all functions in schema private from public, anon, authenticated;
revoke all on function public.push_public_key() from public, anon, authenticated;
revoke all on function public.save_push_device(text, text, text) from public, anon, authenticated;
revoke all on function public.remove_push_device(text) from public, anon, authenticated;
revoke all on function public.send_test_push() from public, anon, authenticated;
revoke all on function public.push_details(uuid) from public, anon, authenticated;
revoke all on function public.save_push_keys(text, text) from public, anon, authenticated;
revoke all on function public.forget_push_devices(text[]) from public, anon, authenticated;

grant execute on function public.push_public_key() to authenticated;
grant execute on function public.save_push_device(text, text, text) to authenticated;
grant execute on function public.remove_push_device(text) to authenticated;
grant execute on function public.send_test_push() to authenticated;
grant execute on function public.push_details(uuid) to service_role;
grant execute on function public.save_push_keys(text, text) to service_role;
grant execute on function public.forget_push_devices(text[]) to service_role;

drop trigger if exists orders_telegram_alert on public.orders; -- The old name.
drop trigger if exists orders_alert on public.orders;
create trigger orders_alert
  after insert or update of status on public.orders
  for each row execute function private.alert_about_order();

drop trigger if exists messages_telegram_alert on public.messages; -- The old name.
drop trigger if exists messages_alert on public.messages;
create trigger messages_alert
  after insert on public.messages
  for each row execute function private.alert_about_message();

commit;
