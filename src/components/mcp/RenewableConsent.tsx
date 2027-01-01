import { useRef, useState, type FormEvent } from "react";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";

type Step =
  | { kind: "password" }
  | { kind: "code"; provider: SupabaseClient; factors: { id: string; friendly_name?: string }[] }
  | { kind: "verified"; refresh: string };

// Keep the dedicated session in memory, scoped to this account and OAuth request.
export function RenewableConsent({
  email,
  userId,
  onConsent,
  disabled,
}: {
  email: string;
  userId: string;
  onConsent: (refresh: string) => Promise<void>;
  disabled: boolean;
}) {
  const [step, setStep] = useState<Step>({ kind: "password" });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const submitting = useRef(false);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (disabled || submitting.current) return;
    const form = event.currentTarget;
    const fields = new FormData(form);
    const credential = String(fields.get("credential") ?? "");
    const input = form.elements.namedItem("credential");
    if (input instanceof HTMLInputElement) input.value = "";
    setError("");
    setBusy(true);
    submitting.current = true;
    let handingOff = false;
    try {
      let refresh: string;
      if (step.kind === "password") {
        const provider = createClient(
          import.meta.env.VITE_SUPABASE_URL,
          import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY,
          {
            auth: {
              storageKey: "masaarat-mcp-" + crypto.randomUUID(),
              persistSession: false,
              autoRefreshToken: false,
              detectSessionInUrl: false,
            },
          },
        );
        const login = await provider.auth.signInWithPassword({ email, password: credential });
        if (login.error || login.data.user?.id !== userId || !login.data.session) {
          setError(
            login.error?.code === "invalid_credentials"
              ? "تعذّر تسجيل الدخول. راجع كلمة مرور حساب مسارات."
              : "تعذّر بدء جلسة ربط للحساب. حاول مجددًا.",
          );
          return;
        }
        const factors = await provider.auth.mfa.listFactors();
        if (factors.error) {
          setError("تعذّر تحميل وسائل التحقق من مسارات.");
          return;
        }
        if (factors.data.totp.length) {
          setStep({ kind: "code", provider, factors: factors.data.totp });
          return;
        }
        refresh = login.data.session.refresh_token;
      } else if (step.kind === "code") {
        const factorId = String(fields.get("factor") ?? step.factors[0].id);
        const result = await step.provider.auth.mfa.challengeAndVerify({
          factorId,
          code: credential.trim(),
        });
        if (result.error || !result.data?.refresh_token) {
          const reason = result.error?.code;
          if (reason === "session_not_found" || reason === "session_expired") {
            setStep({ kind: "password" });
            setError("انتهت جلسة التحقق. أدخل كلمة المرور من جديد.");
          } else {
            setError(
              reason === "mfa_verification_failed"
                ? "الرمز غير مقبول. أدخل الرمز الحالي من تطبيق المصادقة."
                : "تعذّر تأكيد الرمز الآن. جرّب الرمز الحالي من تطبيق المصادقة.",
            );
          }
          return;
        }
        refresh = result.data.refresh_token;
      } else {
        refresh = step.refresh;
      }
      setStep({ kind: "verified", refresh });
      handingOff = true;
      await onConsent(refresh);
    } catch {
      if (!handingOff) setError("تعذّر الاتصال بخدمة التحقق. حاول مجددًا.");
      // Masaarat displays the consent endpoint error in the parent.
    } finally {
      submitting.current = false;
      setBusy(false);
    }
  }
  return (
    <form
      onSubmit={submit}
      data-private
      data-clarity-mask="true"
      className="my-3 space-y-3 rounded border p-4"
    >
      <p>
        أكّد هويتك مرة لربط Codex بهذه الصلاحيات. يمكنك إلغاء الاتصال في أي وقت. يتجدد تلقائيًا ما
        دامت جلسة الربط وصلاحية الإدارة ساريتين. كل تعديل يحتاج موافقة منفصلة.
      </p>
      {step.kind === "code" && step.factors.length > 1 && (
        <label>
          تطبيق المصادقة
          <select name="factor">
            {step.factors.map((f, i) => (
              <option key={f.id} value={f.id}>
                {f.friendly_name || `تطبيق ${i + 1}`}
              </option>
            ))}
          </select>
        </label>
      )}
      {step.kind === "verified" ? (
        <p role="status">تم التحقق من هويتك. الخطوة المتبقية هي تأكيد الربط مع مسارات.</p>
      ) : (
        <label className="block">
          {step.kind === "code" ? "رمز تطبيق المصادقة" : "كلمة مرور حساب مسارات"}
          <input
            key={step.kind}
            name="credential"
            type={step.kind === "code" ? "text" : "password"}
            inputMode={step.kind === "code" ? "numeric" : undefined}
            autoComplete={step.kind === "code" ? "one-time-code" : "current-password"}
            pattern={step.kind === "code" ? "[0-9]{6}" : undefined}
            required
            className="block rounded border p-2"
          />
        </label>
      )}
      {error && <p role="alert">{error}</p>}
      <button
        type="submit"
        disabled={disabled || busy}
        className="rounded bg-primary px-4 py-2 text-primary-foreground"
      >
        {busy
          ? "جارٍ التحقق…"
          : step.kind === "code"
            ? "تأكيد الرمز وربط Codex"
            : step.kind === "verified"
              ? "إعادة محاولة الربط"
              : "السماح بالاتصال المتجدد"}
      </button>
    </form>
  );
}
