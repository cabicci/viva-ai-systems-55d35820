import { readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import assert from "node:assert/strict";
import { test } from "node:test";

test("video-validation build receives the reviewed 6 GiB Node heap", () => {
  const workflow = readFileSync(".github/workflows/b024-video-playback-validation.yml", "utf8");
  const step = workflow.split("- name: Build product at the exact candidate")[1]?.split("- name:")[0];
  assert.ok(step);
  const options = /NODE_OPTIONS:\s*(--max-old-space-size=\d+)/.exec(step)?.[1];
  assert.equal(options, "--max-old-space-size=6144");
  const limit = Number(execFileSync(process.execPath, ["-e", "console.log(require('node:v8').getHeapStatistics().heap_size_limit)"], {
    env: { ...process.env, NODE_OPTIONS: options }, encoding: "utf8",
  }).trim());
  assert.ok(limit >= 6 * 1024 ** 3);
});