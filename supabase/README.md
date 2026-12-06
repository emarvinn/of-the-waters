# Logins, GM view and the approval queue (Supabase)

The player map is published from the site manager's Obsidian vault as plain files. Supabase holds the logins, the GM material (readable only by GM logins), and the queue of changes submitted for the site manager's approval.

Three kinds of login, plus visitors:

- **Visitors without a login:** explore the starmap and change their own copy in their browser. They can't send anything.
- **Players** (**Log in** in the starmap toolbar): send their changes with **Submit to GM** and see whether each submission is pending, reviewed or dismissed. They can change their own password.
- **GM accounts** (a separate login ending in `_GM`, e.g. `alex_GM`, added to the `gm` table): the starmap and chronology open in **GM view** (GM-only notes, threats and hidden entries shown, from the published GM material), and **GM resources** (`/gm/`) lists the GM documents. Their edits stay in their own browser, and **Submit to GM** sends them to the site manager's queue like a player's. **Only one person at a time** can be on a GM account: while someone is active on it, another login is refused with a message; the lock frees when they log out, or 2 minutes after their page closes. The same person keeps their player login (e.g. `alex`) for playing. GM tools and session mode controls, when built, will be for GM accounts only.
- **Site manager** (your own `_GM` account, in both the `owner` and `gm` tables): everything a guest GM has, plus, in the vault starmap (`Claude outputs\Jump Era offline\index.html`), the data panel's **Website: queue and publish**:
  - **Publish GM view:** sends the vault's full map and the documents in `data\gm-docs` (folders kept) to GM logins. The chronology page has its own **Website: publish** for the full chronology.
  - The queue: each waiting submission has **Review** (opens it in *Player changes*, where you tick and apply what to keep), **Mark reviewed** and **Dismiss**. Accepted changes reach the player site the next time the map is published.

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
| Session id | the `session_id` claim of the Supabase access token | [Supabase JWT fields](https://supabase.com/docs/guides/auth/jwt-fields), checked 2026-12-05 | Tells two devices on the same account apart |
| GM material piece size | about 400 KB per row | Choice: the full GM map is about 2.3 MB (hex worlds 1.6 MB, planetary systems 0.6 MB, measured 2026-12-05 on the vault's offline edition), so it goes up in several rows to keep each request small | `PART_BYTES` in `tools/vaultshim.js` |
| GM material keys | `starmap`, `chronology`, `docs` | Choice; the website derives `starmap` and `chronology` from each page's snapshot key | `gm_material.key` |
| GM view storage key | `otw-starmap-gm` (and `otw-chronology-gm`) | Choice: keeps GM-view edits apart from player-view edits in the same browser | `tools/shim.js` |
| GM documents | `Jump Era offline\data\gm-docs`, Markdown, sub-folders kept | Choice: refreshed by Claude from the vault notes before a publish | `gmDocs()` in `tools/vaultshim.js`; `/gm/` page |
| marked | 18.2.0 (`assets/vendor/marked.umd.js`, MIT, `assets/vendor/marked-LICENSE.txt`) | npm `marked`, published 2026-11-09 | Renders the GM documents; raw HTML in them is shown as text |
| Pause rule | 7 days of low activity (free plan) | [Supabase: Project pausing](https://supabase.com/docs/guides/platform/free-project-pausing), checked 2026-12-05 | Why the queue can be asleep after a break |
