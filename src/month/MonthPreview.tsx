import { useEffect, useId, useRef, useState, type ComponentType } from "react";
import { Check } from "lucide-react";
import { CheckoutStep } from "@/components/commerce/CheckoutStep";
import { Button, type ButtonProps } from "@/components/ui/button";

type Locale = "ar-EG" | "en";
type Stage = "choose" | "open" | "wait" | "active";

// Fixed illustration text. Nothing here is calculated or read from a live source.
const ar = {
  heading: "اشتراك شهر في مسارات",
  notice: "عرض تجريبي ببيانات وهمية. مفيش دفع حقيقي، ومفيش اشتراك هيتفعّل.",
  plan: "Pro",
  planNote: "شهر واحد، بمبلغ توضيحي.",
  features: [
    "شهر كامل من لحظة فتح الدروس.",
    "قبل الدفع بتشوف مدة متوقعة، وبعد التأكيد بيظهر الميعاد الفعلي.",
    "لو نفس التأكيد وصل مرتين، المدة ما بتزيدش.",
  ],
  price: "100 جنيه لشهر واحد",
  choose: "اختار الشهر",
  dialogTitle: "Pro، شهر واحد",
  consent: "هتدفع 100 جنيه مرة واحدة، لشهر واحد.",
  beforeTitle: "المدة المتوقعة لو الدروس اتفتحت دلوقتي",
  beforeBody: "مثال تجريبي: من 31 يناير 2027 لحد 28 فبراير 2027. البداية والنهاية الساعة 12:30 بعد نص الليل بتوقيت القاهرة. لو فتح الدروس اتأخر، الميعاد ممكن يتغير.",
  method: "وسيلة الدفع في العرض ده: دفع تجريبي، ومش هيتخصم منك حاجة.",
  pay: "موافق، ادفع 100 جنيه تجريبيًا",
  resume: "كمّل نفس عملية الدفع",
  status: {
    choose: {
      title: "ابدأ باختيار الشهر",
      body: "هتشوف السعر وتوافق عليه قبل أي دفع.",
    },
    open: {
      title: "عملية الدفع لسه مفتوحة",
      body: "كمّل نفس العملية، ومش محتاج تبدأ دفع جديد. الميعاد هيظهر بعد التأكيد.",
    },
    wait: {
      title: "بنتأكد من الدفع",
      body: "وصلتنا إشارة الدفع ولسه بنراجعها. ما تدفعش تاني. الدرس والميعاد هيظهروا بعد التأكيد.",
    },
    active: {
      title: "الدفع اتأكد والدروس اتفتحت",
      body: "تقدر تبدأ الدرس دلوقتي.",
    },
  },
  periodTitle: "مدة اشتراكك",
  periodBody:
    "من 31 يناير 2027 لحد 28 فبراير 2027. البداية والنهاية الساعة 12:30 بعد نص الليل بتوقيت القاهرة.",
  openLesson: "افتح الدرس التجريبي",
  lessonTitle: "راجع رد الأداة قبل ما تستخدمه",
  lessonBody:
    "اطلب من أداة الذكاء الاصطناعي تلخّص فقرة عندك في 3 نقط. بعدها ارجع للفقرة، واتأكد إن كل نقطة موجودة فيها فعلًا.",
  lessonNote: "ده مثال قصير مكان الدرس، مش من مناهج مسارات.",
  tools: "أدوات العرض",
  toolsNote: "الأزرار دي للتجربة بس، ومش جزء من شاشة الطالب.",
  confirm: "مثّل اكتمال التحقق وفتح الدروس",
  repeat: "ابعت نفس التأكيد تاني",
  repeated: "وصل نفس التأكيد تاني. مدة الاشتراك زي ما هي، من غير أيام زيادة.",
  restart: "ابدأ تجربة الشهر الرئيسية من الأول",
  examplesTitle: "حالات تانية",
  examplesNote: "كل حالة مثال لوحده، ومش تكملة للعملية اللي فوق.",
  renewal: {
    title: "طلب تجديد محفوظ",
    body: "الطلب ده لسه ما اتدفعش. السعر محفوظ لحد ما مهلة الطلب تخلص.",
    timingTitle: "المدة المتوقعة بعد رصيدك الحالي",
    timingBody:
      "من 28 فبراير 2027 لحد 31 مارس 2027. البداية والنهاية الساعة 12:30 بعد نص الليل بتوقيت القاهرة.",
    note: "ده تقدير. لو فتح الدروس اتأخر، الميعاد ممكن يتغير.",
  },
  waiting: {
    title: "تجديد مستني التأكيد",
    body: "وصلتنا إشارة دفع التجديد ولسه بنتأكد منها. استنى التأكيد وما تدفعش تاني.",
  },
  review: {
    title: "دفعة محتاجة مراجعة",
    body: "فيه دفعة إضافية بنراجعها. ما تدفعش تاني لحد ما المراجعة تخلص.",
  },
  currentAccess: "اشتراكك الحالي شغال لحد ميعاده المؤكد، والدروس مفتوحة لك.",
};

type Copy = typeof ar;

const en: Copy = {
  heading: "One month on Masaarat",
  notice: "Demo with made-up data. No real payment is taken and no subscription is activated.",
  plan: "Pro",
  planNote: "One month, with an example price.",
  features: [
    "A full month from the moment lessons open.",
    "You see an expected period before paying, and the actual dates after confirmation.",
    "If the same confirmation arrives twice, no extra time is added.",
  ],
  price: "EGP 100 for one month",
  choose: "Choose one month",
  dialogTitle: "Pro, one month",
  consent: "You will pay EGP 100 once, for one month.",
  beforeTitle: "Expected period if lessons opened now",
  beforeBody:
    "Demo example: from 31 January 2027 to 28 February 2027. It starts and ends at 12:30 AM Cairo time. The dates may change if lessons open later.",
  method: "Payment method in this demo: test payment. You will not be charged.",
  pay: "Agree and make a test payment of EGP 100",
  resume: "Continue the same payment",
  status: {
    choose: {
      title: "Start by choosing the month",
      body: "You will see the price and agree to it before any payment.",
    },
    open: {
      title: "Your payment is still open",
      body: "Continue the same payment. You do not need to start a new one. Dates appear after confirmation.",
    },
    wait: {
      title: "We are checking your payment",
      body: "We received a payment signal and are still checking it. Do not pay again. The lesson and dates appear after confirmation.",
    },
    active: {
      title: "Payment confirmed, lessons are open",
      body: "You can start the lesson now.",
    },
  },
  periodTitle: "Your subscription period",
  periodBody:
    "From 31 January 2027 to 28 February 2027. It starts and ends at 12:30 AM Cairo time.",
  openLesson: "Open the sample lesson",
  lessonTitle: "Check the tool's reply before you use it",
  lessonBody:
    "Ask an AI tool to summarise one of your paragraphs in 3 points. Then go back to the paragraph and check that every point is really there.",
  lessonNote: "This is a short stand-in for a lesson. It is not from the Masaarat curricula.",
  tools: "Demo controls",
  toolsNote: "These buttons are only for the demo. They are not part of the learner's screen.",
  confirm: "Simulate verification completing and lessons opening",
  repeat: "Send the same confirmation again",
  repeated: "The same confirmation arrived again. The period is unchanged, with no extra days.",
  restart: "Restart the main month demo",
  examplesTitle: "Other situations",
  examplesNote: "Each one is a separate example, not a continuation of the payment above.",
  renewal: {
    title: "A saved renewal order",
    body: "This order has not been paid yet. Its price is held until the order's time limit ends.",
    timingTitle: "Expected period after your current balance",
    timingBody:
      "From 28 February 2027 to 31 March 2027. It starts and ends at 12:30 AM Cairo time.",
    note: "This is an estimate. The dates may change if lessons open later.",
  },
  waiting: {
    title: "A renewal waiting for confirmation",
    body: "We received a renewal payment signal and are still checking it. Wait for confirmation and do not pay again.",
  },
  review: {
    title: "A payment that needs review",
    body: "We are reviewing an additional payment. Do not pay again until the review is finished.",
  },
  currentAccess:
    "Your current subscription stays active until its confirmed end date, and your lessons are open.",
};

const copy: Record<Locale, Copy> = { "ar-EG": ar, en };

const cardClass =
  "glass min-w-0 rounded-2xl border border-primary/30 bg-primary/[0.03] p-6 md:p-8 flex flex-col relative overflow-hidden";

function ActionButton({ children, ...props }: ButtonProps) {
  return (
    <Button type="button" size="lg" className="h-auto min-h-10 w-full py-2" {...props}>
      <span className="min-w-0 whitespace-normal text-center leading-tight">{children}</span>
    </Button>
  );
}

function SampleLesson({ text }: { text: Copy }) {
  const [open, setOpen] = useState(false);
  const contentId = useId();
  return (
    <div className="space-y-3">
      <ActionButton
        variant="hero"
        aria-expanded={open}
        aria-controls={contentId}
        onClick={() => setOpen((value) => !value)}
      >
        {text.openLesson}
      </ActionButton>
      <div
        id={contentId}
        hidden={!open}
        className="space-y-2 rounded-xl border bg-muted/30 p-3 text-sm"
      >
        <p className="font-semibold">{text.lessonTitle}</p>
        <p>{text.lessonBody}</p>
        <p className="text-muted-foreground">{text.lessonNote}</p>
      </div>
    </div>
  );
}

/** Presentation only: fixed examples, with no price, period or access decision. */
export function MonthPreview({
  TimingNote,
  locale,
}: {
  TimingNote: ComponentType<{ title: string; description: string }>;
  locale: Locale;
}) {
  const text = copy[locale];
  const [stage, setStage] = useState<Stage>("choose");
  const [checkoutOpen, setCheckoutOpen] = useState(false);
  const [repeated, setRepeated] = useState(false);
  const statusRef = useRef<HTMLHeadingElement>(null);
  const returnFocusRef = useRef<HTMLElement | null>(null);
  const moveFocus = useRef(false);
  const planId = useId();
  const toolsId = useId();
  const examplesId = useId();

  // The pressed button disappears with its stage, so focus moves to the new status.
  useEffect(() => {
    if (!moveFocus.current) return;
    moveFocus.current = false;
    statusRef.current?.focus();
  }, [stage]);

  const goTo = (next: Stage) => {
    moveFocus.current = true;
    setRepeated(false);
    setStage(next);
  };

  const agreeToPay = () => {
    // CheckoutStep restores focus itself once the dialog has finished closing.
    returnFocusRef.current = statusRef.current;
    setStage((current) => (current === "choose" ? "open" : current));
    setCheckoutOpen(false);
  };

  return (
    <div
      dir={locale === "en" ? "ltr" : "rtl"}
      lang={locale}
      style={{ background: "var(--gradient-hero)" }}
    >
      <div className="container mx-auto px-4 py-12 md:py-16 max-w-5xl space-y-14">
        <header className="text-center space-y-4 max-w-2xl mx-auto">
          <h1 className="text-3xl md:text-4xl font-black">{text.heading}</h1>
          <p className="rounded-xl border bg-muted/30 p-3 text-sm">{text.notice}</p>
        </header>

        <section aria-labelledby={planId} className="max-w-2xl mx-auto">
          <article className={cardClass}>
            <div className="mb-6">
              <h2 id={planId} className="text-2xl font-black">
                {text.plan}
              </h2>
              <p className="text-sm text-muted-foreground mt-1">{text.planNote}</p>
            </div>
            <ul className="space-y-3 text-sm flex-1 mb-8">
              {text.features.map((line) => (
                <li key={line} className="flex items-start gap-2.5">
                  <Check aria-hidden="true" className="h-4 w-4 text-primary shrink-0 mt-0.5" />
                  <span>{line}</span>
                </li>
              ))}
            </ul>
            <p className="mb-5 text-3xl font-black">{text.price}</p>

            <div className="space-y-3">
              <h3 ref={statusRef} tabIndex={-1} className="text-lg font-bold">
                {text.status[stage].title}
              </h3>
              <p className="text-sm text-muted-foreground">{text.status[stage].body}</p>

              {stage === "choose" && (
                <ActionButton
                  variant="violet"
                  onClick={(event) => {
                    returnFocusRef.current = event.currentTarget;
                    setCheckoutOpen(true);
                  }}
                >
                  {text.choose}
                </ActionButton>
              )}
              {stage === "open" && (
                <ActionButton variant="violet" onClick={() => goTo("wait")}>
                  {text.resume}
                </ActionButton>
              )}
              {stage === "active" && (
                <>
                  <TimingNote title={text.periodTitle} description={text.periodBody} />
                  <SampleLesson text={text} />
                </>
              )}
            </div>

            {stage !== "choose" && (
              <section
                aria-labelledby={toolsId}
                className="mt-6 space-y-3 border-t border-border/60 pt-6"
              >
                <h3 id={toolsId} className="text-sm font-semibold">
                  {text.tools}
                </h3>
                <p className="text-sm text-muted-foreground">{text.toolsNote}</p>
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  {stage === "wait" && (
                    <ActionButton variant="outline" onClick={() => goTo("active")}>
                      {text.confirm}
                    </ActionButton>
                  )}
                  {stage === "active" && (
                    <ActionButton variant="outline" onClick={() => setRepeated(true)}>
                      {text.repeat}
                    </ActionButton>
                  )}
                  <ActionButton variant="ghost" onClick={() => goTo("choose")}>
                    {text.restart}
                  </ActionButton>
                </div>
                <p role="status" className="text-sm">
                  {repeated ? text.repeated : ""}
                </p>
              </section>
            )}
          </article>
        </section>

        <section aria-labelledby={examplesId} className="space-y-5">
          <div className="text-center space-y-2">
            <h2 id={examplesId} className="text-2xl font-black">
              {text.examplesTitle}
            </h2>
            <p className="text-sm text-muted-foreground">{text.examplesNote}</p>
          </div>
          <div className="grid min-w-0 lg:grid-cols-3 gap-5 items-stretch">
            <article className={cardClass}>
              <h3 className="mb-3 text-lg font-bold">{text.renewal.title}</h3>
              <div className="space-y-3 text-sm">
                <p>{text.renewal.body}</p>
                <p className="text-2xl font-black">{text.price}</p>
                <TimingNote
                  title={text.renewal.timingTitle}
                  description={text.renewal.timingBody}
                />
                <p className="text-muted-foreground">{text.renewal.note}</p>
              </div>
            </article>

            {[text.waiting, text.review].map((example) => (
              <article key={example.title} className={cardClass}>
                <h3 className="mb-3 text-lg font-bold">{example.title}</h3>
                <div className="space-y-3 text-sm">
                  <p>{example.body}</p>
                  <p>{text.currentAccess}</p>
                  <SampleLesson text={text} />
                </div>
              </article>
            ))}
          </div>
        </section>
      </div>

      <CheckoutStep
        title={text.dialogTitle}
        summary={<p className="font-semibold">{text.consent}</p>}
        open={checkoutOpen}
        onOpenChange={setCheckoutOpen}
        busy={false}
        disabled={false}
        locale={locale}
        trigger={text.choose}
        hideTrigger
        returnFocusRef={returnFocusRef}
      >
        <TimingNote title={text.beforeTitle} description={text.beforeBody} />
        <p className="text-sm">{text.method}</p>
        <ActionButton variant="violet" onClick={agreeToPay}>
          {text.pay}
        </ActionButton>
      </CheckoutStep>
    </div>
  );
}
