import { createFileRoute, Link } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { z } from "zod";
import { useAuth } from "@/lib/auth-context";
import { supabase } from "@/integrations/supabase/client";
import { ConnectionGuide } from "@/components/mcp/ConnectionGuide";

const search = z.object({
  locale: z.enum(["ar-EG", "ar-MSA", "ar-Gulf", "en"]).optional().catch(undefined),
  request: z
    .string()
    .regex(/^[A-Za-z0-9_-]{43}$/)
    .optional(),
  approval: z
    .string()
    .regex(/^[A-Za-z0-9_-]{43}$/)
    .optional(),
});
export const Route = createFileRoute("/mcp/connect")({
  validateSearch: search,
  head: () => ({
    meta: [
      { title: "اتصالات مساعدك — مسارات" },
      { name: "robots", content: "noindex,nofollow" },
      { name: "referrer", content: "no-referrer" },
    ],
  }),
  component: Connections,
});
type View = {
  kind: "authorization" | "operation" | "connections";
  clientName?: string;
  scopes?: string[];
  resource?: string;
  title?: string;
  operation?: string;
  input?: unknown;
  fingerprint?: string;
  expiresAt?: string;
  grants?: { id: string; client: string; scopes: string[]; expiresAt: string }[];
};
const labels: Record<string, string> = {
  "platform:read": "قراءة معلومات المنصة",
  "learning:read": "قراءة تعلّمي",
  "learning:write": "تعديل سجلات تعلّمي واستخدام المساعد",
  "family:read": "قراءة بيانات أسرتي",
  "family:write": "إجراءات الأسرة",
  "commerce:read": "قراءة مشترياتي واستحقاقاتي",
  "commerce:write": "إجراءات مشترياتي",
  "admin:read": "قراءة الإدارة",
  "admin:write": "إجراءات الإدارة",
};
function Connections() {
  const params = Route.useSearch(),
    auth = useAuth();
  const [view, setView] = useState<View | null>(null),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false),
    [done, setDone] = useState(false);
  async function api(method: "GET" | "POST", data?: unknown) {
    const captured = auth.authGeneration;
    const current = () => auth.isAuthGenerationCurrent(captured);
    const session = (await supabase.auth.getSession()).data.session;
    if (!current() || !session || session.user.id !== auth.user?.id)
      throw new Error("تغيّر الحساب. سجّل الدخول مجددًا.");
    const query = params.request
      ? `?request=${params.request}`
      : params.approval
        ? `?approval=${params.approval}`
        : "";
    const r = await fetch(`/api/mcp/consent${method === "GET" ? query : ""}`, {
      method,
      cache: "no-store",
      headers: {
        Authorization: `Bearer ${session.access_token}`,
        "Content-Type": "application/json",
      },
      ...(data ? { body: JSON.stringify(data) } : {}),
    });
    if (!r.ok)
      throw new Error(
        r.status === 404
          ? "الاتصال غير مفعّل أو الطلب انتهت صلاحيته."
          : "تعذّر إتمام الطلب. تحقق من حسابك والعامل الثاني للإدارة.",
      );
    const value = await r.json();
    if (!current()) throw new Error("تغيّر الحساب. ارجع للرابط من حسابك الحالي.");
    return value;
  }
  useEffect(() => {
    let current = true;
    setView(null);
    setDone(false);
    if (auth.loading || !auth.user) return;
    void api("GET")
      .then((v) => {
        if (current) setView(v);
      })
      .catch((e) => {
        if (current) setError(e.message);
      });
    return () => {
      current = false;
    };
    // Reload when the owning account or the opaque request changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [auth.loading, auth.user?.id, auth.authGeneration, params.request, params.approval]);
  async function decide(approve: boolean, grant?: string) {
    if (busy || !view) return;
    setBusy(true);
    setError("");
    try {
      const v = await api("POST", {
        kind: grant ? "revoke" : view.kind,
        id: grant ?? params.request ?? params.approval,
        approve,
      });
      if (v.redirect) {
        window.location.assign(v.redirect);
        return;
      }
      if (grant) setView(await api("GET"));
      else setDone(true);
    } catch (e) {
      setError(e instanceof Error ? e.message : "تعذر إتمام الطلب.");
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
          افتح <Link to="/login">تسجيل الدخول</Link> ثم ارجع إلى هذا الرابط.
        </p>
      ) : (
        <>
          <p>الحساب: {auth.user.email}</p>
          {error && <p role="alert">{error}</p>}
          {done ? (
            <p role="status">تم حفظ اختيارك. ارجع للمساعد لإكمال الطلب.</p>
          ) : view?.kind === "authorization" ? (
            <>
              <h2 className="text-xl">السماح لاتصال {view.clientName}</h2>
              <p>الموقع: {view.resource}</p>
              <ul className="list-disc pr-6">
                {view.scopes?.map((s) => (
                  <li key={s}>{labels[s] ?? s}</li>
                ))}
              </ul>
              <p>
                العمليات التي تغيّر بيانات أو تستهلك رصيدًا تطلب تأكيدًا منفصلًا. ينتهي الاتصال
                بانتهاء جلسة الدخول أو خلال ساعة كحد أقصى.
              </p>
              <button disabled={busy} onClick={() => void decide(true)}>
                السماح بالاتصال
              </button>{" "}
              <button disabled={busy} onClick={() => void decide(false)}>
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
                    <p>{g.client}</p>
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
      <ConnectionGuide />
    </main>
  );
}
