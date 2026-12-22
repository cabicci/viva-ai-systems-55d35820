// Run against a serving production build to catch differences introduced by bundling.
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";

const base = new URL(process.argv[2] ?? "http://127.0.0.1:8787");
const robots = await fetch(new URL("/robots.txt", base));
assert.equal(robots.status, 200);
const maps = [...(await robots.text()).matchAll(/^Sitemap:\s*(\S+)/gm)].map(
  (match) => new URL(match[1]),
);
assert.ok(maps.length);
const groups = new Map();
for (const map of maps) {
  const response = await fetch(new URL(map.pathname, base));
  assert.equal(response.status, 200, map.pathname);
  const { window } = new JSDOM(await response.text(), { contentType: "application/xml" });
  for (const element of window.document.querySelectorAll("url > loc")) {
    const url = new URL(element.textContent);
    const [, type, group] = url.pathname.split("/");
    // Verify a real course and lesson from every catalogue in each published language.
    const family = ["outlines", "lessons", "programs"].includes(type)
      ? type + "/" + group
      : url.pathname;
    groups.set(family + " " + url.searchParams.get("locale"), url);
  }
  window.close();
}
// An individual sitemap may be empty, but at least one page must be checked.
assert.ok(groups.size > 0, "no page URLs found in any sitemap");
for (const url of groups.values()) {
  const response = await fetch(new URL(url.pathname + url.search, base));
  assert.equal(response.status, 200, url.href);
  const { window } = new JSDOM(await response.text());
  const doc = window.document;
  assert.equal(doc.querySelectorAll("h1").length, 1, url.href);
  assert.ok(doc.title && doc.querySelector('meta[name="description"]')?.content, url.href);
  assert.deepEqual(
    [...doc.querySelectorAll('link[rel="canonical"]')].map((l) => l.href),
    [url.href],
    url.href,
  );
  window.close();
}
for (const path of [
  "/outlines/workshop/unknown-course",
  "/lessons/workshop/furniture/unknown-lesson",
  "/directory/unknown",
]) {
  assert.equal((await fetch(new URL(path, base))).status, 404, path);
}
console.log(
  `Verified ${groups.size} rendered pages from ${maps.length} sitemaps and 3 missing routes.`,
);
