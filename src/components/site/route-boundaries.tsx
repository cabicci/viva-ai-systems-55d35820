import { Link, useRouter } from "@tanstack/react-router";
import { captureError } from "@/lib/error-capture";
import { useBoundaryHomeSearch, useBoundaryLocale } from "@/lib/locale/locale-context";
import { BOUNDARY_COPY } from "@/lib/boundary-copy";
import { LOCALE_META } from "@/lib/locale/types";
import { useMarkRouteBoundaryShown } from "@/lib/route-boundary-shown";

/**
 * Shared 404 boundary. Used as the root `notFoundComponent` and as
 * the router's `defaultNotFoundComponent` so any child route inherits
 * it automatically.
 */
export function RouteNotFound() {
  useMarkRouteBoundaryShown();
  const locale = useBoundaryLocale();
  const homeSearch = useBoundaryHomeSearch(locale);
  const copy = BOUNDARY_COPY[locale];
  const meta = LOCALE_META[locale];

  return (
    <div
      id="main-content"
      tabIndex={-1}
      className="flex min-h-dvh items-center justify-center bg-background px-4"
      lang={meta.lang}
      dir={meta.dir}
    >
      <div className="max-w-md text-center">
        <h1 className="text-7xl font-bold text-foreground">404</h1>
        <h2 className="mt-4 text-xl font-semibold text-foreground">{copy.notFoundTitle}</h2>
        <p className="mt-2 text-sm text-muted-foreground">{copy.notFoundBody}</p>
        <div className="mt-6">
          <Link
            to="/"
            search={homeSearch}
            className="inline-flex items-center justify-center rounded-md bg-[var(--pastel-blue)] px-4 py-2 text-sm font-medium text-foreground/80 transition-colors hover:brightness-95"
          >
            {copy.notFoundHome}
          </Link>
        </div>
      </div>
    </div>
  );
}

/**
 * Shared error boundary. Used as the root `errorComponent` and as the
 * router's `defaultErrorComponent` so every loader/component error
 * lands here unless a route opts in to its own boundary.
 */
export function RouteError({ error, reset }: { error: unknown; reset: () => void }) {
  useMarkRouteBoundaryShown();
  captureError("route", error);
  const router = useRouter();
  const locale = useBoundaryLocale();
  const homeSearch = useBoundaryHomeSearch(locale);
  const copy = BOUNDARY_COPY[locale];
  const meta = LOCALE_META[locale];

  return (
    <div
      id="main-content"
      tabIndex={-1}
      className="flex min-h-dvh items-center justify-center bg-background px-4"
      lang={meta.lang}
      dir={meta.dir}
    >
      <div className="max-w-md text-center">
        <h1 className="text-xl font-semibold tracking-tight text-foreground">{copy.errorTitle}</h1>
        <p className="mt-2 text-sm text-muted-foreground">{copy.errorBody}</p>
        <div className="mt-6 flex flex-wrap justify-center gap-2">
          <button
            onClick={() => {
              router.invalidate();
              reset();
            }}
            className="inline-flex items-center justify-center rounded-md bg-[var(--pastel-blue)] px-4 py-2 text-sm font-medium text-foreground/80 transition-colors hover:brightness-95"
          >
            {copy.retry}
          </button>
          <Link
            to="/"
            search={homeSearch}
            className="inline-flex items-center justify-center rounded-md border border-input bg-background px-4 py-2 text-sm font-medium text-foreground transition-colors hover:bg-accent"
          >
            {copy.home}
          </Link>
        </div>
      </div>
    </div>
  );
}
