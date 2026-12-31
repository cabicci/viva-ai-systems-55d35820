import { AREA_LINKS } from "./sources";
import { finish, type FreeAccessState, type SupportLang } from "./compose";
import { OFFICIAL_LINKS, OFFICIAL_ORIGIN } from "./config";
import { detect, isBareGreeting, normalize, type Decision } from "./resolve";
import type { TopicRef } from "./context";

const signup = OFFICIAL_ORIGIN + "/signup";
const school =
  /ابتدايي|اعدادي|ثانوي|الصف |مناهج المدارس|مدرسي|grade \d+|school curriculum|primary school|high school/;
const register =
  /اسجل|تسجيل|التقديم|اقدم|ابدا ازاي|ازاي ابدا|انضم|register|registration|sign up|signup|enrol|how (?:can|do) i (?:start|join)/;
const content =
  /محتوي (?:ال)?(?:درس|كورس|منهج)|يعني ايه (?!مسارات|اشتراك)|ازاي (?:اعمل|اكتب|استخدم|احسب|اصمم)|(?:اكتب|اعمل|حضر|صمم|هات) ?لي|برومبت|باور ?بوينت|اديني مثال|فرق بين|كيف (?:اكتب|استخدم|احسب)|what (?:is|are) (?!masaarat|the price|the plans|the courses|the tracks)|how (?:do|can) i (?:use|make|write|calculate|build)|give me an example|power ?point|write .*prompt|lesson content|why does|how does .* work/;
const about =
  /مسارات|منصه|تفاصيل|معلومات|المتاح|هستفيد|بتقدموا|مجاني|العرض|masaarat|platform|details|tracks?|available courses|free access|free trial|offer|what do you offer|benefit/;
const greetings =
  /^(سلام|السلام عليكم ورحمه الله وبركاته|اهلا بيكم|hi there|hello there|good afternoon)$/;
export const metaGreeting = (q: string) => isBareGreeting(q) || greetings.test(normalize(q));
export function isMetaInquiry(q: string) {
  if (q.length > 1000 || /^(?:[@#]\S+\s*)+$/.test(q.trim())) return false;
  const d = detect(q);
  const n = normalize(q);
  return (
    metaGreeting(q) ||
    about.test(n) ||
    !!d.area ||
    register.test(n) ||
    content.test(n) ||
    school.test(n) ||
    d.teaching ||
    d.assessment ||
    d.lessonWord ||
    d.privateRequest ||
    d.pricing ||
    /اشرحلي|شهاده|حضوري|محتوي الدرس|مناهج|email is/.test(n)
  );
}

/** Keep Meta bounded to public facts. Never send lesson questions, customer text or answers to a model. */
export function metaReply(
  q: string,
  lang: SupportLang,
  prior: TopicRef | null,
  decision: Decision,
  offer: FreeAccessState,
  publicComment: boolean,
): string | null {
  const n = normalize(q);
  const d = detect(q);
  const ar = lang === "ar";
  const say = (a: string, e: string) => (ar ? a : e);
  const greeting = metaGreeting(q);
  if (!n || /^(thanks|thank you|شكرا|تمام|اوكي|ok|test|تجربه)$/.test(n) || (greeting && prior))
    return null;
  const join = register.test(n);
  const signupHelp = say(
    "للتسجيل، افتح رابط التسجيل وأنشئ حسابك وأكّد بريدك من رسالة التفعيل.",
    "To register, open the sign-up link, create your account and confirm your email.",
  );
  const lesson = say(
    "بنعتذر، أسئلة محتوى المناهج مكانها جوّه الدرس فقط. افتح الدرس على مسارات واسأل المساعد الذكي هناك.",
    "Sorry, we only handle course content questions inside the lesson. Open the lesson on Masaarat and ask the lesson assistant there.",
  );
  const decline = say(
    "بنعتذر، الخدمة دي خارج نطاق مسارات.",
    "Sorry, this service is outside the scope of Masaarat.",
  );
  const isSchool = school.test(n);
  const pricing =
    decision.topic.subject === "pricing" && (d.pricing || prior?.subject === "pricing");
  const planHelp = /باقات|الباقه|اشتراك|plans?|subscription/.test(n) && !d.lessonWord;
  const redirect =
    d.passage ||
    d.assessment ||
    d.privateRequest ||
    decision.kind === "navigate" ||
    (d.teaching &&
      !planHelp &&
      !/شرح (?:طريقه )?التسجيل|explain (?:how to register|registration)/.test(n)) ||
    (content.test(n) && !planHelp && !/استخدم (?:منصه|مسارات)|how do i use masaarat/.test(n)) ||
    (decision.topic.subject === "lesson" &&
      !/فين|رابط|لينك|where|link|unlock|افتح|فتح|الخطوه/.test(n)) ||
    (prior?.subject === "lesson" && d.followup && !join && !pricing && !d.programWord);
  let link: string = OFFICIAL_LINKS.home;
  let body: string;
  let describe = !prior || greeting;
  const area =
    d.area ??
    (/artificial intelligence/.test(n)
      ? "ai"
      : /entrepreneurship|business administration/.test(n)
        ? "academic"
        : d.followup
          ? prior?.area
          : undefined);
  const track = area ? AREA_LINKS[area].program : undefined;
  const trackText = {
    ai: say(
      "هتلاقي خريطة كورسات الذكاء الاصطناعي للكبار هنا، من الأساسيات لاستخدام الأدوات في الشغل وتحليل البيانات.",
      "Explore the AI course map for adults, from the basics to using AI at work and analysing data.",
    ),
    kids: say(
      "مسارات كيدز بتعلّم الأطفال الذكاء الاصطناعي بأنشطة مناسبة لسنّهم، بمتابعة ولي الأمر.",
      "Masaarat Kids introduces children to AI through age-appropriate activities with a parent’s guidance.",
    ),
    technical: say(
      "في مسار التعليم الفني هتتعلّم الصنائع والمهارات المهنية بالتطبيق على مشروعات عملية.",
      "Technical Education teaches trade skills through hands-on projects.",
    ),
    academic: say(
      "في مسارات أكاديمي هتتعلّم إدارة الأعمال وبناء المشروعات من خلال أمثلة وتطبيقات.",
      "Masaarat Academic covers business management and entrepreneurship through practical examples.",
    ),
  };
  const navigation =
    area &&
    /roadmap|course map|where|find|link|page|explore|browse|خريطه|لينك|رابط|فين|ادخل|اين/.test(n) &&
    !d.assessment &&
    !d.teaching &&
    !d.passage &&
    !d.privateRequest &&
    !content.test(n);
  if (/\[email\]/.test(q)) {
    return finish(
      publicComment
        ? say(
            "حفاظًا على خصوصيتك، امسح البريد من التعليق وتواصل معانا على الخاص.",
            "For your privacy, please remove your email from the comment and contact us privately.",
          )
        : say(
            "طلب الشهر الهدية محتاج مراجعة التسجيل وتأكيد البريد وتفعيل استقبال العروض. ما تبعتش أي بيانات دخول.",
            "The bonus month requires verification of registration, email confirmation and offer preferences. Please keep your login details private.",
          ),
      OFFICIAL_LINKS.contact,
      lang,
    );
  }
  if (
    /(?:فتح|افتح|تفتح|مقفول).*(?:الخطوه|الدرس التالي)|(?:unlock|open).*(?:next step|next lesson)/.test(
      n,
    ) &&
    !d.assessment &&
    !d.teaching
  ) {
    return finish(
      say(
        "عشان تفتح الخطوة التالية، كمّل متطلبات الخطوة الحالية، بما فيها تسليم المهمة لو مطلوبة. لو لسه مقفولة، تواصل مع الدعم من هنا.",
        "Complete the current step, including submitting the task if required. If the next step stays locked, contact support here.",
      ),
      OFFICIAL_LINKS.contact,
      lang,
    );
  }
  const offTopic =
    /قصيده|شعر عن|طقس|حاله الجو|استشاره|weather|write a poem|medical advice|recipe|football|عاصمه|capital of/.test(
      n,
    );
  if (offTopic && !join && !pricing) return finish(decline, OFFICIAL_LINKS.home, lang);
  const needsLesson =
    redirect ||
    /ما (?:هو|هي) (?!مسارات|المنصه|المسارات|اسعار)|اشرحلي|ما معني|عرفلي|define |teach me/.test(n);
  if (needsLesson && !join && !pricing && !isSchool && !navigation)
    return finish(lesson, decision.link, lang);
  if (join && !area && !isSchool) {
    link = signup;
    body = signupHelp;
  } else if (isSchool) {
    const grade = n.match(
      /(?:الصف )?(?:الاول|الثاني|التاني|الثالث|التالت|الرابع|الخامس|السادس|اول[ي]?|تاني[ه]?|تالت[ه]?) (?:ال)?(?:ابتدايي|اعدادي|ثانوي)|grade \d{1,2}\b/,
    )?.[0];
    body = say(
      "مسارات ما بتقدّمش مناهج المراحل الدراسية" +
        (grade ? "، بما فيها " + grade : "") +
        ". بنركّز على المهارات والعلوم الحياتية.",
      "We don't offer school curricula" +
        (grade ? ", including " + grade : "") +
        ". We focus on practical and life skills.",
    );
    describe = true;
  } else if (/شهاد|certificate/.test(n)) {
    body = say(
      "مش بنصدر شهادات حاليًا. متوقع تتاح قريبًا من غير موعد محدد.",
      "Certificates are not currently issued. There is no confirmed launch date.",
    );
  } else if (/حضوري|فيزيكال|اوفلاين|offline|in person|on site/.test(n)) {
    body = say(
      "التعلّم على مسارات أونلاين بالكامل ومفيش تدريس حضوري.",
      "Learning on Masaarat is entirely online. We do not offer in-person classes.",
    );
    describe = true;
  } else if (
    /عرض محتوي|تقديم محتوي|توظيف|وظيفه|submit content|apply to teach|teach on|jobs/.test(n)
  ) {
    return finish(
      say(
        "لعرض محتوى أو الاستفسار عن التعاون، استخدم صفحة التواصل.",
        "For content proposals or partnership enquiries, please use our contact page.",
      ),
      OFFICIAL_LINKS.contact,
      lang,
    );
  } else if (pricing && !navigation) {
    // A price question has one destination, even on first contact during a campaign.
    const copy = decision.kind === "facts" ? decision.draft : decision.text;
    const answer = finish(copy, decision.link, lang);
    return answer.length <= 990
      ? answer
      : finish(
          say(
            "راجع صفحة الأسعار للباقات المتاحة حاليًا.",
            "See the pricing page for current plans.",
          ),
          decision.link,
          lang,
        );
  } else if (area && track && (navigation || !needsLesson)) {
    body = trackText[area] + (join && !navigation ? " " + signupHelp : "");
    link = track;
    describe = true;
  } else if (decision.topic.subject === "lesson" && !greeting) {
    return finish(lesson, decision.link, lang);
  } else if (/مجاني.*(?:امتي|لحد|مده)|how long.*free|when.*free.*end/.test(n)) {
    if (offer.kind !== "active")
      return finish(
        say(
          "مش قادرين نأكد سريان الإتاحة المجانية حاليًا. راجع الموقع للتفاصيل.",
          "We cannot confirm current free access. Please check the website for details.",
        ),
        OFFICIAL_LINKS.home,
        lang,
      );
    body = say("الإتاحة المجانية لفترة محدودة.", "Free access is available for a limited time.");
    describe = true;
  } else if (
    !d.area &&
    /(?:كورس|منهج|دوره) (?!ايه|متاح|عندكم)|(?:course|courses|program) (?:in|on|about) /.test(n)
  ) {
    body = say(
      "المعلومات عن المنهج ده غير متاحة حاليًا.",
      "Information about that specific course is currently unavailable.",
    );
  } else if (greeting || about.test(n) || d.programWord || d.area) {
    describe = true;
    body = greeting ? say("أهلاً بيك في مسارات!", "Welcome to Masaarat!") : "";
    if (d.area && decision.kind === "facts" && decision.topic.subject === "program") {
      body = decision.draft;
      link = decision.link;
    }
  } else return finish(decline, OFFICIAL_LINKS.home, lang);
  const intro = [
    say("مسارات فيها ٤ مسارات أونلاين", "Explore our four online tracks"),
    ...(["ai", "kids", "technical", "academic"] as const).map(
      (key) => trackText[key] + " " + AREA_LINKS[key].program,
    ),
  ].join("\n");
  const bonus = say(
    "المناهج مجانية لفترة محدودة. عشان تحصل على شهر هدية يبدأ بعد انتهاء الفترة المجانية العامة، سجّل وأكّد بريدك من رسالة التفعيل، وفعّل «أوافق على استقبال عروض مسارات بالبريد» من حسابك. بعدها ابعتلنا بريد التسجيل على الخاص فقط.",
    "Courses are free for a limited time. For one extra month starting after general free access ends, sign up, confirm your email and opt in to Masaarat email offers in your account. Then send your registered email by private message only.",
  );
  const details = describe && !track && !pricing ? intro : "";
  const promo = offer.kind === "active" ? bonus : "";
  const mixed = offTopic ? decline : needsLesson && !navigation && !isSchool ? lesson : "";
  const destination =
    link === signup || link === OFFICIAL_LINKS.home || !(promo || describe || join) ? "" : link;
  const render = (copy: string, overview: string) =>
    finish(
      [copy, destination, mixed, overview, promo].filter(Boolean).join("\n"),
      promo || describe || join ? signup : link,
      lang,
    );
  let text = render(body, details);
  if (text.length > 990 && details)
    text = render(
      body,
      [
        say("الذكاء الاصطناعي للكبار", "AI for adults") + " " + AREA_LINKS.ai.program,
        say("مسارات كيدز", "Masaarat Kids") + " " + AREA_LINKS.kids.program,
        say("التعليم الفني", "Technical Education") + " " + AREA_LINKS.technical.program,
        say("مسارات أكاديمي", "Masaarat Academic") + " " + AREA_LINKS.academic.program,
      ].join("\n"),
    );
  if (text.length > 990)
    text = render(say("التفاصيل في الصفحة الرسمية.", "See the official page for details."), "");
  return text;
}
