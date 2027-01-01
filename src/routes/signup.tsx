import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { MIN_PASSWORD_LENGTH, passwordChecks } from "@/components/auth/password-policy";
import { PasswordRequirements } from "@/components/auth/PasswordRequirements";
import { PasswordInput } from "@/components/auth/PasswordInput";
import { passwordCopy } from "@/components/auth/password-copy";
import { Label } from "@/components/ui/label";
import { ResidenceCountry } from "@/components/ResidenceCountry";
import { supabase } from "@/integrations/supabase/client";
import { toast } from "sonner";
import { authFailureKey } from "@/lib/auth-failure-key";
import { ArrowLeft } from "lucide-react";
import { AuthShell } from "@/components/auth/AuthShell";
import { useUiString } from "@/lib/locale/use-ui-strings";
import { useLocale } from "@/lib/locale/locale-context";
import { kidsSignupRedirect, parseAuthIntentSearch } from "@/lib/kids/auth-intent";
import { buildLocalizedPublicMeta } from "@/lib/locale/build-localized-public-meta";
import { resolveRouteHeadLocale } from "@/lib/locale/resolve-route-head-locale";
import { rememberPendingRegistration } from "@/lib/registration-analytics";
import { getDeviceId } from "@/lib/auth-device";
import { authReturnNavigation } from "@/lib/auth-return";

export const Route = createFileRoute("/signup")({
  validateSearch: parseAuthIntentSearch,
  head: async ({ match }) => {
    const locale = await resolveRouteHeadLocale({ searchLocale: match.search.locale });
    return buildLocalizedPublicMeta(locale, "signup");
  },
  component: SignupPage,
});

function SignupPage() {
  const t = useUiString();
  const { locale } = useLocale();
  const labels = passwordCopy[locale];
  const navigate = useNavigate();
  const search = Route.useSearch();
  // Keep the validated destination, never forward personal details to the login URL.
  const loginSearch = {
    locale,
    ...(search.intent === "kids" ? { intent: search.intent } : {}),
    ...(search.returnTo ? { returnTo: search.returnTo } : {}),
    ...(search.intakeArea && search.intakeCourse
      ? {
          intakeArea: search.intakeArea,
          intakeCourse: search.intakeCourse,
          ...(search.intakeLesson ? { intakeLesson: search.intakeLesson } : {}),
          ...(search.intakeView ? { intakeView: search.intakeView } : {}),
        }
      : {}),
  };
  const [email, setEmail] = useState(search.email ?? "");
  const [password, setPassword] = useState("");
  const checks = passwordChecks(password);
  const [fullName, setFullName] = useState("");
  const [country, setCountry] = useState("");
  const [offerEmails, setOfferEmails] = useState(false);
  const [loading, setLoading] = useState(false);
  const submitting = useRef(false);
  const [submitted, setSubmitted] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);

  function showFailure(error: unknown) {
    const key = authFailureKey("signup", error);
    if (!key) {
      setPassword("");
      setSubmitted(true);
      return;
    }
    const message = t(key);
    setFailure(message);
    toast.error(message);
  }

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (submitting.current) return;
    if (fullName.trim().length < 2) return toast.error(t("auth.signup.nameRequired"));
    if (!Object.values(checks).every(Boolean)) return toast.error(t("auth.error.weak"));
    submitting.current = true;
    setFailure(null);
    setLoading(true);
    const signupEmail = email.trim();
    let result;
    try {
      result = await supabase.auth.signUp({
        email: signupEmail,
        password,
        options: {
          emailRedirectTo: kidsSignupRedirect(window.location.origin, search),
          data: {
            full_name: fullName.trim(),
            preferred_locale: locale,
            ...(country ? { signup_country: country } : {}),
            ...(offerEmails ? { offer_email_consent: "signup-offer-email-v1" } : {}),
          },
        },
      });
    } catch (error) {
      return showFailure(error);
    } finally {
      submitting.current = false;
      setLoading(false);
    }
    const { data, error } = result;
    if (error) return showFailure(error);
    if (search.intent !== "kids") rememberPendingRegistration(data?.user);
    setPassword("");
    if (data?.session) {
      navigate(authReturnNavigation({ ...search, locale: search.locale ?? locale }));
    } else {
      // The email can open in a second tab. Prepare one ID before both tabs
      // receive the sign-in event and try to claim this browser independently.
      try {
        getDeviceId();
      } catch {
        // Blocked storage must not hide a successful signup.
      }
      setSubmitted(true);
    }
  }

  return (
    <AuthShell
      title={t("auth.signup.title")}
      subtitle={t("auth.signup.subtitle")}
      showLanguageSelector
    >
      {submitted ? (
        <div className="space-y-4">
          <p role="status" className="rounded-lg border border-border p-4 text-sm leading-7">
            {t("auth.signup.toast.success")}
          </p>
          <Button asChild variant="hero" size="lg" className="w-full">
            <Link to="/login" search={loginSearch}>
              {t("auth.link.login")}
            </Link>
          </Button>
        </div>
      ) : (
        <form onSubmit={onSubmit} className="space-y-4">
          <div className="space-y-2">
            <Label htmlFor="signup-full-name">{t("auth.field.fullName")}</Label>
            <Input
              id="signup-full-name"
              name="name"
              type="text"
              autoComplete="name"
              value={fullName}
              onChange={(e) => setFullName(e.target.value)}
              minLength={2}
              maxLength={80}
              required
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="signup-email">{t("auth.field.email")}</Label>
            <Input
              id="signup-email"
              name="email"
              autoComplete="email"
              inputMode="email"
              autoCapitalize="none"
              spellCheck={false}
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              required
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="signup-password">{t("auth.field.password")}</Label>
            <PasswordInput
              id="signup-password"
              aria-describedby="signup-password-rules"
              minLength={MIN_PASSWORD_LENGTH}
              name="password"
              showLabel={labels.show}
              hideLabel={labels.hide}
              autoComplete="new-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              required
            />
            <PasswordRequirements id="signup-password-rules" locale={locale} checks={checks} />
          </div>
          <ResidenceCountry
            label={t("auth.signup.country")}
            value={country}
            onChange={setCountry}
            disabled={loading}
          />
          <label className="flex min-h-11 items-start gap-2 text-sm">
            <input
              className="mt-1"
              type="checkbox"
              checked={offerEmails}
              onChange={(event) => setOfferEmails(event.currentTarget.checked)}
            />
            <span>
              {t("auth.signup.offerEmails")}
              <small className="block text-muted-foreground">
                {t("auth.signup.offerEmailsHint")}
              </small>
            </span>
          </label>
          <nav
            aria-label={t("auth.signup.policies")}
            className="flex flex-wrap justify-center gap-x-4 gap-y-2 text-sm"
          >
            <a
              href={`/terms?locale=${locale}`}
              target="_blank"
              rel="noopener noreferrer"
              className="text-primary underline focus-visible:outline focus-visible:outline-2"
            >
              {t("footer.terms")}
              <span className="sr-only"> — {t("auth.signup.policyNewTab")}</span>
            </a>
            <a
              href={`/privacy?locale=${locale}`}
              target="_blank"
              rel="noopener noreferrer"
              className="text-primary underline focus-visible:outline focus-visible:outline-2"
            >
              {t("footer.privacy")}
              <span className="sr-only"> — {t("auth.signup.policyNewTab")}</span>
            </a>
          </nav>
          <Button type="submit" variant="hero" size="lg" className="w-full" disabled={loading}>
            {loading ? (
              t("auth.signup.submitting")
            ) : (
              <>
                {t("auth.signup.submit")} <ArrowLeft className="h-4 w-4 ltr:rotate-180" />
              </>
            )}
          </Button>
          {failure && (
            <p role="alert" className="text-sm text-destructive">
              {failure}
            </p>
          )}
        </form>
      )}
      <p className="text-center text-sm text-muted-foreground mt-6">
        {t("auth.signup.footerHasAccount")}{" "}
        <Link to="/login" search={loginSearch} className="text-primary hover:underline">
          {t("auth.link.login")}
        </Link>
      </p>
    </AuthShell>
  );
}
