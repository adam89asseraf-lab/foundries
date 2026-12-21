-- Found rizz admin: highlighted (featured) foundries, picked on admin.html → Foundries.
-- Run supabase/admin.sql first (it makes public.admins and is_admin()), then run this once in
-- Supabase → SQL Editor → New query → Run.
--
-- Everyone can READ the list (the public site pins these first on the Foundries tab). Only admins can WRITE.

create table if not exists public.foundry_highlights (
  foundry_id text primary key check (char_length(foundry_id) between 1 and 120),
  position   integer not null default 0,
  updated_at timestamptz not null default now(),
  updated_by uuid default auth.uid()
);
alter table public.foundry_highlights enable row level security;

drop policy if exists "anyone reads highlights" on public.foundry_highlights;
create policy "anyone reads highlights" on public.foundry_highlights for select to anon, authenticated using (true);
drop policy if exists "admins add highlights" on public.foundry_highlights;
create policy "admins add highlights" on public.foundry_highlights for insert to authenticated with check (public.is_admin());
drop policy if exists "admins change highlights" on public.foundry_highlights;
create policy "admins change highlights" on public.foundry_highlights for update to authenticated using (public.is_admin()) with check (public.is_admin());
drop policy if exists "admins remove highlights" on public.foundry_highlights;
create policy "admins remove highlights" on public.foundry_highlights for delete to authenticated using (public.is_admin());

revoke all on public.foundry_highlights from anon, authenticated;
grant select on public.foundry_highlights to anon, authenticated;
grant insert, update, delete on public.foundry_highlights to authenticated;

-- keep updated_at / updated_by honest on every change
create or replace function public.touch_foundry_highlight() returns trigger language plpgsql as $$
begin new.updated_at := now(); new.updated_by := auth.uid(); return new; end;
$$;
drop trigger if exists touch_foundry_highlight on public.foundry_highlights;
create trigger touch_foundry_highlight before insert or update on public.foundry_highlights
  for each row execute function public.touch_foundry_highlight();

-- refresh the API so it sees the new table straight away
notify pgrst, 'reload schema';
