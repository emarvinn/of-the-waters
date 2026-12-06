-- Of the Waters: Supabase setup (player logins and the player-edit approval queue).
-- Run once in the Supabase dashboard: SQL Editor > New query > paste all of this > Run. Safe to run again.
-- Line notes: what the syntax does (PostgreSQL docs https://www.postgresql.org/docs/current/ ; Supabase RLS
-- https://supabase.com/docs/guides/database/postgres/row-level-security) and what it does for the site.
-- The map itself is NOT stored here: it is published as files on the website from the GM's Obsidian vault.

-- create table if not exists makes a table once (CREATE TABLE docs). gm lists which login is the GM: one row, added at the end.
create table if not exists public.gm (
  -- uuid primary key = one row per account; references auth.users ties it to a Supabase login, and on delete cascade drops the row if that login is deleted.
  user_id uuid primary key references auth.users (id) on delete cascade
);

-- create or replace function defines is_gm(), true when the signed-in account is in the gm table (CREATE FUNCTION docs).
-- security definer lets it read gm whatever the caller's rights; set search_path = '' pins table names, as Supabase advises for such functions.
create or replace function public.is_gm() returns boolean
  language sql stable security definer set search_path = ''
  -- exists(...) is true if a matching row is found; auth.uid() is the signed-in account's id (Supabase Auth helpers).
  as $$ select exists (select 1 from public.gm where user_id = (select auth.uid())) $$;

-- proposals: one row per "Submit to the GM" from a logged-in player.
create table if not exists public.proposals (
  -- bigint generated always as identity = an automatic running number (CREATE TABLE, identity columns).
  id bigint generated always as identity primary key,
  -- the sender's login id, filled in automatically from the session; set to null if the account is later deleted.
  author uuid default auth.uid() references auth.users (id) on delete set null,
  -- the sender's login email, filled in from the session token (auth.jwt() returns its claims), so the GM sees who sent it.
  author_email text default (auth.jwt() ->> 'email'),
  -- the name the player typed in the submit box.
  author_name text check (char_length(author_name) <= 80),
  -- when it was sent; now() is the server time.
  created_at timestamptz not null default now(),
  -- which map it is for (the snapshot key, e.g. otw-starmap); limited in length.
  map text not null check (char_length(map) <= 40),
  -- the changes, in the same format the GM's "Player changes" review reads; capped at 2 MB.
  payload jsonb not null check (octet_length(payload::text) < 2000000),
  -- pending until the GM marks it reviewed or dismissed.
  status text not null default 'pending' check (status in ('pending', 'reviewed', 'dismissed')),
  -- when the GM dealt with it.
  reviewed_at timestamptz
);

-- enable row level security: with it on, nobody reads or writes a row unless a policy below allows it (RLS docs).
alter table public.gm enable row level security;
alter table public.proposals enable row level security;

-- revoke removes default rights (REVOKE docs): visitors without a login (role anon) get nothing at all on these tables.
revoke all on public.gm, public.proposals from anon;
-- grant gives logged-in users (role authenticated) the table rights the policies then narrow down (GRANT docs).
grant select on public.gm to authenticated;
grant select, insert, update, delete on public.proposals to authenticated;
-- is_gm() may be called by logged-in users only.
revoke execute on function public.is_gm() from public, anon;
grant execute on function public.is_gm() to authenticated;

-- drop policy if exists + create policy makes this script safe to run again (CREATE POLICY docs).
drop policy if exists "gm: see own row" on public.gm;
-- a logged-in account can see only its own gm row, so the GM's tools can tell they are signed in as the GM.
create policy "gm: see own row" on public.gm for select to authenticated using (user_id = (select auth.uid()));

drop policy if exists "proposals: players send" on public.proposals;
-- insert ... with check: a logged-in player can add a proposal only as themselves, only as pending, with their own email.
create policy "proposals: players send" on public.proposals for insert to authenticated
  with check (author = (select auth.uid()) and status = 'pending' and reviewed_at is null
              and author_email is not distinct from (select auth.jwt() ->> 'email'));

drop policy if exists "proposals: see own, GM sees all" on public.proposals;
-- select using: players see only what they sent (to follow its status); the GM sees everything.
create policy "proposals: see own, GM sees all" on public.proposals for select to authenticated
  using (author = (select auth.uid()) or (select public.is_gm()));

drop policy if exists "proposals: GM marks reviewed" on public.proposals;
-- update: only the GM can change a proposal (to mark it reviewed or dismissed).
create policy "proposals: GM marks reviewed" on public.proposals for update to authenticated
  using ((select public.is_gm())) with check ((select public.is_gm()));

drop policy if exists "proposals: GM deletes" on public.proposals;
-- delete: only the GM can delete proposals (for clearing out old ones).
create policy "proposals: GM deletes" on public.proposals for delete to authenticated
  using ((select public.is_gm()));

-- an index on status and date keeps the GM's "pending, newest first" list quick (CREATE INDEX docs).
create index if not exists proposals_status_created on public.proposals (status, created_at desc);

-- ---------------------------------------------------------------- make yourself the GM
-- After creating your own login (Authentication > Users > Add user), put its email below and run just these two lines.
-- insert ... select copies your login id into gm; on conflict do nothing makes it safe to run twice.
-- insert into public.gm (user_id) select id from auth.users where email = 'YOUR-EMAIL-HERE' on conflict do nothing;
-- select * from public.gm;
