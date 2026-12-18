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

-- claim_gm_lock(): takes the lock for this session if no other GM account is active on the site (or the owner is taking over)
-- and this account is free, lapsed or already this session's; returns a small JSON answer.
-- plpgsql lets the function branch (PL/pgSQL docs); security definer lets it write gm_lock, which nobody may touch directly.
create or replace function public.claim_gm_lock() returns jsonb
  language plpgsql security definer set search_path = ''
  as $$
declare uid uuid := auth.uid(); sid text := public.my_session(); cur public.gm_lock; other record;
begin
  -- only GM accounts, and only with a session id in the token.
  if uid is null or sid is null or not exists (select 1 from public.gm where user_id = uid) then
    return jsonb_build_object('ok', false, 'reason', 'not_gm');
  end if;
  -- one claim at a time across the whole site, so two GMs logging in at the same moment can't both get in
  -- (transaction-level advisory lock, PostgreSQL docs "Advisory Locks").
  perform pg_advisory_xact_lock(hashtext('otw_gm_lock'));
  -- site-wide: only one GM account may be logged in at a time (the user, 2026-12-07). Another account still active
  -- (heartbeat within 2 minutes)? The owner (site manager) takes over and boots it; anyone else is refused.
  select l.user_id, l.heartbeat, l.since, regexp_replace(split_part(coalesce(u.email, ''), '@', 1), '_gm$', '_GM') as holder
    into other from public.gm_lock l left join auth.users u on u.id = l.user_id
    where l.user_id <> uid and l.heartbeat > now() - interval '2 minutes' order by l.heartbeat desc limit 1;
  if found then
    if not public.is_owner() then
      return jsonb_build_object('ok', false, 'reason', 'other_gm', 'holder', other.holder, 'heartbeat', other.heartbeat, 'since', other.since);
    end if;
  end if;
  -- other accounts' locks (lapsed ones, or the one the owner is taking over) are removed; a booted GM's next heartbeat
  -- then fails and their page signs them out.
  delete from public.gm_lock where user_id <> uid;
  -- the same account: read its current holder and lock the row against a simultaneous claim (SELECT ... FOR UPDATE).
  select * into cur from public.gm_lock where user_id = uid for update;
  -- someone else is on this same GM account and is still alive: refuse, saying how long ago they were last seen.
  if found and cur.session_id <> sid and cur.heartbeat > now() - interval '2 minutes' then
    return jsonb_build_object('ok', false, 'reason', 'in_use', 'heartbeat', cur.heartbeat, 'since', cur.since);
  end if;
  -- free, lapsed or ours: take it (insert ... on conflict do update = upsert).
  insert into public.gm_lock (user_id, session_id, heartbeat, since) values (uid, sid, now(), now())
    on conflict (user_id) do update set session_id = excluded.session_id, heartbeat = now(),
      since = case when public.gm_lock.session_id = excluded.session_id then public.gm_lock.since else now() end;
  return jsonb_build_object('ok', true, 'took_over', other.holder);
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

-- ============ Feedback, the owner's inbox, and messages ============
-- Feedback: the Feedback button on every page (assets/feedback.js). Anyone may send, visitors included, but only through
-- submit_feedback() below, which limits how much one visitor can send. Only the owner reads it all (the Inbox page, /inbox/);
-- a logged-in sender sees their own and the owner's reply.
create table if not exists public.feedback (
  id bigint generated always as identity primary key,
  created_at timestamptz not null default now(),
  -- the sender's account if logged in (null for visitors), and the name they gave (or their username).
  author uuid references auth.users (id) on delete set null,
  author_name text check (char_length(author_name) <= 80),
  -- optional way to reach a visitor (they type it; never required).
  contact text check (char_length(contact) <= 200),
  -- what kind of note it is (the choices in the Feedback box).
  kind text not null check (kind in ('suggestion', 'request', 'problem', 'other')),
  -- the page it was sent from (path and #part), so the owner can see what it is about.
  page text check (char_length(page) <= 300),
  -- the note itself (up to 4,000 characters; choice, parameter register).
  body text not null check (char_length(body) between 1 and 4000),
  -- a one-way fingerprint of the sender's network address and the day (md5), only for the sending limits; it can't be
  -- turned back into the address and changes every day.
  sender_tag text,
  -- the owner's handling: new → seen / planned / done / declined, and an optional reply the sender can read.
  status text not null default 'new' check (status in ('new', 'seen', 'planned', 'done', 'declined')),
  response text check (char_length(response) <= 4000),
  responded_at timestamptz
);
alter table public.feedback enable row level security;
revoke all on public.feedback from anon;
-- no direct insert for anyone: sending goes through submit_feedback(). Reading, replying and deleting follow the rules below.
grant select, update, delete on public.feedback to authenticated;
drop policy if exists "feedback: own or owner" on public.feedback;
create policy "feedback: own or owner" on public.feedback for select to authenticated
  using (author = (select auth.uid()) or (select public.is_owner()));
drop policy if exists "feedback: owner replies" on public.feedback;
create policy "feedback: owner replies" on public.feedback for update to authenticated
  using ((select public.is_owner())) with check ((select public.is_owner()));
drop policy if exists "feedback: owner deletes" on public.feedback;
create policy "feedback: owner deletes" on public.feedback for delete to authenticated using ((select public.is_owner()));
create index if not exists feedback_status_created on public.feedback (status, created_at desc);

-- submit_feedback(): the only way in. Limits (choices; parameter register): a visitor's address 5 notes an hour, all
-- visitors together 30 an hour, a logged-in account 20 an hour. The address comes from the request headers PostgREST passes
-- to the database (request.headers); if none is there, only the overall limits apply.
create or replace function public.submit_feedback(p_kind text, p_page text, p_body text, p_name text default null, p_contact text default null)
  returns bigint language plpgsql security definer set search_path = '' as $$
declare h json; ip text; tag text; n int; new_id bigint; me uuid := auth.uid();
begin
  if p_body is null or char_length(btrim(p_body)) = 0 then raise exception 'Write something first.'; end if;
  if char_length(p_body) > 4000 then raise exception 'Please keep it under 4,000 characters.'; end if;
  -- the request's headers as JSON (null outside a web request); the first address in the forwarding chain.
  begin h := nullif(current_setting('request.headers', true), '')::json; exception when others then h := null; end;
  ip := coalesce(h ->> 'cf-connecting-ip', h ->> 'x-real-ip', split_part(coalesce(h ->> 'x-forwarded-for', ''), ',', 1));
  tag := case when coalesce(btrim(ip), '') = '' then null else md5(btrim(ip) || to_char(now(), 'YYYY-MM-DD')) end;
  if me is null then
    if tag is not null then
      select count(*) into n from public.feedback where sender_tag = tag and created_at > now() - interval '1 hour';
      if n >= 5 then raise exception 'Thanks! That is a lot of feedback for one hour; please send the rest a little later.'; end if;
    end if;
    select count(*) into n from public.feedback where author is null and created_at > now() - interval '1 hour';
    if n >= 30 then raise exception 'The feedback box is full for the moment; please try again in an hour.'; end if;
  else
    select count(*) into n from public.feedback where author = me and created_at > now() - interval '1 hour';
    if n >= 20 then raise exception 'That is a lot of feedback for one hour; please send the rest a little later.'; end if;
  end if;
  insert into public.feedback (author, author_name, contact, kind, page, body, sender_tag)
  values (me,
          left(coalesce(nullif(btrim(p_name), ''), regexp_replace(split_part(auth.jwt() ->> 'email', '@', 1), '_gm$', '_GM')), 80),
          left(nullif(btrim(p_contact), ''), 200),
          case when p_kind in ('suggestion', 'request', 'problem', 'other') then p_kind else 'other' end,
          left(p_page, 300), p_body, tag)
  returning id into new_id;
  return new_id;
end $$;
revoke execute on function public.submit_feedback(text, text, text, text, text) from public;
grant execute on function public.submit_feedback(text, text, text, text, text) to anon, authenticated;

-- Map change requests (proposals) get the same kind of reply from the Inbox page; the sender sees it under the Feedback box.
alter table public.proposals add column if not exists response text check (char_length(response) <= 4000);
alter table public.proposals add column if not exists responded_at timestamptz;

-- ---- Messages (the Messages page, /messages/): logins only, never visitors.
-- threads: one conversation. public = every login can read and reply; group and private = only its members.
create table if not exists public.threads (
  id uuid primary key default gen_random_uuid(),
  kind text not null check (kind in ('public', 'group', 'private')),
  title text check (char_length(title) <= 120),
  created_by uuid default auth.uid() references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  -- the newest message's time and author, kept up to date by a trigger, for sorting and the unread marks.
  last_at timestamptz not null default now(),
  last_by uuid
);
-- thread_members: who is in a group or private conversation (public ones have none).
create table if not exists public.thread_members (
  thread_id uuid not null references public.threads (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  primary key (thread_id, user_id)
);
-- thread_reads: when each login last read each conversation (only their own rows), for the unread marks.
create table if not exists public.thread_reads (
  thread_id uuid not null references public.threads (id) on delete cascade,
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  read_at timestamptz not null default now(),
  primary key (thread_id, user_id)
);
-- messages: the posts. author_name is filled in from the login (username, _GM shown as such) by a trigger.
create table if not exists public.messages (
  id bigint generated always as identity primary key,
  thread_id uuid not null references public.threads (id) on delete cascade,
  author uuid default auth.uid() references auth.users (id) on delete set null,
  author_name text,
  body text not null check (char_length(body) between 1 and 8000),
  created_at timestamptz not null default now(),
  edited_at timestamptz
);
create index if not exists messages_thread_created on public.messages (thread_id, created_at);
create index if not exists threads_last on public.threads (last_at desc);
alter table public.threads enable row level security;
alter table public.thread_members enable row level security;
alter table public.thread_reads enable row level security;
alter table public.messages enable row level security;
revoke all on public.threads, public.thread_members, public.thread_reads, public.messages from anon;
-- conversations are started through start_thread() below; members and reads and messages through the rules here.
grant select, delete on public.threads to authenticated;
grant select on public.thread_members to authenticated;
grant select, insert, update, delete on public.thread_reads to authenticated;
grant select, insert, update, delete on public.messages to authenticated;
-- in_thread(t): the signed-in login may read conversation t (public, or a member). Security definer so the rules can look
-- at members without the rules on members getting in the way.
create or replace function public.in_thread(t uuid) returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.threads x where x.id = t and (x.kind = 'public'
    or exists (select 1 from public.thread_members m where m.thread_id = t and m.user_id = (select auth.uid())))) $$;
revoke execute on function public.in_thread(uuid) from public, anon;
grant execute on function public.in_thread(uuid) to authenticated;
drop policy if exists "threads: read" on public.threads;
create policy "threads: read" on public.threads for select to authenticated using ((select public.in_thread(id)));
drop policy if exists "threads: delete" on public.threads;
-- whoever started a conversation can delete it; the owner can delete public ones (moderation).
create policy "threads: delete" on public.threads for delete to authenticated
  using (created_by = (select auth.uid()) or (kind = 'public' and (select public.is_owner())));
drop policy if exists "thread_members: read" on public.thread_members;
create policy "thread_members: read" on public.thread_members for select to authenticated using ((select public.in_thread(thread_id)));
drop policy if exists "thread_reads: own" on public.thread_reads;
create policy "thread_reads: own" on public.thread_reads for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()) and (select public.in_thread(thread_id)));
drop policy if exists "messages: read" on public.messages;
create policy "messages: read" on public.messages for select to authenticated using ((select public.in_thread(thread_id)));
drop policy if exists "messages: post" on public.messages;
create policy "messages: post" on public.messages for insert to authenticated
  with check (author = (select auth.uid()) and (select public.in_thread(thread_id)));
drop policy if exists "messages: edit own" on public.messages;
create policy "messages: edit own" on public.messages for update to authenticated
  using (author = (select auth.uid())) with check (author = (select auth.uid()));
drop policy if exists "messages: delete" on public.messages;
-- authors delete their own; the owner can delete posts in public conversations (moderation).
create policy "messages: delete" on public.messages for delete to authenticated
  using (author = (select auth.uid()) or ((select public.is_owner()) and exists (select 1 from public.threads x where x.id = thread_id and x.kind = 'public')));
-- message_touch(): stamps the author's name, marks edits, and moves the conversation's last_at / last_by.
create or replace function public.message_touch() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'INSERT' then
    new.author_name := regexp_replace(split_part(coalesce(auth.jwt() ->> 'email', ''), '@', 1), '_gm$', '_GM');
    new.created_at := now(); new.edited_at := null;
    update public.threads set last_at = now(), last_by = new.author where id = new.thread_id;
  else
    new.author_name := old.author_name; new.created_at := old.created_at; new.thread_id := old.thread_id; new.edited_at := now();
  end if;
  return new;
end $$;
drop trigger if exists messages_touch on public.messages;
create trigger messages_touch before insert or update on public.messages for each row execute function public.message_touch();
-- start_thread(kind, title, members, first message): starts a conversation with its members and first post in one step.
-- private = exactly one other person (an existing private conversation between the same two is reused); group = at least one
-- other; public = everyone (members ignored). Returns the conversation's id.
create or replace function public.start_thread(p_kind text, p_title text, p_members uuid[], p_body text)
  returns uuid language plpgsql security definer set search_path = '' as $$
declare me uuid := auth.uid(); t uuid; others uuid[];
begin
  if me is null then raise exception 'Log in to send messages.'; end if;
  if p_kind not in ('public', 'group', 'private') then raise exception 'Unknown conversation type.'; end if;
  if p_body is null or char_length(btrim(p_body)) = 0 then raise exception 'Write a message first.'; end if;
  -- the other members: real accounts only, without the sender, no repeats.
  select coalesce(array_agg(distinct u.id), '{}') into others from auth.users u where u.id = any (coalesce(p_members, '{}')) and u.id <> me;
  if p_kind = 'private' and cardinality(others) <> 1 then raise exception 'A private message goes to exactly one person.'; end if;
  if p_kind = 'group' and cardinality(others) < 1 then raise exception 'Choose at least one other person for a group.'; end if;
  if p_kind <> 'private' and coalesce(btrim(p_title), '') = '' then raise exception 'Give the conversation a title.'; end if;
  if p_kind = 'private' then
    select x.id into t from public.threads x where x.kind = 'private'
      and exists (select 1 from public.thread_members m where m.thread_id = x.id and m.user_id = me)
      and exists (select 1 from public.thread_members m where m.thread_id = x.id and m.user_id = others[1]) limit 1;
  end if;
  if t is null then
    insert into public.threads (kind, title, created_by) values (p_kind, left(nullif(btrim(p_title), ''), 120), me) returning id into t;
    if p_kind <> 'public' then
      insert into public.thread_members (thread_id, user_id) select t, x from unnest(others || me) x;
    end if;
  end if;
  insert into public.messages (thread_id, author, body) values (t, me, left(p_body, 8000));
  insert into public.thread_reads (thread_id, user_id, read_at) values (t, me, now())
    on conflict (thread_id, user_id) do update set read_at = excluded.read_at;
  return t;
end $$;
revoke execute on function public.start_thread(text, text, uuid[], text) from public, anon;
grant execute on function public.start_thread(text, text, uuid[], text) to authenticated;
-- message_directory(): everyone who can log in (players and GM accounts), for choosing whom to write to. Logins only.
create or replace function public.message_directory() returns table (id uuid, username text)
  language sql stable security definer set search_path = '' as $$
  select u.id, regexp_replace(split_part(u.email, '@', 1), '_gm$', '_GM') from auth.users u
  where u.email like '%@players.mothership.eliasmarvinney.com' order by 2 $$;
revoke execute on function public.message_directory() from public, anon;
grant execute on function public.message_directory() to authenticated;

-- ============ Session mode (the Session page, /session/) ============
-- A GM account holding the GM lock starts a live session; logged-in players join it (choosing which of their characters they
-- bring). The GM gets private session notes, compact sheets for every crew member and NPC in the session (the cast), and the
-- soundboard (/session/sound/, which plays files from the GM's own computer and stores nothing here). Everyone at the table
-- shares a session log. Only one session can be live at a time.
create table if not exists public.game_sessions (
  id uuid primary key default gen_random_uuid(),
  title text not null check (char_length(title) between 1 and 120),
  episode text check (char_length(episode) <= 80),
  status text not null default 'live' check (status in ('live', 'ended')),
  -- the GM account that started it (runs it), and its username for display.
  gm uuid default auth.uid() references auth.users (id) on delete set null,
  gm_name text,
  started_at timestamptz not null default now(),
  ended_at timestamptz
);
-- at most one live session (a unique index over a constant, only for live rows: partial unique index, PostgreSQL docs).
create unique index if not exists game_sessions_one_live on public.game_sessions ((true)) where status = 'live';
-- session_players: who has joined, and the character each brought (their own sheet, or none yet).
create table if not exists public.session_players (
  session_id uuid not null references public.game_sessions (id) on delete cascade,
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  user_name text,
  character_id uuid references public.characters (id) on delete set null,
  joined_at timestamptz not null default now(),
  primary key (session_id, user_id)
);
-- session_cast: the crew members and NPCs the GM has brought into the session (beyond the players' own characters).
create table if not exists public.session_cast (
  session_id uuid not null references public.game_sessions (id) on delete cascade,
  kind text not null check (kind in ('character', 'npc')),
  ref uuid not null,
  added_at timestamptz not null default now(),
  primary key (session_id, kind, ref)
);
-- session_gm_notes: the running GM's private notes for the session (only that GM account reads or writes them).
create table if not exists public.session_gm_notes (
  session_id uuid primary key references public.game_sessions (id) on delete cascade,
  body text not null default '' check (char_length(body) <= 100000),
  updated_at timestamptz not null default now(),
  updated_by text
);
-- session_log: the shared table log (notes, what happened); the GM and the players who joined can post while it is live.
create table if not exists public.session_log (
  id bigint generated always as identity primary key,
  session_id uuid not null references public.game_sessions (id) on delete cascade,
  author uuid default auth.uid() references auth.users (id) on delete set null,
  author_name text,
  body text not null check (char_length(body) between 1 and 4000),
  created_at timestamptz not null default now()
);
create index if not exists session_log_session on public.session_log (session_id, created_at);
alter table public.game_sessions enable row level security;
alter table public.session_players enable row level security;
alter table public.session_cast enable row level security;
alter table public.session_gm_notes enable row level security;
alter table public.session_log enable row level security;
revoke all on public.game_sessions, public.session_players, public.session_cast, public.session_gm_notes, public.session_log from anon;
grant select, insert, update, delete on public.game_sessions, public.session_players, public.session_cast, public.session_gm_notes, public.session_log to authenticated;
-- runs_session(s): the signed-in account is running session s right now (its GM, holding the GM lock), or is the owner.
create or replace function public.runs_session(s uuid) returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.game_sessions g where g.id = s
    and ((g.gm = (select auth.uid()) and public.is_gm()) or public.is_owner())) $$;
-- at_table(s): the signed-in account has joined live session s.
create or replace function public.at_table(s uuid) returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.session_players p join public.game_sessions g on g.id = p.session_id
    where p.session_id = s and p.user_id = (select auth.uid()) and g.status = 'live') $$;
-- is_live(s): session s is live.
create or replace function public.is_live(s uuid) returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.game_sessions g where g.id = s and g.status = 'live') $$;
revoke execute on function public.runs_session(uuid), public.at_table(uuid), public.is_live(uuid) from public, anon;
grant execute on function public.runs_session(uuid), public.at_table(uuid), public.is_live(uuid) to authenticated;
-- session_touch(): stamps the username (gm_name / user_name / author_name / updated_by) from the login, and the end time.
create or replace function public.session_touch() returns trigger language plpgsql security definer set search_path = '' as $$
declare u text := regexp_replace(split_part(coalesce(auth.jwt() ->> 'email', ''), '@', 1), '_gm$', '_GM');
begin
  if tg_table_name = 'game_sessions' then
    if tg_op = 'INSERT' then new.gm_name := u; new.started_at := now(); new.status := 'live'; new.ended_at := null;
    else new.gm := old.gm; new.gm_name := old.gm_name; new.started_at := old.started_at;
      if new.status = 'ended' and old.status = 'live' then new.ended_at := now(); end if;
      if old.status = 'ended' then new.status := 'ended'; new.ended_at := old.ended_at; end if; end if;
  elsif tg_table_name = 'session_players' then new.user_name := u;
  elsif tg_table_name = 'session_gm_notes' then new.updated_at := now(); new.updated_by := u;
  elsif tg_table_name = 'session_log' then new.author_name := u; new.created_at := now();
  end if;
  return new;
end $$;
drop trigger if exists game_sessions_touch on public.game_sessions;
create trigger game_sessions_touch before insert or update on public.game_sessions for each row execute function public.session_touch();
drop trigger if exists session_players_touch on public.session_players;
create trigger session_players_touch before insert or update on public.session_players for each row execute function public.session_touch();
drop trigger if exists session_gm_notes_touch on public.session_gm_notes;
create trigger session_gm_notes_touch before insert or update on public.session_gm_notes for each row execute function public.session_touch();
drop trigger if exists session_log_touch on public.session_log;
create trigger session_log_touch before insert on public.session_log for each row execute function public.session_touch();
-- rules: game_sessions
drop policy if exists "game_sessions: read" on public.game_sessions;
create policy "game_sessions: read" on public.game_sessions for select to authenticated using (true);
drop policy if exists "game_sessions: start" on public.game_sessions;
-- only a GM account holding the GM lock starts a session, as itself.
create policy "game_sessions: start" on public.game_sessions for insert to authenticated
  with check (gm = (select auth.uid()) and (select public.is_gm()));
drop policy if exists "game_sessions: run" on public.game_sessions;
create policy "game_sessions: run" on public.game_sessions for update to authenticated
  using ((select public.runs_session(id))) with check ((select public.runs_session(id)));
drop policy if exists "game_sessions: delete" on public.game_sessions;
create policy "game_sessions: delete" on public.game_sessions for delete to authenticated using ((select public.is_owner()));
-- session_players: everyone sees who is at the table; you join or leave yourself, bringing only your own character; the
-- running GM can remove anyone.
drop policy if exists "session_players: read" on public.session_players;
create policy "session_players: read" on public.session_players for select to authenticated using (true);
drop policy if exists "session_players: join" on public.session_players;
create policy "session_players: join" on public.session_players for insert to authenticated
  with check (user_id = (select auth.uid()) and (select public.is_live(session_id)) and (character_id is null or (select public.plays(character_id))));
drop policy if exists "session_players: change" on public.session_players;
create policy "session_players: change" on public.session_players for update to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()) and (character_id is null or (select public.plays(character_id))));
drop policy if exists "session_players: leave" on public.session_players;
create policy "session_players: leave" on public.session_players for delete to authenticated
  using (user_id = (select auth.uid()) or (select public.runs_session(session_id)));
-- session_cast: readable by logins; changed only by the running GM.
drop policy if exists "session_cast: read" on public.session_cast;
create policy "session_cast: read" on public.session_cast for select to authenticated using (true);
drop policy if exists "session_cast: gm" on public.session_cast;
create policy "session_cast: gm" on public.session_cast for all to authenticated
  using ((select public.runs_session(session_id))) with check ((select public.runs_session(session_id)));
-- session_gm_notes: only the GM account that started the session (not even the owner, as with guest GMs' notes).
drop policy if exists "session_gm_notes: own" on public.session_gm_notes;
create policy "session_gm_notes: own" on public.session_gm_notes for all to authenticated
  using (exists (select 1 from public.game_sessions g where g.id = session_id and g.gm = (select auth.uid())))
  with check (exists (select 1 from public.game_sessions g where g.id = session_id and g.gm = (select auth.uid())));
-- session_log: readable by logins; the running GM and the players at the table post while it is live; authors and the GM delete.
drop policy if exists "session_log: read" on public.session_log;
create policy "session_log: read" on public.session_log for select to authenticated using (true);
drop policy if exists "session_log: post" on public.session_log;
create policy "session_log: post" on public.session_log for insert to authenticated
  with check (author = (select auth.uid()) and (select public.is_live(session_id)) and ((select public.runs_session(session_id)) or (select public.at_table(session_id))));
drop policy if exists "session_log: delete" on public.session_log;
create policy "session_log: delete" on public.session_log for delete to authenticated
  using (author = (select auth.uid()) or (select public.runs_session(session_id)));

-- ============ The session clock (the starmap's and hex map's session mode; assets/sessionlink.js) ============
-- In-game time of the live session in seconds (day 1 = 0 s), set by the running GM from either map and shown to everyone.
-- Changing it follows the existing rule "game_sessions: run" (the running GM, holding the GM lock, or the owner).
alter table public.game_sessions add column if not exists clock bigint not null default 0;
alter table public.game_sessions drop constraint if exists game_sessions_clock_check;
alter table public.game_sessions add constraint game_sessions_clock_check check (clock >= 0);

-- ============ The table map (hex map p160–p161; assets/tablelink.js) ============
-- The GM's hex world, shared with the players' own browsers while a session runs. A world is about 1 MB, so it is kept in parts
-- (table_worlds, about 380,000 characters each); table_head names the current revision, so a reader never mixes two; table_state
-- holds the small live part (revealed hexes and visible markers), rewritten every few seconds during play.
-- Readers: every login. Writers: the GM on duty (is_gm(): a GM account holding the GM lock) or the site manager (is_owner()).
create table if not exists public.table_worlds (
  key text not null check (key ~ '^[A-Za-z0-9_-]{1,80}$'),   -- system-body, as the hex map keys its worlds
  rev bigint not null,                                         -- the revision (the GM's clock time in ms when sent)
  part int not null check (part >= 0 and part < 64),           -- running number of this part
  data text not null check (octet_length(data) <= 1200000),    -- the part itself (380,000 characters at most; up to 3 bytes each)
  updated_at timestamptz not null default now(),
  primary key (key, rev, part));
create table if not exists public.table_head (
  key text primary key check (key ~ '^[A-Za-z0-9_-]{1,80}$'),
  rev bigint not null,                                         -- the revision readers should take
  parts int not null check (parts between 1 and 64),           -- how many parts it has
  name text check (char_length(name) <= 200),                  -- the world's name
  link jsonb,                                                  -- {sys, bid}: the planet on the starmap
  cur text check (char_length(cur) <= 80),                     -- the sheet players open on
  t bigint,                                                    -- when the GM sent it (ms)
  bytes int,                                                   -- size of the whole world (characters)
  updated_at timestamptz not null default now());
create table if not exists public.table_state (
  key text primary key check (key ~ '^[A-Za-z0-9_-]{1,80}$'),
  s jsonb not null check (octet_length(s::text) <= 210000),    -- {seen: {sheet: "k;k;…"}, tok: {sheet: [markers]}, clock}
  st bigint not null default 0,                                -- server time of the last change (ms), set by the trigger below
  updated_at timestamptz not null default now());
-- table_state_touch(): stamps the server time on every write, so every browser compares the same clock.
create or replace function public.table_state_touch() returns trigger language plpgsql set search_path = '' as $$
begin new.updated_at := now(); new.st := (extract(epoch from clock_timestamp()) * 1000)::bigint; return new; end $$;
drop trigger if exists table_state_touch on public.table_state;
create trigger table_state_touch before insert or update on public.table_state for each row execute function public.table_state_touch();
alter table public.table_worlds enable row level security;
alter table public.table_head enable row level security;
alter table public.table_state enable row level security;
revoke all on public.table_worlds, public.table_head, public.table_state from anon;
grant select, insert, update, delete on public.table_worlds, public.table_head, public.table_state to authenticated;
drop policy if exists "table_worlds: read" on public.table_worlds;
create policy "table_worlds: read" on public.table_worlds for select to authenticated using (true);
drop policy if exists "table_worlds: gm" on public.table_worlds;
create policy "table_worlds: gm" on public.table_worlds for all to authenticated
  using ((select public.is_gm()) or (select public.is_owner())) with check ((select public.is_gm()) or (select public.is_owner()));
drop policy if exists "table_head: read" on public.table_head;
create policy "table_head: read" on public.table_head for select to authenticated using (true);
drop policy if exists "table_head: gm" on public.table_head;
create policy "table_head: gm" on public.table_head for all to authenticated
  using ((select public.is_gm()) or (select public.is_owner())) with check ((select public.is_gm()) or (select public.is_owner()));
drop policy if exists "table_state: read" on public.table_state;
create policy "table_state: read" on public.table_state for select to authenticated using (true);
drop policy if exists "table_state: gm" on public.table_state;
create policy "table_state: gm" on public.table_state for all to authenticated
  using ((select public.is_gm()) or (select public.is_owner())) with check ((select public.is_gm()) or (select public.is_owner()));
