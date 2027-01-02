import { useEffect, useRef, useState } from "react";
import { Link } from "@tanstack/react-router";
import { RenewableConsent } from "./RenewableConsent";
import { useLocale } from "@/lib/locale/locale-context";
import { useAuth } from "@/lib/auth-context";
import { supabase } from "@/integrations/supabase/client";
import { ConnectionGuide } from "@/components/mcp/ConnectionGuide";

type View = {
  kind: "authorization" | "operation" | "connections";
  clientName?: string;
  device?: {
    kind: "phone" | "tablet" | "computer" | null;
    system: string | null;
    browser: string | null;
  } | null;
  renewable?: boolean;
  needsAdminVerification?: boolean;
  scopes?: string[];
  resource?: string;
  title?: string;
  operation?: string;
  input?: unknown;
  fingerprint?: string;
  expiresAt?: string;
  grants?: {
    id: string;
    client: string;
    scopes: string[];
    expiresAt: string;
    status?: "reconnect" | "unknown";
  }[];
};
const labels: Record<string, string> = {
  "platform:read":
    "قراءة معلومات المنصة العامة، ومعرّف حسابك، ورقم هاتفك الموثّق ووقت توثيقه إن وُجدا، وحالة طلب تواصل عند تقديم إثباته",
  "learning:read": "قراءة تعلّمي",
  "learning:write": "تعديل سجلات تعلّمي واستخدام المساعد",
  "family:read": "قراءة بيانات أسرتي",
  "family:write": "إجراءات الأسرة",
  "commerce:read": "قراءة مشترياتي واستحقاقاتي",
  "commerce:write": "إجراءات مشترياتي",
  "admin:read": "قراءة الإدارة",
  "admin:write": "إجراءات الإدارة",
};
const consentPurpose = {
  ...labels,
  "admin:read": "الاطّلاع على بيانات الإدارة وتقارير المنصة",
  "admin:write": "طلب تنفيذ تغييرات على المنصة بصلاحيات الإدارة",
  "family:write": "طلب إجراء تغييرات على حسابات الأسرة",
  "commerce:write": "طلب تنفيذ إجراءات على المشتريات والاشتراكات",
};
const englishPurpose: Record<string, string> = {
  "platform:read":
    "Read public platform information, your account ID, verified phone number and verification time if available, and the status of a contact request with proof.",
  "learning:read": "View your learning records",
  "learning:write": "Update your learning records and use the assistant",
  "family:read": "View your family information",
  "family:write": "Request changes to family accounts",
  "commerce:read": "View your purchases and entitlements",
  "commerce:write": "Request actions on purchases and subscriptions",
  "admin:read": "View administration data and platform reports",
  "admin:write": "Request changes to the platform using admin permissions",
};

function RequestDetails({ view }: { view: View }) {
  const { locale } = useLocale();
  const en = locale === "en";
  const types = en
    ? { computer: "Computer", phone: "Phone", tablet: "Tablet" }
    : { computer: "كمبيوتر", phone: "هاتف", tablet: "جهاز لوحي" };
  const device = view.device;
  const description = [device?.kind && types[device.kind], device?.system, device?.browser]
    .filter(Boolean)
    .join(" · ");
  const purposes: Record<string, string> = en ? englishPurpose : consentPurpose;
  return (
    <section
      dir={en ? "ltr" : "rtl"}
      className="space-y-3 rounded-2xl border bg-card p-4 text-card-foreground [overflow-wrap:anywhere]"
    >
      <h2 className="text-xl font-bold">
        {en ? "Connection request for " : "طلب ربط باسم "}
        <bdi>{view.clientName}</bdi>
      </h2>
      <p className="text-sm text-muted-foreground">
        {en ? "Service" : "الخدمة"} · <bdi>{view.resource}</bdi>
      </p>
      {!view.needsAdminVerification && (
        <div className="rounded-xl bg-muted/60 p-3">
          <p>
            {en
              ? "Browser that first opened this request after verification"
              : locale === "ar-EG"
                ? "الجهاز اللي فتح الطلب أول مرة بعد التحقق"
                : "الجهاز الذي فتح الطلب أول مرة بعد التحقق"}
          </p>
          <p className="font-semibold">
            <bdi>{description || (en ? "Unknown device" : "جهاز غير معروف")}</bdi>
          </p>
          <p className="text-sm text-muted-foreground">
            {en
              ? "The browser reports this estimate. The registered name alone cannot confirm which app is running. Reject the request if you didn’t start it."
              : "الوصف تقريبي حسب المتصفح. الاسم المسجّل لا يؤكد هوية البرنامج على الجهاز. ارفض الطلب إذا لم تبدأ الربط بنفسك."}
          </p>
        </div>
      )}
      <h3 className="font-semibold">
        {en ? "What the app is asking to do" : "الغرض من الربط والصلاحيات المطلوبة"}
      </h3>
      <ul className="list-disc space-y-1 ps-6">
        {view.scopes?.map((scope) => (
          <li key={scope}>{purposes[scope] ?? scope}</li>
        ))}
      </ul>
    </section>
  );
}

type Props = {
  params?: { request?: string; approval?: string };
  administration?: boolean;
  match?: string;
};

const cairoExpiry = new Intl.DateTimeFormat("ar-EG", {
  timeZone: "Africa/Cairo",
  dateStyle: "long",
  timeStyle: "short",
});

function ConnectionWarning({ status }: { status: "reconnect" | "unknown" }) {
  const { locale } = useLocale();
  const label = {
    "ar-EG": "متوقف — محتاج إعادة ربط",
    "ar-Gulf": "متوقف — يحتاج إعادة ربط",
    "ar-MSA": "متوقف — يلزم إعادة الربط",
    en: "Disconnected — reconnect required",
  };
  const unknown =
    locale === "en" ? "Could not verify connection status" : "تعذّر التحقق من حالة الاتصال";
  return (
    <p role="status" className="font-semibold" dir="auto">
      {status === "reconnect" ? label[locale] : unknown}
    </p>
  );
}

function ConnectionLifetime({ expiresAt }: { expiresAt: string }) {
  if (expiresAt === "infinity")
    return <p>اتصال متجدد ما دامت جلسة الربط وصلاحية الإدارة ساريتين.</p>;
  const deadline = Date.parse(expiresAt);
  if (!Number.isFinite(deadline)) return <p>اتصال مؤقت لمدة ساعة على الأكثر.</p>;
  return (
    <p>
      اتصال مؤقت ينتهي في موعد أقصاه{" "}
      <time dateTime={expiresAt}>{cairoExpiry.format(deadline)}</time> بتوقيت القاهرة.
    </p>
  );
}

const expiredMessage = "انتهت صلاحية طلب الربط أو سبق استخدامه. افتح طلب ربط جديد من البرنامج.";
class ConsentRequestError extends Error {
  constructor(
    message: string,
    readonly retryable: boolean,
  ) {
    super(message);
  }
}
const consentErrors: Record<string, string> = {
  MCP_AUTHORIZATION_UNAVAILABLE: expiredMessage,
  MCP_ACCOUNT_MISMATCH: "افتح الطلب بنفس حساب الإدارة اللي بدأت بيه الربط على الكمبيوتر.",
  MCP_PAIR_MISMATCH: "رقم المطابقة غير صحيح أو رمز QR غير صالح. راجع الرقم الظاهر بجوار الرمز.",
  MCP_ADMIN_MFA_REQUIRED: "أكمل التحقق بخطوتين لحساب الإدارة في مسارات ثم ارجع إلى طلب الربط.",
  MCP_AUTH_UNAVAILABLE: "خدمة التحقق غير متاحة مؤقتًا. أعد محاولة الربط بعد قليل.",
  MCP_ROLE_UNAVAILABLE: "تعذّر التحقق من صلاحيات الإدارة الآن. أعد محاولة الربط بعد قليل.",
  MCP_STORE_UNAVAILABLE: "تعذّر حفظ طلب الربط في مسارات. أعد محاولة الربط بعد قليل.",
  MCP_ORIGIN_REJECTED: "افتح رابط الربط الأصلي على موقع مسارات.",
  MCP_SIGN_IN_AGAIN: "جلسة مسارات على وشك الانتهاء. جدّد تسجيل الدخول ثم ارجع إلى الطلب.",
  invalid_token: "انتهت جلسة مسارات. سجّل الدخول مجددًا ثم ارجع إلى الطلب.",
  invalid_grant: "تعذّر اعتماد جلسة الربط المنفصلة. افتح طلب ربط جديد من البرنامج.",
};

export function ConnectionManager(props: Props) {
  const auth = useAuth();
  const scope = JSON.stringify([
    auth.user?.id,
    auth.authContinuity.continuity,
    props.params?.request,
    props.params?.approval,
  ]);
  return <ConnectionScreen key={scope} {...props} auth={auth} />;
}

function ConnectionScreen({
  params = {},
  administration = false,
  match,
  auth,
}: Props & { auth: ReturnType<typeof useAuth> }) {
  const latestAuth = useRef(auth);
  latestAuth.current = auth;
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const [view, setView] = useState<View | null>(null),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false),
    [done, setDone] = useState(false);
  async function api(method: "GET" | "POST", data?: unknown) {
    const captured = latestAuth.current.authGeneration;
    const current = () => mounted.current && auth.isAuthGenerationCurrent(captured);
    const session = (await supabase.auth.getSession()).data.session;
    if (!current() || !session || session.user.id !== auth.user?.id)
      throw new Error("تغيّر الحساب. سجّل الدخول مجددًا.");
    const query = params.request
      ? `?${match ? "mobile" : "request"}=${params.request}`
      : params.approval
        ? `?approval=${params.approval}`
        : "";
    const r = await fetch(`/api/mcp/consent${method === "GET" ? query : ""}`, {
      method,
      cache: "no-store",
      headers: {
        Authorization: `Bearer ${session.access_token}`,
        ...(match ? { "X-Mcp-Match": match } : {}),
        "Content-Type": "application/json",
      },
      ...(data ? { body: JSON.stringify(data) } : {}),
    });
    if (!r.ok) {
      const failure = await r.json().catch(() => null);
      if (
        method === "POST" &&
        params.request &&
        ["MCP_AUTHORIZATION_UNAVAILABLE", "invalid_grant", "invalid_token"].includes(failure?.error)
      )
        setView(null);
      const message =
        (Object.hasOwn(consentErrors, failure?.error) ? consentErrors[failure.error] : undefined) ??
        (r.status === 429
          ? "طلبات كثيرة. انتظر قليلًا ثم أعد المحاولة."
          : r.status === 404
            ? "الاتصال غير مفعّل أو الطلب انتهت صلاحيته."
            : "تعذّر إتمام الطلب لدى مسارات. حاول مجددًا.");
      throw new ConsentRequestError(message, r.status === 429 || r.status >= 500);
    }
    const value = await r.json();
    if (!current()) {
      // Codex can only receive the redirect for the dashboard session that
      // submitted the approval. A focus event can re-announce that same token.
      const latest = latestAuth.current;
      if (
        method !== "POST" ||
        !params.request ||
        !mounted.current ||
        !latest.isAuthGenerationCurrent(latest.authGeneration) ||
        latest.session?.access_token !== session.access_token ||
        latest.user?.id !== session.user.id
      )
        throw new Error("تغيّر الحساب. ارجع للرابط من حسابك الحالي.");
    }
    return value;
  }
  useEffect(() => {
    let current = true;
    // The SDK can repeat SIGNED_IN on tab focus. Keep this same-account,
    // same-request form mounted while its server authorization is revalidated.
    if (!params.request) setView(null);
    if (match && done) return;
    setDone(false);
    setError("");
    if (auth.loading || !auth.user) return;
    void api("GET")
      .then((v) => {
        if (current) setView(v);
      })
      .catch((e) => {
        if (current) {
          const temporary =
            e instanceof TypeError || (e instanceof ConsentRequestError && e.retryable);
          if (!params.request || !temporary) setView(null);
          setError(
            e instanceof TypeError
              ? "تعذّر الاتصال بمسارات. تأكد من الشبكة ثم أعد المحاولة."
              : e.message,
          );
        }
      });
    return () => {
      current = false;
    };
    // Reload when the owning account or the opaque request changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [auth.loading, auth.user?.id, auth.authGeneration, params.request, params.approval]);
  const deadline =
    view?.kind === "authorization" && view.expiresAt ? Date.parse(view.expiresAt) : undefined;
  useEffect(() => {
    if (deadline === undefined) return;
    const expire = () => {
      if (Date.now() >= deadline) {
        setView(null);
        setError(expiredMessage);
      }
    };
    const timer = window.setTimeout(expire, Math.max(0, deadline - Date.now()));
    window.addEventListener("focus", expire);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("focus", expire);
    };
  }, [deadline]);
  async function decide(approve: boolean, grant?: string, dedicatedRefresh?: string) {
    if (busy || !view || !mounted.current) return;
    if (deadline !== undefined && Date.now() >= deadline) {
      setView(null);
      setError(expiredMessage);
      return;
    }
    setBusy(true);
    setError("");
    try {
      const v = await api("POST", {
        kind: grant ? "revoke" : view.kind,
        id: grant ?? params.request ?? params.approval,
        approve,
        ...(dedicatedRefresh ? { dedicatedRefresh } : {}),
      });
      if (match && v.mobileComplete) {
        setDone(true);
        setView(null);
        return;
      }
      if (v.redirect) {
        window.location.assign(v.redirect);
        return;
      }
      if (view.kind === "authorization")
        throw new Error("لم يصل رد التحويل إلى Codex. تحقق من حالة طلب الربط.");
      if (grant) {
        setView(await api("GET"));
        if (!v.revoked) throw new Error("الاتصال لم يعد نشطًا. تم تحديث القائمة.");
      } else setDone(true);
    } catch (e) {
      setError(
        e instanceof TypeError
          ? "تعذّر الاتصال بمسارات. تأكد من الشبكة ثم أعد المحاولة."
          : e instanceof Error
            ? e.message
            : "تعذّر إتمام الطلب.",
      );
      if (dedicatedRefresh) throw e;
    } finally {
      setBusy(false);
    }
  }
  return (
    <main dir="rtl" className="mx-auto max-w-3xl space-y-6 p-6">
      <h1 className="text-2xl font-bold">اتصالات مساعدك الشخصي</h1>
      <p>اربط مساعدك بحساب مسارات وصلاحياته. تقدر تلغي الاتصال من هذه الصفحة في أي وقت.</p>
      {auth.loading ? (
        <p>جارٍ التحقق من الحساب…</p>
      ) : !auth.user ? (
        <p>
          افتح{" "}
          <Link to="/login" target="_blank" rel="noreferrer">
            تسجيل الدخول
          </Link>{" "}
          ثم ارجع إلى هذه الصفحة.
        </p>
      ) : (
        <>
          <p>الحساب: {auth.user.email}</p>
          {error && <p role="alert">{error}</p>}
          {done ? (
            <p role="status">
              {match
                ? "تم إرسال اختيارك إلى الكمبيوتر. ارجع إلى Codex لمعرفة نتيجة الربط."
                : "تم حفظ اختيارك. ارجع للمساعد لإكمال الطلب."}
            </p>
          ) : view?.kind === "authorization" ? (
            <>
              <RequestDetails view={view} />
              <p>
                العمليات التي تغيّر بيانات أو تستهلك رصيدًا تطلب تأكيدًا منفصلًا. ينتهي الاتصال
                المؤقت بانتهاء جلسة الدخول أو بعد ساعة من الموافقة، أيهما أقرب.
              </p>
              {view.needsAdminVerification && (
                <p role="status">
                  ربط المساعد متاح لحساب الإدارة فقط بعد التحقق بخطوتين. افتح{" "}
                  <a href="/admin" target="_blank" rel="noreferrer" className="underline">
                    لوحة الإدارة
                  </a>{" "}
                  وأكمل التحقق بخطوتين ثم ارجع إلى هذه الصفحة.
                </p>
              )}
              {view.renewable && !view.needsAdminVerification && auth.user.email && (
                <RenewableConsent
                  key={auth.user.id}
                  email={auth.user.email}
                  userId={auth.user.id}
                  disabled={busy}
                  onConsent={(token) => decide(true, undefined, token)}
                />
              )}
              <button
                disabled={busy || view.needsAdminVerification}
                onClick={() => void decide(true)}
              >
                {view.renewable ? "السماح لهذه الجلسة فقط" : "السماح بالاتصال"}
              </button>{" "}
              <button
                disabled={busy || view.needsAdminVerification}
                onClick={() => void decide(false)}
              >
                رفض
              </button>
            </>
          ) : view?.kind === "operation" ? (
            <>
              <h2 className="text-xl">تأكيد: {view.title}</h2>
              <p>راجع تفاصيل العملية. الموافقة تخص هذا الطلب فقط.</p>
              <pre
                dir="ltr"
                className="max-h-96 overflow-auto whitespace-pre-wrap rounded border p-4"
              >
                {JSON.stringify(view.input, null, 2)}
              </pre>
              <p className="break-all text-sm">بصمة الطلب: {view.fingerprint}</p>
              <button disabled={busy} onClick={() => void decide(true)}>
                أوافق على هذه العملية
              </button>{" "}
              <button disabled={busy} onClick={() => void decide(false)}>
                رفض
              </button>
            </>
          ) : view?.kind === "connections" ? (
            <>
              <h2 className="text-xl">الاتصالات الحالية</h2>
              {view.grants?.length ? (
                view.grants.map((g) => (
                  <article className="rounded border p-4" key={g.id}>
                    <p>{g.client === "masaarat-codex" ? "Codex" : g.client}</p>
                    <p className="text-sm text-muted-foreground">
                      معرّف الاتصال: <bdi>{g.id.slice(-8)}</bdi>
                    </p>
                    {g.status ? (
                      <ConnectionWarning status={g.status} />
                    ) : (
                      <ConnectionLifetime expiresAt={g.expiresAt} />
                    )}
                    <p>{g.scopes.map((s) => labels[s] ?? s).join("، ")}</p>
                    <button disabled={busy} onClick={() => void decide(false, g.id)}>
                      إلغاء الاتصال
                    </button>
                  </article>
                ))
              ) : (
                <p>لا توجد اتصالات فعالة.</p>
              )}
            </>
          ) : (
            !error && <p>جارٍ التحميل…</p>
          )}
        </>
      )}
      {!administration && <ConnectionGuide />}
    </main>
  );
}
