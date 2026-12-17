-- Found rizz head-to-head games: Last Font Standing, Blind Taste Test and Pair or Dare (site/games.js).
-- Run once in Supabase → SQL Editor → New query → Run. Safe to run again.
--
-- How a vote works:
--   1. When a round appears, the page calls start_round(). The server notes the time and the fonts shown.
--   2. The answer goes to submit_round().
--      Blind Taste Test and Last Font Standing become a pairwise win (A beats B) that moves each font's Elo.
--      (Last Font Standing sends its rounds as [the font that's standing, the challenger].)
--      Pair or Dare only records which body font paired best with the headline (font_pairings); it doesn't touch Elo.
-- Anti-gaming, all checked on the server:
--   - answers sent less than 600 ms after a round started are ignored;
--   - a round can be answered once, and only with the fonts it showed;
--   - at most 40 rounds a minute per browser and 120 per network address (stored hashed);
--   - the same pair judged again by the same browser within 24 hours counts a quarter;
--   - after 10 wins for one font from one browser in 24 hours, that browser's further wins for it count a quarter.
-- Visitors can only call the functions and read the public views; the tables are locked.

-- ---------- tables ----------
create table if not exists public.font_ratings (
  font_id        text primary key check (char_length(font_id) between 1 and 200),
  elo_rating     real not null default 1500,
  matches_played int  not null default 0,
  wins           int  not null default 0,
  updated_at     timestamptz not null default now()
);

create table if not exists public.game_rounds (
  id          uuid primary key default gen_random_uuid(),
  session_id  uuid not null,
  ip_hash     text,
  game_type   text not null,
  fonts       text[] not null,
  shown_at    timestamptz not null default clock_timestamp(),
  done_at     timestamptz,
  outcome     text                              -- 'counted', 'too_fast' or 'expired'
);
alter table public.game_rounds drop constraint if exists game_rounds_game_type_check;
alter table public.game_rounds add constraint game_rounds_game_type_check check (game_type in ('blind', 'pair', 'stand'));
create index if not exists game_rounds_session_idx on public.game_rounds (session_id, shown_at desc);
create index if not exists game_rounds_ip_idx      on public.game_rounds (ip_hash, shown_at desc);

-- every head-to-head result
create table if not exists public.font_votes (
  id              bigint generated always as identity primary key,
  round_id        uuid references public.game_rounds(id) on delete set null,
  game_type       text not null,
  winner_font_id  text not null,
  loser_font_id   text not null,
  pair_key        text not null,                -- the two ids sorted, joined with '|'
  session_id      uuid not null,
  weight          real not null,
  winner_delta    real not null,
  loser_delta     real not null,
  created_at      timestamptz not null default now()
);
create index if not exists font_votes_pair_idx    on public.font_votes (pair_key);
create index if not exists font_votes_session_idx on public.font_votes (session_id, pair_key, created_at desc);

-- Pair or Dare: per headline font and body font, how often the pair was offered and how often it won
create table if not exists public.font_pairings (
  headline_font_id text not null,
  body_font_id     text not null,
  shown            int  not null default 0,
  votes            int  not null default 0,
  primary key (headline_font_id, body_font_id)
);

alter table public.font_ratings   enable row level security;   -- no policies = no direct access for visitors
alter table public.game_rounds    enable row level security;
alter table public.font_votes     enable row level security;
alter table public.font_pairings  enable row level security;
revoke all on public.font_ratings, public.game_rounds, public.font_votes, public.font_pairings from anon, authenticated;

-- ---------- helpers ----------
-- K: 32 for a font's first 30 matches, then 16
create or replace function public._elo_k(n int) returns real language sql immutable as $$
  select case when n < 30 then 32 else 16 end::real
$$;

-- the visitor's network address, hashed (never stored in the clear)
create or replace function public._ip_hash() returns text language plpgsql stable as $$
declare h text;
begin
  begin h := current_setting('request.headers', true)::json->>'x-forwarded-for';
  exception when others then h := null; end;
  if h is null or h = '' then return null; end if;
  return md5(trim(split_part(h, ',', 1)) || ':foundrizz');
end;
$$;

-- one pairwise match: moves both fonts' Elo and logs the vote
create or replace function public._play_match(p_round uuid, p_session uuid, p_game text, p_winner text, p_loser text, p_weight real)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  k text := least(p_winner, p_loser) || '|' || greatest(p_winner, p_loser);
  w real := p_weight; rw font_ratings; rl font_ratings; e real; dw real; dl real; prior int; agreed int;
begin
  if exists (select 1 from font_votes where session_id = p_session and pair_key = k and created_at > now() - interval '24 hours') then
    w := w * 0.25;
  end if;
  -- one browser can't carry one font far: a full Last Font Standing run is 10 wins at most
  if (select count(*) from font_votes where session_id = p_session and winner_font_id = p_winner and created_at > now() - interval '24 hours') >= 10 then
    w := w * 0.25;
  end if;
  -- what earlier voters said about this exact pair (before this vote)
  select count(*), count(*) filter (where winner_font_id = p_winner) into prior, agreed from font_votes where pair_key = k;

  insert into font_ratings (font_id) values (p_winner), (p_loser) on conflict do nothing;
  perform 1 from font_ratings where font_id in (p_winner, p_loser) order by font_id for update;   -- fixed lock order
  select * into rw from font_ratings where font_id = p_winner;
  select * into rl from font_ratings where font_id = p_loser;
  e  := 1 / (1 + power(10, (rl.elo_rating - rw.elo_rating) / 400));    -- how likely the winner was to win
  dw := public._elo_k(rw.matches_played) * w * (1 - e);
  dl := -public._elo_k(rl.matches_played) * w * (1 - e);
  update font_ratings set elo_rating = elo_rating + dw, matches_played = matches_played + 1, wins = wins + 1, updated_at = now() where font_id = p_winner;
  update font_ratings set elo_rating = elo_rating + dl, matches_played = matches_played + 1, updated_at = now() where font_id = p_loser;
  insert into font_votes (round_id, game_type, winner_font_id, loser_font_id, pair_key, session_id, weight, winner_delta, loser_delta)
    values (p_round, p_game, p_winner, p_loser, k, p_session, w, dw, dl);
  return jsonb_build_object('winner', p_winner, 'loser', p_loser, 'winner_delta', round(dw::numeric, 1), 'loser_delta', round(dl::numeric, 1),
                            'winner_elo', round((rw.elo_rating + dw)::numeric), 'loser_elo', round((rl.elo_rating + dl)::numeric),
                            'prior_votes', prior, 'prior_agreed', agreed);
end;
$$;
revoke all on function public._play_match(uuid, uuid, text, text, text, real) from public, anon, authenticated;

-- shared checks for a round being answered; returns the round, locked
create or replace function public._take_round(p_session uuid, p_round uuid, p_min interval) returns public.game_rounds
language plpgsql security definer set search_path = public as $$
declare r game_rounds;
begin
  select * into r from game_rounds where id = p_round and session_id = p_session for update;
  if not found then raise exception 'unknown round'; end if;
  if r.done_at is not null then raise exception 'round already answered'; end if;
  if clock_timestamp() - r.shown_at < p_min then
    update game_rounds set done_at = clock_timestamp(), outcome = 'too_fast' where id = r.id; r.outcome := 'too_fast'; return r;
  end if;
  if clock_timestamp() - r.shown_at > interval '2 hours' then
    update game_rounds set done_at = clock_timestamp(), outcome = 'expired' where id = r.id; r.outcome := 'expired'; return r;
  end if;
  update game_rounds set done_at = clock_timestamp(), outcome = 'counted' where id = r.id; r.outcome := 'counted';
  return r;
end;
$$;
revoke all on function public._take_round(uuid, uuid, interval) from public, anon, authenticated;

-- ---------- public API ----------
-- p_fonts: blind = the 2 fonts; stand = [standing font, challenger]; pair = [headline, body, body, body]
create or replace function public.start_round(p_session uuid, p_game text, p_fonts text[])
returns uuid language plpgsql security definer set search_path = public as $$
declare n int := case p_game when 'blind' then 2 when 'stand' then 2 when 'pair' then 4 end; ip text := public._ip_hash(); v_id uuid;
begin
  if n is null then raise exception 'unknown game'; end if;
  if p_session is null then raise exception 'missing session'; end if;
  if array_length(p_fonts, 1) is distinct from n then raise exception 'wrong number of fonts'; end if;
  if (select count(distinct x) from unnest(p_fonts) x) <> n then raise exception 'fonts must differ'; end if;
  if exists (select 1 from unnest(p_fonts) x where char_length(x) not between 1 and 200) then raise exception 'bad font id'; end if;
  if (select count(*) from game_rounds where session_id = p_session and shown_at > now() - interval '1 minute') >= 40
     or (ip is not null and (select count(*) from game_rounds where ip_hash = ip and shown_at > now() - interval '1 minute') >= 120) then
    raise exception 'too many rounds, slow down' using errcode = 'P0429';
  end if;
  insert into game_rounds (session_id, ip_hash, game_type, fonts) values (p_session, ip, p_game, p_fonts) returning id into v_id;
  return v_id;
end;
$$;

-- Blind Taste Test and Last Font Standing: p_pick = the winner. Pair or Dare: p_pick = the winning body font.
-- Returns { counted, ... }: blind adds the match (Elo change, and how earlier voters judged this pair);
-- pair adds the crowd split for this headline over the 3 bodies (counting this vote).
create or replace function public.submit_round(p_session uuid, p_round uuid, p_pick text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare r game_rounds; m jsonb; split jsonb;
begin
  select * into r from game_rounds where id = p_round and session_id = p_session;
  if not found then raise exception 'unknown round'; end if;
  if not (p_pick = any(case when r.game_type = 'pair' then r.fonts[2:4] else r.fonts end)) then raise exception 'pick one of the fonts shown'; end if;
  r := public._take_round(p_session, p_round, interval '600 milliseconds');
  if r.outcome <> 'counted' then return jsonb_build_object('counted', false, 'reason', r.outcome); end if;

  if r.game_type in ('blind', 'stand') then
    m := public._play_match(r.id, p_session, r.game_type, p_pick, (select x from unnest(r.fonts) x where x <> p_pick), 1);
    return jsonb_build_object('counted', true, 'match', m);
  end if;

  insert into font_pairings (headline_font_id, body_font_id, shown, votes)
    select r.fonts[1], b, 1, (b = p_pick)::int from unnest(r.fonts[2:4]) b
  on conflict (headline_font_id, body_font_id) do update set shown = font_pairings.shown + 1, votes = font_pairings.votes + excluded.votes;
  select jsonb_agg(jsonb_build_object('body', body_font_id, 'shown', shown, 'votes', votes)) into split
    from font_pairings where headline_font_id = r.fonts[1] and body_font_id = any(r.fonts[2:4]);
  return jsonb_build_object('counted', true, 'pairings', split);
end;
$$;

revoke all on function public.start_round(uuid, text, text[]), public.submit_round(uuid, uuid, text) from public;
grant execute on function public.start_round(uuid, text, text[]), public.submit_round(uuid, uuid, text) to anon, authenticated;

-- ---------- public views ----------
-- ratings, for matchmaking (similar Elo, fewest matches first)
create or replace view public.font_elo as
  select font_id, round(elo_rating)::int as elo_rating, matches_played from public.font_ratings;
grant select on public.font_elo to anon, authenticated;

-- Pair or Dare results, for "Best paired with" in the font viewer
create or replace view public.pairing_scores as
  select headline_font_id, body_font_id, shown, votes from public.font_pairings where shown > 0;
grant select on public.pairing_scores to anon, authenticated;
