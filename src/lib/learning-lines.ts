import { languageLinks, localizedUrl } from "@/lib/seo/language-urls";
import type { SupportedLocale } from "@/lib/locale/types";
import { getPathDefinition } from "@/lib/path-story";

export type LearningLine = "ai" | "kids" | "technical" | "academic";
export const LEARNING_LINES = ["ai", "kids", "technical", "academic"] as const;
export const LINE_ROUTES = {
  ai: "/ai",
  kids: "/kids",
  academic: "/academic",
  technical: "/technical",
} as const;
export const LINE_PRICING = {
  ai: "/pricing",
  kids: "/kids/pricing",
  technical: "/technical/pricing",
  academic: "/academic/pricing",
} as const;
export const LINE_CURRICULUM = {
  ai: "/ai",
  kids: "/kids",
  technical: "/technical",
  academic: "/academic",
} as const;
export const LINE_LOGOS = {
  ai: "/brand/masaarat-ai.png",
  kids: "/brand/masaarat-kids.png",
  technical: "/brand/masaarat-tech.png",
  academic: "/brand/masaarat-academic.png",
} as const;

export function learningLineForPath(path: string): LearningLine | null {
  if (path === "/academic" || path.startsWith("/academic/")) return "academic";
  if (path === "/kids" || path.startsWith("/kids/")) return "kids";
  if (path === "/technical" || path.startsWith("/technical/")) return "technical";
  if (
    path.startsWith("/ai/") ||
    ["/ai", "/pricing", "/curriculum", "/analytics", "/ai-assistant", "/intro"].includes(path) ||
    path.startsWith("/learn/") ||
    path.startsWith("/mission/") ||
    path.startsWith("/intro/")
  )
    return "ai";
  return null;
}

const copy = {
  platformTitle: [
    "مسارات: تعليم يفتح لك طرق جديدة",
    "مسارات: تعليم يفتح آفاقًا جديدة",
    "مسارات: تعلّم يفتح لك آفاق جديدة",
    "Masaarat: learning that opens new paths",
  ],
  platformIntro: [
    "ذكاء اصطناعي، وتعليم للأطفال، وتعليم فني وأكاديمي. اختار الطريق اللي يناسبك وابدأ تتعلم بالتطبيق، بحساب واحد لكل مساراتك.",
    "الذكاء الاصطناعي، وتعليم الأطفال، والتعليم الفني والأكاديمي. اختر المجال المناسب لك وتعلّم بالتطبيق، بحساب موحّد لجميع مساراتك.",
    "ذكاء اصطناعي، وتعليم للأطفال، وتعليم فني وأكاديمي. اختر المجال اللي يناسبك وتعلّم بالتطبيق، بحساب واحد لكل مساراتك.",
    "AI, learning for children, technical and academic education. Choose your direction and learn through practice, with one account across Masaarat.",
  ],
  eyebrow: [
    "منصة تعليمية متكاملة",
    "منصة تعليمية متكاملة",
    "منصة تعليمية متكاملة",
    "An integrated learning platform",
  ],
  choose: [
    "اختار مجال تعلّمك",
    "اختر مجال تعلّمك",
    "اختر مجال تعلّمك",
    "Choose your learning direction",
  ],
  enter: ["اكتشف المسار", "اكتشف المسار", "اكتشف المسار", "Explore this line"],
  switch: ["غيّر مجال التعلّم", "تبديل مجال التعلّم", "غيّر مجال التعلّم", "Switch learning line"],
  about: ["عن مسارات", "عن مسارات", "عن مسارات", "About Masaarat"],
  home: ["مسارات الرئيسية", "مسارات الرئيسية", "مسارات الرئيسية", "Masaarat home"],
  learning: ["رحلتي", "رحلتي", "رحلتي", "My journey"],
  adminTools: [
    "أدوات الإدارة الإضافية",
    "أدوات الإدارة الإضافية",
    "أدوات الإدارة الإضافية",
    "More admin tools",
  ],
  overview: ["عن المسارات", "عن المسارات", "عن المسارات", "About these paths"],
  plans: ["الباقات", "الباقات", "الباقات", "Plans"],
  paths: ["المسارات", "المسارات", "المسارات", "Paths"],
  ai: ["الذكاء الاصطناعي", "الذكاء الاصطناعي", "الذكاء الاصطناعي", "Artificial intelligence"],
  kids: ["مسارات كيدز", "مسارات كيدز", "مسارات كيدز", "Masaarat Kids"],
  technical: ["التعليم الفني", "التعليم الفني", "التعليم الفني", "Technical learning"],
  academic: ["مسارات أكاديمي", "مسارات أكاديمي", "مسارات أكاديمي", "Masaarat Academic"],
  academicIntro: [
    "مناهج في مجالات أكاديمية متنوعة، فيها شرح وأمثلة وأسئلة وتطبيقات تساعدك تفهم وتطبّق، باشتراك أكاديمي مستقل في حسابك نفسه.",
    "مناهج في مجالات أكاديمية متنوعة، تضم الشرح والأمثلة والأسئلة والتطبيقات لتساعدك على الفهم والتطبيق، باشتراك أكاديمي مستقل ضمن حسابك الموحّد.",
    "مناهج في مجالات أكاديمية متنوعة، فيها شرح وأمثلة وأسئلة وتطبيقات تساعدك على الفهم والتطبيق، باشتراك أكاديمي مستقل في حسابك نفسه.",
    "Courses across diverse academic fields, with explanations, examples, questions and activities that help you understand and apply, under an independent academic subscription in your shared account.",
  ],
  aiIntro: [
    "من فهم AI لاستخدامه في شغلك، وتحليل البيانات، وتشغيل الأنظمة وبناء المنتجات. مسارات عملية للكبار، تبدأ من الأساسيات وتكبر مع هدفك.",
    "من فهم الذكاء الاصطناعي إلى استخدامه في العمل وتحليل البيانات وتشغيل الأنظمة وبناء المنتجات. مسارات تطبيقية للكبار تبدأ بالأساسيات وتتدرج وفق أهدافك.",
    "من فهم الذكاء الاصطناعي لاستخدامه في شغلك، وتحليل البيانات وتشغيل الأنظمة وبناء المنتجات. مسارات عملية للكبار تبدأ بالأساسيات وتتدرّج مع أهدافك.",
    "Understand AI, use it at work, analyse data, operate systems and build products. Practical adult learning paths, from foundations to your chosen goal.",
  ],
  kidsIntro: [
    "تعلّم AI للأطفال بشكل مناسب لعمرهم، بمتابعة وليّ الأمر. مستويات عمرية، خطوات وتطبيقات، وحساب العيلة في مكان واحد.",
    "تعلّم الذكاء الاصطناعي للأطفال بمحتوى مناسب لأعمارهم وإشراف وليّ الأمر. مستويات عمرية وخطوات وتطبيقات، مع إدارة الأسرة من حساب موحّد.",
    "تعلّم الذكاء الاصطناعي للأطفال بمحتوى يناسب أعمارهم ومتابعة وليّ الأمر. مستويات عمرية وخطوات وتطبيقات، وإدارة العائلة من حساب واحد.",
    "Age-appropriate AI learning for children, guided by a parent. Age paths, steps and practical activities, with family management in one account.",
  ],
  technicalIntro: [
    "اتعلّم صنعة من أول معاينة الشغل لحد الفحص والتسليم. اختار منهجك من كتالوج التعليم الفني وطبّق على مشروع عملي.",
    "تعلّم حرفة من معاينة العمل إلى الفحص والتسليم. اختر منهجك من كتالوج التعليم الفني وطبّق ما تتعلمه في مشروع عملي.",
    "تعلّم صنعة من معاينة الشغل إلى الفحص والتسليم. اختر منهجك من كتالوج التعليم الفني وطبّق على مشروع عملي.",
    "Learn a trade from the first site survey through inspection and handover. Choose a curriculum from the technical catalogue and apply what you learn in a practical project.",
  ],
  shared: [
    "حساب واحد. واختيارك هو اللي يحدد رحلتك.",
    "حساب موحّد، ورحلة تعلّم تختارها بنفسك.",
    "حساب واحد، ورحلة تعلّم تختارها بنفسك.",
    "One account. A learning journey you choose.",
  ],
  separate: [
    "لكل مجال باقاته ومحتواه. التنقّل بين المجالات ما بيغيّرش اشتراكاتك.",
    "لكل مجال باقاته ومحتواه. التنقّل بين المجالات لا يغيّر اشتراكاتك.",
    "لكل مجال باقاته ومحتواه. التنقّل بين المجالات ما يغيّر اشتراكاتك.",
    "Each line has its own plans and content. Switching lines does not change your subscriptions.",
  ],
  audience: ["المجال ده لمين؟", "لمن هذا المجال؟", "هذا المجال لمين؟", "Who is this for?"],
  aiAudience: [
    "للكبار اللي عايزين يفهموا AI ويطبقوه في شغلهم أو يبنوا بيه أنظمة ومنتجات.",
    "للكبار الراغبين في فهم الذكاء الاصطناعي وتطبيقه في أعمالهم أو بناء الأنظمة والمنتجات.",
    "للكبار اللي يبغون يفهمون الذكاء الاصطناعي ويطبّقونه في أعمالهم أو يبنون أنظمة ومنتجات.",
    "Adults who want to understand AI, apply it at work or build systems and products.",
  ],
  technicalAudience: [
    "للمبتدئ اللي عايز يتعلم حرفة، وللي عنده خبرة وعايز يرتّب معلوماته ويطوّر شغله.",
    "للمبتدئين الراغبين في تعلّم حرفة، ولأصحاب الخبرة الساعين إلى تنظيم معارفهم وتطوير ممارساتهم.",
    "للمبتدئ اللي يبغى يتعلّم حرفة، ولصاحب الخبرة اللي يبغى يرتّب معرفته ويطوّر شغله.",
    "Beginners learning a trade and experienced makers who want to organise their knowledge and improve their practice.",
  ],
  furniture: [
    "النجارة وصناعة الأثاث",
    "النجارة وصناعة الأثاث",
    "النجارة وصناعة الأثاث",
    "Carpentry and furniture making",
  ],
  preparing: [
    "مسار النجارة وصناعة الأثاث متاح",
    "مسار النجارة وصناعة الأثاث متاح",
    "مسار النجارة وصناعة الأثاث متاح",
    "Carpentry and furniture learning is available",
  ],
  preparingIntro: [
    "اختار الخطوة من المنهج. حساب واحد، وتقدمك بيتحفظ فيه.",
    "اختر الخطوة من المنهج، مع حفظ تقدمك في حسابك الموحد.",
    "اختر الخطوة من المنهج، وتقدمك ينحفظ في حسابك.",
    "Choose a lesson from the curriculum. Your progress is saved to your unified account.",
  ],
  technicalPrice: [
    "للتعليم الفني اشتراك مستقل. راجع الباقات المتاحة في صفحة الأسعار.",
    "للتعليم الفني اشتراك مستقل. راجع الباقات المتاحة في صفحة الأسعار.",
    "للتعليم الفني اشتراك مستقل. شوف الباقات المتاحة في صفحة الأسعار.",
    "Technical education has its own subscription. See the pricing page for current plans.",
  ],
  unavailable: [
    "موعد فتح الاشتراك هيتعلن لاحقًا",
    "سيُعلن موعد إتاحة الاشتراك لاحقًا",
    "موعد إتاحة الاشتراك بيُعلن لاحقًا",
    "Enrolment availability will be announced",
  ],
  firstTechnicalTrack: [
    "أول مسار في التعليم الفني",
    "أول مسار في التعليم الفني",
    "أول مسار في التعليم الفني",
    "The first technical learning path",
  ],
  trackOutline: [
    "محاور مسار النجارة وصناعة الأثاث",
    "محاور مسار النجارة وصناعة الأثاث",
    "محاور مسار النجارة وصناعة الأثاث",
    "Carpentry and furniture curriculum",
  ],
  futureTracks: [
    "افتح كتالوج التعليم الفني عشان تشوف باقي الصنايع المتاحة.",
    "تصفّح كتالوج التعليم الفني للاطلاع على مناهج الحرف الأخرى المتاحة.",
    "تصفّح كتالوج التعليم الفني عشان تشوف مناهج الصنايع الثانية.",
    "Explore the technical catalogue for other available trades.",
  ],
  catalogLoading: [
    "جارٍ تحميل عناوين الخطوات",
    "جارٍ تحميل عناوين الخطوات",
    "جارٍ تحميل عناوين الخطوات",
    "Loading step titles",
  ],
  catalogUnavailable: [
    "عناوين الخطوات مش متاحة دلوقتي. جرّب تحديث الصفحة.",
    "عناوين الخطوات غير متاحة حاليًا. حاول تحديث الصفحة.",
    "عناوين الخطوات مو متاحة الحين. جرّب تحديث الصفحة.",
    "Step titles are currently unavailable. Try refreshing the page.",
  ],
  lessonLabel: ["خطوة", "خطوة", "خطوة", "steps"],
  moduleLabel: ["محطة", "محطة", "محطة", "stations"],
  aboutIntro: [
    "مسارات بتجمع تعليم الذكاء الاصطناعي وتعليم الأطفال والتعليم الفني والأكاديمي في منصة واحدة. كل مجال له طريقه ومحتواه وباقاته، والتعلّم مبني على الفهم والتطبيق.",
    "تجمع مسارات تعليم الذكاء الاصطناعي وتعليم الأطفال والتعليم الفني والأكاديمي في منصة واحدة. لكل مجال مساراته ومحتواه وباقاته، ضمن منهج يربط الفهم بالتطبيق.",
    "مسارات تجمع تعليم الذكاء الاصطناعي وتعليم الأطفال والتعليم الفني والأكاديمي في منصة واحدة. كل مجال له مساراته ومحتواه وباقاته، والتعلّم يربط الفهم بالتطبيق.",
    "Masaarat brings AI education, learning for children, technical and academic education into one platform. Each line has its own paths, content and plans, connecting understanding with practice.",
  ],
  continueAI: [
    "كمّل تعلّم AI",
    "تابع تعلّم الذكاء الاصطناعي",
    "كمّل تعلّم الذكاء الاصطناعي",
    "Continue AI learning",
  ],
  family: [
    "إدارة العيلة وتعلّم الأطفال",
    "إدارة الأسرة وتعلّم الأطفال",
    "إدارة العائلة وتعلّم الأطفال",
    "Family and children's learning",
  ],
} as const;
export function getLineCopy(locale: SupportedLocale) {
  const index = ({ "ar-EG": 0, "ar-MSA": 1, "ar-Gulf": 2, en: 3 } as const)[locale];
  return Object.fromEntries(
    Object.entries(copy).map(([key, values]) => [key, values[index]]),
  ) as Record<keyof typeof copy, string>;
}
export function lineMeta(
  locale: SupportedLocale,
  kind:
    | LearningLine
    | "platform"
    | "aiApplied"
    | "about"
    | "kidsPricing"
    | "technicalPricing"
    | "academicPricing"
    | "kidsCurriculum"
    | "technicalCurriculum",
) {
  const c = getLineCopy(locale);
  const path = {
    platform: "/",
    ai: "/ai",
    aiApplied: "/ai/paths/applied",
    kids: "/kids",
    academic: "/academic",
    technical: "/technical",
    about: "/about",
    kidsPricing: "/kids/pricing",
    technicalPricing: "/technical/pricing",
    academicPricing: "/academic/pricing",
    kidsCurriculum: "/kids",
    technicalCurriculum: "/technical",
  }[kind];
  const title =
    kind === "aiApplied"
      ? getPathDefinition("ai", locale).title
      : kind === "kidsCurriculum" || kind === "technicalCurriculum"
        ? `${kind === "kidsCurriculum" ? c.kids : c.technical} — ${c.paths}`
        : kind === "platform"
          ? c.platformTitle
          : kind === "about"
            ? c.about
            : kind === "kidsPricing"
              ? `${c.kids} — ${c.plans}`
              : kind === "academicPricing"
                ? `${c.academic} — ${c.plans}`
                : kind === "technicalPricing"
                  ? `${c.technical} — ${c.plans}`
                  : c[kind];
  const description =
    kind === "aiApplied"
      ? getPathDefinition("ai", locale).goals
      : kind === "technicalPricing"
        ? c.technicalPrice
        : kind === "kidsPricing"
          ? locale === "en"
            ? "Compare Masaarat Kids plans for age-based AI lessons and manage each child's learning from a parent account."
            : "تعرّف على باقات مسارات كيدز لتعلّم الذكاء الاصطناعي حسب العمر، وخيارات الاشتراك لكل طفل من حساب وليّ الأمر."
          : kind === "academicPricing"
            ? locale === "en"
              ? "Explore Masaarat Academic subscription options, billing periods and payment methods for academic courses."
              : "تعرّف على خيارات اشتراك مسارات أكاديمي ومدد الاشتراك وطرق الدفع المتاحة لدراسة المناهج الأكاديمية."
            : kind === "platform"
              ? c.platformIntro
              : kind === "about"
                ? locale === "en"
                  ? "Discover how Masaarat courses work, from lesson assistants and practical exercises to progress tracking and parent-managed learning."
                  : "تعرّف على طريقة التعلّم في مسارات، من مساعد الدرس والتمارين العملية إلى تسجيل الملاحظات ومتابعة التقدّم وإدارة تعلّم الأطفال من حساب الأسرة."
                : kind.startsWith("kids")
                  ? c.kidsIntro
                  : kind.startsWith("academic")
                    ? c.academicIntro
                    : kind.startsWith("technical")
                      ? c.technicalIntro
                      : c.aiIntro;
  const url = localizedUrl(path, locale);
  return {
    meta: [
      { title: `${title} | Masaarat` },
      { name: "description", content: description },
      { property: "og:title", content: title },
      { property: "og:description", content: description },
      { property: "og:url", content: url },
      { name: "twitter:title", content: title },
      { name: "twitter:description", content: description },
    ],
    links: languageLinks(path, locale),
  };
}
