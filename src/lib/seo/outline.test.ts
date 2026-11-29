import { describe, expect, it, vi } from "vitest";
import { languageLinks, localizedUrl } from "./language-urls";
import { lessonPath, outlinePath, pageHead, type Outline } from "./outline";
import { outlineSitemap, serveOutlineSitemap } from "./outline-sitemap.server";
import { readOutlines } from "./outlines.server";

vi.mock("./outlines.server", () => ({ readOutlines: vi.fn() }));
const course: Outline = {
  id: "AC-FATE",
  group: "academic",
  title: "A & B",
  description: "Course outline",
  entry: "/courses/academic/AC-FATE",
  stations: [
    {
      id: "m1",
      title: "Unit one",
      steps: [{ id: "l1", title: "First lesson", entry: "/courses/academic/AC-FATE?lesson=l1" }],
    },
  ],
};
describe("public lesson discovery", () => {
  it("lists only available translations, separates course and lesson URLs and excludes learning sessions", () => {
    const xml = new DOMParser().parseFromString(
      outlineSitemap([
        { locale: "en", courses: [course, course] },
        { locale: "ar-EG", courses: [{ ...course, stations: [] }] },
      ]),
      "application/xml",
    );
    expect(xml.querySelector("parsererror")).toBeNull();
    const locs = Array.from(xml.getElementsByTagName("loc"), (e) => e.textContent);
    expect(locs).toHaveLength(3);
    expect(locs).toContain(localizedUrl(lessonPath("academic", course.id, "l1"), "en"));
    expect(locs.join(" ")).not.toMatch(/\/courses\/|profileId|lesson=/);
    expect(
      Array.from(xml.getElementsByTagNameNS("http://www.w3.org/1999/xhtml", "link")).every((link) =>
        locs.includes(link.getAttribute("href") ?? ""),
      ),
    ).toBe(true);
    expect(outlinePath("academic", "AC-MGT-TEST")).toBe("/programs/management/AC-MGT-TEST");
  });
  it("keeps lesson JSON-LD parseable for titles containing markup", () => {
    const text = "</script><script>example</script>";
    const head = pageHead("/outlines/academic/AC-FATE", text, "A & B", "en", {
      "@type": "Course",
      name: text,
    });
    expect(head.scripts[0].children).not.toContain("<");
    expect(JSON.parse(head.scripts[0].children).name).toBe(text);
    const links = languageLinks("/kids/privacy", "en");
    expect(links.filter((l) => l.rel === "canonical")).toEqual([
      { rel: "canonical", href: "https://masaarat.ai/kids/privacy?locale=en" },
    ]);
    expect(links.some((l) => l.hrefLang === "ar" && l.href.endsWith("locale=ar-MSA"))).toBe(true);
  });
  it("returns a retryable error when a public catalogue is unavailable", async () => {
    vi.mocked(readOutlines).mockRejectedValue(new Error("unavailable"));
    const response = await serveOutlineSitemap(
      new Request("https://masaarat.ai/outline-kids-sitemap.xml"),
      "kids",
    );
    expect(response.status).toBe(503);
    expect(response.headers.get("cache-control")).toBe("no-store");
  });
});
