import { SUPPORTED_LOCALES, type SupportedLocale } from "@/lib/locale/types";
import { readOutlines } from "./outlines.server";
import { lessonPath, outlinePath, type Group, type Outline } from "./outline";
import { localizedUrl, languageRegions } from "./language-urls";

export function outlineSitemap(editions: { locale: SupportedLocale; courses: Outline[] }[]) {
  const paths = new Map<string, Set<SupportedLocale>>();
  function add(path: string, locale: SupportedLocale) {
    const variants = paths.get(path) ?? new Set<SupportedLocale>();
    variants.add(locale);
    paths.set(path, variants);
  }
  for (const { locale, courses } of editions)
    for (const course of courses) {
      add(outlinePath(course.group, course.id), locale);
      for (const station of course.stations)
        for (const step of station.steps) add(lessonPath(course.group, course.id, step.id), locale);
    }
  const rows: string[] = [];
  for (const [path, variants] of paths) {
    const links = [...variants]
      .flatMap((locale) =>
        languageRegions[locale].map(
          (lang) =>
            `<xhtml:link rel="alternate" hreflang="${lang}" href="${localizedUrl(path, locale)}"/>`,
        ),
      )
      .join("");
    for (const locale of variants) {
      rows.push(`<url><loc>${localizedUrl(path, locale)}</loc>${links}</url>`);
    }
  }
  return (
    '<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">' +
    rows.join("\n") +
    "</urlset>"
  );
}
export async function serveOutlineSitemap(request: Request, group: Group) {
  if (!["GET", "HEAD"].includes(request.method))
    return new Response(null, { status: 405, headers: { Allow: "GET, HEAD" } });
  try {
    const editions = await Promise.all(
      SUPPORTED_LOCALES.map(async (locale) => ({
        locale,
        courses: await readOutlines(group, locale),
      })),
    );
    return new Response(request.method === "HEAD" ? null : outlineSitemap(editions), {
      headers: {
        "Content-Type": "application/xml; charset=utf-8",
        "Cache-Control": "public, max-age=300",
      },
    });
  } catch {
    return new Response(null, {
      status: 503,
      headers: { "Cache-Control": "no-store", "Retry-After": "300" },
    });
  }
}
