#!/bin/bash
# Starts, resets or stops the local copy. See dev/README.md.
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"; ROOT="$HERE/.."; DIR="${SPONSORPRINT_DEV_DIR:-/var/tmp/sponsorprint-dev}"
PGPORT_="${PG_PORT:-55433}"; export PGRST_PORT="${PGRST_PORT:-54399}" GATEWAY_PORT="${GATEWAY_PORT:-54321}"
BIN="$(dirname "$(command -v initdb || echo /usr/lib/postgresql/16/bin/initdb)")"; PGRST_VERSION=v12.2.8
pg() { if [ "$(id -u)" = 0 ]; then su postgres -s /bin/bash -c "$1"; else bash -c "$1"; fi; }      # Postgres refuses to run as root
stop() { for f in gateway pgrst; do [ -f "$DIR/$f.pid" ] && kill "$(cat "$DIR/$f.pid")" 2>/dev/null || true; rm -f "$DIR/$f.pid"; done; [ -d "$DIR/data" ] && pg "$BIN/pg_ctl -D $DIR/data -m fast stop" >/dev/null 2>&1 || true; }
sql() { psql -q -h "$DIR" -p "$PGPORT_" -U postgres -v ON_ERROR_STOP=1 "$@"; }

if [ "${1:-up}" = down ]; then stop; echo "stopped"; exit 0; fi
stop; if [ "${1:-up}" = reset ]; then rm -rf "$DIR/data"; fi
mkdir -p "$DIR"; [ "$(id -u)" = 0 ] && chown postgres "$DIR"
if [ ! -x "$DIR/postgrest" ]; then
  case "$(uname -s)-$(uname -m)" in Linux-x86_64) A=linux-static-x86-64;; Linux-aarch64) A=ubuntu-aarch64;; Darwin-arm64) A=macos-aarch64;; *) echo "No PostgREST build for this machine"; exit 1;; esac
  curl -fsSL "https://github.com/PostgREST/postgrest/releases/download/$PGRST_VERSION/postgrest-$PGRST_VERSION-$A.tar.xz" | tar xJ -C "$DIR"
fi
fresh=0; if [ ! -d "$DIR/data" ]; then fresh=1; pg "$BIN/initdb -D $DIR/data -A trust -U postgres" >/dev/null; fi
pg "$BIN/pg_ctl -w -D $DIR/data -o '-p $PGPORT_ -k $DIR -c listen_addresses= -c fsync=off -c wal_level=logical' -l $DIR/pg.log start" >/dev/null
if [ $fresh = 1 ]; then
  psql -q -h "$DIR" -p "$PGPORT_" -U postgres -c "create database sponsorprint" 
  sql -d sponsorprint -f "$HERE/bootstrap.sql" 2>&1 | grep -v NOTICE || true
  for f in "$ROOT"/supabase/migrations/*.sql; do sql -d sponsorprint -f "$f" >/dev/null 2>"$DIR/err" || { echo "$(basename "$f") failed:"; cat "$DIR/err"; exit 1; }; done
  echo "applied $(ls "$ROOT"/supabase/migrations/*.sql | wc -l) migrations"
fi
cat > "$DIR/pgrst.conf" <<CONF
db-uri = "postgres://authenticator@/sponsorprint?host=$DIR&port=$PGPORT_"
db-schemas = "public"
db-anon-role = "anon"
db-max-rows = 1000
server-host = "127.0.0.1"
server-port = $PGRST_PORT
jwt-secret = "local-development-secret-local-development-secret"
CONF
nohup "$DIR/postgrest" "$DIR/pgrst.conf" >"$DIR/pgrst.log" 2>&1 & echo $! > "$DIR/pgrst.pid"
nohup node "$HERE/gateway.mjs" >"$DIR/gateway.log" 2>&1 & echo $! > "$DIR/gateway.pid"
sleep 1.5
cat <<ENV
export SUPABASE_URL=http://localhost:$GATEWAY_PORT NEXT_PUBLIC_SUPABASE_URL=http://localhost:$GATEWAY_PORT
export SUPABASE_SERVICE_ROLE_KEY=$(node "$HERE/keys.mjs" service)
export NEXT_PUBLIC_SUPABASE_ANON_KEY=$(node "$HERE/keys.mjs" anon)
export NEXT_PUBLIC_SITE_URL=http://localhost:3199 YT_API_KEY=local
# psql -h $DIR -p $PGPORT_ -U postgres sponsorprint
ENV
