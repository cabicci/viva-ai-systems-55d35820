import { execFileSync } from "node:child_process";
import { ESLint } from "eslint";

const base = process.env.LINT_BASE;
if (!/^[0-9a-f]{40}$/.test(base) || /^0+$/.test(base)) {
  throw new Error("A valid Git base revision is required");
}
function git(...args) {
  return execFileSync("git", args, { encoding: "utf8", maxBuffer: 32 * 1024 * 1024 });
}

const fields = git("diff", "--name-status", "--find-renames", "-z", base, "HEAD", "--").split("\0");
const changes = [];
// Generator output, by exact path. Every other TypeScript file is compared.
const generated = new Set(["src/routeTree.gen.ts", "src/integrations/supabase/types.ts"]);
for (let i = 0; i < fields.length - 1; ) {
  const status = fields[i++][0];
  const oldPath = fields[i++];
  const path = status === "R" ? fields[i++] : oldPath;
  if ([oldPath, path].some((p) => /(^|\/)eslint\.config\.[^/]+$/.test(p))) {
    throw new Error("Review ESLint configuration changes separately before comparing diagnostics");
  }
  if (status !== "D" && generated.has(path)) {
    console.log("Generated file not compared:", JSON.stringify(path));
  } else if (status !== "D" && /\.tsx?$/.test(path)) {
    changes.push({ path, oldPath: status === "A" ? null : oldPath });
  }
}

// Use the same checked-out rules on both texts. Never import modules from the base revision.
const eslint = new ESLint({ fix: false, errorOnUnmatchedPattern: true });
async function diagnostics(rev, source, path) {
  if (!source) return [];
  const text = git("show", rev + ":" + source);
  const [result] = await eslint.lintText(text, { filePath: path, warnIgnored: true });
  if (!result || (await eslint.isPathIgnored(path))) throw new Error("Cannot lint " + path);
  const issues = [...result.messages, ...result.suppressedMessages];
  if (issues.some((item) => item.fatal)) throw new Error("ESLint parse failure in " + path);
  return issues;
}

function signature(item) {
  return JSON.stringify([item.severity, item.ruleId, item.message]);
}

let added = 0;
for (const { path, oldPath } of changes) {
  const before = await diagnostics(base, oldPath, path);
  const after = await diagnostics("HEAD", path, path);
  const remaining = new Map();
  for (const item of before) {
    const key = signature(item);
    remaining.set(key, (remaining.get(key) ?? 0) + 1);
  }
  console.log(JSON.stringify(path), "including suppressed diagnostics:", before.length, "->", after.length);
  for (const item of after) {
    const key = signature(item);
    if (remaining.get(key) > 0) remaining.set(key, remaining.get(key) - 1);
    else {
      added++;
      console.error("New diagnostic", JSON.stringify(path), item.line, item.column, item.ruleId);
    }
  }
}
console.log("TypeScript files compared:", changes.length, "new diagnostics:", added);
if (added) process.exitCode = 1;
