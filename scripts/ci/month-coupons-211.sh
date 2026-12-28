#!/usr/bin/env bash
set -Eeu -o pipefail
trap 'echo "::error::Isolated order check failed at line $LINENO"' ERR
file="$1"
count="$2"
report="$HOME/report.json"
test "$(id -u)" != 0 || { echo "::error::Expected unprivileged runner"; exit 1; }
test "$(/usr/sbin/ip -o link show | cut -d: -f2 | tr -d ' ')" = lo || { echo "::error::Expected loopback only"; exit 1; }
test ! -e "$report" || { echo "::error::Existing test report"; exit 1; }
test -z "${DATABASE_URL:-}" || { echo "::error::Unexpected DB connection setting"; exit 1; }
test -z "${DISPOSABLE_URL:-}" || { echo "::error::Unexpected connection setting"; exit 1; }
case "$file" in src/lib/commerce/plan-return.test.ts|src/lib/commerce/return-checkout.test.ts|src/lib/commerce/coupon-month.test.ts) ;; *) exit 1 ;; esac

  bindir="$(find /usr/lib/postgresql -mindepth 3 -maxdepth 3 -path '*/bin/initdb' -type f | sort -V | tail -1)"
  test -x "$bindir" || { echo "::error::PostgreSQL initdb not available"; exit 1; }
  export PATH="$(dirname "$bindir"):$PATH"
  export PGDATA="$HOME/order-cluster"
  initdb -D "$PGDATA" --username=postgres --auth-local=trust --auth-host=trust --encoding=UTF8 --locale=C >/dev/null
  pg_ctl -w -D "$PGDATA" -l "$HOME/pg.log" -o "-p 55432 -k $HOME -h 127.0.0.1" start
  trap 'pg_ctl -D "$PGDATA" -m fast -w stop' EXIT
  createdb -h 127.0.0.1 -p 55432 -U postgres journey_test
  export DISPOSABLE_URL=postgres://postgres@127.0.0.1:55432/journey_test
case "$file" in src/lib/commerce/plan-return.test.ts|src/lib/commerce/return-checkout.test.ts|src/lib/commerce/coupon-month.test.ts) ;; *) exit 1 ;; esac

if ! node node_modules/typescript/bin/tsc --noEmit --strict --moduleResolution bundler --target ES2022 --module ESNext --skipLibCheck --esModuleInterop "$file" </dev/null >"$HOME/types.log" 2>&1; then
  echo "::error::Order type validation failed $(head -c 210 "$HOME/types.log" | tr -cd '[:alnum:] .,()_/-')"
  exit 1
fi
echo "::notice::Plan return type validation passed"
status=0
node node_modules/vitest/vitest.mjs run --environment node --config vitest.config.ts --maxWorkers=1 --reporter=json --outputFile.json="$report" "$file" </dev/null >"$HOME/vitest.log" 2>&1 || status=$?
node --input-type=module - "$report" "$file" "$count" "$status" <<'CHECK'
import fs from 'node:fs';
import assert from 'node:assert/strict';
import path from 'node:path';
const [report, file, n, status] = process.argv.slice(2);
const compact = x => String(x ?? '').replace(/[^a-zA-Z0-9 ._:/-]/g,' ').slice(0,190);
if (!fs.existsSync(report)) {
  const hint = fs.readFileSync(path.join(process.env.HOME,'vitest.log'),'utf8').split('\n').find(x=>/Error|failed|Cannot|ENOENT/i.test(x));
  console.log('::error::No report', compact(hint));
  process.exit(1);
}
const r = JSON.parse(fs.readFileSync(report,'utf8'));
const tests = r.testResults.flatMap(x=>x.assertionResults);
const failed = tests.filter(t=>t.status!=='passed');
const messages = [...r.testResults.map(f=>f.message), ...failed.flatMap(t=>t.failureMessages)].filter(Boolean);
console.log(file, 'expected', n, 'total', tests.length, 'passed', r.numPassedTests, 'not passed', failed.length);
if (messages.length) console.log('::error::First diagnostic:', compact(messages[0].split('\n')[0]));
if (messages.length) {
  const src = messages[0].split('\n').find(x=>x.includes(path.basename(file)+":"));
  if (src) console.log('::error::Source:', compact(src));
}
if (failed.length) console.log('::error::First affected case:', compact(failed[0].title));
if (tests.length !== Number(n) || r.numPassedTests !== Number(n) || failed.length || status !== "0") {
  console.log("::error::Expected " + n + " tests, found " + Number(tests.length) + ", passed " + Number(r.numPassedTests) + ", process exit " + Number(status));
}
assert.equal(status,'0');
assert.equal(r.success,true);
assert.equal(r.testResults.length,1);
assert.equal(r.testResults[0].name,path.resolve(file));
assert.equal(r.testResults[0].status,'passed');
assert.equal(r.numTotalTests,Number(n));
assert.equal(r.numPassedTests,Number(n));
assert.equal(tests.length,Number(n));
assert.equal(failed.length,0);
assert.equal(new Set(tests.map(t=>t.title)).size,Number(n));
const expected=[file==="src/lib/commerce/coupon-month.test.ts" ? "preserves one month and one coupon slot across discounted and complimentary orders" : file==="src/lib/commerce/plan-return.test.ts" ? "returns the current purchase without losing earlier plan coverage" : "offers the same plan after proven renewal closure and keeps coverage without a sale price"];
assert.deepEqual(tests.map(t=>t.title),expected);
console.log("VERIFYMONTH "+expected[0]);
CHECK
