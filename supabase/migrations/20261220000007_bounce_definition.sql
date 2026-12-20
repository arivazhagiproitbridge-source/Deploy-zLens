-- Bounce rate follows the assessment definition exactly:  single-page sessions / total sessions x 100.
-- (0004 additionally required "no click or custom event"; that extra condition is removed here.)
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
    -- bounce = a session with a single page view (single-page sessions / all sessions x 100)
    'bounce_rate',       coalesce((select 100.0 * count(*) filter (where page_count <= 1) / nullif(count(*), 0) from ses), 0),
    'pages_per_session', coalesce((select avg(page_count) from ses), 0),
    'new_visitors',      (select count(*) from visitors v where v.id in (select visitor_id from uv)
                           and v.first_seen_at >= p_from and v.first_seen_at < p_to),
    'returning_visitors',(select count(*) from visitors v where v.id in (select visitor_id from uv)
                           and v.first_seen_at < p_from),
    'avg_time_on_page_seconds', coalesce((select avg_s from top), 0)
  );
$$;

revoke execute on function public.analytics_summary(uuid, timestamptz, timestamptz, text) from public, anon;
grant execute on function public.analytics_summary(uuid, timestamptz, timestamptz, text) to authenticated;
