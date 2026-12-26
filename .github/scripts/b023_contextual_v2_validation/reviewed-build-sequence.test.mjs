import { test } from "node:test";
import { authorityFailureMessage, authorityLabel } from "./learner-authority.mjs";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { REVIEWED_BUILD, runReviewedBuildGuards } from "./reviewed-build-sequence.mjs";

test("hosted builds compile source and Git checkout builds also verify roadmap binding", () => {
  const product = JSON.parse(readFileSync(new URL("../../../package.json", import.meta.url), "utf8"));
  assert.equal(product.scripts.build, REVIEWED_BUILD);
  assert.equal(product.scripts["build:dev"], REVIEWED_BUILD + " --mode development");
  assert.equal(product.scripts["build:checked"], "bun run roadmap:guard && bun run build");
  const calls = [];
  runReviewedBuildGuards(product.scripts.build, (...args) => calls.push(args));
  assert.deepEqual(calls, [
    ["roadmap:guard"],
    ["assistant:verify"],
    ["contextual-visuals:verify"],
  ]);
});

for (const [name, script] of [
  ["missing assistant verification", "bun run contextual-visuals:verify && vite build"],
  ["missing contextual verification", "bun run assistant:verify && vite build"],
  ["reordered guards", "bun run contextual-visuals:verify && bun run assistant:verify && vite build"],
  ["Git guard inside hosted build", "bun run roadmap:guard && " + REVIEWED_BUILD],
  ["extra command", REVIEWED_BUILD + " && echo unreviewed"],
  ["changed Vite mode", REVIEWED_BUILD + " --mode development"],
  ["absent build", undefined],
]) {
  test(`rejects ${name} before running any command`, () => {
    const calls = [];
    assert.throws(() => runReviewedBuildGuards(script, (command) => calls.push(command)), /differs from the reviewed/);
    assert.deepEqual(calls, []);
  });
}
test("a failed guard prevents every later guard and Vite entry", () => {
  const calls = [];
  assert.throws(() => {
    runReviewedBuildGuards(REVIEWED_BUILD, (script) => {
      calls.push(script);
      if (script === "assistant:verify") throw new Error("invalid course");
    });
    calls.push("vite build");
  }, /invalid course/);
  assert.deepEqual(calls, ["roadmap:guard", "assistant:verify"]);
});

test("a failed roadmap guard still prevents contextual verification and Vite", () => {
  const calls = [];
  assert.throws(() => {
    runReviewedBuildGuards(REVIEWED_BUILD, (...args) => {
      calls.push(args);
      if (args[0] === "roadmap:guard") throw new Error("unbound source");
    });
    calls.push(["vite build"]);
  }, /unbound source/);
  assert.deepEqual(calls, [["roadmap:guard"]]);
});


test("a failed learner check reports only its known name and numeric HTTP status", () => {
  const response = new Proxy({ status: 503 }, {
    get(target, key) {
      assert.equal(key, "status");
      return target.status;
    },
  });
  for (const name of ["has_role", "get_my_billing_access_tier"]) {
    assert.equal(
      authorityFailureMessage(name, response),
      `Local learner authority check failed: ${name} (HTTP 503)`,
    );
  }
  for (const status of [undefined, null, 0, "503", 99, 600, 400.5, NaN]) {
    assert.equal(
      authorityFailureMessage("untrusted detail", { status }),
      "Local learner authority check failed: unknown check",
    );
  }
  assert.equal(
    authorityFailureMessage("has_role", undefined),
    "Local learner authority check failed: has_role",
  );
});

test("the receipt can claim learner authority only after both checks pass", () => {
  for (const value of [false, undefined, null, "true", 1]) {
    assert.equal(authorityLabel(value), "Not verified: learner authority checks did not both pass.");
  }
  assert.equal(
    authorityLabel(true),
    "Verified non-admin learner with disposable Pro Plus and technical grants",
  );
});

test("fixture records verification after the role guard and before the independent browser gate", () => {
  // Importing the fixture starts it. Inspect wiring without running a live fixture in a unit test.
  const fixture = readFileSync(new URL("./fixture-login-and-gate.mjs", import.meta.url), "utf8");
  const verified = fixture.indexOf("authorityVerified = true;");
  const rejection = fixture.indexOf("Expected a non-admin learner with Pro Plus access");
  assert.match(fixture, /let authorityVerified = false;/);
  assert.equal(fixture.split("authorityVerified = true;").length, 2);
  assert.ok(rejection >= 0 && rejection < verified && verified < fixture.indexOf("await page.waitForURL"));
  assert.ok(fixture.includes("if (!response.ok) throw new Error(authorityFailureMessage(name, response));"));
  assert.ok(fixture.includes("authority: authorityLabel(authorityVerified),"));
  assert.ok(fixture.includes('result: !failure && !cleanupError ? "PASS" : "FAIL"'));
  assert.ok(fixture.includes("if (failure || cleanupError) process.exitCode = 1;"));
});
