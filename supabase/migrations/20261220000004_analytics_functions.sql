-- Dashboard aggregation functions. All are SECURITY INVOKER, so Row Level Security applies:
-- a user only ever aggregates rows of websites they own. p_site = NULL means "all my websites".
-- Time ranges are half-open: [p_from, p_to).

-- Overview metrics -------------------------------------------------------------
create or replace function public.analytics_summary(p_site uuid, p_from timestamptz, p_to timestamptz, p_tz text default 'UTC')
returns jsonb language sql stable set search_path = public as $$
  with pv as (
    select visitor_id, (created_at at time zone p_tz)::date as d
    from analytics_events
    where event_type = 'pageview' and created_at >= p_from and created_at < p_to
      and (p_site is null or website_id = p_site)
  ),
  ses as (
    select * from sessions
    where started_at >= p_from and started_at < p_to and (p_site is null or website_id = p_site)
  ),
  uv as (select distinct visitor_id from pv),
  top as (
    select avg(duration_ms) / 1000.0 as avg_s from analytics_events
    where event_type = 'page_leave' and created_at >= p_from and created_at < p_to
      and (p_site is null or website_id = p_site)
  )
  select jsonb_build_object(
    'page_views',        (select count(*) from pv),
    'unique_visitors',   (select count(*) from uv),
    -- "total visitors" = visitor-days: a visitor who returns on 3 different days counts 3 times
    'total_visitors',    (select count(*) from (select distinct visitor_id, d from pv) x),
    'sessions',          (select count(*) from ses),
    'avg_session_seconds', coalesce((select avg(extract(epoch from last_activity_at - started_at)) from ses), 0),
    -- bounce = session with exactly 1 page view and no click/custom-event interaction
    'bounce_rate',       coalesce((select 100.0 * count(*) filter (where page_count <= 1 and interaction_count = 0) / nullif(count(*), 0) from ses), 0),
    'pages_per_session', coalesce((select avg(page_count) from ses), 0),
    'new_visitors',      (select count(*) from visitors v where v.id in (select visitor_id from uv)
                           and v.first_seen_at >= p_from and v.first_seen_at < p_to),
    'returning_visitors',(select count(*) from visitors v where v.id in (select visitor_id from uv)
                           and v.first_seen_at < p_from),
    'avg_time_on_page_seconds', coalesce((select avg_s from top), 0)
  );
$$;

-- Time series (zero-filled) ---------------------------------------------------------
create or replace function public.analytics_timeseries(p_site uuid, p_from timestamptz, p_to timestamptz,
                                                       p_tz text default 'UTC', p_bucket text default 'day')
returns table (bucket timestamp, visitors bigint, page_views bigint, sessions bigint, new_visitors bigint, returning_visitors bigint)
language plpgsql stable set search_path = public as $$
declare step interval;
begin
  if p_bucket not in ('hour','day') then raise exception 'invalid bucket'; end if;
  step := case p_bucket when 'hour' then interval '1 hour' else interval '1 day' end;
  return query
  with series as (
    select g as b from generate_series(
      date_trunc(p_bucket, p_from at time zone p_tz),
      date_trunc(p_bucket, (p_to - interval '1 millisecond') at time zone p_tz), step) g
  ),
  pv as (
    select date_trunc(p_bucket, e.created_at at time zone p_tz) as b, e.visitor_id
    from analytics_events e
    where e.event_type = 'pageview' and e.created_at >= p_from and e.created_at < p_to and (p_site is null or e.website_id = p_site)
  ),
  v as (
    select pv.b, count(*) as page_views, count(distinct pv.visitor_id) as visitors,
           count(distinct pv.visitor_id) filter (where vis.first_seen_at >= p_from) as new_v
    from pv join visitors vis on vis.id = pv.visitor_id group by pv.b
  ),
  s as (
    select date_trunc(p_bucket, started_at at time zone p_tz) as b, count(*) as n
    from sessions where started_at >= p_from and started_at < p_to and (p_site is null or website_id = p_site) group by 1
  )
  select series.b, coalesce(v.visitors, 0), coalesce(v.page_views, 0), coalesce(s.n, 0),
         coalesce(v.new_v, 0), coalesce(v.visitors, 0) - coalesce(v.new_v, 0)
  from series left join v on v.b = series.b left join s on s.b = series.b
  order by series.b;
end $$;

-- Breakdown by one session dimension ---------------------------------------------------
create or replace function public.analytics_breakdown(p_site uuid, p_from timestamptz, p_to timestamptz,
                                                      p_dimension text, p_limit int default 10)
returns table (label text, sessions bigint, visitors bigint)
language plpgsql stable set search_path = public as $$
declare col text;
begin
  col := case p_dimension
    when 'traffic_source' then 'traffic_source' when 'device_category' then 'device_category'
    when 'browser' then 'browser' when 'os' then 'os' when 'country' then 'country'
    when 'referrer_domain' then 'referrer_domain' when 'utm_campaign' then 'utm_campaign'
    when 'utm_source' then 'utm_source' when 'utm_medium' then 'utm_medium' when 'entry_path' then 'entry_path'
    else null end;
  if col is null then raise exception 'invalid dimension %', p_dimension; end if;
  return query execute format(
    'select coalesce(nullif(%1$I, ''''), ''Unknown'')::text, count(*)::bigint, count(distinct visitor_id)::bigint
       from sessions where started_at >= $2 and started_at < $3 and ($1 is null or website_id = $1)
       group by 1 order by 2 desc, 1 limit $4', col)
  using p_site, p_from, p_to, greatest(p_limit, 1);
end $$;

-- Top pages ---------------------------------------------------------------------
create or replace function public.analytics_top_pages(p_site uuid, p_from timestamptz, p_to timestamptz, p_limit int default 20)
returns table (page_path text, page_title text, page_views bigint, unique_visitors bigint,
               avg_time_seconds numeric, entries bigint, exits bigint)
language sql stable set search_path = public as $$
  with pv as (
    select page_path, max(page_title) as title, count(*) as views, count(distinct visitor_id) as uv
    from analytics_events where event_type = 'pageview' and created_at >= p_from and created_at < p_to
      and (p_site is null or website_id = p_site) group by page_path
  ),
  t as (
    select page_path, avg(duration_ms) / 1000.0 as secs from analytics_events
    where event_type = 'page_leave' and created_at >= p_from and created_at < p_to and (p_site is null or website_id = p_site)
    group by page_path
  ),
  en as (select entry_path as page_path, count(*) as n from sessions
         where started_at >= p_from and started_at < p_to and (p_site is null or website_id = p_site) group by 1),
  ex as (select exit_path as page_path, count(*) as n from sessions
         where started_at >= p_from and started_at < p_to and (p_site is null or website_id = p_site) group by 1)
  select pv.page_path, pv.title, pv.views, pv.uv, round(coalesce(t.secs, 0)::numeric, 1),
         coalesce(en.n, 0), coalesce(ex.n, 0)
  from pv left join t using (page_path) left join en using (page_path) left join ex using (page_path)
  order by pv.views desc limit greatest(p_limit, 1);
$$;

-- Real-time snapshot --------------------------------------------------------------------
-- "Active" = activity (page view, click, heartbeat...) within the last p_minutes minutes. Approximate by design.
create or replace function public.realtime_snapshot(p_site uuid, p_minutes int default 5)
returns jsonb language sql stable set search_path = public as $$
  with act as (
    select * from sessions
    where last_activity_at >= now() - make_interval(mins => p_minutes) and (p_site is null or website_id = p_site)
  )
  select jsonb_build_object(
    'window_minutes', p_minutes,
    'active_visitors', (select count(distinct visitor_id) from act),
    'active_sessions', (select count(*) from act),
    'devices', coalesce((select jsonb_agg(jsonb_build_object('label', coalesce(device_category,'Unknown'), 'count', n))
                         from (select device_category, count(*) n from act group by 1 order by 2 desc) d), '[]'),
    'sources', coalesce((select jsonb_agg(jsonb_build_object('label', traffic_source, 'count', n))
                         from (select traffic_source, count(*) n from act group by 1 order by 2 desc) d), '[]'),
    'active_pages', coalesce((select jsonb_agg(jsonb_build_object('label', exit_path, 'count', n))
                         from (select exit_path, count(*) n from act where exit_path is not null group by 1 order by 2 desc limit 8) d), '[]'),
    'per_minute', coalesce((select jsonb_agg(jsonb_build_object('minute', m, 'count', c) order by m)
                         from (select date_trunc('minute', created_at) m, count(*) c from analytics_events
                               where event_type = 'pageview' and created_at >= now() - interval '30 minutes'
                                 and (p_site is null or website_id = p_site) group by 1) q), '[]'),
    'recent', coalesce((select jsonb_agg(row_to_json(r)) from (
        select e.created_at, e.page_path, e.page_title, s.device_category, s.browser, s.country, s.traffic_source, s.referrer_domain,
               w.name as website_name
        from analytics_events e join sessions s on s.id = e.session_id join websites w on w.id = e.website_id
        where e.event_type = 'pageview' and (p_site is null or e.website_id = p_site)
        order by e.created_at desc limit 25) r), '[]')
  );
$$;

-- Heatmaps ----------------------------------------------------------------------------
create or replace function public.heatmap_pages(p_site uuid, p_from timestamptz, p_to timestamptz)
returns table (page_path text, clicks bigint, page_views bigint)
language sql stable set search_path = public as $$
  select c.page_path, c.n, coalesce(v.n, 0)
  from (select page_path, count(*) n from analytics_events where event_type = 'click' and created_at >= p_from and created_at < p_to
          and website_id = p_site group by 1) c
  left join (select page_path, count(*) n from analytics_events where event_type = 'pageview' and created_at >= p_from and created_at < p_to
          and website_id = p_site group by 1) v using (page_path)
  order by c.n desc limit 100;
$$;

-- Click positions aggregated into 0.5% x 0.5% cells. p_device: null | desktop | mobile | tablet
create or replace function public.heatmap_clicks(p_site uuid, p_path text, p_from timestamptz, p_to timestamptz, p_device text default null)
returns jsonb language sql stable set search_path = public as $$
  with c as (
    select e.click_x_pct x, e.click_y_pct y, e.doc_w, e.doc_h, e.element_selector, e.element_tag
    from analytics_events e join sessions s on s.id = e.session_id
    where e.website_id = p_site and e.event_type = 'click' and e.page_path = p_path
      and e.created_at >= p_from and e.created_at < p_to
      and (p_device is null or s.device_category = p_device)
  )
  select jsonb_build_object(
    'total_clicks', (select count(*) from c),
    'doc_height', (select percentile_cont(0.5) within group (order by doc_h) from c),
    'doc_width',  (select percentile_cont(0.5) within group (order by doc_w) from c),
    'points', coalesce((select jsonb_agg(jsonb_build_object('x', x, 'y', y, 'n', n)) from (
        select round(x * 2) / 2 as x, round(y * 2) / 2 as y, count(*) n from c group by 1, 2 order by 3 desc limit 4000) p), '[]'),
    'top_elements', coalesce((select jsonb_agg(jsonb_build_object('selector', sel, 'tag', tag, 'clicks', n)) from (
        select coalesce(element_selector, '(unknown)') sel, max(element_tag) tag, count(*) n from c
        group by 1 order by 3 desc limit 10) t), '[]')
  );
$$;

-- Scroll depth ---------------------------------------------------------------------------
create or replace function public.scroll_analytics(p_site uuid, p_from timestamptz, p_to timestamptz,
                                                   p_device text default null, p_path text default null)
returns table (page_path text, page_views bigint, reached_25 bigint, reached_50 bigint, reached_75 bigint, reached_100 bigint)
language sql stable set search_path = public as $$
  with pv as (
    select e.page_path, e.page_view_id from analytics_events e join sessions s on s.id = e.session_id
    where e.event_type = 'pageview' and e.created_at >= p_from and e.created_at < p_to
      and (p_site is null or e.website_id = p_site) and (p_path is null or e.page_path = p_path)
      and (p_device is null or s.device_category = p_device)
  ),
  sc as (
    select e.page_path, e.page_view_id, max(e.scroll_depth) as depth
    from analytics_events e join sessions s on s.id = e.session_id
    where e.event_type = 'scroll' and e.created_at >= p_from and e.created_at < p_to
      and (p_site is null or e.website_id = p_site) and (p_path is null or e.page_path = p_path)
      and (p_device is null or s.device_category = p_device)
    group by e.page_path, e.page_view_id
  )
  select pv.page_path, count(*)::bigint,
         count(*) filter (where sc.depth >= 25)::bigint, count(*) filter (where sc.depth >= 50)::bigint,
         count(*) filter (where sc.depth >= 75)::bigint, count(*) filter (where sc.depth >= 100)::bigint
  from pv left join sc on sc.page_path = pv.page_path and sc.page_view_id = pv.page_view_id
  group by pv.page_path order by 2 desc limit 100;
$$;

-- Custom events -------------------------------------------------------------------------
create or replace function public.events_summary(p_site uuid, p_from timestamptz, p_to timestamptz)
returns table (event_name text, event_count bigint, unique_visitors bigint, last_seen timestamptz)
language sql stable set search_path = public as $$
  select event_name, count(*), count(distinct visitor_id), max(created_at)
  from analytics_events where event_type = 'custom' and created_at >= p_from and created_at < p_to
    and (p_site is null or website_id = p_site)
  group by event_name order by 2 desc limit 200;
$$;

create or replace function public.events_trend(p_site uuid, p_name text, p_from timestamptz, p_to timestamptz,
                                               p_tz text default 'UTC', p_bucket text default 'day')
returns table (bucket timestamp, event_count bigint, unique_visitors bigint)
language plpgsql stable set search_path = public as $$
declare step interval;
begin
  if p_bucket not in ('hour','day') then raise exception 'invalid bucket'; end if;
  step := case p_bucket when 'hour' then interval '1 hour' else interval '1 day' end;
  return query
  with series as (select g as b from generate_series(date_trunc(p_bucket, p_from at time zone p_tz),
                  date_trunc(p_bucket, (p_to - interval '1 millisecond') at time zone p_tz), step) g),
  d as (select date_trunc(p_bucket, created_at at time zone p_tz) b, count(*) c, count(distinct visitor_id) u
        from analytics_events where event_type = 'custom' and event_name = p_name
          and created_at >= p_from and created_at < p_to and (p_site is null or website_id = p_site) group by 1)
  select series.b, coalesce(d.c, 0), coalesce(d.u, 0) from series left join d on d.b = series.b order by series.b;
end $$;

-- Funnels ----------------------------------------------------------------------------------
-- Method (documented in README): a visitor "reaches" step N if, inside the date range, they performed step 1,
-- then later (or at the same time, but a different event) step 2, ... then step N. Attribution is per visitor_id.
-- Steps are matched in order; each step uses the visitor's FIRST qualifying event after the previous step.
-- pageview steps match page_path (a trailing * is a wildcard); event steps match the custom event name.
create or replace function public.funnel_analytics(p_funnel uuid, p_from timestamptz, p_to timestamptz)
returns table (step_position int, label text, step_type text, match_value text, visitors bigint)
language sql stable set search_path = public as $$
  with recursive f as (select * from funnels where id = p_funnel),
  steps as (select s.* from funnel_steps s join f on f.id = s.funnel_id),
  reach as (
    select 1 as pos, first_hit.visitor_id, first_hit.t, first_hit.eid
    from steps s1 cross join lateral (
      select distinct on (e.visitor_id) e.visitor_id, e.created_at as t, e.id as eid
      from analytics_events e join f on f.website_id = e.website_id
      where e.created_at >= p_from and e.created_at < p_to
        and ((s1.step_type = 'pageview' and e.event_type = 'pageview' and e.page_path like replace(s1.match_value, '*', '%'))
          or (s1.step_type = 'event' and e.event_type = 'custom' and e.event_name = s1.match_value))
      order by e.visitor_id, e.created_at, e.id
    ) first_hit
    where s1.position = 1
    union all
    select r.pos + 1, r.visitor_id, nxt.t, nxt.eid
    from reach r
    join steps sn on sn.position = r.pos + 1
    cross join lateral (
      select e.created_at as t, e.id as eid
      from analytics_events e join f on f.website_id = e.website_id
      where e.visitor_id = r.visitor_id and e.created_at >= r.t and e.created_at < p_to and e.id <> r.eid
        and ((sn.step_type = 'pageview' and e.event_type = 'pageview' and e.page_path like replace(sn.match_value, '*', '%'))
          or (sn.step_type = 'event' and e.event_type = 'custom' and e.event_name = sn.match_value))
      order by e.created_at, e.id limit 1
    ) nxt
  ),
  ordered as (select s.*, s.position as idx from steps s),
  counts as (select pos, count(*) as c from reach group by pos)
  select o.idx::int, o.label, o.step_type, o.match_value, coalesce(c.c, 0)::bigint
  from ordered o left join counts c on c.pos = o.idx
  order by o.idx;
$$;
-- NOTE: step positions must be 1..N without gaps; the app always saves them that way.

revoke execute on function
  public.analytics_summary(uuid,timestamptz,timestamptz,text),
  public.analytics_timeseries(uuid,timestamptz,timestamptz,text,text),
  public.analytics_breakdown(uuid,timestamptz,timestamptz,text,int),
  public.analytics_top_pages(uuid,timestamptz,timestamptz,int),
  public.realtime_snapshot(uuid,int),
  public.heatmap_pages(uuid,timestamptz,timestamptz),
  public.heatmap_clicks(uuid,text,timestamptz,timestamptz,text),
  public.scroll_analytics(uuid,timestamptz,timestamptz,text,text),
  public.events_summary(uuid,timestamptz,timestamptz),
  public.events_trend(uuid,text,timestamptz,timestamptz,text,text),
  public.funnel_analytics(uuid,timestamptz,timestamptz)
from public, anon;

grant execute on function
  public.analytics_summary(uuid,timestamptz,timestamptz,text),
  public.analytics_timeseries(uuid,timestamptz,timestamptz,text,text),
  public.analytics_breakdown(uuid,timestamptz,timestamptz,text,int),
  public.analytics_top_pages(uuid,timestamptz,timestamptz,int),
  public.realtime_snapshot(uuid,int),
  public.heatmap_pages(uuid,timestamptz,timestamptz),
  public.heatmap_clicks(uuid,text,timestamptz,timestamptz,text),
  public.scroll_analytics(uuid,timestamptz,timestamptz,text,text),
  public.events_summary(uuid,timestamptz,timestamptz),
  public.events_trend(uuid,text,timestamptz,timestamptz,text,text),
  public.funnel_analytics(uuid,timestamptz,timestamptz)
to authenticated;
