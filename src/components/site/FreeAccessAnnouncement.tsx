import { useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { z } from "zod";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/lib/auth-context";
import { useLocale } from "@/lib/locale/locale-context";
import { LOCALE_META } from "@/lib/locale/types";
import { useUiString } from "@/lib/locale/use-ui-strings";

const storageKey = "masaarat:free-access-announcement";
const openNavigation = '[data-site-navigation][data-state="open"]';
const response = z
  .object({ id: z.string().uuid(), ends_at: z.string(), server_time: z.string() })
  .nullable();

export function FreeAccessAnnouncement() {
  const { user, loading } = useAuth();
  const { locale, dir } = useLocale();
  const t = useUiString();
  const [openedId, setOpenedId] = useState<string | null>(null);
  // No trigger opens this dialog, so a manual close must return focus to the navigation drawer.
  const navigationFocus = useRef<HTMLElement | null>(null);
  const dismissed = useRef(false);
  const { data, isError } = useQuery({
    queryKey: ["free-access-announcement"],
    enabled: !loading,
    retry: false,
    refetchInterval: openedId ? 30_000 : false,
    queryFn: async () => {
      const requestedAt = performance.now();
      const result = await supabase.rpc("get_free_access_announcement" as never);
      if (result.error) throw result.error;
      const notice = response.parse(result.data);
      if (!notice) return null;
      const remaining = Date.parse(notice.ends_at) - Date.parse(notice.server_time);
      if (!(remaining > 0)) return null;
      return { ...notice, deadline: requestedAt + remaining };
    },
  });
  const noticeId = data?.id;
  const deadline = data?.deadline;
  useEffect(() => {
    if (!noticeId || !deadline || deadline <= performance.now()) return;
    try {
      if (localStorage.getItem(storageKey) === noticeId) return;
      localStorage.setItem(storageKey, noticeId);
    } catch {
      // Keep the notice usable if the browser blocks storage.
    }
    setOpenedId(noticeId);
  }, [noticeId, deadline]);

  useEffect(() => {
    if (!openedId || !deadline) return;
    const duration = Math.min(2_147_483_647, Math.max(0, deadline - performance.now()));
    const timer = window.setTimeout(() => setOpenedId(null), duration);
    return () => window.clearTimeout(timer);
  }, [openedId, deadline]);

  if (!data || isError || data.id !== openedId || data.deadline <= performance.now()) return null;
  const dateLocale = locale === "ar-EG" ? locale : LOCALE_META[locale].lang;
  const end = new Intl.DateTimeFormat(dateLocale, {
    dateStyle: "long",
    timeStyle: "short",
    timeZone: "Africa/Cairo",
  }).format(new Date(data.ends_at));
  const close = () => setOpenedId(null);
  const dismiss = () => {
    dismissed.current = true;
    close();
  };

  return (
    <Dialog open onOpenChange={(open) => !open && dismiss()}>
      <DialogContent
        dir={dir}
        className="z-[111] w-[calc(100%_-_2rem)] max-w-md rounded-2xl border-primary/20 p-6 text-start sm:p-8"
        overlayClassName="z-[110]"
        closeLabel={t("common.close")}
        closeButtonClassName="rtl:left-4 rtl:right-auto"
        onOpenAutoFocus={() => {
          const active = document.activeElement;
          dismissed.current = false;
          navigationFocus.current =
            active instanceof HTMLElement && active.closest(openNavigation) ? active : null;
        }}
        onCloseAutoFocus={(event) => {
          if (!dismissed.current) return;
          dismissed.current = false;
          const target = navigationFocus.current;
          navigationFocus.current = null;
          if (!target?.isConnected || !target.closest(openNavigation)) return;
          if (document.activeElement !== document.body) return;
          event.preventDefault();
          target.focus({ preventScroll: true });
        }}
      >
        <div className="space-y-3 rounded-xl bg-primary/5 px-4 py-5 sm:px-5">
          <DialogTitle className="pe-4 text-2xl font-black leading-tight text-foreground">
            {t("campaign.popup.title")}
          </DialogTitle>
          <DialogDescription className="text-sm leading-relaxed text-muted-foreground">
            {t(user ? "campaign.popup.resume" : "campaign.popup.description")}
            <span className="mt-2 block font-semibold text-foreground">
              {t("campaign.popup.until")} <time dateTime={data.ends_at}>{end}</time>
            </span>
          </DialogDescription>
        </div>
        <Button asChild variant="hero" size="lg">
          <Link to={user ? "/my-learning" : "/signup"} search={{ locale }} onClick={close}>
            {t("campaign.popup.start")}
          </Link>
        </Button>
        {user ? (
          <Link
            to="/payments"
            search={{ locale }}
            hash="mail-preferences"
            onClick={close}
            className="text-center text-sm text-primary underline underline-offset-4"
          >
            {t("campaign.popup.emailPreferences")}
          </Link>
        ) : (
          <p className="text-center text-sm text-muted-foreground">
            {t("campaign.popup.emailOption")}
          </p>
        )}
      </DialogContent>
    </Dialog>
  );
}
