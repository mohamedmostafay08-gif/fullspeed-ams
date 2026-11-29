-- 0070: Each user can mute their own notifications for a while (1h, 8h, till tomorrow, or until they turn it back on).
-- While muted: notifications are still saved and counted on the bell, but no phone push, no sound,
-- no vibration and no pop-up. Additive: one nullable column, one function, the push trigger re-created
-- with a mute check. Safe to run twice.

alter table public.profiles add column if not exists notifications_muted_until timestamptz;

comment on column public.profiles.notifications_muted_until is
  'Mute push/sound/pop-ups until this time; null = not muted; ''infinity'' = until the user unmutes.';

-- The user sets only their own mute. p_minutes: null or 0 = unmute, -1 = until turned back on, else minutes (max 7 days).
create or replace function public.set_notifications_mute(p_minutes int)
returns timestamptz
language plpgsql security definer set search_path = public
as $$
declare
  v_until timestamptz;
begin
  if auth.uid() is null then
    raise exception 'auth' using errcode = '42501';
  end if;
  if p_minutes is not null and p_minutes < -1 then
    raise exception 'invalid_minutes' using errcode = '22023';
  end if;
  v_until := case
    when p_minutes is null or p_minutes = 0 then null
    when p_minutes = -1 then 'infinity'::timestamptz
    else now() + make_interval(mins => least(p_minutes, 7 * 24 * 60))
  end;
  update public.profiles set notifications_muted_until = v_until where id = auth.uid();
  if not found then
    raise exception 'no_profile' using errcode = 'P0002';
  end if;
  return v_until;
end;
$$;
revoke execute on function public.set_notifications_mute(int) from public, anon;
grant execute on function public.set_notifications_mute(int) to authenticated;

-- Same as 0058, plus: skip people who are muted right now (no HTTP call at all).
create or replace function public.forward_notification_push_batch()
returns trigger
language plpgsql security definer set search_path = private, public
as $$
declare
  v_url text := (select value from private.app_config where key = 'app_url');
  v_secret text := (select value from private.app_config where key = 'dispatch_secret');
  r record;
begin
  if v_url is null or v_secret is null then return null; end if;
  for r in
    select n.user_id,
           (array_agg(n.id order by n.created_at desc, (n.type::text in ('bonus', 'rate', 'reminder', 'lead', 'assignment')) desc))[1] as last_id,
           count(*) as cnt
      from new_rows n
     where exists (select 1 from public.push_subscriptions s where s.user_id = n.user_id)
       and not exists (select 1 from public.profiles p where p.id = n.user_id and p.notifications_muted_until > now())
     group by n.user_id
  loop
    perform net.http_post(
      url := v_url || '/api/push/dispatch',
      body := jsonb_build_object('id', r.last_id, 'count', r.cnt),
      headers := jsonb_build_object('Content-Type', 'application/json', 'x-dispatch-secret', v_secret),
      timeout_milliseconds := 10000
    );
  end loop;
  return null;
exception when others then
  return null;  -- push is best-effort; never block the notification itself
end;
$$;
revoke execute on function public.forward_notification_push_batch() from public, anon, authenticated;
