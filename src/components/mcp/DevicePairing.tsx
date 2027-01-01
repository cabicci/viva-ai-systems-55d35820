import { useEffect, useState, type FormEvent } from "react";
import { QRCodeSVG } from "qrcode.react";
import { supabase } from "@/integrations/supabase/client";
import { ConnectionManager } from "./ConnectionManager";

const adminRequired =
  "سجّل الدخول بنفس حساب الإدارة على الكمبيوتر والموبايل وأكمل التحقق بخطوتين قبل الربط.";
const expired = "انتهت صلاحية الطلب. افتح طلب ربط جديد من البرنامج.";
type Pair = { clientName?: string; url: string; match: string; expiresAt: string };
async function device(requestId: string, action: "start" | "poll", signal: AbortSignal) {
  const {
    data: { session },
  } = await supabase.auth.getSession();
  if (!session) return { status: 401, data: null };
  const response = await fetch("/api/mcp/device", {
    method: "POST",
    cache: "no-store",
    signal,
    headers: {
      "Content-Type": "application/json",
      Authorization: "Bearer " + session.access_token,
    },
    body: JSON.stringify({ action, requestId }),
  });
  return { status: response.status, data: await response.json() };
}

export function DesktopPairing({ request }: { request: string }) {
  const [active, setActive] = useState(false);
  const [pair, setPair] = useState<Pair | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    if (!active) return;
    const controller = new AbortController();
    let timer: number | undefined;
    async function run() {
      const first = await device(request, "start", controller.signal);
      if (controller.signal.aborted) return;
      if (first.status !== 200) {
        setError(
          first.status === 401 || first.status === 403
            ? adminRequired
            : first.status === 410
              ? expired
              : "تعذّر بدء الربط. أعد المحاولة من الكمبيوتر.",
        );
        return;
      }
      const issued: Pair = first.data;
      setPair(issued);
      const deadline = Date.parse(issued.expiresAt);
      async function poll() {
        if (controller.signal.aborted) return;
        try {
          const { status, data } = await device(request, "poll", controller.signal);
          if (controller.signal.aborted) return;
          if (status === 200 && data.redirect) {
            window.location.assign(data.redirect);
            return;
          }
          if (status === 401 || status === 403) {
            setPair(null);
            setError(adminRequired);
            return;
          }
          if (status === 410 || Date.now() >= deadline) {
            setPair(null);
            setError(expired);
            return;
          }
          setError(
            status === 200 ? "" : "تعذّر التحقق من الموافقة الآن. ستتم إعادة المحاولة تلقائيًا.",
          );
        } catch {
          if (controller.signal.aborted) return;
          if (Date.now() >= deadline) {
            setPair(null);
            setError(expired);
            return;
          }
          setError("انقطع الاتصال. سيستأنف الكمبيوتر انتظار الموافقة تلقائيًا.");
        }
        timer = window.setTimeout(() => void poll(), 5000);
      }
      void poll();
    }
    void run().catch(() => {
      if (!controller.signal.aborted) setError("تعذّر الاتصال بمسارات. أعد المحاولة.");
    });
    return () => {
      controller.abort();
      window.clearTimeout(timer);
    };
  }, [active, request]);
  if (!active)
    return (
      <>
        <div dir="rtl" className="mx-auto max-w-3xl px-6 pt-6">
          <button
            className="rounded border px-4 py-2"
            onClick={() => {
              setError("");
              setPair(null);
              setActive(true);
            }}
          >
            الموافقة من الموبايل عبر QR
          </button>
        </div>
        <ConnectionManager params={{ request }} />
      </>
    );
  return (
    <main
      dir="rtl"
      className="mx-auto max-w-xl space-y-4 p-6"
      data-private
      data-clarity-mask="true"
    >
      <h1 className="text-2xl font-bold">
        ربط <bdi>{pair?.clientName ?? "المساعد"}</bdi> من الموبايل
      </h1>
      {pair ? (
        <>
          <p>
            امسح الرمز بكاميرا موبايلك وأدخل رقم المطابقة الظاهر هنا. سيب التبويب ده مفتوح عشان
            البرنامج يستلم ردك.
          </p>
          <QRCodeSVG
            value={pair.url}
            size={224}
            marginSize={4}
            title="رمز فتح طلب الربط على الموبايل"
          />
          <p>
            رقم المطابقة{" "}
            <strong dir="ltr" className="font-mono text-2xl">
              {pair.match}
            </strong>
          </p>
          <p role="status">
            بانتظار موافقتك من الموبايل. ينتهي الطلب الساعة{" "}
            {new Date(pair.expiresAt).toLocaleTimeString("ar-EG")}.
          </p>
        </>
      ) : (
        !error && <p role="status">جارٍ تجهيز الرمز…</p>
      )}
      {error && <p role="alert">{error}</p>}
      <button className="underline" onClick={() => setActive(false)}>
        الرجوع للربط على الكمبيوتر
      </button>
    </main>
  );
}

export function MobilePairing({ ticket }: { ticket: string }) {
  const [match, setMatch] = useState("");
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const digits = String(new FormData(event.currentTarget).get("match"))
      .trim()
      .replace(/[٠-٩]/g, (c) => String(c.charCodeAt(0) - 0x660));
    if (/^[0-9]{8}$/.test(digits)) setMatch(digits);
  }
  if (match)
    return (
      <>
        <ConnectionManager params={{ request: ticket }} match={match} key={match} />
        <div dir="rtl" className="mx-auto max-w-3xl px-6 pb-6">
          <button className="underline" onClick={() => setMatch("")}>
            تغيير رقم المطابقة
          </button>
        </div>
      </>
    );
  return (
    <main
      dir="rtl"
      className="mx-auto max-w-xl space-y-4 p-6"
      data-private
      data-clarity-mask="true"
    >
      <h1 className="text-2xl font-bold">مراجعة طلب الربط</h1>
      <form onSubmit={submit} className="space-y-4">
        <label className="block">
          رقم المطابقة الظاهر على الكمبيوتر
          <input
            autoComplete="off"
            inputMode="numeric"
            name="match"
            pattern="[0-9٠-٩]{8}"
            maxLength={8}
            required
            dir="ltr"
            className="block rounded border p-2"
          />
        </label>
        <p>كمّل لو أنت اللي بدأت طلب الربط على الكمبيوتر ده. هتراجع الصلاحيات قبل الموافقة.</p>
        <button className="rounded border px-4 py-2">متابعة</button>
      </form>
    </main>
  );
}
