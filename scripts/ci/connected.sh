#!/usr/bin/env bash
set -euo pipefail
test "$(id -u)" -ne 0
test "$(/usr/sbin/ip -o link show | cut -d: -f2 | tr -d ' ')" = lo
test ! -e .env
test ! -e .env.local
test -x /opt/google/chrome/chrome
test -z "${DATABASE_URL:-}"
test -z "${DISPOSABLE_URL:-}"
node -e 'require("node:assert")(Number(process.versions.node.split(".")[0])>=22)'
node node_modules/typescript/bin/tsc --project tsconfig.json --strict --noEmit </dev/null
node --check scripts/ci/connected.mjs </dev/null
echo '::notice::CONNECTED211 types passed'
node scripts/ci/month-build.mjs </dev/null
  bindir="$(find /usr/lib/postgresql -mindepth 3 -maxdepth 3 -path '*/bin/initdb' -type f | sort -V | tail -1)"
  test -x "$bindir" || { echo "::error::PostgreSQL initdb not available"; exit 1; }
  export PATH="$(dirname "$bindir"):$PATH"
  export PGDATA="$HOME/order-cluster"
  initdb -D "$PGDATA" --username=postgres --auth-local=trust --auth-host=trust --encoding=UTF8 --locale=C >/dev/null
  pg_ctl -w -D "$PGDATA" -l "$HOME/pg.log" -o "-p 55432 -k $HOME -h 127.0.0.1 -c jit=off" start
  trap 'pg_ctl -D "$PGDATA" -m fast -w stop' EXIT
  for i in 17 18 19 20 21 22 23 24 28 35 40 58 59 60 64 65 66 67 68 69 70 71 72 73 76 77; do
    createdb -h 127.0.0.1 -p 55432 -U postgres "connected_$i"
  done
node scripts/ci/connected.mjs invitation-check </dev/null
