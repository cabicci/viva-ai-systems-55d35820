import { useLocale } from "@/lib/locale/locale-context";

export type OperationView = {
  title?: string;
  operation?: string;
  description?: string;
  fixed?: Record<string, unknown>;
  input?: unknown;
  fingerprint?: string;
  expiresAt?: string;
};

const fields: Record<string, [string, string]> = {
  fileName: ["اسم الملف", "File name"],
  mime: ["نوع الملف", "File type"],
  area: ["المجال", "Area"],
  course: ["معرّف المنهج", "Course ID"],
  lesson: ["معرّف الدرس", "Lesson ID"],
  asset: ["معرّف الملف", "Asset ID"],
  version: ["الإصدار", "Version"],
  locale: ["اللغة", "Language"],
  orderId: ["رقم الطلب", "Order ID"],
  userId: ["معرّف المستخدم", "User ID"],
  profileId: ["معرّف الملف الشخصي", "Profile ID"],
  offerId: ["معرّف العرض", "Offer ID"],
  id: ["المعرّف", "ID"],
  title: ["العنوان", "Title"],
  name: ["الاسم", "Name"],
  email: ["البريد الإلكتروني", "Email"],
  content: ["المحتوى", "Content"],
  reason: ["السبب", "Reason"],
  status: ["الحالة", "Status"],
  action: ["الإجراء", "Action"],
  operation: ["العملية", "Operation"],
  startsAt: ["بداية السريان", "Starts at"],
  endsAt: ["نهاية السريان", "Ends at"],
  targets: ["النطاق", "Targets"],
  amount: ["المبلغ", "Amount"],
  currency: ["العملة", "Currency"],
  enabled: ["مفعّل", "Enabled"],
  allocations: ["توزيع الدفعة", "Allocations"],
  requestId: ["مرجع الطلب", "Request reference"],
  data: ["البيانات", "Data"],
  courseId: ["معرّف المنهج", "Course ID"],
  lessonId: ["معرّف الدرس", "Lesson ID"],
  lessonTitle: ["اسم الدرس", "Lesson title"],
  courseTitle: ["اسم المنهج", "Course title"],
  question: ["السؤال", "Question"],
  answer: ["الإجابة", "Answer"],
  note: ["الملاحظة", "Note"],
  groupId: ["معرّف المجموعة", "Group ID"],
  paymentId: ["مرجع الدفعة", "Payment ID"],
  invitationId: ["معرّف الدعوة", "Invitation ID"],
  reviewVersion: ["نسخة المراجعة", "Review version"],
};

function record(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

function label(key: string, en: boolean) {
  const name = key.replace(/_([a-z])/g, (_, letter: string) => letter.toUpperCase());
  return Object.hasOwn(fields, name) ? fields[name][en ? 1 : 0] : key;
}

function displayValue(value: unknown, en: boolean) {
  if (typeof value === "boolean") return en ? (value ? "Yes" : "No") : value ? "نعم" : "لا";
  if (typeof value === "string" && value.trim()) return value;
  return JSON.stringify(value, null, 2);
}

function Values({ data, en }: { data: Record<string, unknown>; en: boolean }) {
  return (
    <dl className="min-w-0 divide-y text-sm">
      {Object.entries(data).map(([key, value]) => {
        const bytes = key === "base64" && record(value) ? value.estimatedBytes : undefined;
        const size = typeof bytes === "number";
        return (
          <div key={key} className="grid gap-1 py-2 sm:grid-cols-[10rem_minmax(0,1fr)]">
            <dt className="text-muted-foreground">
              <bdi>{size ? (en ? "Approximate size" : "الحجم التقريبي") : label(key, en)}</bdi>
            </dt>
            <dd className="min-w-0 whitespace-pre-wrap [overflow-wrap:anywhere]" dir="auto">
              {size
                ? bytes.toLocaleString(en ? "en" : "ar-EG") + (en ? " bytes" : " بايت")
                : displayValue(value, en)}
            </dd>
          </div>
        );
      })}
    </dl>
  );
}

function effect(view: OperationView, en: boolean) {
  switch (view.operation) {
    case "ADM-CUR-UPLOAD":
      return en
        ? "Upload a private file for the specified lesson. An existing file will not be overwritten."
        : "رفع ملف خاص للدرس المحدد. لن يحلّ محل ملف موجود.";
    case "PAY-RECEIPT-UP":
      return en
        ? "The receipt will be stored privately and attached to the order for review. A notification may be sent. This does not confirm payment."
        : "سيُحفظ الإيصال بشكل خاص ويُرفق بالطلب للمراجعة. قد يُرسل إشعار. الإرفاق لا يؤكد استلام المبلغ.";
    case "COM-REVIEW-REJECT":
      return en
        ? "Reject the payment proof and record the reason."
        : "رفض إثبات الدفع وتسجيل السبب.";
    case "COM-REVIEW-INFO":
      return en
        ? "Ask for more information before completing the payment review."
        : "طلب استكمال بيانات التحويل قبل إتمام المراجعة.";
    case "COM-ALLOCATE":
      return en
        ? "Apply an existing payment to the listed orders without recording another payment."
        : "توزيع دفعة مسجّلة على الطلبات المحددة دون تسجيل دفعة جديدة.";
    case "COM-CONFIRM":
      return en
        ? "Record the transfer and apply it to the orders. This may activate access."
        : "تسجيل استلام التحويل وتوزيعه على الطلبات. قد يؤدي ذلك إلى تفعيل الوصول.";
    case "ADM-FREE-UPDATE":
      return en
        ? "Update who gets free access and when it applies."
        : "تغيير نطاق الوصول المجاني ومواعيده وفق البيانات التالية.";
    default:
      return view.description?.split("←").at(-1)?.trim();
  }
}

export function OperationReview({ view }: { view: OperationView }) {
  const { locale } = useLocale();
  const en = locale === "en";
  const expiry = Date.parse(view.expiresAt ?? "");
  const change = effect(view, en);
  return (
    <section
      dir={en ? "ltr" : "rtl"}
      className="min-w-0 space-y-3 rounded-xl border bg-card p-4 text-card-foreground [overflow-wrap:anywhere]"
    >
      <h2 className="text-xl font-semibold">
        <bdi>{view.title}</bdi>
      </h2>
      {change && <p dir="auto">{change}</p>}
      <p className="text-sm">
        {en ? "Your approval applies to this request only." : "موافقتك تخص هذا الطلب فقط."}
      </p>
      {Number.isFinite(expiry) && (
        <p className="text-sm">
          {en ? "Request expires (Cairo time)" : "ينتهي الطلب بتوقيت القاهرة"}{" "}
          <time dateTime={view.expiresAt} dir="auto">
            {new Intl.DateTimeFormat(en ? "en-GB" : "ar-EG", {
              dateStyle: "medium",
              timeStyle: "medium",
              timeZone: "Africa/Cairo",
            }).format(expiry)}
          </time>
        </p>
      )}
      {view.fixed && Object.keys(view.fixed).length > 0 && (
        <div>
          <h3 className="font-semibold">{en ? "Fixed settings" : "قيم محددة لهذه العملية"}</h3>
          <Values data={view.fixed} en={en} />
        </div>
      )}
      {record(view.input) && Object.keys(view.input).length > 0 && (
        <div>
          <h3 className="font-semibold">{en ? "Request details" : "بيانات الطلب"}</h3>
          <Values data={view.input} en={en} />
        </div>
      )}
      <details className="text-sm">
        <summary className="cursor-pointer">
          {en ? "Technical details" : "التفاصيل التقنية"}
        </summary>
        <pre dir="ltr" className="max-h-96 overflow-auto whitespace-pre-wrap rounded border p-3">
          {JSON.stringify(view.input, null, 2)}
        </pre>
      </details>
      <p className="text-sm text-muted-foreground">
        {en ? "Request fingerprint" : "بصمة الطلب"}{" "}
        <bdi className="break-all">{view.fingerprint}</bdi>
      </p>
    </section>
  );
}
