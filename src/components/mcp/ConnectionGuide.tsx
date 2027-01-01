import { useState } from "react";
import { useLocale } from "@/lib/locale/locale-context";
import type { SupportedLocale } from "@/lib/locale/types";

export const MCP_CONNECTION_URL = "https://masaarat.ai/api/mcp";
const codexCommand = `codex mcp add masaarat --url ${MCP_CONNECTION_URL} --oauth-client-id YOUR_CLIENT_ID`;

type GuideCopy = {
  title: string;
  introduction: string;
  address: string;
  copy: string;
  copied: string;
  copyFailed: string;
  steps: string[];
  codex: string;
  codexSteps: string[];
  accessTitle: string;
  access: string[];
};

const copy: Record<SupportedLocale, GuideCopy> = {
  "ar-EG": {
    title: "إزاي تربط مساعدك بمسارات؟",
    introduction:
      "تقدر تربط أكتر من مساعد بحسابك. المساعد لازم يدعم MCP عن بُعد عبر Streamable HTTP وتسجيل الدخول بـOAuth مع Client ID مسجّل مسبقًا.",
    address: "رابط اتصال مسارات",
    copy: "انسخ الرابط",
    copied: "تم نسخ الرابط",
    copyFailed: "النسخ التلقائي ما اشتغلش. حدّد الرابط وانسخه يدويًا.",
    steps: [
      "افتح إعدادات المساعد، واختار إضافة خادم MCP أو اتصال مخصص، وحط الرابط اللي تحت.",
      "قبل أول اتصال، اطلب من إدارة مسارات تسجيل المساعد. ابعت اسم المساعد وعنوان الرجوع OAuth Redirect URI اللي بيطلعه لك. الإدارة هتديك Client ID؛ كل مساعد له تسجيله الخاص، والروابط لازم تتطابق بالكامل.",
      "اختار Connect أو تسجيل الدخول من المساعد. لما مسارات تفتح، ادخل بحساب الإدارة وكمّل التحقق بخطوتين، وراجع الصلاحيات المطلوبة قبل الموافقة. ما تحطش كلمة سر مسارات أو مفتاح خدمة في إعدادات المساعد.",
      "ارجع للمساعد وابدأ بطلب قراءة بسيط، زي عرض المناهج المتاحة لحسابك. لو التطبيق ما بيدعمش طريقة الاتصال دي، الرابط لوحده مش هيكفي لتشغيله.",
    ],
    codex: "الربط مع Codex",
    codexSteps: [
      "على الكمبيوتر، استخدم أمر Codex اللي تحت، واستبدل YOUR_CLIENT_ID بالمعرّف اللي خصصته الإدارة لاتصالك. الأمر ده بيتعمل مرة واحدة؛ لو اتصال masaarat موجود بالفعل، راجع إعداداته بدل إضافته من جديد.",
      "Codex بيعرض عنوان رجوع خاص بالاتصال. ابعته للإدارة لتسجيله بالضبط؛ لو بتستخدم منفذ ثابت، لازم نفس المنفذ يكون في إعدادات Codex وفي عنوان الرجوع المسجّل.",
      "بعد تأكيد تسجيل عنوان الرجوع، شغّل codex mcp login masaarat وكمّل الموافقة في المتصفح. لو الاتصال متعطّل في إعدادات Codex، فعّله بعد تجهيز الخادم. لو أنت على الموبايل، تقدر تراجع وتوافق في مسارات، لكن إعداد Codex نفسه بيتم على الجهاز اللي بيشغّله.",
    ],
    accessTitle: "الصلاحيات وإلغاء الاتصال",
    access: [
      "المساعد بيستخدم صلاحيات حسابك في حدود اللي وافقت عليه؛ الربط مش بيديه صلاحيات إضافية. راجع وصف الجهاز والصلاحيات قبل الموافقة. لو هتستخدم رمز QR، ادخل بنفس حساب الإدارة على الكمبيوتر والموبايل.",
      "أي عملية تغيّر بيانات أو تستهلك رصيد بتطلب موافقة منفصلة داخل مسارات. راجع تفاصيلها قبل الموافقة.",
      "من الاتصالات الحالية في الصفحة دي، تقدر تلغي أي اتصال لوحده من غير ما تلغي باقي المساعدين. اتصال Codex بيتجدد طول ما جلسة الربط وصلاحية الإدارة ساريين. الاتصال المؤقت مدته ساعة بحد أقصى.",
    ],
  },
  "ar-MSA": {
    title: "كيفية ربط مساعدك بمسارات",
    introduction:
      "يمكن ربط أكثر من مساعد بحسابك. يجب أن يدعم المساعد MCP عن بُعد عبر Streamable HTTP والمصادقة بـOAuth باستخدام Client ID مسجّل مسبقًا.",
    address: "رابط اتصال مسارات",
    copy: "نسخ الرابط",
    copied: "تم نسخ الرابط",
    copyFailed: "تعذّر النسخ التلقائي. حدّد الرابط وانسخه يدويًا.",
    steps: [
      "افتح إعدادات المساعد، واختر إضافة خادم MCP أو اتصال مخصص، ثم أدخل الرابط أدناه.",
      "قبل أول اتصال، اطلب من إدارة مسارات تسجيل المساعد. أرسل اسمه وعنوان الرجوع OAuth Redirect URI الذي يقدّمه لك. ستزوّدك الإدارة بمعرّف Client ID؛ لكل مساعد تسجيل مستقل، ويجب تطابق عناوين الرجوع بالكامل.",
      "اختر Connect أو تسجيل الدخول من المساعد. عند فتح مسارات، سجّل الدخول بحساب الإدارة وأكمل التحقق بخطوتين، وراجع الصلاحيات المطلوبة قبل الموافقة. لا تضع كلمة مرور مسارات أو مفتاح خدمة في إعدادات المساعد.",
      "عد إلى المساعد وابدأ بطلب قراءة بسيط، مثل عرض المناهج المتاحة لحسابك. إذا لم يدعم التطبيق طريقة الاتصال هذه، فلن يكفي الرابط وحده لتشغيله.",
    ],
    codex: "الربط مع Codex",
    codexSteps: [
      "على الحاسوب، استخدم أمر Codex أدناه، واستبدل YOUR_CLIENT_ID بالمعرّف الذي خصصته الإدارة لاتصالك. يُنفّذ هذا الأمر مرة واحدة؛ إذا كان اتصال masaarat موجودًا، فراجع إعداداته بدل إضافته مجددًا.",
      "يعرض Codex عنوان رجوع خاصًا بالاتصال. أرسله إلى الإدارة لتسجيله بدقة؛ عند استخدام منفذ ثابت، يجب أن يتطابق في إعدادات Codex وعنوان الرجوع المسجّل.",
      "بعد تأكيد تسجيل عنوان الرجوع، نفّذ codex mcp login masaarat وأكمل الموافقة في المتصفح. إذا كان الاتصال معطّلًا في إعدادات Codex، ففعّله بعد تجهيز الخادم. يمكن مراجعة الطلب والموافقة عليه من الهاتف، لكن إعداد Codex يتم على الجهاز الذي يشغّله.",
    ],
    accessTitle: "الصلاحيات وإلغاء الاتصال",
    access: [
      "يستخدم المساعد صلاحيات حسابك ضمن النطاق الذي وافقت عليه؛ لا يمنحه الربط صلاحيات إضافية. راجع وصف الجهاز والصلاحيات قبل الموافقة. عند استخدام رمز QR، سجّل الدخول بحساب الإدارة نفسه على الحاسوب والهاتف.",
      "تتطلب العمليات التي تغيّر البيانات أو تستهلك الرصيد موافقة منفصلة داخل مسارات. راجع تفاصيل العملية قبل الموافقة.",
      "يمكن إلغاء كل اتصال على حدة من الاتصالات الحالية في هذه الصفحة دون إلغاء المساعدين الآخرين. يتجدد اتصال Codex ما دامت جلسة الربط وصلاحية الإدارة ساريتين. تنتهي الاتصالات المؤقتة خلال ساعة على الأكثر.",
    ],
  },
  "ar-Gulf": {
    title: "شلون تربط مساعدك بمسارات؟",
    introduction:
      "تقدر تربط أكثر من مساعد بحسابك. لازم المساعد يدعم MCP عن بُعد عبر Streamable HTTP وتسجيل الدخول بـOAuth باستخدام Client ID مسجّل مسبقًا.",
    address: "رابط اتصال مسارات",
    copy: "انسخ الرابط",
    copied: "تم نسخ الرابط",
    copyFailed: "ما ضبط النسخ التلقائي. حدّد الرابط وانسخه يدويًا.",
    steps: [
      "افتح إعدادات المساعد، واختر إضافة خادم MCP أو اتصال مخصص، وحط الرابط اللي تحت.",
      "قبل أول اتصال، اطلب من إدارة مسارات تسجيل المساعد. أرسل اسمه وعنوان الرجوع OAuth Redirect URI اللي يعطيك إياه. الإدارة بتعطيك Client ID؛ كل مساعد له تسجيل مستقل، ولازم عناوين الرجوع تتطابق بالكامل.",
      "اختر Connect أو تسجيل الدخول من المساعد. إذا فتحت لك مسارات، ادخل بحساب الإدارة وكمّل التحقق بخطوتين، وراجع الصلاحيات المطلوبة قبل الموافقة. لا تحط كلمة مرور مسارات أو مفتاح خدمة في إعدادات المساعد.",
      "ارجع للمساعد وابدأ بطلب قراءة بسيط، مثل عرض المناهج المتاحة لحسابك. إذا التطبيق ما يدعم طريقة الاتصال هذي، الرابط لحاله ما يكفي لتشغيله.",
    ],
    codex: "الربط مع Codex",
    codexSteps: [
      "على الكمبيوتر، استخدم أمر Codex اللي تحت، وبدّل YOUR_CLIENT_ID بالمعرّف اللي خصصته الإدارة لاتصالك. تسوي هالخطوة مرة وحدة؛ إذا اتصال masaarat موجود، راجع إعداداته بدل ما تضيفه من جديد.",
      "Codex يعطيك عنوان رجوع خاص بالاتصال. أرسله للإدارة عشان تسجّله بالضبط؛ إذا تستخدم منفذ ثابت، لازم يتطابق في إعدادات Codex وعنوان الرجوع المسجّل.",
      "بعد تأكيد تسجيل عنوان الرجوع، شغّل codex mcp login masaarat وكمّل الموافقة بالمتصفح. إذا الاتصال معطّل في إعدادات Codex، فعّله بعد تجهيز الخادم. تقدر تراجع وتوافق من الجوال، لكن إعداد Codex يتم على الجهاز اللي يشغّله.",
    ],
    accessTitle: "الصلاحيات وإلغاء الاتصال",
    access: [
      "المساعد يستخدم صلاحيات حسابك ضمن اللي وافقت عليه؛ الربط ما يعطيه صلاحيات إضافية. راجع وصف الجهاز والصلاحيات قبل الموافقة. إذا بتستخدم رمز QR، ادخل بنفس حساب الإدارة على الكمبيوتر والجوال.",
      "أي عملية تغيّر بيانات أو تستهلك رصيد تحتاج موافقة منفصلة داخل مسارات. راجع تفاصيلها قبل توافق.",
      "من الاتصالات الحالية في هالصفحة، تقدر تلغي أي اتصال لحاله بدون إلغاء باقي المساعدين. اتصال Codex يتجدد دام جلسة الربط وصلاحية الإدارة ساريتين. الاتصال المؤقت مدته ساعة كحد أقصى.",
    ],
  },
  en: {
    title: "Connect your assistant to Masaarat",
    introduction:
      "You can connect multiple assistants to your account. Each assistant must support remote MCP over Streamable HTTP and OAuth with a preregistered Client ID.",
    address: "Masaarat connection URL",
    copy: "Copy URL",
    copied: "URL copied",
    copyFailed: "Automatic copying failed. Select and copy the URL manually.",
    steps: [
      "Open your assistant’s settings, choose Add MCP server or custom connector, and enter the URL below.",
      "Before connecting for the first time, ask the Masaarat administrator to register the assistant. Provide its name and the OAuth Redirect URI it gives you. The administrator will provide a Client ID. Each assistant has a separate registration, and redirect URLs must match exactly.",
      "Choose Connect or Sign in in your assistant. When Masaarat opens, sign in with your admin account, complete two-step verification and review the requested permissions before approving. Do not put your Masaarat password or a service key in the assistant’s settings.",
      "Return to the assistant and start with a simple read request, such as listing courses available to your account. If the app does not support this connection method, the URL alone will not make it work.",
    ],
    codex: "Connect with Codex",
    codexSteps: [
      "On your computer, run the Codex command below, replacing YOUR_CLIENT_ID with the ID assigned to your connection by the administrator. Do this once; if a masaarat connection already exists, review its settings instead of adding it again.",
      "Codex displays a callback URL for the connection. Send it to the administrator for exact registration. If using a fixed callback port, it must match in Codex’s settings and the registered callback URL.",
      "Once the callback is registered, run codex mcp login masaarat and complete approval in your browser. If the connection is disabled in Codex settings, enable it after the server is ready. You can review and approve in Masaarat on mobile, but Codex setup takes place on the device running it.",
    ],
    accessTitle: "Permissions and disconnecting",
    access: [
      "The assistant uses your account’s permissions within the scopes you approve. Connecting does not grant additional account privileges. Check the device description and permissions before you approve. For QR pairing, use the same admin account on your computer and phone.",
      "Actions that change data or consume credits require a separate approval inside Masaarat. Review the action details before approving.",
      "Revoke any connection individually under Current connections on this page without disconnecting other assistants. Codex can renew its connection while the linked session and admin privileges remain valid. A temporary connection lasts at most one hour.",
    ],
  },
};

export function ConnectionGuide() {
  const { locale, dir } = useLocale();
  const c = copy[locale];
  const [copyStatus, setCopyStatus] = useState<"copied" | "copyFailed" | null>(null);
  async function copyUrl() {
    try {
      await navigator.clipboard.writeText(MCP_CONNECTION_URL);
      setCopyStatus("copied");
    } catch {
      setCopyStatus("copyFailed");
    }
  }
  return (
    <section
      dir={dir}
      aria-labelledby="mcp-guide-title"
      className="space-y-4 rounded-lg border p-5"
    >
      <h2 id="mcp-guide-title" className="text-xl font-bold">
        {c.title}
      </h2>
      <p>{c.introduction}</p>
      <div className="space-y-2">
        <p className="font-semibold">{c.address}</p>
        <code dir="ltr" className="block break-all rounded bg-muted p-3 text-left">
          {MCP_CONNECTION_URL}
        </code>
        <button type="button" onClick={() => void copyUrl()} className="rounded border px-3 py-2">
          {c.copy}
        </button>
        {copyStatus && <p role="status">{c[copyStatus]}</p>}
      </div>
      <ol className="list-decimal space-y-3 ps-6">
        {c.steps.map((step) => (
          <li key={step}>{step}</li>
        ))}
      </ol>
      <details className="rounded border p-4">
        <summary className="cursor-pointer font-semibold">{c.codex}</summary>
        <ol className="my-4 list-decimal space-y-3 ps-6">
          {c.codexSteps.map((step) => (
            <li key={step}>{step}</li>
          ))}
        </ol>
        <pre dir="ltr" className="overflow-x-auto rounded bg-muted p-3 text-left text-sm">
          <code>{codexCommand}</code>
        </pre>
      </details>
      <h3 className="font-semibold">{c.accessTitle}</h3>
      <ul className="list-disc space-y-3 ps-6">
        {c.access.map((item) => (
          <li key={item}>{item}</li>
        ))}
      </ul>
    </section>
  );
}
