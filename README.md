# Of the Waters

Player-facing site for a Mothership campaign set in the Jump Era (3249), served by GitHub Pages.

- `index.html`: home page
- `_episodes/`: one Markdown file per session (copy `_templates/episode.md`); images go in `assets/episodes/`
- `starmap/`: player edition of the starmap, a snapshot of the GM's map, with the hex survey map built in (`starmap/hex.html`; a planet's profile opens it). Visitors can edit their own copy as a sandbox: changes stay in their own browser (**Reset to the GM's map** clears them) and they can't send them anywhere. Players with an account from the GM use **Player log in** to submit their changes to the GM's approval queue; see `supabase/README.md`.
- `chronology/`: read-only setting timeline
- `world-classes/`: the world-classification reference
- `gm/`: GM resources, shown only to GM logins (content fetched after login)
- `crew/`: the Crew page, organised as a company that outlives its crew (company, ship and its AI, personnel, memorial, assets and ledger, contacts, ship's log; crew locations)
- `session/`: session mode (a GM starts a live session, players join; table sheets, GM notes, session log) and `session/sound/`, the GM's soundboard
- `inbox/`: the site manager's Inbox (feedback from the Feedback button and map change requests, with replies)
- `messages/`: Messages for logins (public, group and private conversations)
- `assets/feedback.js`: the Feedback button on every page
- `assets/sessionlink.js`: `window.OTWSession`, the bridge that puts the starmap and hex map into session mode with the live session's shared clock (see `supabase/README.md`)
- `assets/crewlink.js`: `window.OTWCrew`, the bridge the hex map uses to link crew tokens to character sheets and to load and save ship schematics (see `supabase/README.md`)
- `assets/auth.js`: the site-wide login (header button on every page, login panel on the homepage)
- `supabase/`: setup for logins, GM material and the approval queue (`setup.sql`, `README.md`); not published

The starmap, chronology and world-class pages are generated from the GM's working copies; notes marked GM-only are left out.

Everything the pages need is in the repository: three.js, supabase-js and marked in `assets/vendor/`, the fonts in `assets/fonts/`. The only other site contacted is the Supabase project, and only when a player logs in.

`tools/build_all.py` builds the player site (`site`, using `tools/build.py`), the GM's offline edition for the vault (`offline`, with `tools/vaultshim.js`) and the engine-only starmap (`engine`).

## Licensing

This repository uses two licenses.

**Code: MIT** (`LICENSE`). The site templates and styles (`_layouts/`, `assets/site.css`), the build tools (`tools/`), and the program code of the starmap, chronology and world-class pages.

**Campaign content: CC BY-NC 4.0** (`LICENSE-CONTENT.md`). Everything written or made for the campaign: the episodes and their images (`_episodes/`, `assets/episodes/`), the text of the home page, and the setting material inside the starmap and chronology (system names, sectors, notes, planetary systems, objects, jump routes and timeline entries). You may share and adapt it for non-commercial purposes, with credit to the author and a link to the license.

**Third-party material** keeps its own terms and is credited on the site's Credits page:

- Mothership is a trademark of Tuesday Knight Games. This is an unofficial fan campaign, not affiliated with or endorsed by them; the site reproduces none of their text or art and does not use their logo.
- Terminology and ideas from the Orion's Arm Universe Project (https://orionsarm.com), used with permission: the NoLWoCS and EWoCS world classifications, and alien biochemistry, ecology and exotic-life concepts in the planetary profiles. One catch-all credit on the Credits page covers all of it. Never copy their text beyond a short phrase or a technical term; write everything in our own words. Orion's Arm content belongs to the project and its contributors.
- Star data from the HYG database (Hipparcos, Yale, Gliese, Gaia); known exoplanets from the Open Exoplanet Catalogue and NASA Exoplanet Archive; three.js (MIT, `assets/vendor/three-LICENSE.txt`); supabase-js (MIT, `assets/vendor/supabase-js-LICENSE.txt`); fonts Chakra Petch, IBM Plex and Barlow under the SIL Open Font License (`assets/fonts/OFL.txt`).

Never add module or rulebook text, maps or art from Tuesday Knight Games or other publishers here: write episode recaps in your own words.
