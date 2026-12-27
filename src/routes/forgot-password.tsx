import { createFileRoute, Link, useLocation } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { supabase } from "@/integrations/supabase/client";
import { toast } from "sonner";
import { authFailureKey } from "@/lib/auth-failure-key";
import { AuthShell } from "@/components/auth/AuthShell";
import { useUiString } from "@/lib/locale/use-ui-strings";
import { useLocale } from "@/lib/locale/locale-context";
import { getUiString } from "@/lib/locale/ui-strings";
import { resolveRouteHeadLocale } from "@/lib/locale/resolve-route-head-locale";
import { parseRecoveryIntentSearch, recoveryRedirectUrl } from "@/lib/auth-return";

declare module "@tanstack/react-router" {
  interface HistoryState {
    focusHeading?: true;
  }
}

export const Route = createFileRoute("/forgot-password")({
  validateSearch: parseRecoveryIntentSearch,
  head: async ({ match }) => {
    const locale = await resolveRouteHeadLocale({ searchLocale: match.search.locale });
    return { meta: [{ title: getUiString(locale, "auth.forgot.title") + " — Masaarat" }] };
  },
  component: ForgotPasswordPage,
});

function ForgotPasswordPage() {
  const t = useUiString();
  const { locale } = useLocale();
  const rawSearch = Route.useSearch();
  const search = parseRecoveryIntentSearch({ ...rawSearch, locale: rawSearch.locale ?? locale });
  const [email, setEmail] = useState("");
  const submitting = useRef(false);
  const [loading, setLoading] = useState(false);
  const [sent, setSent] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const focusHeading = useLocation({ select: (location) => location.state.focusHeading === true });

  // The link that opened this page is gone, so keyboard focus has no place left.
  useEffect(() => {
    if (focusHeading) heading.current?.focus();
  }, [focusHeading]);

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (submitting.current) return;
    const redirectTo = recoveryRedirectUrl(window.location.origin, search);
    submitting.current = true;
    setLoading(true);
    let failure = null;
    try {
      const { error } = await supabase.auth.resetPasswordForEmail(email, { redirectTo });
      if (error) failure = authFailureKey("forgot", error);
    } catch (error) {
      failure = authFailureKey("forgot", error);
    } finally {
      submitting.current = false;
      setLoading(false);
    }
    if (failure) {
      toast.error(t(failure));
      return;
    }
    setSent(true);
  }

  return (
    <AuthShell
      title={t("auth.forgot.title")}
      subtitle={t("auth.forgot.subtitle")}
      headingRef={heading}
    >
      {sent ? (
        <div className="text-center space-y-4">
          <p role="status" className="text-sm text-muted-foreground">
            {t("auth.forgot.sentMessage")}
          </p>
          <Link to="/login" search={search} className="text-primary hover:underline">
            {t("auth.link.backToLogin")}
          </Link>
        </div>
      ) : (
        <form onSubmit={onSubmit} className="space-y-4">
          <div className="space-y-2">
            <Label htmlFor="forgot-email">{t("auth.field.email")}</Label>
            <Input
              id="forgot-email"
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              required
            />
          </div>
          <Button type="submit" variant="hero" size="lg" className="w-full" disabled={loading}>
            {loading ? t("auth.forgot.submitting") : t("auth.forgot.submit")}
          </Button>
          <p className="text-center text-sm text-muted-foreground">
            <Link to="/login" search={search} className="text-primary hover:underline">
              {t("auth.link.backToLogin")}
            </Link>
          </p>
        </form>
      )}
    </AuthShell>
  );
}
