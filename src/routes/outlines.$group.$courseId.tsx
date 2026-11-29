import { createFileRoute, notFound, redirect } from "@tanstack/react-router";
import { CurriculumLayout } from "@/components/site/CurriculumLayout";
import { getPathStoryCopy } from "@/lib/path-story";
import { resolveRouteHeadLocale } from "@/lib/locale/resolve-route-head-locale";
import { isProgramId, programSearch } from "@/lib/seo/ai-program";
import { fetchOutline } from "@/lib/seo/outline-functions";
import {
  areaForGroup,
  groups,
  lessonPath,
  outlinePath,
  pageHead,
  provider,
  withLocale,
} from "@/lib/seo/outline";
export const Route = createFileRoute("/outlines/$group/$courseId")({
  validateSearch: programSearch,
  loaderDeps: ({ search }) => ({ locale: search.locale }),
  loader: async ({ params, deps }) => {
    const group = groups.find((g) => g === params.group);
    if (!group || !isProgramId(params.courseId)) throw notFound();
    const path = outlinePath(group, params.courseId);
    const locale = await resolveRouteHeadLocale({ searchLocale: deps.locale });
    if (path.startsWith("/programs/"))
      throw redirect({ href: deps.locale ? withLocale(path, locale) : path, statusCode: 301 });
    const course = await fetchOutline({ data: { group, id: params.courseId, locale } });
    if (!course) throw notFound();
    return { course, locale, path };
  },
  head: ({ loaderData: d }) =>
    d
      ? pageHead(d.path, d.course.title, d.course.description, d.locale, {
          "@type": "Course",
          name: d.course.title,
          description: d.course.description,
          provider,
        })
      : { meta: [{ name: "robots", content: "noindex" }] },
  component: CoursePage,
});
function CoursePage() {
  const { course: c, locale } = Route.useLoaderData();
  return (
    <CurriculumLayout line={areaForGroup[c.group]} title={c.title} subtitle={c.description}>
      <a className="mb-6 font-bold text-primary underline" href={withLocale(c.entry, locale)}>
        {locale === "en" ? "Open course" : "افتح المنهج"}
      </a>
      <h2 className="mb-4 text-2xl font-bold">{getPathStoryCopy(locale).contents}</h2>
      <div className="grid gap-5 sm:grid-cols-2">
        {c.stations.map((s) => (
          <section key={s.id} className="rounded-2xl border p-5">
            <h3 className="mb-3 font-bold">{s.title}</h3>
            <ol className="list-decimal space-y-2 ps-6">
              {s.steps.map((l) => (
                <li key={l.id}>
                  <a
                    className="text-primary underline"
                    href={withLocale(lessonPath(c.group, c.id, l.id), locale)}
                  >
                    {l.title}
                  </a>
                </li>
              ))}
            </ol>
          </section>
        ))}
      </div>
    </CurriculumLayout>
  );
}
