-- Run after the shim + migrations on a scratch database (see README "Testing"). Raises on the first failure.
\set ON_ERROR_STOP on
create or replace function pg_temp.assert(cond boolean, msg text) returns void language plpgsql as
$$ begin if not coalesce(cond,false) then raise exception 'ASSERT FAILED: %', msg; end if; end $$;

insert into auth.users (id, email) values ('aaaaaaaa-0000-0000-0000-000000000001','alice@test.dev'),('bbbbbbbb-0000-0000-0000-000000000002','bob@test.dev');
select pg_temp.assert((select count(*) from profiles) = 2, 'profile trigger');

-- Alice registers a site (as the authenticated role)
set role authenticated; set request.jwt.claim.sub = 'aaaaaaaa-0000-0000-0000-000000000001';
insert into websites (name,url,allowed_domain,timezone) values ('Demo','http://localhost:5500','localhost:5500','Asia/Kolkata');
select pg_temp.assert((select count(*) from websites)=1, 'alice sees her site');
select pg_temp.assert((select public_key from websites) ~ '^zl_[0-9a-f]{32}$', 'public key format');
reset role;
select set_config('app.key', (select public_key from websites limit 1), false);
select set_config('app.site', (select id::text from websites limit 1), false);

-- Ingest as service_role
set role service_role;
-- visitor A: home -> courses (click + custom + scroll), leaves
select ingest_events(current_setting('app.key'), 'localhost:5500',
 jsonb_build_object('vid','visitor-A-0001','sid','sess-A-0001','device','desktop','browser','Chrome','os','Windows','source','organic_search','ref_domain','google.com','sw',1920,'sh',1080,'sent_at', (extract(epoch from now())*1000)::bigint),
 jsonb_build_array(
  jsonb_build_object('id','a1','type','pageview','ts',(extract(epoch from now()-interval '10 min')*1000)::bigint,'pv','p1','path','/','url','http://localhost:5500/','title','Home'),
  jsonb_build_object('id','a2','type','scroll','ts',(extract(epoch from now()-interval '9 min')*1000)::bigint,'pv','p1','path','/','depth',25),
  jsonb_build_object('id','a3','type','scroll','ts',(extract(epoch from now()-interval '9 min')*1000)::bigint,'pv','p1','path','/','depth',50),
  jsonb_build_object('id','a4','type','click','ts',(extract(epoch from now()-interval '9 min')*1000)::bigint,'pv','p1','path','/','x',50.2,'y',10.1,'dw',1200,'dh',3000,'tag','button','sel','#register'),
  jsonb_build_object('id','a5','type','page_leave','ts',(extract(epoch from now()-interval '8 min')*1000)::bigint,'pv','p1','path','/','dur',60000),
  jsonb_build_object('id','a6','type','pageview','ts',(extract(epoch from now()-interval '8 min')*1000)::bigint,'pv','p2','path','/courses','title','Courses'),
  jsonb_build_object('id','a7','type','custom','name','signup_click','ts',(extract(epoch from now()-interval '7 min')*1000)::bigint,'path','/courses'),
  jsonb_build_object('id','a8','type','custom','name','registered','ts',(extract(epoch from now()-interval '6 min')*1000)::bigint,'path','/courses','props','{"plan":"free"}'::jsonb),
  jsonb_build_object('id','bad','type','scroll','ts','xx')
 ), 'IN');
-- duplicate retry of same batch must not double count
select ingest_events(current_setting('app.key'), 'localhost:5500', jsonb_build_object('vid','visitor-A-0001','sid','sess-A-0001','device','desktop'),
 jsonb_build_array(jsonb_build_object('id','a1','type','pageview','ts',(extract(epoch from now())*1000)::bigint,'path','/')), 'IN');
-- visitor B: bounce (single pageview, no interaction), mobile, direct
select ingest_events(current_setting('app.key'), 'localhost:5500', jsonb_build_object('vid','visitor-B-0002','sid','sess-B-0002','device','mobile','browser','Safari','os','iOS','source','direct'),
 jsonb_build_array(jsonb_build_object('id','b1','type','pageview','ts',(extract(epoch from now()-interval '2 min')*1000)::bigint,'pv','p9','path','/','title','Home')), 'US');
-- wrong domain / bad key / heartbeat
select pg_temp.assert((ingest_events(current_setting('app.key'), 'evil.com', '{}', '[{"id":"x"}]', null)->>'error')='domain_not_allowed','domain check');
select pg_temp.assert((ingest_events('zl_nope', 'localhost:5500', '{}', '[{"id":"x"}]', null)->>'error')='invalid_key','key check');
reset role;

select pg_temp.assert((select count(*) from analytics_events where event_id='a1')=1, 'dedupe by event id');
select pg_temp.assert((select page_count from sessions where session_key='sess-A-0001')=2, 'session page_count');
select pg_temp.assert((select interaction_count from sessions where session_key='sess-A-0001')=3, 'interaction_count (click+2 custom)');
select pg_temp.assert((select count(*) from analytics_events)=9, 'bad event skipped; total events = '||(select count(*) from analytics_events));

-- Dashboard RPCs as Alice
set role authenticated; set request.jwt.claim.sub = 'aaaaaaaa-0000-0000-0000-000000000001';
create temp table r as select analytics_summary(null, now()-interval '1 day', now()+interval '1 hour', 'Asia/Kolkata') j;
select pg_temp.assert((select (j->>'page_views')::int from r)=3, 'page views = 3');
select pg_temp.assert((select (j->>'unique_visitors')::int from r)=2, 'unique visitors = 2');
select pg_temp.assert((select (j->>'sessions')::int from r)=2, 'sessions = 2');
select pg_temp.assert((select (j->>'bounce_rate')::numeric from r)=50, 'bounce rate 50%');
select pg_temp.assert((select (j->>'pages_per_session')::numeric from r)=1.5, 'pages/session 1.5');
select pg_temp.assert((select (j->>'new_visitors')::int from r)=2, 'both new');
select pg_temp.assert((select (j->>'avg_time_on_page_seconds')::numeric from r)=60, 'time on page 60s');
select pg_temp.assert((select sum(page_views) from analytics_timeseries(null, now()-interval '2 days', now()+interval '1 hour','Asia/Kolkata','day'))=3, 'timeseries sums');
select pg_temp.assert((select count(*) from analytics_timeseries(null, now()-interval '2 days', now()+interval '1 hour','UTC','hour'))>=48, 'hourly zero-fill');
select pg_temp.assert((select sessions from analytics_breakdown(null, now()-interval '1 day', now()+interval '1 hour','traffic_source') where label='organic_search')=1, 'breakdown source');
select pg_temp.assert((select page_views from analytics_top_pages(null, now()-interval '1 day', now()+interval '1 hour') where page_path='/')=2, 'top page /');
select pg_temp.assert((select clicks from heatmap_pages(current_setting('app.site')::uuid, now()-interval '1 day', now()+interval '1 hour') where page_path='/')=1, 'heatmap pages');
select pg_temp.assert((heatmap_clicks(current_setting('app.site')::uuid,'/', now()-interval '1 day', now()+interval '1 hour', 'desktop')->>'total_clicks')::int=1, 'heatmap desktop');
select pg_temp.assert((heatmap_clicks(current_setting('app.site')::uuid,'/', now()-interval '1 day', now()+interval '1 hour', 'mobile')->>'total_clicks')::int=0, 'heatmap mobile filter');
select pg_temp.assert((select reached_25 from scroll_analytics(null, now()-interval '1 day', now()+interval '1 hour') where page_path='/')=1, 'scroll 25');
select pg_temp.assert((select reached_75 from scroll_analytics(null, now()-interval '1 day', now()+interval '1 hour') where page_path='/')=0, 'scroll 75');
select pg_temp.assert((select unique_visitors from events_summary(null, now()-interval '1 day', now()+interval '1 hour') where event_name='registered')=1, 'events summary');

-- Funnel: / -> signup_click -> registered   (A completes, B stops at step 1)
insert into funnels (id, website_id, name) values ('f0000000-0000-0000-0000-000000000001', current_setting('app.site')::uuid, 'Signup');
insert into funnel_steps (funnel_id, position, label, step_type, match_value) values
 ('f0000000-0000-0000-0000-000000000001',1,'Landing','pageview','/'),
 ('f0000000-0000-0000-0000-000000000001',2,'Signup click','event','signup_click'),
 ('f0000000-0000-0000-0000-000000000001',3,'Registered','event','registered');
create temp table fr as select * from funnel_analytics('f0000000-0000-0000-0000-000000000001', now()-interval '1 day', now()+interval '1 hour');
select pg_temp.assert((select array_agg(visitors order by step_position) from fr)=array[2,1,1]::bigint[], 'funnel counts 2,1,1 got '||(select array_agg(visitors order by step_position)::text from fr));

-- RLS isolation: Bob sees nothing of Alice's
reset role; set role authenticated; set request.jwt.claim.sub = 'bbbbbbbb-0000-0000-0000-000000000002';
select pg_temp.assert((select count(*) from websites)=0, 'bob: no websites');
select pg_temp.assert((select count(*) from analytics_events)=0, 'bob: no events');
select pg_temp.assert((select (analytics_summary(null, now()-interval '1 day', now()+interval '1 hour')->>'page_views')::int)=0, 'bob: empty summary');
select pg_temp.assert((select count(*) from funnel_analytics('f0000000-0000-0000-0000-000000000001', now()-interval '1 day', now()+interval '1 hour') where visitors>0)=0, 'bob: funnel empty');
do $$ begin
  begin insert into websites (owner_id,name,url,allowed_domain) values ('aaaaaaaa-0000-0000-0000-000000000001','x','http://x.com','x.com'); raise exception 'should have failed';
  exception when insufficient_privilege or check_violation then null; when others then if sqlerrm like 'should%' then raise; end if; end; end $$;
do $$ begin begin update websites set public_key='hack' where true; exception when others then null; end; end $$;
-- a logged-in user cannot call the ingestion functions directly (service role only)
reset role; set role authenticated; set request.jwt.claim.sub = 'bbbbbbbb-0000-0000-0000-000000000002';
do $$ begin begin perform ingest_events('k','h','{}','[]',null); raise exception 'authenticated ingest allowed!'; exception when insufficient_privilege then null; end; end $$;
do $$ begin begin insert into analytics_events (event_id,website_id,visitor_id,session_id,event_type,created_at) values ('x',gen_random_uuid(),gen_random_uuid(),gen_random_uuid(),'pageview',now()); raise exception 'authenticated insert allowed!'; exception when insufficient_privilege then null; end; end $$;
-- anonymous cannot read or call ingest
reset role; set role anon;
do $$ begin begin perform count(*) from analytics_events; raise exception 'anon read allowed!'; exception when insufficient_privilege then null; end; end $$;
do $$ begin begin perform ingest_events('k','h','{}','[]',null); raise exception 'anon ingest allowed!'; exception when insufficient_privilege then null; end; end $$;
do $$ begin begin perform analytics_summary(null, now()-interval '1 day', now()); raise exception 'anon analytics allowed!'; exception when insufficient_privilege then null; end; end $$;
do $$ begin begin perform ingest_events('k','h','{}','[]',null); exception when insufficient_privilege then null; end; end $$;
reset role;

-- Scope: replay + realtime were removed by migration 0006
select pg_temp.assert(to_regclass('public.replay_sessions') is null and to_regclass('public.replay_chunks') is null, 'replay tables removed');
select pg_temp.assert(to_regprocedure('public.realtime_snapshot(uuid,int)') is null and to_regprocedure('public.ingest_replay(text,text,text,bigint,jsonb)') is null, 'replay/realtime functions removed');
select pg_temp.assert(not exists (select 1 from information_schema.columns where table_name='websites' and column_name like 'replay%'), 'replay columns removed');
set role service_role;
select pg_temp.assert((tracker_config(current_setting('app.key'),'localhost:5500')->>'ok')='true' and not (tracker_config(current_setting('app.key'),'localhost:5500') ? 'replay'), 'tracker_config has no replay flag');
reset role;

-- Bounce = single-page session, even if the visitor clicked something (assessment definition)
set role service_role;
select ingest_events(current_setting('app.key'), 'localhost:5500', jsonb_build_object('vid','visitor-C-0003','sid','sess-C-0003','device','desktop','browser','Firefox','os','Linux','source','direct'),
 jsonb_build_array(jsonb_build_object('id','c1','type','pageview','ts',(extract(epoch from now()-interval '1 min')*1000)::bigint,'pv','p5','path','/','title','Home'),
                   jsonb_build_object('id','c2','type','click','ts',(extract(epoch from now()-interval '1 min')*1000)::bigint,'pv','p5','path','/','x',10,'y',10,'dw',1000,'dh',2000,'tag','a','sel','a.nav')), 'DE');
reset role;
set role authenticated; set request.jwt.claim.sub = 'aaaaaaaa-0000-0000-0000-000000000001';
select pg_temp.assert((select (analytics_summary(null, now()-interval '1 day', now()+interval '1 hour', 'UTC')->>'sessions')::int)=3, 'three sessions now');
select pg_temp.assert((select round((analytics_summary(null, now()-interval '1 day', now()+interval '1 hour', 'UTC')->>'bounce_rate')::numeric, 2))=66.67, 'bounce = single-page sessions / sessions (66.67%), clicks do not rescue a bounce');
reset role;

-- Deleting the website cascades to all collected data
delete from websites;
select pg_temp.assert((select count(*) from analytics_events)=0 and (select count(*) from sessions)=0, 'cascade delete');
\echo ALL SQL TESTS PASSED
