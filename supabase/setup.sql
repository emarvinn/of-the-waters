-- Of the Waters: Supabase setup (logins, GM material, and the approval queue).
-- Roles: owner = the site manager (approves the queue, publishes GM material); gm = everyone who gets the GM view
-- (the owner and guest GMs); every other login is a player.
-- Run once in the Supabase dashboard: SQL Editor > New query > paste all of this > Run. Safe to run again.
-- Line notes: what the syntax does (PostgreSQL docs https://www.postgresql.org/docs/current/ ; Supabase RLS
-- https://supabase.com/docs/guides/database/postgres/row-level-security) and what it does for the site.
-- The player map is NOT stored here: it is published as files on the website from the vault. The GM view's material is (gm_material).

-- create table if not exists makes a table once (CREATE TABLE docs). owner lists the site manager's login (one row, added at the end).
create table if not exists public.owner (
  -- one row per account, tied to a Supabase login and removed with it (references ... on delete cascade).
  user_id uuid primary key references auth.users (id) on delete cascade
);

-- gm lists every login that gets the GM view: the owner and any guest GMs (rows added at the end).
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

-- is_owner(): true when the signed-in account is the site manager; same pattern as is_gm().
create or replace function public.is_owner() returns boolean
  language sql stable security definer set search_path = ''
  as $$ select exists (select 1 from public.owner where user_id = (select auth.uid())) $$;

-- gm_material: the owner's GM material, published from the vault. key = which page (starmap, chronology, docs);
-- part = a running number, because large material is split into several rows of about 400 KB.
create table if not exists public.gm_material (
  key text not null check (char_length(key) <= 40),
  part int not null default 0,
  -- the documents of this part, as { collection: { id: document } }.
  data jsonb not null,
  -- when it was published; now() is the server time.
  updated_at timestamptz not null default now(),
  -- one row per key and part (composite primary key, CREATE TABLE docs).
  primary key (key, part)
);

-- proposals: one row per "Submit to the GM" from a logged-in player or guest GM.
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
alter table public.owner enable row level security;
alter table public.gm_material enable row level security;

-- revoke removes default rights (REVOKE docs): visitors without a login (role anon) get nothing at all on these tables.
revoke all on public.gm, public.proposals, public.owner, public.gm_material from anon;
-- grant gives logged-in users (role authenticated) the table rights the policies then narrow down (GRANT docs).
grant select on public.gm, public.owner to authenticated;
grant select, insert, update, delete on public.gm_material to authenticated;
grant select, insert, update, delete on public.proposals to authenticated;
-- is_gm() may be called by logged-in users only.
revoke execute on function public.is_gm() from public, anon;
grant execute on function public.is_gm() to authenticated;
revoke execute on function public.is_owner() from public, anon;
grant execute on function public.is_owner() to authenticated;

drop policy if exists "owner: see own row" on public.owner;
-- a login sees only its own owner row, so the vault page can tell it is signed in as the site manager.
create policy "owner: see own row" on public.owner for select to authenticated using (user_id = (select auth.uid()));

drop policy if exists "gm_material: GMs read" on public.gm_material;
-- every GM login (owner and guest GMs) can read the GM material; players and visitors cannot.
create policy "gm_material: GMs read" on public.gm_material for select to authenticated using ((select public.is_gm()));
drop policy if exists "gm_material: owner writes" on public.gm_material;
-- only the owner can publish, replace or remove GM material (for all = insert, update and delete).
create policy "gm_material: owner writes" on public.gm_material for all to authenticated
  using ((select public.is_owner())) with check ((select public.is_owner()));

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
-- select using: players and guest GMs see only what they sent (to follow its status); the owner sees everything.
create policy "proposals: see own, GM sees all" on public.proposals for select to authenticated
  using (author = (select auth.uid()) or (select public.is_owner()));

drop policy if exists "proposals: GM marks reviewed" on public.proposals;
-- update: only the owner can change a proposal (to mark it reviewed or dismissed).
create policy "proposals: GM marks reviewed" on public.proposals for update to authenticated
  using ((select public.is_owner())) with check ((select public.is_owner()));

drop policy if exists "proposals: GM deletes" on public.proposals;
-- delete: only the owner can delete proposals (for clearing out old ones).
create policy "proposals: GM deletes" on public.proposals for delete to authenticated
  using ((select public.is_owner()));

-- an index on status and date keeps the GM's "pending, newest first" list quick (CREATE INDEX docs).
create index if not exists proposals_status_created on public.proposals (status, created_at desc);

-- ---------------------------------------------------------------- roles (run these lines on their own, with real emails)
-- You, the site manager: owner and GM. insert ... select copies the login id; on conflict do nothing makes it safe to repeat.
-- insert into public.owner (user_id) select id from auth.users where email = 'YOUR-EMAIL-HERE' on conflict do nothing;
-- insert into public.gm (user_id) select id from auth.users where email = 'YOUR-EMAIL-HERE' on conflict do nothing;
-- A guest GM (an existing player login): gets the GM view.
-- insert into public.gm (user_id) select id from auth.users where email = 'PLAYER-EMAIL' on conflict do nothing;
-- Take the GM view away again:
-- delete from public.gm where user_id = (select id from auth.users where email = 'PLAYER-EMAIL');
-- Check who has which role:
-- select u.email, (o.user_id is not null) as owner, (g.user_id is not null) as gm from auth.users u left join public.owner o on o.user_id = u.id left join public.gm g on g.user_id = u.id order by u.email;
