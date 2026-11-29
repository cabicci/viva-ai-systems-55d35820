import { languageLinks } from "@/lib/seo/language-urls";
import { createFileRoute, notFound } from "@tanstack/react-router";
import { CurriculumLayout } from "@/components/site/CurriculumLayout";
import { resolveRouteHeadLocale } from "@/lib/locale/resolve-route-head-locale";
import { getLineCopy } from "@/lib/learning-lines";
import { COURSE_AREAS } from "@/lib/course-system/contract";
import { programSearch } from "@/lib/seo/ai-program";
import { fetchDirectory } from "@/lib/seo/outline-functions";
import { pageHead, withLocale } from "@/lib/seo/outline";
export const Route = createFileRoute("/directory/$area")({
  validateSearch: programSearch,
  loaderDeps: ({ search }) => ({ locale: search.locale }),
  loader: async ({ params, deps }) => {
    const area = COURSE_AREAS.find((a) => a === params.area);
    if (!area) throw notFound();
    const locale = await resolveRouteHeadLocale({ searchLocale: deps.locale });
    const copy = getLineCopy(locale);
    const title = locale === "en" ? copy[area] + " course directory" : "دليل مناهج " + copy[area];
    const description =
      locale === "en"
        ? `Browse ${copy[area]} courses by topic. Open a syllabus to explore its modules and individual lessons.`
        : `تصفّح مناهج ${copy[area]} حسب الموضوع، وافتح فهرس كل منهج للتعرّف على وحداته ودروسه بالترتيب.`;
    return {
      area,
      locale,
      title,
      description,
      courses: await fetchDirectory({ data: { area, locale } }),
    };
  },
  head: ({ loaderData: d }) =>
    d
      ? {
          ...pageHead("/directory/" + d.area, d.title, d.description, d.locale),
          links: languageLinks("/directory/" + d.area, d.locale),
        }
      : { meta: [{ name: "robots", content: "noindex" }] },
  component: Directory,
});
function Directory() {
  const d = Route.useLoaderData();
  return (
    <CurriculumLayout line={d.area} title={d.title} subtitle={d.description}>
      <ul className="grid gap-4 sm:grid-cols-2">
        {d.courses.map((c) => (
          <li key={c.path} className="rounded-2xl border p-5">
            <h2 className="text-lg font-bold">
              <a className="text-primary underline" href={withLocale(c.path, d.locale)}>
                {c.title}
              </a>
            </h2>
            <p className="mt-2 text-muted-foreground">{c.description}</p>
          </li>
        ))}
      </ul>
    </CurriculumLayout>
  );
}
