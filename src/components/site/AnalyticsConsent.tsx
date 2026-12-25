import { Link, useRouterState } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { ANALYTICS_CONSENT_COPY } from "@/lib/analytics-consent-copy";
import { applyTrustedSiteConsent } from "@/lib/trustedsite";
import { useLocale } from "@/lib/locale/locale-context";
import { useAuth } from "@/lib/auth-context";
import { useRouteBoundaryShown } from "@/lib/route-boundary-shown";
import {
  clearPendingRegistration,
  completePendingRegistration,
} from "@/lib/registration-analytics";
import {
  applyAnalyticsConsent,
  isSensitiveAnalyticsUrl,
  isKidsDiscoveryPath,
  persistAnalyticsConsent,
  readAnalyticsConsent,
  trackPageViewOnce,
  type AnalyticsConsent,
} from "@/lib/analytics";

const choiceClass =
  "rounded-lg border border-[#02425c] bg-[#fcfeff] text-sm font-semibold text-[#02425c] hover:bg-[#e5f7ef] active:bg-[#a2dfc4] focus-visible:outline-solid focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-[#02425c]";

export function AnalyticsConsentGate() {
  const { locale, dir, lang } = useLocale();
  const { user, loading: authLoading } = useAuth();
  const pathname = useRouterState({ select: (state) => state.location.pathname });
  const locationHref = useRouterState({ select: (state) => state.location.href });
  const onKidsPage =
    isKidsDiscoveryPath(pathname) ||
    pathname === "/kids" ||
    pathname.startsWith("/kids/") ||
    pathname.startsWith("/courses/kids/");
  const sensitivePage = isSensitiveAnalyticsUrl(locationHref);
  const boundaryShown = useRouteBoundaryShown();
  // Display only. The fixed notice covers the last account controls, even at full scroll.
  const inlineNotice =
    sensitivePage || boundaryShown || pathname === "/account" || pathname === "/account/";
  const copy = ANALYTICS_CONSENT_COPY[locale];
  const pageView = useRouterState({
    select: (state) => {
      // The destination URL changes before asynchronous route heads have loaded.
      // Read URL and title from one settled snapshot, using HeadContent's precedence.
      if (state.status !== "idle" || state.isLoading) return null;
      let title = "";
      for (let i = state.matches.length - 1; i >= 0 && !title; i--) {
        const meta = state.matches[i].meta ?? [];
        for (let j = meta.length - 1; j >= 0; j--) {
          const candidate = meta[j]?.title;
          if (candidate) {
            title = candidate;
            break;
          }
        }
      }
      return { href: state.location.href, title };
    },
    structuralSharing: true,
  });
  const [hydrated, setHydrated] = useState(false);
  const [consent, setConsent] = useState<AnalyticsConsent>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);

  useEffect(() => {
    setConsent(readAnalyticsConsent());
    setHydrated(true);
  }, []);

  useEffect(() => {
    if (!hydrated) return;
    const effectiveConsent = onKidsPage || sensitivePage ? "denied" : consent;
    applyAnalyticsConsent(effectiveConsent);
    applyTrustedSiteConsent(effectiveConsent, locationHref);
    if (consent !== "granted" || onKidsPage) clearPendingRegistration();
    // locationHref is read only when the gating inputs change.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [consent, hydrated, onKidsPage, sensitivePage]);

  useEffect(() => {
    if (!hydrated || consent !== "granted" || onKidsPage || sensitivePage || !pageView) return;
    trackPageViewOnce(pageView.href, pageView.title);
  }, [consent, hydrated, onKidsPage, sensitivePage, pageView]);

  useEffect(() => {
    if (!hydrated || authLoading || onKidsPage || sensitivePage || !pageView) return;
    completePendingRegistration(user);
  }, [hydrated, authLoading, user, consent, onKidsPage, sensitivePage, pageView]);

  function choose(next: Exclude<AnalyticsConsent, null>) {
    persistAnalyticsConsent(next);
    setConsent(next);
    setSettingsOpen(false);
  }

  if (!hydrated) return null;
  const controlsRoot =
    typeof document === "undefined" ? null : document.getElementById("privacy-settings-controls");
  if (consent === null) {
    const notice = (
      <aside
        aria-label={copy.ariaLabel}
        dir={dir}
        lang={lang}
        className={`${inlineNotice ? "relative mx-auto my-4 w-[calc(100%_-_2rem)]" : "fixed inset-x-4 bottom-4 z-[100] mx-auto max-h-[max(40dvh,calc(100dvh_-_7rem))] scroll-py-4 overflow-y-auto [@media(max-height:12rem)]:bottom-1 [@media(max-height:12rem)]:py-1 [@media(max-height:12rem)]:scroll-py-1"} max-w-3xl rounded-2xl border border-border bg-background/95 p-4 shadow-2xl backdrop-blur`}
      >
        <p className="text-sm font-bold">{copy.title}</p>
        <p className="mt-1 text-sm leading-6 text-muted-foreground">
          {copy.description}{" "}
          <Link
            to="/privacy"
            className="text-[#02425c] visited:text-[#02425c] underline hover:bg-[#e5f7ef] active:bg-[#a2dfc4] focus-visible:outline-solid focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-[#02425c]"
          >
            {copy.privacyPolicy}
          </Link>
        </p>
        <div className="mt-3 flex flex-wrap gap-2">
          <button
            type="button"
            className={`${choiceClass} px-4 py-2`}
            onClick={() => choose("denied")}
          >
            {copy.deny}
          </button>
          <button
            type="button"
            className={`${choiceClass} px-[calc(1rem-1px)] py-[calc(0.5rem-1px)]`}
            onClick={() => choose("granted")}
          >
            {copy.accept}
          </button>
        </div>
      </aside>
    );
    return inlineNotice && controlsRoot ? createPortal(notice, controlsRoot) : notice;
  }
  const controls = (
    <>
      <button
        type="button"
        dir={dir}
        lang={lang}
        className="m-3 inline-flex rounded-full border border-border bg-background/90 px-3 py-2 text-xs font-semibold shadow-lg backdrop-blur"
        aria-label={copy.settingsAria}
        aria-expanded={settingsOpen}
        aria-controls="analytics-consent-settings"
        onClick={() => setSettingsOpen((open) => !open)}
      >
        {copy.settings}
      </button>
      {settingsOpen ? (
        <aside
          id="analytics-consent-settings"
          aria-label={copy.settingsAria}
          dir={dir}
          lang={lang}
          className="fixed bottom-14 start-3 z-[100] w-[min(22rem,calc(100vw-1.5rem))] rounded-2xl border border-border bg-background p-4 shadow-2xl"
        >
          <p className="text-sm font-bold">{copy.category}</p>
          <p className="mt-1 text-sm text-muted-foreground">
            {copy.statusLabel}: {consent === "granted" ? copy.allowed : copy.denied}
          </p>
          <div className="mt-3 flex flex-wrap gap-2">
            {consent === "granted" ? (
              <button
                type="button"
                className="rounded-lg border border-destructive px-3 py-2 text-sm text-destructive"
                onClick={() => choose("denied")}
              >
                {copy.withdraw}
              </button>
            ) : (
              <button
                type="button"
                className="rounded-lg bg-primary px-3 py-2 text-sm font-semibold text-primary-foreground"
                onClick={() => choose("granted")}
              >
                {copy.allow}
              </button>
            )}
          </div>
        </aside>
      ) : null}
    </>
  );
  return controlsRoot ? createPortal(controls, controlsRoot) : controls;
}
