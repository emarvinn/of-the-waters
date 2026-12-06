# Player logins and the approval queue (Supabase)

The website's map is published from the GM's Obsidian vault as plain files. Supabase holds only two things: player logins, and the queue of map changes players submit for the GM's approval.

- **Visitors without a login:** explore the starmap and change their own copy in their browser. They can't send anything.
- **Logged-in players** (**Player log in** in the starmap toolbar): send their changes with **Submit to GM** and see whether each submission is pending, reviewed or dismissed. They can change their own password.
- **GM:** in the vault starmap (`Claude outputs\Jump Era offline\index.html`), the data panel at the bottom left has **Player queue**. Sign in with the GM account; each waiting submission has **Review** (opens it in *Player changes*, where you tick and apply what to keep), **Mark reviewed** and **Dismiss**. Accepted changes reach the website the next time the map is published.

No emails are sent: Supabase's built-in email only reaches members of the Supabase team and only 2 per hour, so accounts use email + password, made by the GM.

## One-time setup

1. **Database:** Supabase dashboard > **SQL Editor** > **New query**. Paste all of `setup.sql`, then **Run**. It is safe to run again.
2. **Turn off public sign-up:** **Authentication** > **Sign In / Providers** (or Project Settings > Authentication): switch off **Allow new users to sign up**. Then only accounts you create can log in.
3. **Your GM account:** **Authentication** > **Users** > **Add user** > **Create new user**. Your email, a strong password, tick **Auto Confirm User**.
4. **Make it the GM:** in the SQL Editor, run (with your email):
   ```sql
   insert into public.gm (user_id) select id from auth.users where email = 'you@example.com' on conflict do nothing;
   ```
5. **Each player:** **Add user** > **Create new user** with their email and a starting password, **Auto Confirm User** ticked. Send them the password privately (e.g. a Discord DM); they can change it under **Player log in** > **Player account**. The email never receives anything, it is just their login name.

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
| Pause rule | 7 days of low activity (free plan) | [Supabase: Project pausing](https://supabase.com/docs/guides/platform/free-project-pausing), checked 2026-12-05 | Why the queue can be asleep after a break |
