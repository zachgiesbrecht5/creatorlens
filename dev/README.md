# A local copy of Sponsorprint

Runs the worker and the site on your own machine: a real Postgres with every migration applied, the same API server
Supabase uses, and stand-ins for Instagram, YouTube, Meta's label library and the model. No production keys, no real
creators, nothing leaves the machine.

```
dev/up.sh            # start (first run also creates the database); prints the settings to export
dev/up.sh reset      # throw the local database away and start again
dev/up.sh down       # stop
node dev/check.mjs   # scan, review, compare, switch, undo and roll back, checking the database after each step
```

`check.mjs` opens the site's pages too when `apps/web/.next` was built with the settings `up.sh` prints; a build made for
another address is left alone. It empties the local database first. Every port can be moved with `PG_PORT`, `PGRST_PORT`,
`GATEWAY_PORT` and `SITE_PORT`, and the data with `SPONSORPRINT_DEV_DIR`.

Needs Node 22, Postgres 16 (`initdb` on the path or in `/usr/lib/postgresql/16/bin`) and, on the first run, a download
of PostgREST from its GitHub releases. Tested on Linux.

| File | What it stands in for |
|---|---|
| `bootstrap.sql` | the parts of Supabase the migrations expect: roles, `auth`, `storage` |
| `gateway.mjs` | the Supabase address: passes `/rest/v1` to PostgREST, answers sign-in and file storage |
| `platforms.mjs` | Instagram, YouTube, Meta's label library, the model and brand websites |
| `world.mjs` | the invented creators and what they posted |
