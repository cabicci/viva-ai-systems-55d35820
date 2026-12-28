import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { facebookConnect } from "@/lib/facebook-connect.functions";
import { useAuth, type AuthGeneration } from "@/lib/auth-context";
import { Button } from "@/components/ui/button";
import { Facebook, CheckCircle2 } from "lucide-react";

export function FacebookConnect({ english }: { english: boolean }) {
  const {
    user,
    session,
    loading,
    authError,
    authGeneration,
    authContinuity,
    isAuthGenerationCurrent,
  } = useAuth();
  const consumed = useRef(false);
  const takeReturn = useCallback(() => {
    if (consumed.current) return false;
    consumed.current = true;
    return true;
  }, []);

  if (
    !user?.id ||
    session?.user?.id !== user.id ||
    loading !== false ||
    authError !== null ||
    !Number.isSafeInteger(authContinuity?.continuity) ||
    authContinuity.continuity <= 0 ||
    !authGeneration ||
    typeof isAuthGenerationCurrent !== "function"
  ) {
    return null;
  }
  return (
    <AccountConnection
      key={`${user.id}:${authContinuity.continuity}`}
      english={english}
      takeReturn={takeReturn}
      authGeneration={authGeneration}
      isAuthGenerationCurrent={isAuthGenerationCurrent}
    />
  );
}

function AccountConnection({
  english,
  takeReturn,
  authGeneration,
  isAuthGenerationCurrent,
}: {
  english: boolean;
  takeReturn: () => boolean;
  authGeneration: AuthGeneration;
  isAuthGenerationCurrent: (generation: AuthGeneration) => boolean;
}) {
  const call = useServerFn(facebookConnect);
  const [page, setPage] = useState<{ name: string; id: string }>();
  const [selected, select] = useState(false);
  const [status, setStatus] = useState("idle");
  type Reply = Awaited<ReturnType<typeof call>> | { status: "error" };
  const pending = useRef<{ reply?: Reply } | null>(null);
  const committed = useRef<AuthGeneration | null>(null);
  const listRequested = useRef(false);

  // The keyed view owns one reply. A principal break discards the entire view.
  // If the provider rotated before React committed, wait for the next current frame.
  const deliver = useCallback(() => {
    const result = pending.current?.reply;
    const generation = committed.current;
    if (!result || !generation || !isAuthGenerationCurrent(generation)) return;
    pending.current = null;
    if (result.status === "redirect") {
      try {
        window.location.assign(result.url);
      } catch {
        setStatus("error");
      }
      return;
    }
    if (result.status === "choose" || result.status === "connected") setPage(result.page);
    setStatus(result.status);
  }, [isAuthGenerationCurrent]);

  useLayoutEffect(() => {
    committed.current = authGeneration;
    deliver();
    return () => {
      committed.current = null;
    };
  }, [authGeneration, deliver]);

  const section = useRef<HTMLElement>(null);
  const label = (en: string, ar: string) => (english ? en : ar);
  const messages: Record<string, string> = {
    busy: label("Checking Facebook access…", "جارٍ التحقق من صلاحيات فيسبوك…"),
    missing: label(
      "Masaarat was not in the authorized Page list. Select Masaarat on Facebook and try again.",
      "لم تظهر مسارات ضمن الصفحات المصرح بها. اختر مسارات على فيسبوك وحاول مرة أخرى.",
    ),
    expired: label(
      "Your selection expired. Connect again.",
      "انتهت صلاحية الاختيار. ابدأ الربط مرة أخرى.",
    ),
    cancelled: label("Facebook authorization was cancelled.", "تم إلغاء التفويض على فيسبوك."),
    error: label(
      "Could not verify Facebook access. Please retry.",
      "تعذر التحقق من صلاحيات فيسبوك. حاول مرة أخرى.",
    ),
    unavailable: label(
      "Connect from the official Masaarat website with the integration configured.",
      "استخدم موقع مسارات الرسمي وتأكد من اكتمال إعدادات الربط.",
    ),
    unverified: label(
      "Could not verify the configured Page and its webhook subscriptions. No credentials were changed.",
      "تعذر تأكيد الصفحة واشتراكاتها. لم تتغير بيانات الربط.",
    ),
    choose: label(
      "Choose a Page from your authorized Facebook Pages.",
      "اختر صفحة من صفحات فيسبوك التي فوّضتها.",
    ),
    connected: label(
      "Connected. Page identity and subscriptions verified for messages, message echoes and feed.",
      "تم الربط والتحقق من هوية الصفحة واشتراكات الرسائل والردود والمنشورات.",
    ),
  };
  const run = useCallback(
    async (
      data:
        | { action: "start"; lang: "en" | "ar-EG" }
        | { action: "list" }
        | { action: "confirm"; id: string },
    ) => {
      if (
        pending.current ||
        committed.current !== authGeneration ||
        !isAuthGenerationCurrent(authGeneration)
      ) {
        return;
      }
      const request: { reply?: Reply } = {};
      pending.current = request;
      if (data.action === "list") listRequested.current = false;
      setStatus("busy");
      try {
        request.reply = await call({ data });
      } catch {
        request.reply = { status: "error" };
      }
      if (pending.current === request) deliver();
    },
    [authGeneration, call, deliver, isAuthGenerationCurrent],
  );
  useEffect(() => {
    // Consume the return once. Only this account view may retry a list that never started.
    if (takeReturn()) {
      const match = /^#facebook-(choose|error|missing|cancelled)$/.exec(location.hash);
      if (!match) return;
      section.current?.scrollIntoView({ block: "center" });
      if (match[1] === "choose") listRequested.current = true;
      else setStatus(match[1]);
    }
    if (listRequested.current) void run({ action: "list" });
  }, [run, takeReturn]);
  if (!isAuthGenerationCurrent(authGeneration)) return null;
  return (
    <section
      ref={section}
      className="space-y-3 rounded-2xl border bg-card p-5"
      dir={english ? "ltr" : "rtl"}
    >
      <h2 className="flex items-center gap-2 text-lg font-bold">
        <Facebook aria-hidden className="size-5 text-primary" />
        Masaarat Support · Facebook
      </h2>
      <p className="text-sm text-muted-foreground">
        {label(
          "Only the Masaarat Page can be connected here. This does not enable public replies.",
          "الربط هنا متاح لصفحة مسارات فقط. لا يؤدي الربط لتشغيل الردود للجمهور.",
        )}
      </p>
      <div role="status" className="text-sm font-medium">
        {status === "connected" && <CheckCircle2 className="me-2 inline size-5 text-green-600" />}
        {messages[status]}
      </div>
      {page && status === "choose" && (
        <label className="flex items-center gap-3 rounded-xl border p-3">
          <input
            type="radio"
            name="facebook-page"
            checked={selected}
            onChange={() => select(true)}
          />
          <bdi>{page.name}</bdi>
          <span dir="ltr">{page.id}</span>
        </label>
      )}
      {page && status === "connected" && (
        <p>
          <bdi>{page.name}</bdi> · {page.id}
        </p>
      )}
      {status === "choose" && page ? (
        <Button disabled={!selected} onClick={() => void run({ action: "confirm", id: page.id })}>
          {label("Confirm Page connection", "تأكيد ربط الصفحة")}
        </Button>
      ) : (
        <Button
          disabled={status === "busy"}
          onClick={() => {
            select(false);
            setPage(undefined);
            void run({ action: "start", lang: english ? "en" : "ar-EG" });
          }}
        >
          {label("Connect Facebook", "ربط فيسبوك")}
        </Button>
      )}
    </section>
  );
}
