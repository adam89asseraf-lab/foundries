-- Found rizz clicks → popularity. Run once in Supabase → SQL Editor → New query → Run (safe to run again).
-- Counts two kinds of click, per font or foundry, per day:
--   look  = a font opened full screen in the viewer
--   visit = a click out to the font's or foundry's own site (card, "Open site ↗", "On Adobe Fonts ↗")
--   compare = a font added to the compare list
-- Nothing about the visitor is stored: no id, no address, only a counter per item, kind and day. The page counts
-- each item and kind at most once per browser per day (localStorage), and skips counting when the browser asks
-- not to be tracked (Do Not Track / Global Privacy Control).
-- The nightly crawl reads click_counts (last 90 days) into data.json (crawler/pop-scores.mjs); the site's
-- "Most popular" order caps what clicks can add, and this view counts at most 25 of a kind per item per day, so a
-- script that inflates a counter can only move a font a little.
-- Until this file is run the page's click calls get a 404 and it stops sending them for the visit.

create table if not exists public.click_days (
  item text not null check (char_length(item) between 1 and 120),
  kind text not null,
  day  date not null default current_date,
  n    int  not null default 0,
  primary key (item, kind, day)
);
-- the kinds allowed (re-set on every run, so adding a kind only needs this file run again)
alter table public.click_days drop constraint if exists click_days_kind_check;
alter table public.click_days add constraint click_days_kind_check check (kind in ('look', 'visit', 'compare'));
alter table public.click_days enable row level security;   -- no policies = no direct access for visitors
revoke all on public.click_days from anon, authenticated;

create or replace view public.click_counts as
  select item,
         coalesce(sum(least(n, 25)) filter (where kind = 'look'), 0)::int  as looks,
         coalesce(sum(least(n, 25)) filter (where kind = 'visit'), 0)::int as visits,
         coalesce(sum(least(n, 25)) filter (where kind = 'compare'), 0)::int as compares
  from public.click_days
  where day > current_date - 90
  group by item;
grant select on public.click_counts to anon, authenticated;

create or replace function public.click(p_item text, p_kind text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if p_item is null or char_length(p_item) not between 1 and 120 or p_kind not in ('look', 'visit', 'compare') then return; end if;
  insert into public.click_days (item, kind, day, n) values (p_item, p_kind, current_date, 1)
    on conflict (item, kind, day) do update set n = click_days.n + 1;
  -- keep the table small: about once in 500 calls, drop days older than the 90-day window
  if random() < 0.002 then delete from public.click_days where day < current_date - 100; end if;
end $$;

revoke all on function public.click(text, text) from public;
grant execute on function public.click(text, text) to anon, authenticated;
