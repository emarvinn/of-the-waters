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

-- ---------------------------------------------------------------- one person at a time on a GM account
-- gm_lock: which login session currently holds each GM account. A session is one browser's login; Supabase puts its id in
-- the access token as the session_id claim (auth.jwt() ->> 'session_id'). The lock lapses when its heartbeat is older than
-- LOCK_MINUTES (2), e.g. after the holder's tab is closed without logging out.
create table if not exists public.gm_lock (
  -- one row per GM account (removed with the account).
  user_id uuid primary key references auth.users (id) on delete cascade,
  -- the session holding it.
  session_id text not null,
  -- the holder's last sign of life; now() is the server time.
  heartbeat timestamptz not null default now(),
  -- when this session took the lock.
  since timestamptz not null default now()
);
alter table public.gm_lock enable row level security;
revoke all on public.gm_lock from anon, authenticated;

-- my_session(): this request's login session id, or null (auth.jwt() returns the access token's claims).
create or replace function public.my_session() returns text
  language sql stable set search_path = ''
  as $$ select nullif((select auth.jwt()) ->> 'session_id', '') $$;

-- is_gm_account(): the signed-in account is in the gm table (a GM account), whichever session it is.
create or replace function public.is_gm_account() returns boolean
  language sql stable security definer set search_path = ''
  as $$ select exists (select 1 from public.gm where user_id = (select auth.uid())) $$;

-- is_gm() now also requires that this session holds the account's lock with a fresh heartbeat (interval '2 minutes' = LOCK_MINUTES).
-- Everything GM-only (gm_material) is guarded by is_gm(), so a second device on the same GM account gets nothing.
create or replace function public.is_gm() returns boolean
  language sql stable security definer set search_path = ''
  as $$ select exists (select 1 from public.gm g join public.gm_lock l on l.user_id = g.user_id
                       where g.user_id = (select auth.uid()) and l.session_id = public.my_session()
                         and l.heartbeat > now() - interval '2 minutes') $$;

-- claim_gm_lock(): takes the lock for this session if it is free, lapsed or already this session's; returns a small JSON answer.
-- plpgsql lets the function branch (PL/pgSQL docs); security definer lets it write gm_lock, which nobody may touch directly.
create or replace function public.claim_gm_lock() returns jsonb
  language plpgsql security definer set search_path = ''
  as $$
declare uid uuid := auth.uid(); sid text := public.my_session(); cur public.gm_lock;
begin
  -- only GM accounts, and only with a session id in the token.
  if uid is null or sid is null or not exists (select 1 from public.gm where user_id = uid) then
    return jsonb_build_object('ok', false, 'reason', 'not_gm');
  end if;
  -- read the current holder and lock the row against a simultaneous claim (SELECT ... FOR UPDATE).
  select * into cur from public.gm_lock where user_id = uid for update;
  -- someone else holds it and is still alive: refuse, saying how long ago they were last seen.
  if found and cur.session_id <> sid and cur.heartbeat > now() - interval '2 minutes' then
    return jsonb_build_object('ok', false, 'reason', 'in_use', 'heartbeat', cur.heartbeat, 'since', cur.since);
  end if;
  -- free, lapsed or ours: take it (insert ... on conflict do update = upsert).
  insert into public.gm_lock (user_id, session_id, heartbeat, since) values (uid, sid, now(), now())
    on conflict (user_id) do update set session_id = excluded.session_id, heartbeat = now(),
      since = case when public.gm_lock.session_id = excluded.session_id then public.gm_lock.since else now() end;
  return jsonb_build_object('ok', true);
end $$;

-- gm_heartbeat(): keeps this session's lock alive; false means the lock was lost (released by the owner, or taken after lapsing).
create or replace function public.gm_heartbeat() returns boolean
  language sql security definer set search_path = ''
  as $$ update public.gm_lock set heartbeat = now() where user_id = (select auth.uid()) and session_id = public.my_session() returning true $$;

-- release_gm_lock(): frees the lock when its holder logs out.
create or replace function public.release_gm_lock() returns void
  language sql security definer set search_path = ''
  as $$ delete from public.gm_lock where user_id = (select auth.uid()) and session_id = public.my_session() $$;

-- force_release_gm_lock(account email): lets the owner free a GM account that someone is stuck on.
create or replace function public.force_release_gm_lock(account text) returns void
  language sql security definer set search_path = ''
  as $$ delete from public.gm_lock where public.is_owner() and user_id = (select id from auth.users where lower(email) = lower(account)) $$;

-- only logged-in users may call these; the functions check everything else themselves.
revoke execute on function public.my_session(), public.is_gm_account(), public.claim_gm_lock(), public.gm_heartbeat(), public.release_gm_lock(), public.force_release_gm_lock(text) from public, anon;
grant execute on function public.my_session(), public.is_gm_account(), public.claim_gm_lock(), public.gm_heartbeat(), public.release_gm_lock(), public.force_release_gm_lock(text) to authenticated;

-- ---------------------------------------------------------------- accounts and roles (run these lines on their own)
-- Logins are usernames; each account's email is <username>@players.mothership.eliasmarvinney.com (nothing is ever sent there).
-- Make accounts in Authentication > Users > Add user > Create new user, with Auto Confirm User ticked, e.g.:
--   alex@players.mothership.eliasmarvinney.com      (Alex as a player)
--   alex_gm@players.mothership.eliasmarvinney.com   (Alex's GM account; usernames are not case-sensitive, so alex_GM works too)
-- A GM account: gets the GM view and GM tools (one person at a time).
-- insert into public.gm (user_id) select id from auth.users where email = 'alex_gm@players.mothership.eliasmarvinney.com' on conflict do nothing;
-- Take it away again:
-- delete from public.gm where user_id = (select id from auth.users where email = 'alex_gm@players.mothership.eliasmarvinney.com');
-- You, the site manager: owner (approves the queue, publishes) and a GM account of your own.
-- insert into public.owner (user_id) select id from auth.users where email = 'YOURNAME_gm@players.mothership.eliasmarvinney.com' on conflict do nothing;
-- insert into public.gm (user_id) select id from auth.users where email = 'YOURNAME_gm@players.mothership.eliasmarvinney.com' on conflict do nothing;
-- Free a GM account someone is stuck on (only works for the owner; or from here in the SQL Editor):
-- delete from public.gm_lock where user_id = (select id from auth.users where email = 'alex_gm@players.mothership.eliasmarvinney.com');
-- Who has which role, and who holds a GM lock:
-- select u.email, (o.user_id is not null) as owner, (g.user_id is not null) as gm, l.heartbeat as gm_lock_heartbeat from auth.users u left join public.owner o on o.user_id = u.id left join public.gm g on g.user_id = u.id left join public.gm_lock l on l.user_id = u.id order by u.email;

-- ---------------------------------------------------------------- crew sheets (the Crew page)
-- characters: one row per player character. data holds the whole sheet (stats, saves, health, wounds, stress, skills,
-- inventory, relationships...) as JSON, so the page can grow without changing the table.
create table if not exists public.characters (
  -- a random id (gen_random_uuid(), PostgreSQL docs).
  id uuid primary key default gen_random_uuid(),
  -- the player account it belongs to; filled in from the session when a player creates it.
  player uuid default auth.uid() references auth.users (id) on delete set null,
  -- the sheet; capped at 200 KB.
  data jsonb not null default '{}'::jsonb check (octet_length(data::text) < 200000),
  created_at timestamptz not null default now(),
  -- set by the trigger below on every save; the page uses it to notice someone else saved in between.
  updated_at timestamptz not null default now(),
  -- the username of whoever saved last (shown on the sheet).
  updated_by text
);
alter table public.characters enable row level security;
revoke all on public.characters from anon;
grant select, insert, update, delete on public.characters to authenticated;

-- touch_character(): a trigger function (CREATE TRIGGER docs) stamping updated_at and updated_by on every insert or update.
create or replace function public.touch_character() returns trigger
  language plpgsql set search_path = ''
  as $$ begin new.updated_at := now(); new.updated_by := split_part(coalesce((select auth.jwt()) ->> 'email', ''), '@', 1); return new; end $$;
drop trigger if exists characters_touch on public.characters;
create trigger characters_touch before insert or update on public.characters for each row execute function public.touch_character();

drop policy if exists "characters: logged-in read" on public.characters;
-- every logged-in account (players and GMs) can read every sheet.
create policy "characters: logged-in read" on public.characters for select to authenticated using (true);
drop policy if exists "characters: players create own" on public.characters;
-- a player creates sheets only for themselves; the GM on duty and the owner can create sheets for anyone.
create policy "characters: players create own" on public.characters for insert to authenticated
  with check (player = (select auth.uid()) or (select public.is_gm()) or (select public.is_owner()));
drop policy if exists "characters: edit own, GM, owner" on public.characters;
-- a sheet can be changed by its player, by the GM account holding the GM lock, or by the owner.
create policy "characters: edit own, GM, owner" on public.characters for update to authenticated
  using (player = (select auth.uid()) or (select public.is_gm()) or (select public.is_owner()))
  with check (player = (select auth.uid()) or (select public.is_gm()) or (select public.is_owner()));
drop policy if exists "characters: delete own or owner" on public.characters;
-- deleting: the player's own sheets, or the owner.
create policy "characters: delete own or owner" on public.characters for delete to authenticated
  using (player = (select auth.uid()) or (select public.is_owner()));

-- crew_roster(): what visitors without a login may see: name, class, role, status, pronouns, High Score (security definer
-- reads the table on their behalf and returns only these fields).
create or replace function public.crew_roster() returns table (id uuid, name text, pronouns text, class text, role text, status text, high_score text)
  language sql stable security definer set search_path = ''
  as $$ select c.id, c.data ->> 'name', c.data ->> 'pronouns', c.data ->> 'class', c.data ->> 'role', coalesce(c.data ->> 'status', 'Active'), c.data ->> 'highScore'
        from public.characters c order by (c.data ->> 'status') = 'Dead', c.data ->> 'name' $$;
revoke execute on function public.crew_roster() from public;
grant execute on function public.crew_roster() to anon, authenticated;
-- player_names(): usernames of player accounts, so a GM or the owner can pick whose sheet it is (owner/GM on duty only).
create or replace function public.player_names() returns table (id uuid, username text)
  language sql stable security definer set search_path = ''
  as $$ select u.id, split_part(u.email, '@', 1) from auth.users u where public.is_gm() or public.is_owner() order by 2 $$;
revoke execute on function public.player_names() from public, anon;
grant execute on function public.player_names() to authenticated;

-- ---------------------------------------------------------------- crew assets and NPCs (the Crew page)
-- crew_records: shared crew assets (kind 'asset': ship, warrants, contracts, land, investments...) and NPC profiles (kind 'npc').
create table if not exists public.crew_records (
  id uuid primary key default gen_random_uuid(),
  -- 'asset', 'npc', 'company' (the crew's company profile, ledger and ship's service history), 'ai' (the ship's AI profile),
  -- 'fragment' (a piece of the AI's buried past; GM only until revealed) or 'log' (the ship's log, written in the AI's voice).
  kind text not null,
  -- the record itself as JSON; capped at 100 KB.
  data jsonb not null default '{}'::jsonb check (octet_length(data::text) < 100000),
  -- true hides the whole record from players (only GMs on duty and the owner may set it or see it).
  gm_only boolean not null default false,
  -- who added it (filled in from the session).
  created_by uuid default auth.uid() references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  updated_by text
);
-- the allowed kinds, as a named check so a rerun can widen it on a table made by an earlier version (ALTER TABLE docs).
alter table public.crew_records drop constraint if exists crew_records_kind_check;
alter table public.crew_records add constraint crew_records_kind_check check (kind in ('asset', 'npc', 'company', 'ai', 'fragment', 'log'));
alter table public.crew_records enable row level security;
revoke all on public.crew_records from anon;
grant select, insert, update, delete on public.crew_records to authenticated;
-- the same stamping trigger as the character sheets (touch_character sets updated_at and updated_by).
drop trigger if exists crew_records_touch on public.crew_records;
create trigger crew_records_touch before insert or update on public.crew_records for each row execute function public.touch_character();

drop policy if exists "crew_records: read" on public.crew_records;
-- logged-in accounts read everything except GM-only records, which only the GM on duty and the owner see.
create policy "crew_records: read" on public.crew_records for select to authenticated
  using (not gm_only or (select public.is_gm()) or (select public.is_owner()));
drop policy if exists "crew_records: add" on public.crew_records;
-- anyone logged in may add a record as themselves; only the GM on duty or the owner may add a GM-only one.
-- the AI's profile, its fragments and the ship's log are the GM's voice: only the GM on duty or the owner may add them.
create policy "crew_records: add" on public.crew_records for insert to authenticated
  with check (created_by = (select auth.uid())
    and ((not gm_only and kind in ('asset', 'npc', 'company')) or (select public.is_gm()) or (select public.is_owner())));
drop policy if exists "crew_records: edit" on public.crew_records;
-- assets are shared crew property: any logged-in account may update them; NPCs: whoever added them, the GM on duty, the owner.
-- GM-only stays the GM's and owner's to set.
-- The company record (profile, ledger, service history) is shared the same way as assets. The AI, fragments and log: GM on duty or owner.
create policy "crew_records: edit" on public.crew_records for update to authenticated
  using ((kind in ('asset', 'company') and not gm_only) or (kind in ('asset', 'npc', 'company') and created_by = (select auth.uid()))
    or (select public.is_gm()) or (select public.is_owner()))
  with check ((not gm_only and kind in ('asset', 'npc', 'company')) or (select public.is_gm()) or (select public.is_owner()));
drop policy if exists "crew_records: delete" on public.crew_records;
-- deleting: whoever added it, the GM on duty, or the owner.
create policy "crew_records: delete" on public.crew_records for delete to authenticated
  using (created_by = (select auth.uid()) or (select public.is_gm()) or (select public.is_owner()));

-- crew_players(): usernames of the accounts that play (or played) a crew member, for the player records on the Crew page
-- (any login; only accounts that own a character sheet are listed).
create or replace function public.crew_players() returns table (id uuid, username text)
  language sql stable security definer set search_path = ''
  as $$ select distinct u.id, split_part(u.email, '@', 1) from auth.users u join public.characters c on c.player = u.id order by 2 $$;
revoke execute on function public.crew_players() from public, anon;
grant execute on function public.crew_players() to authenticated;

-- ============ Crew positions and ship schematics (the hex map link; assets/crewlink.js) ============
-- crew_positions: where each crew member is, one row per character sheet. Written by the hex map when a linked token is
-- placed or moved (or typed on the Crew page). place = {where:'ship'|'world'|'note', label, ...}; label is what the Crew page
-- shows. No row = aboard the company's flagship (the Crew page's default).
create table if not exists public.crew_positions (
  -- the sheet it belongs to; deleting the sheet deletes its position (FOREIGN KEY ... ON DELETE CASCADE).
  character_id uuid primary key references public.characters (id) on delete cascade,
  -- the position (8 KB is far more than a token's place needs).
  place jsonb not null check (pg_column_size(place) <= 8192),
  updated_at timestamptz not null default now(),
  updated_by text
);
alter table public.crew_positions enable row level security;
revoke all on public.crew_positions from anon;
grant select, insert, update, delete on public.crew_positions to authenticated;
-- stamp updated_at / updated_by (the same trigger function as the sheets).
drop trigger if exists crew_positions_touch on public.crew_positions;
create trigger crew_positions_touch before insert or update on public.crew_positions for each row execute function public.touch_character();
-- plays(character): the signed-in account plays this character (a security definer helper so the rules can look at characters).
create or replace function public.plays(c uuid) returns boolean
  language sql stable security definer set search_path = ''
  as $$ select exists (select 1 from public.characters where id = c and player = (select auth.uid())) $$;
revoke execute on function public.plays(uuid) from public, anon;
grant execute on function public.plays(uuid) to authenticated;
drop policy if exists "crew_positions: read" on public.crew_positions;
-- every login can see where everyone is.
create policy "crew_positions: read" on public.crew_positions for select to authenticated using (true);
drop policy if exists "crew_positions: move" on public.crew_positions;
-- players move their own characters; the GM on duty and the owner move anyone (the user's rule, 2026-12-06).
create policy "crew_positions: move" on public.crew_positions for all to authenticated
  using ((select public.plays(character_id)) or (select public.is_gm()) or (select public.is_owner()))
  with check ((select public.plays(character_id)) or (select public.is_gm()) or (select public.is_owner()));

-- ship_schematics: a ship's deck plan, drawn with the hex map's schematic tools in ship mode, one per ship asset.
-- data is the hex map's own JSON; the website only stores it.
create table if not exists public.ship_schematics (
  -- the ship (a crew_records asset); deleting the asset deletes its schematic.
  asset_id uuid primary key references public.crew_records (id) on delete cascade,
  -- capped at 2 MB (choice: a whole planet's hex sheets run about 0.5 MB; one ship is far smaller).
  data jsonb not null check (pg_column_size(data) <= 2097152),
  updated_at timestamptz not null default now(),
  updated_by text
);
alter table public.ship_schematics enable row level security;
revoke all on public.ship_schematics from anon;
grant select, insert, update, delete on public.ship_schematics to authenticated;
drop trigger if exists ship_schematics_touch on public.ship_schematics;
create trigger ship_schematics_touch before insert or update on public.ship_schematics for each row execute function public.touch_character();
drop policy if exists "ship_schematics: read" on public.ship_schematics;
-- readable when its ship is (the crew_records rules apply inside this check, so a GM-only ship's plan stays GM-only).
create policy "ship_schematics: read" on public.ship_schematics for select to authenticated
  using (exists (select 1 from public.crew_records r where r.id = asset_id));
drop policy if exists "ship_schematics: edit" on public.ship_schematics;
-- the crew's ships are shared property: any login can draw a ship that isn't GM only; the GM on duty and the owner, any.
create policy "ship_schematics: edit" on public.ship_schematics for all to authenticated
  using (exists (select 1 from public.crew_records r where r.id = asset_id and r.kind = 'asset' and (not r.gm_only or (select public.is_gm()) or (select public.is_owner()))))
  with check (exists (select 1 from public.crew_records r where r.id = asset_id and r.kind = 'asset' and (not r.gm_only or (select public.is_gm()) or (select public.is_owner()))));
