import { useEffect, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

const en = {
  heading: "Admin two-step verification",
  setup: "Set up an authenticator",
  verify: "Verify code",
  retry: "Retry",
  scan: "Scan this QR code with your authenticator, then enter its six-digit code.",
  code: "Authenticator code",
  active: "Two-step verification is active for this session.",
  failed:
    "Could not complete the request. Check your current code and try again.",
  loading: "Checking verification status…",
  device: "Authenticator",
  restart: "Discard unfinished setup and start again",
};
const ar: typeof en = {
  heading: "التحقق بخطوتين لحساب الإدارة",
  setup: "ربط تطبيق المصادقة",
  verify: "تأكيد الرمز",
  retry: "إعادة المحاولة",
  scan: "امسح رمز QR بتطبيق المصادقة، ثم أدخل الرمز المكوّن من ستة أرقام.",
  code: "رمز تطبيق المصادقة",
  active: "التحقق بخطوتين مفعّل لهذه الجلسة.",
  failed: "تعذّر إتمام الطلب. تحقّق من الرمز الحالي وحاول مجددًا.",
  loading: "جارٍ التحقق من حالة الحساب…",
  device: "تطبيق المصادقة",
  restart: "إلغاء الربط غير المكتمل والبدء مجددًا",
};

type Factor = { id: string; friendly_name?: string };
type Stage =
  | { kind: "loading" | "failed" | "start" | "active" }
  | { kind: "unfinished"; id: string }
  | { kind: "enroll"; id: string; qr: string }
  | { kind: "challenge"; factors: Factor[] };

const factorName = "Masaarat Admin";

async function readStage(userId: string): Promise<Stage> {
  const { data: identity, error } = await supabase.auth.getUser();
  if (error || identity.user?.id !== userId) throw new Error("identity");
  const factors = identity.user.factors ?? [];
  const verified = factors.filter(
    (f) => f.factor_type === "totp" && f.status === "verified",
  );
  if (verified.length) {
    const result = await supabase.auth.mfa.getAuthenticatorAssuranceLevel();
    if (result.error) throw result.error;
    return result.data.currentLevel === "aal2"
      ? { kind: "active" }
      : { kind: "challenge", factors: verified };
  }
  const unfinished = factors.find(
    (f) =>
      f.factor_type === "totp" &&
      f.status === "unverified" &&
      f.friendly_name === factorName,
  );
  return unfinished
    ? { kind: "unfinished", id: unfinished.id }
    : { kind: "start" };
}

export function AdminMfa({
  userId,
  locale,
  onVerified,
}: {
  userId: string;
  locale: string;
  onVerified?: () => void;
}) {
  const t = locale === "en" ? en : ar;
  const [stage, setStage] = useState<Stage>({ kind: "loading" });
  const [code, setCode] = useState("");
  const [selected, setSelected] = useState("");
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (stage.kind === "active") onVerified?.();
  }, [stage.kind, onVerified]);

  useEffect(() => {
    let mounted = true;
    readStage(userId).then(
      (next) => {
        if (mounted) setStage(next);
      },
      () => {
        if (mounted) setStage({ kind: "failed" });
      },
    );
    return () => {
      mounted = false;
    };
  }, [userId]);

  async function act() {
    if (busy) return;
    setBusy(true);
    setFailed(false);
    try {
      const { data, error } = await supabase.auth.getUser();
      if (error || data.user?.id !== userId) throw new Error("identity");
      if (stage.kind === "start" || stage.kind === "unfinished") {
        if (
          data.user.factors?.some(
            (f) => f.factor_type === "totp" && f.status === "verified",
          )
        ) {
          setStage(await readStage(userId));
          return;
        }
        if (stage.kind === "unfinished") {
          const pending = data.user.factors?.find(
            (f) =>
              f.id === stage.id &&
              f.status === "unverified" &&
              f.friendly_name === factorName,
          );
          if (!pending) {
            setStage(await readStage(userId));
            return;
          }
          const discard = await supabase.auth.mfa.unenroll({
            factorId: pending.id,
          });
          if (discard.error) throw discard.error;
        }
        const result = await supabase.auth.mfa.enroll({
          factorType: "totp",
          friendlyName: factorName,
          issuer: "Masaarat",
        });
        if (result.error) throw result.error;
        setStage({
          kind: "enroll",
          id: result.data.id,
          qr: result.data.totp.qr_code,
        });
        return;
      }
      if (stage.kind === "enroll" || stage.kind === "challenge") {
        if (!/^[0-9]{6}$/.test(code)) return;
        const factorId =
          stage.kind === "enroll" ? stage.id : selected || stage.factors[0].id;
        const result = await supabase.auth.mfa.challengeAndVerify({
          factorId,
          code,
        });
        setCode("");
        if (result.error) throw result.error;
        setStage({ kind: "loading" });
        try {
          setStage(await readStage(userId));
        } catch {
          setStage({ kind: "failed" });
        }
        return;
      }
      setStage(await readStage(userId));
    } catch {
      if (stage.kind === "start" || stage.kind === "unfinished")
        setStage({ kind: "failed" });
      setFailed(true);
    } finally {
      setBusy(false);
    }
  }

  const needsCode = stage.kind === "enroll" || stage.kind === "challenge";
  return (
    <section
      className="glass mb-5 space-y-3 rounded-2xl border border-border/50 p-6"
      id="admin-verification"
      aria-labelledby="admin-mfa-heading"
      data-private
      data-clarity-mask="true"
    >
      <h2 id="admin-mfa-heading" className="font-semibold">
        {t.heading}
      </h2>
      {stage.kind === "loading" && <p role="status">{t.loading}</p>}
      {stage.kind === "active" && (
        <>
          <p role="status">{t.active}</p>
          <a href="/admin" className="underline">{locale === "en" ? "Open administration" : "فتح لوحة الإدارة"}</a>
        </>
      )}
      {stage.kind === "enroll" && (
        <>
          <p>{t.scan}</p>
          <img
            alt={t.device}
            src={stage.qr}
            width={180}
            height={180}
            className="bg-white"
          />
        </>
      )}
      {stage.kind === "challenge" && stage.factors.length > 1 && (
        <select
          aria-label={t.device}
          disabled={busy}
          value={selected || stage.factors[0].id}
          onChange={(e) => setSelected(e.target.value)}
        >
          {stage.factors.map((f, i) => (
            <option key={f.id} value={f.id}>
              {f.friendly_name || `${t.device} ${i + 1}`}
            </option>
          ))}
        </select>
      )}
      {(failed || stage.kind === "failed") && <p role="alert">{t.failed}</p>}
      {stage.kind !== "loading" && stage.kind !== "active" && (
        <form
          onSubmit={(event) => {
            event.preventDefault();
            void act();
          }}
          className="space-y-3"
        >
          {needsCode && (
            <label className="block">
              {t.code}
              <Input
                dir="ltr"
                type="password"
                inputMode="numeric"
                autoComplete="one-time-code"
                pattern="[0-9]{6}"
                maxLength={6}
                required
                value={code}
                disabled={busy}
                onChange={(event) =>
                  setCode(
                    event.target.value.replace(/[٠-٩]/g, (n) =>
                      String(n.charCodeAt(0) - 1632),
                    ),
                  )
                }
              />
            </label>
          )}
          <Button
            type="submit"
            disabled={busy || (needsCode && !/^[0-9]{6}$/.test(code))}
          >
            {needsCode
              ? t.verify
              : stage.kind === "failed"
                ? t.retry
                : stage.kind === "unfinished"
                  ? t.restart
                  : t.setup}
          </Button>
        </form>
      )}
    </section>
  );
}
