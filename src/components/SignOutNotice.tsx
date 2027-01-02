import { useBoundaryLocale } from "@/lib/locale/locale-context";
import { getUiString } from "@/lib/locale/ui-strings";
import { Button } from "@/components/ui/button";

export function SignOutNotice({ retry }: { retry?: () => Promise<void> }) {
  const locale = useBoundaryLocale();
  return (
    <div
      className="fixed inset-0 z-50 grid place-items-center bg-background p-6"
      dir={locale === "en" ? "ltr" : "rtl"}
    >
      <div className="max-w-sm space-y-4 text-center">
        <p role={retry ? "alert" : "status"} className="text-foreground">
          {getUiString(locale, retry ? "sidebar.signOutFailed" : "sidebar.signOutSlow")}
        </p>
        {retry && (
          <Button variant="hero" onClick={() => void retry()}>
            {getUiString(locale, "sidebar.retrySignOut")}
          </Button>
        )}
      </div>
    </div>
  );
}
