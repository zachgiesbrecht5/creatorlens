# Sponsorprint for YouTube and Instagram

A button on every YouTube channel and video page, and on every Instagram profile. It shows whether
Sponsorprint already has a print for that creator, and one click pulls it. Nothing is scanned until
you click.

(The folder is still called `youtube` so existing installs keep working.)

## Install (unpacked)
1. Open `chrome://extensions` and switch on Developer mode (top right).
2. Click **Load unpacked** and choose this folder (`extensions/youtube`).
3. Open https://sponsorprint.com/extension and press **Connect extension**.

Updating: replace the files, then press the reload arrow on the extension's card in
`chrome://extensions` and refresh any YouTube or Instagram tabs that were already open.

## Send pulls to a Google Sheet
On https://sponsorprint.com/extension (or in the extension popup) copy the sheet formula and paste
it into cell A1 of an empty tab. Every creator pulled with the extension lands there, one row per
brand, with a Platform column. Google re-reads the link about once an hour. Add `&all=1` to the
link to list every print you have opened, not only the ones pulled with the extension.

## Scout mode (Instagram, Rootfor team only)
Off until you switch it on, in the Sponsorprint box on Instagram or in the popup, and it switches
itself off again after 2 hours so it is never left running by accident. While it is on,
each creator name written on your screen is checked for an email typed into their bio:

- the Reels tab, search results, suggested and similar-account lists, follower lists
- any post you open (the author; commenters are skipped)
- the profile you are on

A small marker sits beside each name with an email (green: Gmail or another personal mailbox,
blue: a domain named after the creator, amber: a company or management address), and the Scout
card lists the addresses with a copy button. Everything found also lands in the Scout sheet
(`&scout=1` on your feed link; the popup has a button that copies the formula).

The card also shows how each creator's recent posts did, from the same single lookup:

- **Reels:** average and median views over their last 12 Reels. Reels under three days old are
  left out when at least three older ones exist, because their views are still climbing.
- **Carousels:** average likes and comments over their last 12. Instagram reports views for Reels
  only, so carousels and photos have no view count to show.
- A tag compares average Reel views with followers. Green: the average and the median are both
  at least 30% of followers, over three or more Reels. Amber: the average clears 30% but the
  median does not, so one or two Reels carry it. Grey: below that, or too few Reels to judge.

The same numbers sit in the last columns of the Scout sheet. Views are Instagram's own count for
Reels: paid views are included, and so are Facebook views when a Reel is posted there too, so a
boosted or cross-posted Reel lifts the average. The median is the steadier number. A creator who
hides like counts shows "likes hidden" and still gets a comments average.

What it reads from Instagram: the address bar, and usernames that are visibly written on the
screen as links. Nothing else. It does not read posts, captions, counts or Paid partnership
labels, it does not look inside Instagram's page data, and it never sends Instagram a request.
The bios and the post numbers come from Instagram's official business lookup, called by
Sponsorprint's server.

Limits worth knowing:
- Only an email typed into the bio can be found. The Email button on a profile is not in the API,
  so no marker does not mean no email.
- Personal and private accounts return nothing.
- The Explore grid shows videos without names, so there is nothing to check until a video is opened.
- Live lookups are capped per hour for the whole app (`EXT_BIO_PER_HOUR` on the web service,
  default 120) so Scout never uses up the limit prints depend on. Each new name costs one lookup,
  numbers included. Names already checked are answered from a 30-day cache and cost nothing, so
  the numbers can be up to 30 days old.

## How it talks to Sponsorprint
- `GET /api/ext/print?handle=` on each channel, video or profile page: database lookup only, no
  YouTube or Instagram quota. Instagram adds `platform=instagram`.
- `POST /api/ext/print` on click: same rules as the site (prints from the last 14 days are free and instant).
- `POST /api/ext/bio` in Scout mode: `{ handles: [...] }` in; emails found in each bio and the
  recent Reel and carousel numbers out. Team only.
- The key lives in the background worker; the pages never see it. sponsorprint.com is the only
  host the extension calls.

## Tests
`npm run test:ext` runs the page-reading rules in `extensions/test/` (no browser needed).

## Needs you (Rootfor team only)
Once connected, the icon shows how many things need you (a late payment, overdue content, a creator
with nothing booked next month, a deal waiting for a yes), and the popup lists them. It asks
Sponsorprint every ten minutes. Clicking one opens it in your deals.

