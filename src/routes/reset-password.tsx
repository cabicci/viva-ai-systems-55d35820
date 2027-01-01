import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { MIN_PASSWORD_LENGTH, passwordChecks } from "@/components/auth/password-policy";
import { PasswordRequirements } from "@/components/auth/PasswordRequirements";
import { PasswordInput } from "@/components/auth/PasswordInput";
import { passwordCopy } from "@/components/auth/password-copy";
import { Label } from "@/components/ui/label";
import { supabase } from "@/integrations/supabase/client";
import { toast } from "sonner";
import { authFailureKey } from "@/lib/auth-failure-key";
import { AuthShell } from "@/components/auth/AuthShell";
import { useUiString } from "@/lib/locale/use-ui-strings";
import { useLocale } from "@/lib/locale/locale-context";
import { getUiString } from "@/lib/locale/ui-strings";
import { resolveRouteHeadLocale } from "@/lib/locale/resolve-route-head-locale";
import { authReturnNavigation, parseRecoveryIntentSearch } from "@/lib/auth-return";

/** A processed link clears its fragment, so a leftover one was rejected by the auth client. */
function hasUnusedRecoveryFragment() {
  const params = new URLSearchParams(window.location.hash.slice(1));
  return ["access_token", "refresh_token", "type", "error", "error_code", "error_description"].some(
    (key) => params.has(key),
  );
}

export const Route = createFileRoute("/reset-password")({
  validateSearch: parseRecoveryIntentSearch,
  head: async ({ match }) => {
    const locale = await resolveRouteHeadLocale({ searchLocale: match.search.locale });
    return { meta: [{ title: getUiString(locale, "auth.reset.title") + " — Masaarat" }] };
  },
  component: ResetPasswordPage,
});

function ResetPasswordPage() {
  const t = useUiString();
  const { locale } = useLocale();
  const labels = passwordCopy[locale];
  const rawSearch = Route.useSearch();
  const search = parseRecoveryIntentSearch({ ...rawSearch, locale: rawSearch.locale ?? locale });
  const navigate = useNavigate();
  const [password, setPassword] = useState("");
  const checks = passwordChecks(password);
  const [confirm, setConfirm] = useState("");
  const [mismatch, setMismatch] = useState(false);
  const submitting = useRef(false);
  const uncertain = useRef(false);
  const [loading, setLoading] = useState(false);
  const [link, setLink] = useState<"checking" | "ready" | "failed">("checking");

  useEffect(() => {
    let active = true;
    const settle = (hasSession: boolean) => {
      if (!active) return;
      const next = hasSession && !hasUnusedRecoveryFragment() ? "ready" : "failed";
      setLink((current) => (current === "ready" ? current : next));
    };
    const { data: sub } = supabase.auth.onAuthStateChange((event) => {
      if (event === "PASSWORD_RECOVERY") setLink("ready");
      else if (event === "SIGNED_IN") settle(true);
    });
    supabase.auth.getSession().then(
      ({ data }) => settle(Boolean(data.session)),
      () => settle(false),
    );
    return () => {
      active = false;
      sub.subscription.unsubscribe();
    };
  }, []);

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (submitting.current) return;
    if (!checks.length) return toast.error(t("auth.reset.toast.passwordShort"));
    if (!Object.values(checks).every(Boolean)) return toast.error(t("auth.error.weak"));
    if (password !== confirm) {
      setMismatch(true);
      return;
    }
    submitting.current = true;
    setLoading(true);
    let failure = null;
    try {
      const { error } = await supabase.auth.updateUser({ password });
      if (error) failure = authFailureKey("reset", error, uncertain.current);
    } catch (error) {
      failure = authFailureKey("reset", error, uncertain.current);
    } finally {
      submitting.current = false;
      setLoading(false);
    }
    if (failure === "auth.reset.linkFailed") {
      setLink("failed");
      return;
    }
    if (failure) {
      if (failure === "auth.error.connection") uncertain.current = true;
      toast.error(t(failure));
      return;
    }
    toast.success(t("auth.reset.toast.success"));
    navigate(authReturnNavigation(search));
  }

  return (
    <AuthShell title={t("auth.reset.title")} subtitle={t("auth.reset.subtitle")}>
      {/* Always mounted, so replacing the wait with the form is announced without moving focus. */}
      <p
        role="status"
        className={link === "checking" ? "text-center text-sm text-muted-foreground" : "sr-only"}
      >
        {link === "checking"
          ? t("auth.reset.verifyLink")
          : link === "ready"
            ? t("auth.reset.formReady")
            : ""}
      </p>
      {link === "checking" ? null : link === "failed" ? (
        <div className="text-center space-y-4">
          <p role="alert" className="text-sm text-muted-foreground">
            {t("auth.reset.linkFailed")}
          </p>
          <Link
            to="/forgot-password"
            search={search}
            state={{ focusHeading: true }}
            className="text-primary hover:underline"
          >
            {t("auth.reset.requestNewLink")}
          </Link>
        </div>
      ) : (
        <form onSubmit={onSubmit} className="space-y-4">
          <div className="space-y-2">
            <Label htmlFor="reset-password">{t("auth.field.passwordNew")}</Label>
            <PasswordInput
              id="reset-password"
              aria-describedby="reset-password-rules"
              minLength={MIN_PASSWORD_LENGTH}
              autoComplete="new-password"
              showLabel={labels.showNew}
              hideLabel={labels.hideNew}
              value={password}
              onChange={(e) => {
                uncertain.current = false;
                setPassword(e.target.value);
                setMismatch(false);
              }}
              required
            />
            <PasswordRequirements id="reset-password-rules" locale={locale} checks={checks} />
          </div>
          <div className="space-y-2">
            <Label htmlFor="reset-password-confirm">{t("auth.field.passwordConfirm")}</Label>
            <PasswordInput
              id="reset-password-confirm"
              autoComplete="new-password"
              showLabel={labels.showConfirm}
              hideLabel={labels.hideConfirm}
              value={confirm}
              aria-invalid={mismatch || undefined}
              aria-describedby={mismatch ? "reset-mismatch" : undefined}
              onChange={(e) => {
                setConfirm(e.target.value);
                setMismatch(false);
              }}
              required
            />
            {mismatch && (
              <p id="reset-mismatch" role="alert" className="text-sm text-[#9f1239]">
                {t("auth.reset.toast.passwordMismatch")}
              </p>
            )}
          </div>
          <Button type="submit" variant="hero" size="lg" className="w-full" disabled={loading}>
            {loading ? t("auth.reset.submitting") : t("auth.reset.submit")}
          </Button>
        </form>
      )}
    </AuthShell>
  );
}
