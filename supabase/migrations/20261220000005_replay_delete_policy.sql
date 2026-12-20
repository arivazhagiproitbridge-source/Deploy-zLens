-- Owners may delete their own recordings (e.g. on a visitor's request). Chunks are removed by ON DELETE CASCADE.
grant delete on public.replay_sessions to authenticated;
create policy replay_s_delete on public.replay_sessions for delete to authenticated using (public.owns_website(website_id));
