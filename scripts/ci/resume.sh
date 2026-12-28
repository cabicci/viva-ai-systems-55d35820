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
node --check scripts/ci/resume.mjs </dev/null
echo '::notice::RECOVER211 types passed'
node scripts/ci/month-build.mjs </dev/null
  bindir="$(find /usr/lib/postgresql -mindepth 3 -maxdepth 3 -path '*/bin/initdb' -type f | sort -V | tail -1)"
  test -x "$bindir" || { echo "::error::PostgreSQL initdb not available"; exit 1; }
  export PATH="$(dirname "$bindir"):$PATH"
  export PGDATA="$HOME/order-cluster"
  initdb -D "$PGDATA" --username=postgres --auth-local=trust --auth-host=trust --encoding=UTF8 --locale=C >/dev/null
  pg_ctl -w -D "$PGDATA" -l "$HOME/pg.log" -o "-p 55432 -k $HOME -h 127.0.0.1 -c jit=off" start
  trap 'pg_ctl -D "$PGDATA" -m fast -w stop' EXIT
  createdb -h 127.0.0.1 -p 55432 -U postgres journey_test
for phase in choose accepted started waiting paid other readError ambiguous; do
  echo "BEGIN211 $phase"
  node scripts/ci/resume.mjs "$phase" </dev/null
done
