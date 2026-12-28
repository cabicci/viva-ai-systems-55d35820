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
node node_modules/vitest/vitest.mjs run --config vitest.config.ts --maxWorkers=1 --reporter=json --outputFile.json="$HOME/messages.json" src/components/commerce/{CouponEntryFeedback.test.tsx,CheckoutReviewStatus.test.tsx,CheckoutFeedbackCopy.test.ts,CheckoutFeedbackLanguages.test.tsx} </dev/null
node --input-type=module - "$HOME/messages.json" <<'FEEDBACK'
import fs from "node:fs";
import assert from "node:assert/strict";
const report=JSON.parse(fs.readFileSync(process.argv[2],"utf8"));
assert.equal(report.success,true);
assert.equal(report.numTotalTests,157);
assert.equal(report.numPassedTests,157);
assert.equal(report.testResults.length,4);
for(const [name,total] of Object.entries({"CouponEntryFeedback.test.tsx":16,"CheckoutReviewStatus.test.tsx":24,"CheckoutFeedbackCopy.test.ts":41,"CheckoutFeedbackLanguages.test.tsx":76})){
  const found=report.testResults.filter(r=>r.name.endsWith("/"+name));
  assert.equal(found.length,1);
  assert.equal(found[0].assertionResults.length,total);
  assert(found[0].assertionResults.every(r=>r.status==="passed"));
}
console.log("FEEDBACK1313 157/157 in 4 files");
FEEDBACK
node scripts/ci/month-build.mjs </dev/null
  bindir="$(find /usr/lib/postgresql -mindepth 3 -maxdepth 3 -path '*/bin/initdb' -type f | sort -V | tail -1)"
  test -x "$bindir" || { echo "::error::PostgreSQL initdb not available"; exit 1; }
  export PATH="$(dirname "$bindir"):$PATH"
  export PGDATA="$HOME/order-cluster"
  initdb -D "$PGDATA" --username=postgres --auth-local=trust --auth-host=trust --encoding=UTF8 --locale=C >/dev/null
  pg_ctl -w -D "$PGDATA" -l "$HOME/pg.log" -o "-p 55432 -k $HOME -h 127.0.0.1 -c jit=off" start
  trap 'pg_ctl -D "$PGDATA" -m fast -w stop' EXIT
  for i in {1..63}; do
    createdb -h 127.0.0.1 -p 55432 -U postgres "connected_$i"
  done
all=0
again=0
node scripts/ci/connected.mjs all </dev/null || all=$?
if [[ -f "$HOME/offers-ok.json" && ! -L "$HOME/offers-ok.json" ]]; then
  node scripts/ci/connected.mjs resume </dev/null || again=$?
else
  exit 1
fi
if (( all != 0 || again != 0 )); then exit 1; fi
