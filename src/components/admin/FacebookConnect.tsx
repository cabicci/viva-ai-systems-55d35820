import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { facebookConnect } from "@/lib/facebook-connect.functions";
import { useAuth, type AuthGeneration } from "@/lib/auth-context";
import { Button } from "@/components/ui/button";
import { Facebook, CheckCircle2 } from "lucide-react";

export function FacebookConnect({ english }: { english: boolean }) {
  const { user, authContinuity } = useAuth();
  const consumed = useRef(false);
  const takeReturn = useCallback(() => {
    if (consumed.current) return false;
    consumed.current = true;
    return true;
  }, []);

  if (!user?.id) return null;
  return (
    <AccountConnection
      key={`${user.id}:${authContinuity.continuity}`}
      english={english}
      takeReturn={takeReturn}
    />
  );
}

function AccountConnection({
  english,
  takeReturn,
}: {
  english: boolean;
  takeReturn: () => boolean;
}) {
  const { authGeneration, isAuthGenerationCurrent } = useAuth();
  const call = useServerFn(facebookConnect);
  const [page, setPage] = useState<{ name: string; id: string }>();
  const [selected, select] = useState(false);
  const [status, setStatus] = useState("idle");
  const mounted = useRef(false);
  const pending = useRef<AuthGeneration | null>(null);

  useLayoutEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  // A repeated sign-in can supersede a request without changing the account.
  useLayoutEffect(() => {
    if (pending.current && pending.current !== authGeneration) {
      pending.current = null;
      setStatus("idle");
    }
  }, [authGeneration]);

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
      const current = () => mounted.current && isAuthGenerationCurrent(authGeneration);
      if (pending.current || !current()) return;
      pending.current = authGeneration;
      setStatus("busy");
      try {
        const result = await call({ data });
        if (!current()) return;
        if (result.status === "redirect") {
          window.location.assign(result.url);
          return;
        }
        if (result.status === "choose" || result.status === "connected") setPage(result.page);
        setStatus(result.status);
      } catch {
        if (current()) setStatus("error");
      } finally {
        if (pending.current === authGeneration && current()) pending.current = null;
      }
    },
    [authGeneration, call, isAuthGenerationCurrent],
  );
  useEffect(() => {
    if (!takeReturn()) return;
    const match = /^#facebook-(choose|error|missing|cancelled)$/.exec(location.hash);
    if (!match) return;
    section.current?.scrollIntoView({ block: "center" });
    if (match[1] === "choose") void run({ action: "list" });
    else setStatus(match[1]);
  }, [run, takeReturn]);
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
