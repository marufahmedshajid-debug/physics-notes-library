#!/usr/bin/env bash
# Starts or stops a THROWAWAY PostgreSQL for `npm test`. It is not your Neon database and holds nothing of value.
#
#   bash server/test/test-postgres.sh start     # listens on 127.0.0.1:54329, user "postgres", no password
#   bash server/test/test-postgres.sh stop
#
# Needs PostgreSQL 16 or newer programs (initdb, pg_ctl). Set PG_BIN if they are not on PATH, for example
#   PG_BIN=/usr/lib/postgresql/16/bin bash server/test/test-postgres.sh start
# Use another port with TEST_PG_PORT (the tests read the same variable).
set -euo pipefail
PORT="${TEST_PG_PORT:-54329}"
DATA="${TEST_PG_DATA:-${TMPDIR:-/tmp}/physics-notes-test-pg}"
SOCK="${DATA}-sock"
BIN="${PG_BIN:-}"
if [ -z "$BIN" ] && command -v pg_config >/dev/null 2>&1; then BIN="$(pg_config --bindir)"; fi
if [ -z "$BIN" ] && command -v initdb >/dev/null 2>&1; then BIN="$(dirname "$(command -v initdb)")"; fi
if [ -z "$BIN" ]; then echo "PostgreSQL programs not found. Install PostgreSQL 16 or set PG_BIN." >&2; exit 1; fi

# PostgreSQL refuses to run as root, so drop to the "postgres" user when needed.
run() { if [ "$(id -u)" = 0 ]; then runuser -u postgres -- "$@"; else "$@"; fi; }

case "${1:-}" in
  start)
    mkdir -p "$SOCK"
    [ "$(id -u)" = 0 ] && chown postgres "$SOCK" && mkdir -p "$DATA" && chown postgres "$DATA"
    [ -f "$DATA/PG_VERSION" ] || run "$BIN/initdb" -D "$DATA" -A trust -E UTF8 --locale=C.UTF-8 -U postgres >/dev/null
    rm -f "$DATA/postmaster.pid"
    run "$BIN/pg_ctl" -D "$DATA" -l "$DATA.log" -o "-p $PORT -k $SOCK -c listen_addresses=127.0.0.1 -c fsync=off" -w start >/dev/null
    echo "Test PostgreSQL is running on 127.0.0.1:$PORT"
    ;;
  stop)
    run "$BIN/pg_ctl" -D "$DATA" -m fast -w stop >/dev/null && echo "Test PostgreSQL stopped"
    ;;
  *) echo "Usage: bash server/test/test-postgres.sh start|stop" >&2; exit 2 ;;
esac
