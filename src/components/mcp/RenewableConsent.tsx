import { useRef, useState, type FormEvent } from "react";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";

// A fresh memory-only session belongs to this grant. The dashboard keeps its
// own session and refresh chain even when this connection rotates or is removed.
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
  const [factor, setFactor] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const pending = useRef<SupabaseClient | null>(null);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || disabled) return;
    const form = event.currentTarget;
    const credential = String(new FormData(form).get("credential") ?? "");
    form.reset();
    setError("");
    setBusy(true);
    try {
      let provider = pending.current;
      if (!factor || !provider) {
        provider = createClient(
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
        if (login.error || login.data.user?.id !== userId || !login.data.session) throw Error();
        const factors = await provider.auth.mfa.listFactors();
        if (factors.error) throw Error();
        const verified = factors.data.totp.find((f) => f.status === "verified");
        if (verified) {
          pending.current = provider;
          setFactor(verified.id);
          return;
        }
        await onConsent(login.data.session.refresh_token);
      } else {
        const verified = await provider.auth.mfa.challengeAndVerify({
          factorId: factor,
          code: credential,
        });
        if (verified.error || !verified.data.refresh_token) throw Error();
        await onConsent(verified.data.refresh_token);
      }
      pending.current = null;
      setFactor(undefined);
    } catch {
      pending.current = null;
      setFactor(undefined);
      setError("تعذّر تأكيد الاتصال. راجع بيانات الدخول أو رمز التحقق ثم حاول مجددًا.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <form onSubmit={submit} className="my-3 space-y-3 rounded border p-4">
      <p>
        أكّد هويتك مرة لربط Codex بهذه الصلاحيات. يتجدد الاتصال تلقائيًا حتى تلغيه. كل تعديل يحتاج
        موافقة منفصلة.
      </p>
      <label className="block">
        {factor ? "رمز تطبيق المصادقة" : "كلمة مرور حساب مسارات"}
        <input
          key={factor ?? "password"}
          name="credential"
          type={factor ? "text" : "password"}
          inputMode={factor ? "numeric" : undefined}
          autoComplete={factor ? "one-time-code" : "current-password"}
          pattern={factor ? "[0-9]{6}" : undefined}
          required
          className="block rounded border p-2"
        />
      </label>
      {error && <p role="alert">{error}</p>}
      <button
        type="submit"
        disabled={disabled || busy}
        className="rounded bg-primary px-4 py-2 text-primary-foreground"
      >
        {busy ? "جارٍ التحقق…" : factor ? "تأكيد الرمز وربط Codex" : "السماح بالاتصال المتجدد"}
      </button>
    </form>
  );
}
