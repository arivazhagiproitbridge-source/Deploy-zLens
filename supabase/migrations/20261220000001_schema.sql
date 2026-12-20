-- zLens schema. Run order: this file first, then RLS, ingestion, analytics functions.
-- Design note: all analytics tables carry website_id, so ownership is checked in ONE place
-- (websites.owner_id) and every other table inherits it through the website.

create extension if not exists pgcrypto with schema extensions;

-- 1. profiles -----------------------------------------------------------------
create table public.profiles (
  id          uuid primary key references auth.users(id) on delete cascade,
  email       text,
  full_name   text,
  created_at  timestamptz not null default now()
);

-- 2. websites -----------------------------------------------------------------
create table public.websites (
  id                    uuid primary key default gen_random_uuid(),
  owner_id              uuid not null default auth.uid() references auth.users(id) on delete cascade,
  name                  text not null check (char_length(name) between 1 and 100),
  url                   text not null check (url ~* '^https?://'),
  description           text check (char_length(description) <= 500),
  timezone              text not null default 'UTC',
  -- hostname (optionally :port) that is allowed to send events, e.g. example.com or localhost:5500
  allowed_domain        text not null check (allowed_domain ~ '^[a-z0-9.-]+(:[0-9]{1,5})?$'),
  -- PUBLIC key embedded in the tracking snippet. It only identifies the site; it is not a secret.
  public_key            text not null unique default ('zl_' || encode(extensions.gen_random_bytes(16), 'hex')),
  tracking_enabled      boolean not null default true,
  replay_enabled        boolean not null default false,
  replay_retention_days integer not null default 7 check (replay_retention_days between 1 and 30),
  last_event_at         timestamptz,
  created_at            timestamptz not null default now(),
  updated_at            timestamptz not null default now()
);
create index websites_owner_idx on public.websites (owner_id);

-- 3. visitors -----------------------------------------------------------------
create table public.visitors (
  id              uuid primary key default gen_random_uuid(),
  website_id      uuid not null references public.websites(id) on delete cascade,
  visitor_key     text not null check (char_length(visitor_key) between 8 and 64), -- random id stored in the browser
  first_seen_at   timestamptz not null default now(),
  last_seen_at    timestamptz not null default now(),
  session_count   integer not null default 0,
  country         text,
  device_category text,
  browser         text,
  os              text,
  unique (website_id, visitor_key)
);
create index visitors_site_first_seen_idx on public.visitors (website_id, first_seen_at desc);
create index visitors_site_last_seen_idx  on public.visitors (website_id, last_seen_at desc);

-- 4. sessions -----------------------------------------------------------------
create table public.sessions (
  id                uuid primary key default gen_random_uuid(),
  website_id        uuid not null references public.websites(id) on delete cascade,
  visitor_id        uuid not null references public.visitors(id) on delete cascade,
  session_key       text not null check (char_length(session_key) between 8 and 64),
  started_at        timestamptz not null,
  last_activity_at  timestamptz not null,   -- "session end" = last activity
  page_count        integer not null default 0,
  event_count       integer not null default 0,
  interaction_count integer not null default 0, -- clicks + custom events; used for bounce rate
  entry_path        text,
  exit_path         text,
  referrer          text,
  referrer_domain   text,
  utm_source        text,
  utm_medium        text,
  utm_campaign      text,
  traffic_source    text not null default 'direct'
                    check (traffic_source in ('direct','organic_search','social','referral','paid','email')),
  device_category   text,
  browser           text,
  os                text,
  country           text,
  screen_w          integer,
  screen_h          integer,
  unique (website_id, session_key)
);
create index sessions_site_started_idx on public.sessions (website_id, started_at desc);
create index sessions_site_activity_idx on public.sessions (website_id, last_activity_at desc);
create index sessions_visitor_idx on public.sessions (visitor_id);

-- 5. analytics_events ----------------------------------------------------------
create table public.analytics_events (
  id            bigint generated always as identity primary key,
  event_id      text not null,                       -- client-generated id, used for de-duplication
  website_id    uuid not null references public.websites(id) on delete cascade,
  visitor_id    uuid not null references public.visitors(id) on delete cascade,
  session_id    uuid not null references public.sessions(id) on delete cascade,
  event_type    text not null check (event_type in ('pageview','page_leave','click','scroll','custom')),
  event_name    text,                                -- custom events only
  page_view_id  text,                                -- links scroll/click/leave events to their page view
  page_url      text,
  page_path     text,
  page_title    text,
  referrer      text,
  duration_ms   integer,                             -- page_leave: active time on page
  scroll_depth  smallint,                            -- scroll: 25 | 50 | 75 | 100
  click_x_pct   real,                                -- click: % of document width
  click_y_pct   real,                                -- click: % of document height
  doc_w         integer,
  doc_h         integer,
  viewport_w    integer,
  viewport_h    integer,
  element_tag   text,
  element_selector text,
  props         jsonb,                               -- custom event properties (genuinely free-form)
  created_at    timestamptz not null,                -- when it happened (client time, skew-corrected)
  received_at   timestamptz not null default now(),
  unique (website_id, event_id)
);
create index events_site_created_idx   on public.analytics_events (website_id, created_at desc);
create index events_site_type_created_idx on public.analytics_events (website_id, event_type, created_at desc);
create index events_session_idx        on public.analytics_events (session_id);
create index events_visitor_idx        on public.analytics_events (visitor_id);
create index events_site_name_idx      on public.analytics_events (website_id, event_name, created_at desc) where event_type = 'custom';
create index events_site_path_idx      on public.analytics_events (website_id, page_path, created_at desc);

-- 6. custom_event_definitions -------------------------------------------------
create table public.custom_event_definitions (
  id          uuid primary key default gen_random_uuid(),
  website_id  uuid not null references public.websites(id) on delete cascade,
  name        text not null check (name ~ '^[a-zA-Z0-9_.:-]{1,64}$'),
  description text,
  -- optional no-code rule: fire this event when a CSS selector is clicked (see tracker.js)
  click_selector text check (char_length(click_selector) <= 200),
  created_at  timestamptz not null default now(),
  unique (website_id, name)
);

-- 7/8. funnels + steps --------------------------------------------------------
create table public.funnels (
  id          uuid primary key default gen_random_uuid(),
  website_id  uuid not null references public.websites(id) on delete cascade,
  name        text not null check (char_length(name) between 1 and 100),
  created_at  timestamptz not null default now()
);
create index funnels_site_idx on public.funnels (website_id);

create table public.funnel_steps (
  id          uuid primary key default gen_random_uuid(),
  funnel_id   uuid not null references public.funnels(id) on delete cascade,
  position    integer not null check (position >= 1),
  label       text not null check (char_length(label) between 1 and 100),
  step_type   text not null check (step_type in ('pageview','event')),
  match_value text not null check (char_length(match_value) between 1 and 200), -- path (supports trailing *) or event name
  unique (funnel_id, position)
);

-- 9. session replay -----------------------------------------------------------
create table public.replay_sessions (
  session_id    uuid primary key references public.sessions(id) on delete cascade,
  website_id    uuid not null references public.websites(id) on delete cascade,
  started_at    timestamptz not null,
  ended_at      timestamptz not null,
  chunk_count   integer not null default 0,
  event_count   integer not null default 0,
  bytes         integer not null default 0
);
create index replay_sessions_site_started_idx on public.replay_sessions (website_id, started_at desc);

-- Replay payloads are kept apart from ordinary analytics events (they are large).
create table public.replay_chunks (
  id          bigint generated always as identity primary key,
  session_id  uuid not null references public.replay_sessions(session_id) on delete cascade,
  seq         bigint not null,
  events      jsonb not null,                       -- array of rrweb events
  bytes       integer not null,
  created_at  timestamptz not null default now(),
  unique (session_id, seq)
);

-- 10. AI insights history -----------------------------------------------------
create table public.ai_insights (
  id          uuid primary key default gen_random_uuid(),
  website_id  uuid references public.websites(id) on delete cascade, -- null = all websites
  owner_id    uuid not null default auth.uid() references auth.users(id) on delete cascade,
  range_from  timestamptz not null,
  range_to    timestamptz not null,
  source      text not null check (source in ('ai','rules')),
  provider    text,
  input_hash  text not null,                        -- hash of the analytics summary, used as cache key
  content     jsonb not null,
  created_at  timestamptz not null default now()
);
create index ai_insights_lookup_idx on public.ai_insights (owner_id, website_id, input_hash, created_at desc);
