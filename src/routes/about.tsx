import { createFileRoute } from "@tanstack/react-router";
import { Navbar } from "@/components/site/Navbar";
import { Footer } from "@/components/site/Footer";
import { LearningLineCards } from "@/components/site/LearningLines";
import { PathStory } from "@/components/site/PathStory";
import { getLineCopy, lineMeta } from "@/lib/learning-lines";
import { useLocale } from "@/lib/locale/locale-context";
import { parseLocaleSearchParam } from "@/lib/locale/locale-search";
import { resolveRouteHeadLocale } from "@/lib/locale/resolve-route-head-locale";
export const Route = createFileRoute("/about")({
  validateSearch: parseLocaleSearchParam,
  head: async ({ match }) =>
    lineMeta(await resolveRouteHeadLocale({ searchLocale: match.search.locale }), "about"),
  component: About,
});
function About() {
  const { locale } = useLocale();
  const c = getLineCopy(locale);
  return (
    <div>
      <Navbar />
      <main id="main-content" className="container mx-auto max-w-6xl px-4 py-16">
        <h1 className="text-4xl font-black">{c.about}</h1>
        <p className="my-8 max-w-3xl text-lg leading-relaxed text-muted-foreground">
          {c.aboutIntro}
        </p>
        <section aria-labelledby="learning-features" className="my-10">
          <h2 id="learning-features" className="mb-5 text-2xl font-bold">
            {locale === "en" ? "How learning works on Masaarat" : "إزاي تتعلّم على مسارات"}
          </h2>
          <dl className="grid gap-5 sm:grid-cols-2">
            {(locale === "en"
              ? [
                  [
                    "Lesson assistant",
                    "Ask a question about the lesson you’re studying and use its material to review a concept.",
                  ],
                  [
                    "Quizzes and practice",
                    "Check your understanding with lesson questions and apply what you learned in the course activities.",
                  ],
                  [
                    "Notes and progress",
                    "Save notes as you work and return to your learning dashboard to continue studying.",
                  ],
                  [
                    "Parent-managed learning",
                    "Choose an age level and follow your child’s learning from the family account.",
                  ],
                ]
              : [
                  [
                    "مساعد الدرس",
                    "اسأل عن فكرة في الدرس اللي بتدرسه، وارجع للمادة التعليمية عشان تراجعها.",
                  ],
                  [
                    "الاختبارات والتطبيق العملي",
                    "اختبر فهمك بأسئلة الدرس، وطبّق اللي اتعلّمته في الأنشطة المتاحة في المنهج.",
                  ],
                  [
                    "الملاحظات ومتابعة التقدّم",
                    "احفظ ملاحظاتك أثناء الدراسة، وارجع للوحة التعلّم عشان تكمّل.",
                  ],
                  [
                    "متابعة وليّ الأمر",
                    "اختار المستوى المناسب لعمر طفلك وتابع تعلّمه من حساب الأسرة.",
                  ],
                ]
            ).map(([name, description]) => (
              <div key={name}>
                <dt className="font-bold">{name}</dt>
                <dd className="mt-1 text-muted-foreground">{description}</dd>
              </div>
            ))}
          </dl>
        </section>
        <PathStory full />
        <LearningLineCards />
        <p className="mt-8 font-bold">{c.shared}</p>
        <p className="mt-2 text-muted-foreground">{c.separate}</p>
        <section
          aria-labelledby="legal-ownership-heading"
          className="mt-12 rounded-2xl border border-border bg-muted/30 p-6 text-sm leading-7"
        >
          <h2 id="legal-ownership-heading" className="text-lg font-bold">
            {locale === "en" ? "Website ownership" : "ملكية الموقع"}
          </h2>
          <p className="mt-3">
            {locale === "en" ? (
              <>
                masaarat.ai is owned by Khalil Wahid Ibrahim Abdelghany Lotfy, a sole proprietor in
                Egypt.
              </>
            ) : (
              <>موقع masaarat.ai مملوك لخليل وحيد إبراهيم عبد الغني لطفي، صاحب منشأة فردية مصرية.</>
            )}
          </p>
          {locale === "en" && (
            <p lang="en" dir="ltr" className="mt-2">
              Legal name (Arabic):{" "}
              <bdi lang="ar" dir="rtl">
                خليل وحيد إبراهيم عبد الغني لطفي
              </bdi>
            </p>
          )}
          <p className="mt-3">
            {locale === "en" ? "Commercial registration number: " : "رقم السجل التجاري: "}
            <bdi>31028</bdi>
          </p>
          <p>
            {locale === "en" ? "Tax registration number: " : "رقم التسجيل الضريبي: "}
            <bdi>325-771-456</bdi>
          </p>
        </section>
      </main>
      <Footer />
    </div>
  );
}
