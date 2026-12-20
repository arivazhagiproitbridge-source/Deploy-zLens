-- Row Level Security. Rule of thumb: a signed-in user can only see rows that belong to a website they own.
-- Anonymous visitors (the tracker) have NO table access at all: events enter only through
-- the collect-event Edge Function, which calls ingest_events() with the service role.

create or replace function public.owns_website(p_website_id uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.websites w where w.id = p_website_id and w.owner_id = auth.uid());
$$;
revoke all on function public.owns_website(uuid) from public, anon;
grant execute on function public.owns_website(uuid) to authenticated;

alter table public.profiles                 enable row level security;
alter table public.websites                 enable row level security;
alter table public.visitors                 enable row level security;
alter table public.sessions                 enable row level security;
alter table public.analytics_events         enable row level security;
alter table public.custom_event_definitions enable row level security;
alter table public.funnels                  enable row level security;
alter table public.funnel_steps             enable row level security;
alter table public.replay_sessions          enable row level security;
alter table public.replay_chunks            enable row level security;
alter table public.ai_insights              enable row level security;

-- profiles
create policy profiles_select on public.profiles for select to authenticated using (id = auth.uid());
create policy profiles_update on public.profiles for update to authenticated using (id = auth.uid()) with check (id = auth.uid());

-- websites: full CRUD for the owner
create policy websites_select on public.websites for select to authenticated using (owner_id = auth.uid());
create policy websites_insert on public.websites for insert to authenticated with check (owner_id = auth.uid());
create policy websites_update on public.websites for update to authenticated using (owner_id = auth.uid()) with check (owner_id = auth.uid());
create policy websites_delete on public.websites for delete to authenticated using (owner_id = auth.uid());

-- collected data: read-only for the owner (writes happen only through ingest_events with the service role)
create policy visitors_select  on public.visitors         for select to authenticated using (public.owns_website(website_id));
create policy sessions_select  on public.sessions         for select to authenticated using (public.owns_website(website_id));
create policy events_select    on public.analytics_events for select to authenticated using (public.owns_website(website_id));
create policy replay_s_select  on public.replay_sessions  for select to authenticated using (public.owns_website(website_id));
create policy replay_c_select  on public.replay_chunks    for select to authenticated using (
  exists (select 1 from public.replay_sessions r where r.session_id = replay_chunks.session_id and public.owns_website(r.website_id)));

-- configuration the owner manages
create policy ced_all on public.custom_event_definitions for all to authenticated
  using (public.owns_website(website_id)) with check (public.owns_website(website_id));
create policy funnels_all on public.funnels for all to authenticated
  using (public.owns_website(website_id)) with check (public.owns_website(website_id));
create policy funnel_steps_all on public.funnel_steps for all to authenticated
  using (exists (select 1 from public.funnels f where f.id = funnel_id and public.owns_website(f.website_id)))
  with check (exists (select 1 from public.funnels f where f.id = funnel_id and public.owns_website(f.website_id)));

-- AI insight history
create policy ai_select on public.ai_insights for select to authenticated using (owner_id = auth.uid());
create policy ai_insert on public.ai_insights for insert to authenticated
  with check (owner_id = auth.uid() and (website_id is null or public.owns_website(website_id)));
create policy ai_delete on public.ai_insights for delete to authenticated using (owner_id = auth.uid());

-- Table privileges: nothing for anon; authenticated only what the policies need.
revoke all on all tables in schema public from anon;
revoke insert, update, delete on public.visitors, public.sessions, public.analytics_events,
                                 public.replay_sessions, public.replay_chunks from authenticated;

-- Signup trigger: create a profile row for each new auth user.
create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into public.profiles (id, email, full_name)
  values (new.id, new.email, coalesce(new.raw_user_meta_data ->> 'full_name', ''))
  on conflict (id) do nothing;
  return new;
end $$;
create trigger on_auth_user_created after insert on auth.users
  for each row execute function public.handle_new_user();

-- Protect immutable website columns and validate the timezone.
create or replace function public.websites_guard()
returns trigger language plpgsql set search_path = public as $$
begin
  if tg_op = 'UPDATE' then
    if new.public_key is distinct from old.public_key then raise exception 'public_key cannot be changed'; end if;
    if new.owner_id   is distinct from old.owner_id   then raise exception 'owner_id cannot be changed';   end if;
  end if;
  perform now() at time zone new.timezone;  -- raises for an invalid timezone name
  new.allowed_domain := lower(new.allowed_domain);
  new.updated_at := now();
  return new;
end $$;
create trigger websites_guard before insert or update on public.websites
  for each row execute function public.websites_guard();
