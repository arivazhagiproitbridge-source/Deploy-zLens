-- Ingestion functions. Only the service role (used by the collect-event Edge Function) may call them.
-- Keeping the write logic in SQL means a batch of events is stored atomically and is easy to test.

-- Does the browser's origin host match the website's allowed domain?
--  allowed 'example.com'      -> example.com and any subdomain (any port)
--  allowed 'localhost:5500'   -> exactly localhost:5500
create or replace function public.domain_allowed(p_allowed text, p_origin_host text)
returns boolean language sql immutable as $$
  select case
    when p_allowed is null or p_origin_host is null then false
    when position(':' in p_allowed) > 0 then lower(p_origin_host) = lower(p_allowed)
    else split_part(lower(p_origin_host), ':', 1) = lower(p_allowed)
      or split_part(lower(p_origin_host), ':', 1) like '%.' || lower(p_allowed)
  end;
$$;

create or replace function public.ingest_events(
  p_public_key  text,
  p_origin_host text,
  p_ctx         jsonb,   -- visitor/session/device context shared by the whole batch
  p_events      jsonb,   -- array of events
  p_country     text
) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  w            public.websites;
  v_id         uuid;
  s_id         uuid;
  v_new        boolean;
  s_new        boolean;
  e            jsonb;
  etype        text;
  ts           timestamptz;
  min_ts       timestamptz;
  max_ts       timestamptz;
  skew         interval := interval '0';
  sent_at      timestamptz;
  n_pv         int := 0;
  n_inter      int := 0;
  n_events     int := 0;
  accepted     int := 0;
  inserted     int;
  last_pv_path text;
  first_pv_path text;
  src          text;
  dev          text;
  ctry         text := nullif(upper(left(coalesce(p_country, ''), 2)), '');
begin
  select * into w from public.websites where public_key = p_public_key;
  if not found then return jsonb_build_object('ok', false, 'error', 'invalid_key'); end if;
  if not w.tracking_enabled then return jsonb_build_object('ok', false, 'error', 'tracking_disabled'); end if;
  if not public.domain_allowed(w.allowed_domain, p_origin_host) then
    return jsonb_build_object('ok', false, 'error', 'domain_not_allowed');
  end if;

  if jsonb_typeof(p_events) <> 'array' or jsonb_array_length(p_events) = 0 then
    return jsonb_build_object('ok', true, 'accepted', 0);
  end if;

  -- Correct client clock skew: shift every timestamp by (server now - client "sent_at").
  begin
    sent_at := to_timestamp((p_ctx ->> 'sent_at')::double precision / 1000.0);
    if sent_at is not null and abs(extract(epoch from now() - sent_at)) < 86400 then skew := now() - sent_at; end if;
  exception when others then skew := interval '0';
  end;

  -- time range of this batch (clamped to [-48h, +5min] around server time)
  select min(t), max(t) into min_ts, max_ts from (
    select least(greatest(to_timestamp(((x ->> 'ts')::double precision) / 1000.0) + skew, now() - interval '48 hours'),
                 now() + interval '5 minutes') as t
    from jsonb_array_elements(p_events) x where (x ->> 'ts') ~ '^[0-9]+(\.[0-9]+)?$'
  ) q;
  if min_ts is null then min_ts := now(); max_ts := now(); end if;

  dev := case when p_ctx ->> 'device' in ('desktop','mobile','tablet') then p_ctx ->> 'device' else 'desktop' end;
  src := case when p_ctx ->> 'source' in ('direct','organic_search','social','referral','paid','email')
              then p_ctx ->> 'source' else 'direct' end;

  -- visitor
  insert into public.visitors (website_id, visitor_key, first_seen_at, last_seen_at, country, device_category, browser, os)
  values (w.id, left(p_ctx ->> 'vid', 64), min_ts, max_ts, ctry, dev, left(p_ctx ->> 'browser', 40), left(p_ctx ->> 'os', 40))
  on conflict (website_id, visitor_key) do update
    set last_seen_at = greatest(public.visitors.last_seen_at, excluded.last_seen_at),
        first_seen_at = least(public.visitors.first_seen_at, excluded.first_seen_at),
        country = coalesce(excluded.country, public.visitors.country)
  returning id, (xmax = 0) into v_id, v_new;

  -- session
  insert into public.sessions (website_id, visitor_id, session_key, started_at, last_activity_at,
      referrer, referrer_domain, utm_source, utm_medium, utm_campaign, traffic_source,
      device_category, browser, os, country, screen_w, screen_h)
  values (w.id, v_id, left(p_ctx ->> 'sid', 64), min_ts, max_ts,
      left(p_ctx ->> 'ref', 500), left(p_ctx ->> 'ref_domain', 200),
      left(p_ctx ->> 'utm_source', 100), left(p_ctx ->> 'utm_medium', 100), left(p_ctx ->> 'utm_campaign', 100), src,
      dev, left(p_ctx ->> 'browser', 40), left(p_ctx ->> 'os', 40), ctry,
      nullif(p_ctx ->> 'sw', '')::int, nullif(p_ctx ->> 'sh', '')::int)
  on conflict (website_id, session_key) do update
    set last_activity_at = greatest(public.sessions.last_activity_at, excluded.last_activity_at),
        started_at = least(public.sessions.started_at, excluded.started_at)
  returning id, (xmax = 0) into s_id, s_new;

  if s_new then update public.visitors set session_count = session_count + 1 where id = v_id; end if;

  for e in select * from jsonb_array_elements(p_events) loop
    etype := e ->> 'type';
    continue when etype is null;
    continue when (e ->> 'ts') !~ '^[0-9]+(\.[0-9]+)?$';
    ts := least(greatest(to_timestamp(((e ->> 'ts')::double precision) / 1000.0) + skew, now() - interval '48 hours'),
                now() + interval '5 minutes');

    if etype = 'heartbeat' then
      -- liveness only: keeps "active now" and session duration accurate; nothing is stored per heartbeat
      update public.sessions set last_activity_at = greatest(last_activity_at, ts) where id = s_id;
      accepted := accepted + 1;
      continue;
    end if;
    continue when etype not in ('pageview','page_leave','click','scroll','custom');
    continue when coalesce(e ->> 'id', '') = '' or char_length(e ->> 'id') > 64;
    continue when etype = 'custom' and coalesce(e ->> 'name', '') !~ '^[a-zA-Z0-9_.:-]{1,64}$';

    begin  -- one malformed event must not reject the whole batch
      insert into public.analytics_events (event_id, website_id, visitor_id, session_id, event_type, event_name, page_view_id,
          page_url, page_path, page_title, referrer, duration_ms, scroll_depth, click_x_pct, click_y_pct,
          doc_w, doc_h, viewport_w, viewport_h, element_tag, element_selector, props, created_at)
      values (e ->> 'id', w.id, v_id, s_id, etype,
          case when etype = 'custom' then e ->> 'name' end,
          left(e ->> 'pv', 64), left(e ->> 'url', 1000), left(e ->> 'path', 500), left(e ->> 'title', 300), left(e ->> 'ref', 500),
          case when etype = 'page_leave' then least(greatest(coalesce((e ->> 'dur')::numeric, 0), 0), 86400000)::int end,
          case when etype = 'scroll' and (e ->> 'depth')::int in (25,50,75,100) then (e ->> 'depth')::smallint end,
          case when etype = 'click' then least(greatest((e ->> 'x')::real, 0), 100) end,
          case when etype = 'click' then least(greatest((e ->> 'y')::real, 0), 100) end,
          nullif(e ->> 'dw', '')::int, nullif(e ->> 'dh', '')::int, nullif(e ->> 'vw', '')::int, nullif(e ->> 'vh', '')::int,
          left(e ->> 'tag', 30), left(e ->> 'sel', 200),
          case when etype = 'custom' and jsonb_typeof(e -> 'props') = 'object' and pg_column_size(e -> 'props') < 4000
               then e -> 'props' end,
          ts)
      -- A repeated page_leave (tab hidden, then closed) keeps the LONGEST active time; anything else is a duplicate.
      on conflict (website_id, event_id) do update
        set duration_ms = greatest(public.analytics_events.duration_ms, excluded.duration_ms)
        where public.analytics_events.event_type = 'page_leave' and excluded.event_type = 'page_leave'
          and excluded.duration_ms > coalesce(public.analytics_events.duration_ms, 0);
      get diagnostics inserted = row_count;
      accepted := accepted + 1;   -- duplicates count as accepted so the client stops retrying them
      if inserted = 1 and etype <> 'page_leave' then
        n_events := n_events + 1;
        if etype = 'pageview' then
          n_pv := n_pv + 1; last_pv_path := left(e ->> 'path', 500);
          first_pv_path := coalesce(first_pv_path, last_pv_path);
        end if;
        if etype in ('click','custom') then n_inter := n_inter + 1; end if;
      end if;
    exception when others then
      continue;
    end;
  end loop;

  update public.sessions set
      page_count = page_count + n_pv,
      event_count = event_count + n_events,
      interaction_count = interaction_count + n_inter,
      entry_path = coalesce(entry_path, first_pv_path),
      exit_path = coalesce(last_pv_path, exit_path)
  where id = s_id;

  update public.websites set last_event_at = now() where id = w.id;
  return jsonb_build_object('ok', true, 'accepted', accepted);
end $$;

-- Replay chunks: stored only when the website owner enabled recording, and capped per session.
create or replace function public.ingest_replay(
  p_public_key text, p_origin_host text, p_sid text, p_seq bigint, p_events jsonb
) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  w public.websites; s public.sessions; r public.replay_sessions;
  n int; nbytes int; max_chunks constant int := 400; max_bytes constant int := 8000000;
  first_ts timestamptz; last_ts timestamptz;
begin
  select * into w from public.websites where public_key = p_public_key;
  if not found then return jsonb_build_object('ok', false, 'error', 'invalid_key'); end if;
  if not w.tracking_enabled then return jsonb_build_object('ok', false, 'error', 'tracking_disabled'); end if;
  if not w.replay_enabled then return jsonb_build_object('ok', false, 'error', 'replay_disabled'); end if;
  if not public.domain_allowed(w.allowed_domain, p_origin_host) then
    return jsonb_build_object('ok', false, 'error', 'domain_not_allowed');
  end if;
  if jsonb_typeof(p_events) <> 'array' or jsonb_array_length(p_events) = 0 then
    return jsonb_build_object('ok', true, 'accepted', 0);
  end if;

  select * into s from public.sessions where website_id = w.id and session_key = p_sid;
  if not found then return jsonb_build_object('ok', false, 'error', 'session_not_found'); end if;

  n := jsonb_array_length(p_events);
  nbytes := pg_column_size(p_events);
  select * into r from public.replay_sessions where session_id = s.id;
  if found and (r.chunk_count >= max_chunks or r.bytes + nbytes > max_bytes) then
    return jsonb_build_object('ok', false, 'error', 'replay_limit_reached');
  end if;

  first_ts := to_timestamp(((p_events -> 0 ->> 'timestamp')::double precision) / 1000.0);
  last_ts  := to_timestamp(((p_events -> (n - 1) ->> 'timestamp')::double precision) / 1000.0);
  first_ts := least(greatest(first_ts, now() - interval '48 hours'), now() + interval '5 minutes');
  last_ts  := least(greatest(last_ts,  now() - interval '48 hours'), now() + interval '5 minutes');

  insert into public.replay_sessions (session_id, website_id, started_at, ended_at)
  values (s.id, w.id, least(first_ts, s.started_at), greatest(last_ts, s.started_at))
  on conflict (session_id) do nothing;

  insert into public.replay_chunks (session_id, seq, events, bytes) values (s.id, p_seq, p_events, nbytes)
  on conflict (session_id, seq) do nothing;
  if found then
    update public.replay_sessions set chunk_count = chunk_count + 1, event_count = event_count + n,
        bytes = bytes + nbytes, ended_at = greatest(ended_at, last_ts), started_at = least(started_at, first_ts)
    where session_id = s.id;
  end if;
  return jsonb_build_object('ok', true, 'accepted', n);
end $$;

-- Tracker bootstrap config (is replay on?). Safe to expose: it only returns booleans for a valid key + allowed domain.
create or replace function public.tracker_config(p_public_key text, p_origin_host text)
returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce((
    select jsonb_build_object('ok', true, 'replay', w.replay_enabled and w.tracking_enabled, 'tracking', w.tracking_enabled,
      'rules', coalesce((select jsonb_agg(jsonb_build_object('name', d.name, 'selector', d.click_selector))
                         from public.custom_event_definitions d where d.website_id = w.id and d.click_selector is not null), '[]'::jsonb))
    from public.websites w
    where w.public_key = p_public_key and public.domain_allowed(w.allowed_domain, p_origin_host)
  ), jsonb_build_object('ok', false));
$$;

-- Retention: delete replay data older than each website's retention window. Schedule with pg_cron (see README).
create or replace function public.cleanup_expired_replays()
returns integer language plpgsql security definer set search_path = public as $$
declare n integer;
begin
  delete from public.replay_sessions r using public.websites w
  where r.website_id = w.id and r.started_at < now() - make_interval(days => w.replay_retention_days);
  get diagnostics n = row_count;
  return n;
end $$;

revoke all on function public.ingest_events(text,text,jsonb,jsonb,text)  from public, anon, authenticated;
revoke all on function public.ingest_replay(text,text,text,bigint,jsonb)     from public, anon, authenticated;
revoke all on function public.tracker_config(text,text)                   from public, anon, authenticated;
revoke all on function public.cleanup_expired_replays()                   from public, anon, authenticated;
grant execute on function public.ingest_events(text,text,jsonb,jsonb,text) to service_role;
grant execute on function public.ingest_replay(text,text,text,bigint,jsonb)   to service_role;
grant execute on function public.tracker_config(text,text)                 to service_role;
grant execute on function public.cleanup_expired_replays()                 to service_role;
