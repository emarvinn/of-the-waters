# Logins, GM view and the approval queue (Supabase)

The player map is published from the site manager's Obsidian vault as plain files. Supabase holds the logins, the GM material (readable only by GM logins), and the queue of changes submitted for the site manager's approval.

Three kinds of login, plus visitors:

- **Visitors without a login:** explore the starmap and change their own copy in their browser. They can't send anything.
- **Players** (**Log in** in the starmap toolbar): send their changes with **Submit to GM** and see whether each submission is pending, reviewed or dismissed. They can change their own password.
- **GM accounts** (a separate login ending in `_GM`, e.g. `alex_GM`, added to the `gm` table): the starmap and chronology open in **GM view** (GM-only notes, threats and hidden entries shown, from the published GM material), and **GM resources** (`/gm/`) lists the GM documents. Their edits stay in their own browser, and **Submit to GM** sends them to the site manager's queue like a player's. **Only one person at a time** can be on a GM account: while someone is active on it, another login is refused with a message; the lock frees when they log out, or 2 minutes after their page closes. The same person keeps their player login (e.g. `alex`) for playing. GM tools and session mode controls, when built, will be for GM accounts only.
- **Site manager** (your own `_GM` account, in both the `owner` and `gm` tables): everything a guest GM has, plus, in the vault starmap (`Claude outputs\Jump Era offline\index.html`), the data panel's **Website: queue and publish**:
  - **Publish GM view:** sends the vault's full map and the documents in `data\gm-docs` (folders kept) to GM logins. The chronology page has its own **Website: publish** for the full chronology.
  - The queue: each waiting submission has **Review** (opens it in *Player changes*, where you tick and apply what to keep), **Mark reviewed** and **Dismiss**. Accepted changes reach the player site the next time the map is published.

**Crew page** (`/crew/`, the **Crew** button in the header): visitors see the roster (name, class, crew role, status, High Score). Logged-in players and GMs see every full sheet: stats, saves, Health, Wounds, Stress, armor, credits, trauma response, conditions, skills, weapons, gear, trinket and patch, relationships with crew and NPCs, notes. A player creates and edits their own characters; the GM account holding the GM lock and the site manager can edit any sheet and reassign it to another player. Sheets save automatically 2 seconds after a change; if two people save the same sheet at once, the second is told and can reload. Open sheets refresh every 15 seconds while nobody is typing in them.

**Crew assets and NPCs** (sections of the Crew page, table `crew_records`): logged-in accounts only. Assets (ship, vehicles, warrants, contracts, land holdings, investments, loans) are shared crew property: anyone logged in can add and update them; ships also track Class, Thrusters, Battle, Systems, Hull, MDMG, Fuel, Warp cores and crew capacity (Shipbreaker's Toolkit terms). NPCs have contractor-style quick stats (Combat, Instinct, Wounds, Loyalty, salary, motivation; PSG pp. 40–41) plus standing with the crew; players add the ones they meet and edit their own; the GM on duty and the site manager edit any, can mark records **GM only** (hidden from players), and can **Promote to crew**, which creates a character sheet for a chosen player (identity and notes carried over; Stats rolled fresh) and marks the NPC promoted.

Site management itself (code, publishing the player site, creating and removing accounts) happens outside any website login: on GitHub, in the Supabase dashboard and in the vault.

Logins are **usernames**. Behind each one is an email Supabase requires: `<username>@players.mothership.eliasmarvinney.com` (lower case). That address receives nothing and nothing is ever sent: Supabase's built-in email only reaches members of the Supabase team, 2 per hour. Accounts are made by the site manager.

## One-time setup

1. **Database:** Supabase dashboard > **SQL Editor** > **New query**. Paste all of `setup.sql`, then **Run**. It is safe to run again.
2. **Turn off public sign-up:** **Authentication** > **Sign In / Providers** (or Project Settings > Authentication): switch off **Allow new users to sign up**. Then only accounts you create can log in.
3. **Your accounts:** **Authentication** > **Users** > **Add user** > **Create new user**, tick **Auto Confirm User**. Make your GM account `yourname_gm@players.mothership.eliasmarvinney.com` with a strong password, and, if you also play, `yourname@players.mothership.eliasmarvinney.com`.
4. **Make your GM account the site manager and a GM:** in the SQL Editor, run (with your username):
   ```sql
   insert into public.owner (user_id) select id from auth.users where email = 'yourname_gm@players.mothership.eliasmarvinney.com' on conflict do nothing;
   insert into public.gm (user_id) select id from auth.users where email = 'yourname_gm@players.mothership.eliasmarvinney.com' on conflict do nothing;
   ```
5. **Each player:** **Add user** > **Create new user** with `playername@players.mothership.eliasmarvinney.com` and a starting password, **Auto Confirm User** ticked. Send them the username and password privately (e.g. a Discord DM); they can change the password under **Log in** > **Player account**.

6. **A GM account for a player** who will run sessions: create `playername_gm@players.mothership.eliasmarvinney.com` (step 5), then:
   ```sql
   insert into public.gm (user_id) select id from auth.users where email = 'playername_gm@players.mothership.eliasmarvinney.com' on conflict do nothing;
   ```
   To take GM access away: `delete from public.gm where user_id = (select id from auth.users where email = 'playername_gm@players.mothership.eliasmarvinney.com');` (or delete the account).
7. **If someone is stuck on a GM account** (another device holds the lock), it frees itself 2 minutes after their page closes. To free it at once:
   ```sql
   delete from public.gm_lock where user_id = (select id from auth.users where email = 'playername_gm@players.mothership.eliasmarvinney.com');
   ```
   Whoever held it is dropped back to the visitor view within 30 seconds.

If you already ran an earlier `setup.sql`, run the new one again: it adds the `owner` and `gm_material` tables and moves the queue to the owner. It is safe to run any number of times.

If **Add user** fails while sign-up is switched off, switch sign-up on, add the user, and switch it off again.

To remove a player: **Authentication** > **Users** > the user > **Delete user**. What they sent stays in the queue with their email.

## Keep the project awake

On the free plan Supabase pauses a project after 7 days with little activity. The website still works when paused (the map is plain files); only logging in and the queue stop. Resume it in the dashboard: **Resume project**. Data is kept.

## Crew continuity (Company, Ship & AI, Memorial, Ship's log)

The Crew page is organised as a company that outlives its members, in tabs: **Company · Ship & AI · Personnel · Memorial · Assets & ledger · Contacts · Ship's log**. All of it lives in `crew_records`:

| Kind | What it is | Who can change it |
|---|---|---|
| `company` | One record: name, registry, founding date, home port, partners, flagship, Bankruptcy Save, reputation, charter, notes, the **ledger** (opening balance + entries) and the ship's **service history** (kept here so it survives the ship) | Any login |
| `ai` | The ship's AI profile: name, construct type, who it was mapped from (as the crew knows it), the asset it is housed in, personality, how it speaks, directives, quirks, its opinions of crew past and present | GM on duty, owner |
| `fragment` | A piece of the AI's buried past. Hidden from players (`gm_only`) until the GM presses **Reveal to players**, which stamps the date and clears the GM's "reveal when" reminder | GM on duty, owner |
| `log` | Ship's log entries in the AI's voice (Recap, Hire, Obituary, Message, Ship status, Note). New entries start as drafts (`gm_only`); **Promote to crew** and **Write obituary** create drafts automatically | GM on duty, owner |

Character sheets gained **Joined the company** and a date of loss (filled in automatically when Status leaves Active). Dead and retired characters move from Personnel to the **Memorial**, which also shows what the AI thought of them. **Player records** (Personnel tab) list each player's characters, total sessions survived and best High Score; usernames come from `crew_players()`, which lists only accounts that own a sheet. Asset type **AI core** lets the AI move to a new hull.

## Crew locations and ship schematics (the hex map link)

- **`crew_positions`**: where each crew member is, one row per character sheet: `place` = `{where: 'ship' | 'world' | 'note', label, ...}`. `label` is the line the Crew page shows; the other fields are the hex map's, to put the token back. No row means **aboard the flagship**. Players move their own characters; the GM on duty and the owner move anyone. Shown on roster cards, in each sheet (with a typed **Set** and **Back aboard**) and in **Who's where** on the Ship & AI tab.
- **`ship_schematics`**: one deck plan per ship asset, in the hex map's own JSON (up to 2 MB). Readable when its ship is; editable by any login for a shared ship, by the GM on duty and the owner for a GM-only one.
- **`assets/crewlink.js`** gives the hex map `window.OTWCrew`: `ready`, `characters()`, `positions()`, `setPosition(id, place)`, `clearPosition(id)`, `ship(assetId)`, `saveShip(assetId, json)`, `onChange(callback)`, `refresh()`. The website build of `starmap/hex.html` loads it (`tools/build_all.py`); the artifact and the offline edition don't, and the hex map then works as before.
- **Hex map side** (ship mode at `starmap/hex.html#ship-<assetId>`, tokens linked to sheets, players moving their own): built by the hex map chat, live since commit 138d38f. Schematics are saved as `{kind:'otwship', v:1, ob, type, maps}` (crew markers are never stored in them); places are `{where:'ship', asset, lvl, k, pk?, label}` or `{where:'world', sys, bid, lvl, la, lo, label}` (latitude and longitude in radians). The **Ship schematic** buttons open it (`SHIP_MODE` in `crew/index.html`).

## Feedback, the Inbox and Messages

- **Feedback button** (`assets/feedback.js`) on every page: on the regular pages it floats bottom right; on the starmap it sits in the bottom toolbar next to Log in; on the hex map it floats bottom left. Anyone can send, visitors included (no account needed): kind (design suggestion, feature request, something broken, other), the note, and for visitors an optional name and contact. It goes through `submit_feedback()`, the only way into the `feedback` table, which limits sending (see the register). Logged-in senders see their earlier notes **and** map change requests, with the site manager's replies, in the same box.
- **Inbox** (`/inbox/`), only for the account in the `owner` table, which should be your `elias_GM` account (step 4 of the setup above). Two tabs: **Feedback** and **Map change requests** (the `proposals` queue). For each: status (feedback new / seen / planned / done / declined; requests pending / reviewed / dismissed), a reply the sender sees under their Feedback button, Delete, and **Message them** for logged-in senders. Applying a map change still happens in the vault starmap (**Website: queue and publish** → Review). The header shows **Inbox** with the number of new notes plus pending requests.
- **Messages** (`/messages/`), logins only: **public** conversations (every login reads and replies), **group** (people you choose) and **private** (one other person; writing again to the same person adds to the same conversation). Unread conversations get a dot, and the header's **Messages** link shows how many. Authors can edit and delete their own posts; whoever started a conversation can delete it; the site manager can remove posts and conversations in public ones. Private and group conversations are hidden from everyone else on the site, the site manager included (as with guest GMs' notes, the Supabase dashboard can still see them: "hidden only"). Tables `threads`, `thread_members`, `thread_reads`, `messages`; functions `start_thread()`, `message_directory()`, `in_thread()`.

## Session mode (`/session/`) and the soundboard (`/session/sound/`)

- **Starting:** a GM account holding the GM lock opens **Session** in the header and starts a session (title, episode). Only one session can be live at a time (`game_sessions_one_live`); the header shows **Session LIVE** to every login while it runs.
- **Joining:** logged-in players open Session and **Join**, bringing one of their own living characters (or none). They see their own compact sheet (Health, Wounds, Stress buttons), who is at the table, and the shared **session log**, which they can add to. They can leave at any time.
- **The running GM** (the account that started it, while it holds the GM lock; the site manager has the same controls) gets four tabs:
  - **Table:** compact sheets (Stats, Saves, Health, Wounds, Stress, Armor, Conditions; NPCs with Combat, Instinct, Loyalty, Wounds) for every character at the table and every crew member or NPC the GM brings in, with buttons that save straight to the Crew page's records. Health stays within 0..max, Wounds within 0..max, Stress not below its minimum. Clicking a character's name (or **Full sheet**) opens their full Crew page sheet in a panel over the session (`/crew/?embed=1#sheet=<id>`: the Crew page with everything but that sheet hidden), with **Open in a new tab** and **Back to the session**; players get the same on their own card. Closing the panel refreshes the compact cards.
  - **Notes:** private session notes, saved as you type; only the GM account that started the session can read them (not even the site manager, as with guest GMs' notes; "hidden only").
  - **Sound:** opens the soundboard in its own window.
  - **Log:** the shared session log.
  - **End session:** ends it for everyone and, if ticked, puts the session log into the Ship's log as a draft Recap.
- **Soundboard:** plays sound files from the GM's own computer (choose a folder, for example a sounds folder in the vault). Nothing is uploaded or stored on the site. Ambient beds loop and fade in and out (one at a time, or layered); one-shots are a pad grid on keys 1–0 and Q–P; Esc stops everything. Files in a folder named ambient / ambience / atmos / beds / loops / music start as beds, anything else as one-shots; ⇄ switches a sound, remembered in that browser. In Chrome and Edge the folder is remembered and only needs permission again. Players hear it through Discord: share the window with application audio, or use Kenku FM. Other pages can trigger sounds later through `BroadcastChannel('otw-sound')` with `{pad: name}` or `{bed: name, on}`.
- **The GM lock is site-wide** (since 2026-12-07): only one GM account can be logged in on the whole site at a time, and only one person on it. Another GM account trying to log in is told who holds the seat and is refused; it gets in once that GM logs out or 2 minutes after their page closes. **The site manager's account (`elias_GM`, the `owner` table) takes over**: logging in boots any other GM account, whose page loses GM access at its next check-in (within 30 seconds) and is logged out of GM. A session that GM was running carries on, and the site manager can run or end it.
- **The maps follow the session** (since 2026-12-08): `assets/sessionlink.js` gives the starmap and hex map `window.OTWSession` (`ready`, `live()` → `null` or `{id, gm, clock, title, episode}`, `setClock(seconds)`, `onChange(callback)`, `refresh()`), as the hex map chat asked. While a session is live, both maps are in session mode for every logged-in viewer; the running GM moves the in-game clock there (Round, Turn, Next turn), it is saved on the session (`game_sessions.clock`, seconds, day 1 = 0 s) and every viewer's maps follow within about 5 seconds. The Session page shows the clock ("Day 2, 14:05") and links to both maps. Visitors, and the artifact and offline editions, keep the maps' own local Session switch. The site build adds the script to `starmap/hex.html` (`tools/build_all.py`) and to the starmap and chronology (`tools/sandbox.html`).
- Tables `game_sessions` (with `clock`), `session_players`, `session_cast`, `session_gm_notes`, `session_log`; functions `runs_session()`, `at_table()`, `is_live()`.

## Parameter register

| Parameter | Value | Source | Role |
|---|---|---|---|
| Project URL | `https://vgkgehmgazgiiqeahnxl.supabase.co` | Supabase dashboard > Connect, given by the GM 2026-12-05 | Where the site and the vault page send logins and queue requests (`tools/sandbox.html`, `tools/vaultshim.js`) |
| Publishable key | `sb_publishable_OjBb_…LEibj` (full value in the two files above) | Same; public by design: [Supabase API keys](https://supabase.com/docs/guides/api/api-keys) | Identifies the project; what it may do is limited by the rules in `setup.sql` |
| supabase-js | 2.119.0 (`assets/vendor/supabase.js`, MIT, `assets/vendor/supabase-js-LICENSE.txt`) | npm `@supabase/supabase-js`, published 2026-11-04 | Login and database calls in the browser |
| Library address for the vault page | `https://mothership.eliasmarvinney.com/assets/vendor/supabase.js` | Choice: the vault page is opened from disk and the queue needs internet anyway, so it loads the library from the site rather than carrying 220 KB | Loaded the first time **Player queue** is opened |
| Session storage keys | `otw-auth` (site), `otw-gm-auth` (vault page) | Choice; supabase-js `auth.storageKey` | Keep players and the GM signed in between visits, separately |
| Login method | Email + password, no emails sent | Supabase built-in email: 2 per hour, team members only ([SMTP docs](https://supabase.com/docs/guides/auth/auth-smtp), checked 2026-12-05) | Accounts made in the dashboard |
| Minimum new password | 8 characters | Choice (common minimum); Supabase's own minimum, set under Authentication, applies as well | Checked before a player's password change |
| Submission size cap | 2 MB | Choice: well above a full player edit set (the whole player map snapshot is about 0.6 MB, measured 2026-12-05), small enough to stop abuse | `payload` check in `setup.sql` |
| Name length cap | 80 characters | Choice | `author_name` check |
| Map key cap | 40 characters | Choice; keys are like `otw-starmap` | `map` check |
| Queue statuses | pending, reviewed, dismissed | Choice | `status` check |
| Login domain | `players.mothership.eliasmarvinney.com` | Choice: a sub-domain of the site's own domain, so the made-up addresses can't belong to anyone else; it needs no mail set-up because nothing is sent | Username ↔ email in `tools/shim.js`, `gm/index.html`, `tools/vaultshim.js` |
| GM username suffix | `_GM` (any case) | The site manager's choice, 2026-12-05 | Naming only; GM access comes from the `gm` table |
| GM lock lapse | 2 minutes without a heartbeat | Choice: long enough to survive a slow connection or a background tab (browsers may slow timers in hidden tabs to about once a minute; guess, not verified for every browser), short enough that a closed tab frees the account quickly | `interval '2 minutes'` in `is_gm()` and `claim_gm_lock()` |
| GM heartbeat | every 30 seconds | Choice: four beats per lapse period | `HEARTBEAT_MS` in `tools/shim.js`; `gm/index.html` |
| Crew sheet fields | Stats, Saves, Health, Wounds, Stress, Minimum Stress, armor and AP, credits, trauma response, skills by tier, Panic conditions, loadout, trinket, patch, High Score | Player's Survival Guide pp. 4–9, 18–23 (game terms only; page references instead of rules text) | `/crew/` sheet |
| New sheet defaults | Stress 2, Minimum Stress 2, Wounds 0 of 2, High Score 0 | PSG pp. 4–6 (character creation) | `blank()` in `crew/index.html` |
| Crew roles, relationship standings | Captain, Pilot, … ; Ally … Owed by them | Choice (campaign); free text allowed for roles | `/crew/` sheet |
| Debt note | a significant debt adds 1 Minimum Stress | Warden's Operations Manual pp. 50–51 (referenced, not quoted) | Shown under Relationships |
| Autosave delay / refresh | 2 s after the last change / every 15 s while idle | Choice: quick enough for a live session, light on the free plan | `AUTOSAVE_MS`, `POLL_MS` in `crew/index.html` |
| Sheet size cap | 200 KB | Choice | `characters.data` check |
| Session id | the `session_id` claim of the Supabase access token | [Supabase JWT fields](https://supabase.com/docs/guides/auth/jwt-fields), checked 2026-12-05 | Tells two devices on the same account apart |
| GM material piece size | about 400 KB per row | Choice: the full GM map is about 2.3 MB (hex worlds 1.6 MB, planetary systems 0.6 MB, measured 2026-12-05 on the vault's offline edition), so it goes up in several rows to keep each request small | `PART_BYTES` in `tools/vaultshim.js` |
| GM material keys | `starmap`, `chronology`, `docs` | Choice; the website derives `starmap` and `chronology` from each page's snapshot key | `gm_material.key` |
| GM view storage key | `otw-starmap-gm` (and `otw-chronology-gm`) | Choice: keeps GM-view edits apart from player-view edits in the same browser | `tools/shim.js` |
| GM documents | `Jump Era offline\data\gm-docs`, Markdown, sub-folders kept | Choice: refreshed by Claude from the vault notes before a publish | `gmDocs()` in `tools/vaultshim.js`; `/gm/` page |
| marked | 18.2.0 (`assets/vendor/marked.umd.js`, MIT, `assets/vendor/marked-LICENSE.txt`) | npm `marked`, published 2026-11-09 | Renders the GM documents; raw HTML in them is shown as text |
| Pause rule | 7 days of low activity (free plan) | [Supabase: Project pausing](https://supabase.com/docs/guides/platform/free-project-pausing), checked 2026-12-05 | Why the queue can be asleep after a break |
| Record kinds | `asset`, `npc`, `company`, `ai`, `fragment`, `log` | Choice | `crew_records_kind_check` |
| High Score | sessions a character has survived | Player's Survival Guide p. 18 (referenced, not quoted) | Player records sum and compare it per player |
| Memorial contents | name, High Score, what killed them | Warden's Operations Manual, "Make every death count" (referenced, not quoted) | Memorial tab |
| Bankruptcy Save | owner-operator company's yearly or quarterly roll, starts at 2d10+10 | Shipbreaker's Toolkit p. 41 (referenced, not quoted) | Company profile field; typed in by the crew |
| Word lists | service history kinds, memory types, log entry types | Choice (campaign) | `HKINDS`, `FTYPES`, `LTYPES` in `crew/index.html` |
| Location refresh for the hex map | every 10 s while something listens | Choice: fast enough to follow a session, light on the free plan | `POLL_MS` in `assets/crewlink.js` |
| Default location | aboard the flagship (the company's flagship, else the first ship not Lost) | The user, 2026-12-06 | `locOf()` in `crew/index.html` |
| Who moves tokens | players their own characters; the GM on duty and the owner anyone | The user, 2026-12-06 | `crew_positions` rules; `canMove` |
| Position size cap | 8 KB | Choice: a token's place is a few hundred bytes | `crew_positions.place` check |
| Schematic size cap | 2 MB | Choice: the vault's hex worlds total about 1.6 MB for every planet (measured 2026-12-05); one ship is far smaller | `ship_schematics.data` check |
| Typed location length | 200 characters | Choice | Set button on a sheet |
| Ship mode switch | `SHIP_MODE` true (hex map ship mode live since 138d38f) | Hex map chat, 2026-12-06 | `crew/index.html` |
| Feedback note length | 4,000 characters | Choice: room for a detailed suggestion, small enough to read | `feedback.body` check; `MAX` in `assets/feedback.js` |
| Feedback sending limits | 5 an hour per visitor address, 30 an hour for all visitors together, 20 an hour per login | Choice: stops a flood (the free plan's database is small) without getting in the way of real use; raise in `submit_feedback()` if needed | `submit_feedback()` |
| Visitor address for the limits | first of the `cf-connecting-ip`, `x-real-ip`, `x-forwarded-for` request headers, kept only as `md5(address + date)` | Guess, not verified: that Supabase passes the visitor's address in one of these headers. If none arrives, only the overall limits apply (still safe). Check: send six notes from one browser within an hour; the sixth should be refused | `submit_feedback()` |
| Spam trap | a hidden "Leave this empty" field; if filled, nothing is sent | Common "honeypot" practice; choice | `assets/feedback.js` |
| Message length | 8,000 characters | Choice | `messages.body` check; `MAX_LEN` in `messages/index.html` |
| Messages refresh | every 10 s while the page is visible, and at once when it comes back into view | Choice: quick enough for chat between sessions, light on the free plan | `POLL_MS` in `messages/index.html` |
| Messages shown per conversation | latest 500 | Choice | `MAX_MSGS` in `messages/index.html` |
| Header counts refresh | every 60 s, and when a tab comes back into view | Choice | `COUNT_MS` in `assets/auth.js` |
| Live sessions at once | 1 | The user, 2026-12-07 ("start a session … players can join") | `game_sessions_one_live` |
| Session page refresh | every 8 s while visible, and at once when the tab comes back | Choice: trackers and the log stay current during play | `POLL_MS` in `session/index.html` |
| GM notes autosave | 2 s after typing stops | Choice (same as the sheets) | `NOTES_MS` in `session/index.html` |
| GM notes length | 100,000 characters | Choice | `session_gm_notes.body` check |
| Session log entry length | 4,000 characters | Choice | `session_log.body` check |
| Tracker limits | Health 0..Max Health; Wounds 0..Max Wounds (2 for characters, 1 for NPCs if blank); Stress not below Minimum Stress (2 if blank) | Player's Survival Guide pp. 4–5 (starting Wounds, Minimum Stress; referenced, not quoted) | `bump()` in `session/index.html` |
| Conditions list | Coward, Frightened, Nightmares, Loss of Confidence, Deflated, Doomed, Haunted, Spiraling | The Panic table's conditions (as on the Crew page) | `CONDITIONS` in `session/index.html` |
| Soundboard bed folders | ambient, ambience, atmos…, beds, loops, music | Choice | `BEDDIR` in `session/sound/index.html` |
| Soundboard keys | 1–0, Q–P for the first 20 one-shots; Esc stops all | Choice | `KEYS` in `session/sound/index.html` |
| Soundboard fade | 3 s default (0–8 s slider) | Choice: smooth changes between scenes | `fadeS` in `session/sound/index.html` |
| Audio file types | mp3, ogg, oga, opus, wav, m4a, aac, flac, webm | What current browsers play (MDN, media formats) | `AUDIO` in `session/sound/index.html` |
| GM accounts logged in at once | 1 on the whole site; the owner's account takes over from any other | The user, 2026-12-07 | `claim_gm_lock()` |
| Session clock refresh in the maps | every 5 s while visible, at once when the tab comes back or the GM's own tabs change it | Choice: players' maps follow the GM within seconds; one small request per open map | `POLL_MS` in `assets/sessionlink.js` |
| Session clock | seconds since day 1, 00:00 (not negative) | The hex map chat's contract (2026-12-08) | `game_sessions.clock` |


## The table map (assets/tablelink.js; hex map p160–p161; added by the hex map chat, 2026-12-17)
| Parameter | Value | Reason | Meaning |
|---|---|---|---|
| POLL_MS | 4,000 ms | Choice: reveals reach players within about 5 s; two small reads per check | How often each open hex map checks shared worlds and their live part |
| PART | 380,000 characters | Choice: under the 1.2 MB per-row cap even at 3 bytes a character; a 1 MB world is 3 parts | Size of each stored part of a shared world |
| table_state size | 210,000 bytes | The hex map keeps its live part under 190,000 characters | Largest live part a write may hold |
Tables: `table_worlds` (key, rev, part, data), `table_head` (current revision per world), `table_state` (live part, `st` stamped by the server). Readers: every login; writers: `is_gm()` or `is_owner()`.
