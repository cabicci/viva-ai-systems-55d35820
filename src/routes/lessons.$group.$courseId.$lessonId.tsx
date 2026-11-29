import { localizedUrl } from "@/lib/seo/language-urls";
import { createFileRoute, notFound } from "@tanstack/react-router";
import { CurriculumLayout } from "@/components/site/CurriculumLayout";
import { resolveRouteHeadLocale } from "@/lib/locale/resolve-route-head-locale";
import { isProgramId, programSearch } from "@/lib/seo/ai-program";
import { fetchOutline } from "@/lib/seo/outline-functions";
import {
  areaForGroup,
  groups,
  lessonPath,
  outlinePath,
  pageHead,
  withLocale,
} from "@/lib/seo/outline";
export const Route = createFileRoute("/lessons/$group/$courseId/$lessonId")({
  validateSearch: programSearch,
  loaderDeps: ({ search }) => ({ locale: search.locale }),
  loader: async ({ params, deps }) => {
    const group = groups.find((g) => g === params.group);
    if (!group || !isProgramId(params.courseId) || !isProgramId(params.lessonId)) throw notFound();
    const locale = await resolveRouteHeadLocale({ searchLocale: deps.locale });
    const c = await fetchOutline({ data: { group, id: params.courseId, locale } });
    const station = c?.stations.find((s) => s.steps.some((l) => l.id === params.lessonId));
    if (!c || !station) throw notFound();
    const index = station.steps.findIndex((l) => l.id === params.lessonId);
    const lesson = station.steps[index];
    const numbers = new Intl.NumberFormat(locale === "en" ? "en" : "ar-EG");
    const position = numbers.format(index + 1),
      count = numbers.format(station.steps.length);
    const description =
      lesson.publicObjective ||
      (locale === "en"
        ? `“${lesson.title}” is lesson ${position} of ${count} in ${station.title}, part of the ${c.title} course.`
        : `«${lesson.title}» هو الدرس ${position} من ${count} في وحدة «${station.title}» ضمن منهج «${c.title}».`);
    return {
      group,
      courseTitle: c.title,
      coursePath: outlinePath(group, c.id),
      lesson,
      description,
      locale,
      path: lessonPath(group, c.id, lesson.id),
      stationTitle: station.title,
      related: station.steps
        .slice(Math.max(0, index - 2), index + 3)
        .filter((l) => l.id !== lesson.id)
        .map((l) => ({ title: l.title, path: lessonPath(group, c.id, l.id) })),
    };
  },
  head: ({ loaderData: d }) =>
    d
      ? pageHead(d.path, d.lesson.title + " — " + d.courseTitle, d.description, d.locale, {
          "@type": "LearningResource",
          learningResourceType: "Lesson overview",
          name: d.lesson.title,
          description: d.description,
          isPartOf: {
            "@type": "Course",
            name: d.courseTitle,
            url: localizedUrl(d.coursePath, d.locale),
          },
        })
      : { meta: [{ name: "robots", content: "noindex" }] },
  component: LessonOverview,
});
function LessonOverview() {
  const d = Route.useLoaderData(),
    en = d.locale === "en";
  return (
    <CurriculumLayout line={areaForGroup[d.group]} title={d.lesson.title} subtitle={d.description}>
      <a className="mb-5 block text-primary underline" href={withLocale(d.coursePath, d.locale)}>
        {d.courseTitle}
      </a>
      <a
        className="mb-8 inline-flex rounded-full bg-primary px-6 py-3 font-bold text-primary-foreground"
        href={withLocale(d.lesson.entry, d.locale)}
      >
        {en ? "Open lesson" : "افتح الدرس"}
      </a>
      {d.related.length > 0 && (
        <section>
          <h2 className="mb-3 text-xl font-bold">
            {en ? "Nearby lessons in " : "دروس قريبة في "}
            {d.stationTitle}
          </h2>
          <ul className="space-y-2">
            {d.related.map((l) => (
              <li key={l.path}>
                <a className="text-primary underline" href={withLocale(l.path, d.locale)}>
                  {l.title}
                </a>
              </li>
            ))}
          </ul>
        </section>
      )}
    </CurriculumLayout>
  );
}
