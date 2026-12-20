-- Scope change: session replay and real-time monitoring are NOT part of zLens (see README "Features we are not building").
-- This migration removes their database objects. Safe to run on a fresh project or one that already ran 0001-0005.
drop function if exists public.ingest_replay(text, text, text, bigint, jsonb);
drop function if exists public.cleanup_expired_replays();
drop function if exists public.realtime_snapshot(uuid, int);
drop table if exists public.replay_chunks;
drop table if exists public.replay_sessions;
alter table public.websites drop column if exists replay_enabled;
alter table public.websites drop column if exists replay_retention_days;

-- Tracker bootstrap config: only "is tracking on" + the no-code click rules. Exposes nothing else.
create or replace function public.tracker_config(p_public_key text, p_origin_host text)
returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce((
    select jsonb_build_object('ok', true, 'tracking', w.tracking_enabled,
      'rules', coalesce((select jsonb_agg(jsonb_build_object('name', d.name, 'selector', d.click_selector))
                         from public.custom_event_definitions d where d.website_id = w.id and d.click_selector is not null), '[]'::jsonb))
    from public.websites w
    where w.public_key = p_public_key and public.domain_allowed(w.allowed_domain, p_origin_host)
  ), jsonb_build_object('ok', false));
$$;
revoke all on function public.tracker_config(text, text) from public, anon, authenticated;
grant execute on function public.tracker_config(text, text) to service_role;
