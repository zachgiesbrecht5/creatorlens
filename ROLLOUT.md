# Rolling out the P0 work

The new detectors do nothing until a switch is turned on. Each step below has its own undo.

These changes take effect on deploy, with no switch:

- Every print, PDF, share page and extension panel says how many posts were read and where reading stopped. Old Instagram scans that read fewer posts than the limit say "Read 183 posts. Whether older ones exist was not recorded": nobody wrote it down at the time.
- An unsure caption no longer renames a known brand for everyone. "(?)" appears only on the print of the creator whose posts are unsure. Names set by the brand's own site, or locked, are left alone.
- A brand with disclosed deals from two or more creators is sent to review instead of being hidden.
- What a person confirms on the review list stays as they left it when the creator is scanned again. A post they call "not a deal" does not come back as unsure; if a later reading is sure of a new brand on it, that goes to review.
- Ordinary words in the learned-names list ("Everyone", "Based") are no longer used, and names past the first 1,000 now load. Prints can gain or lose a line when a creator is next scanned.
- When the model gives no answer, a creator keeps the lane they had.
- An Instagram page with fewer posts than usual no longer ends the scan.
- Pitch status follows the sheet's verdict (FAIR GAME or EXCLUDE) and is shared by everyone in the organisation except roster creators.
- A guessed website has to look like the brand's. A brand with more than 1,000 deals gets its full count. The monthly report counts every deal instead of the first 1,000, so its numbers change.
- A short background scan no longer counts as a fresh print, in the search box or on the batch page, so opening one runs a full scan (and costs outside accounts a credit).
- The share pictures for a print and for the monthly report are drawn again. They used to fail whenever there was something to show.
- Watched accounts that Instagram says do not exist are left alone for thirty days after three failed tries, and named on `/queue`. They used to fail every night and take places from creators who can be read.
- The watch list reports a brand as new only when its last deal is less than 60 days old.
- On a print with more than 18 brands, the timeline shows the 18 with the latest deals. It used to show the 18 earliest.
- Brand names with accents are filed with the letter kept ("L'Oréal" under `loreal`). No stored brand is affected.
- A brand is no longer folded away on a print only because its website did not answer: when a post says it paid, it stays, marked "unverified". Websites that did not answer are looked up again after a month, one at a time and only while no scan is waiting. Well-known companies come back this way: many turn our server away. Migration 0083 does the same for the brand index when two creators or more were paid.
- A brand is hidden for everyone as "creator-owned" only when no other creator has a deal with it. Otherwise the owner's posts come off the owner's print and the brand stays. A name that only contains the creator's name ("Coach", "Incogni Tidewell") is no longer marked.

## Before anything is deployed

`dev/up.sh` and `node dev/check.mjs` run this whole plan on a local copy: a real Postgres with every migration, the real API server, invented creators. It scans with no switches, has a person settle two posts, compares the detectors, switches, reads Meta's labels, switches back, rolls the database back under a running worker and runs the repair scripts. See `dev/README.md`.

**The safety net.** Supabase keeps a daily backup of the whole database for seven days on the Pro plan (Database > Backups in its dashboard). Check that last night's is there before step 2. The app's own nightly export covers eight tables, the two largest of them only after step 3. The morning after, read it back with `scripts/restore-backup.mts <day>`: it checks every file against the night's manifest and writes nothing. The same script copies a backup into another database, which `dev/check.mjs` does on the local copy: save, empty the tables, restore, compare row for row. People's accounts are not in it, so in a database that does not know them "who added this" is left empty and roster entries are skipped; the script says how many.

## Order

1. **Security patch first, by itself.** Done on 30 December 2026: Next.js 15.5.31, and the unused image endpoint is closed. No migration, no switch.
   Undo: roll back the web deploy in Railway.
2. **Migrations 0078 to 0083.** Additive columns, new empty tables and one wider view. The running app ignores them, with one exception: 0083 adds brands to its brand index at once: those that two or more creators named as a sponsor and whose website did not answer. 0081 changes nothing in production: it writes down a table that was made there by hand, so the database can be rebuilt from this repository. The numbers start at 0078 because 0076 and 0077 belong to the CRM work on the `revenue-system` branch and are in the production database already; neither set needs the other.
   Undo: undo steps 9 and 6 if they were used, roll back both deploys, then run the matching files in `supabase/rollbacks/`, newest first. The other way round, the running app keeps asking for columns that are gone, and the repairs lose the notes they are undone from. 0079's rollback also brings back any row the new detector retired.
3. **Merge `sponsorprint-p0`.** Web and worker can deploy in either order, before or after step 2: both check what the database has.
   Railway: the worker only redeploys when files under `apps/worker/` change. Add `/packages/engine/**` to the watch paths of both services, or fixes to the detector will be skipped silently.
   Undo: roll back the deploy.
4. **Run the detectors side by side.** On the worker set `IG_DETECTOR=shadow` and `YT_DETECTOR=shadow`. Prints stay as they are; disagreements appear on `/queue` with a "which is right?" button. A verdict is cleared when either reading changes, so after a detector update the changed posts are asked again.
5. **Switch.** When enough disagreements are judged, set `IG_DETECTOR=v2`. Before `YT_DETECTOR=v2`, score the YouTube reader on new videos: it was changed after the last round that had any (see Measuring). Then `SUPERSEDE_STALE=on`, which takes rows off a print when the post was read again and no longer matches. It holds back, and raises an alert, when a detector would take back more than a tenth of its own rows at once, and it never takes back a deal that Instagram's label proved in a scan that could not read the labels.
   Undo, in this order: set both detectors to `v1` and leave `SUPERSEDE_STALE=on`; re-scan every creator who has rows with `detector = 'v2'`; then turn `SUPERSEDE_STALE` off. That removes what only the new detector had found and brings back what it had retired. Rows that rest on Instagram's label are left alone by `v1`, so take them off with
   `update partnerships set status = 'rejected', status_reason = 'superseded:label' where signal_type like '%Instagram label%' and status = 'auto';`
   To bring back retired rows without re-scanning: `update partnerships set status = 'auto', status_reason = null where status = 'rejected' and status_reason like 'superseded%';`
6. **Un-hide real sponsors:** `supabase/ops/01-restore-real-sponsors.sql`, after steps 2 and 3 are live. 104 names the classifier called "not a company", and five (Coach, Chase, Ashley, Gemini, Welch's) it took for a creator's own brand. Undo script beside it.
7. **Re-file lanes:** `supabase/ops/02-refile-lanes.sql`, after step 3 is live and the model account has credit. Undo script beside it.
   The undo scripts for 6, 8 and 9 put back what the script changed; a name or note the worker has changed since then stays changed.
8. **Take "(?)" off 67 known names** so they return to the leaderboard: `supabase/ops/03-unmark-known-names.sql`, after step 3 is live. Undo script beside it.
9. **File 1,151 second records under their company**: `supabase/ops/04-merge-second-records.sql`, after step 6 (it shows Chase, Bootdev and Factor again, and a pair whose main record is hidden is skipped). Examples: "Demcoproducts" (Demco), "Incogni Microsoft" (Incogni and the next words of the caption), "Better Mortgage" (BetterHelp, renamed after somebody else's website). It takes about two seconds.
   Then restart the worker: it keeps the list of pairs for ten minutes, and until it reads the new one a scan still files its finds under the second name. The old reader makes new names like these with every scan, so run the script again now and then until step 5 is done. It only moves what is new, and lists the names it caught by how they begin: look those over, and take a wrong one back with `select unmerge_brands('itskey');`. Undo script for all of it beside it (about fifteen seconds): a post somebody has judged since then keeps their answer.
   One pair by hand: `select merge_brands('demcoproducts', 'demco');`. Keys are the name in lower case, letters and digits only. Adding a line to `brand_merges` yourself is not enough: the old deals would stay under the second name.

## Switches (worker)

| Setting | Values | Unset means |
|---|---|---|
| `IG_DETECTOR`, `YT_DETECTOR` | `v1`, `shadow`, `v2` | `v1`, as today |
| `SUPERSEDE_STALE` | `on` | nothing is retired |
| `STORE_CAPTIONS` | `on` | captions are read and thrown away, as today |
| `IG_DEEP_POSTS` | a number from 250 to 2000 | 250 posts, as today. Applies to roster creators and to prints a person asks for, once for each creator; later re-prints read the usual 250 and keep the older deals. Each 50 posts is one request to Instagram, so 1000 is 20 requests a creator. Start there: when Instagram's limit comes up, the scan keeps what it has read and the login rests |
| `META_BRANDED_CONTENT_TOKEN` | a token whose owner has confirmed their identity with Meta | Instagram's paid-partnership label is not read |

## Switch (web)

| Setting | Values | Unset means |
|---|---|---|
| `PUBLIC_DISCLOSED_ONLY` | `on` | public prints list everything they list today, including bare links and guessed names |

On: a good part of the lines on public prints goes, and some prints then list no brand. What is left is what the evidence supports. The audit has the numbers; they are not repeated here because this repository is public.

## Known gaps

- With the old readers, a wrong "creator-owned" mark is not cleared by itself: a creator called Ashley with the first Ashley deal would hide the company for everyone. No creator in production did when this was written. The new readers clear it as soon as a second creator has a deal.
- After "only a code or a gift" on the review list, nobody is asked who did pay for that video.
- Two merges into the same company at the same moment: one fails, changes nothing and can be run again.
- A record that joined two sponsors ("Molson Canadian & Toyota") stays as it is until the new reader has read the post again. About two dozen that began with a well-known name went under that one in step 9, so the second sponsor is not on the line.

## Measuring

- `npm test` runs the engine, worker, web and extension suites.
- `scripts/bench-labels.mts <folder>` scores both readers on posts and videos whose sponsors a separate checker, an AI agent, wrote down first. Of the four rounds in it, only round four measures accuracy: the first three were used to improve the readers. The folder names real creators, so it is kept outside this public repository. Save a run with `--save`, and check a later change with `--against`: it stops with an error when something got worse.
- `scripts/bench-youtube.mts` compares both detectors with YouTube's own paid-promotion flag. Keep the id lists out of this public repository.
- `scripts/probe-labels.mts` checks access to Meta's paid-partnership library.
