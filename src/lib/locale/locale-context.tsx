import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import { persistValidLocaleCookie } from "./locale-search";
import { isSupportedLocale } from "./resolve-locale";
import { resolvePublicLocale } from "./resolve-public-locale";
import { DEFAULT_LOCALE, LOCALE_META, type LocaleDirection, type SupportedLocale } from "./types";

export interface LocaleContextValue {
  locale: SupportedLocale;
  setLocale: (locale: SupportedLocale) => void;
  countryCode?: string;
  lang: string;
  dir: LocaleDirection;
  displayName: string;
}

const LocaleContext = createContext<LocaleContextValue | null>(null);

type LocaleProviderProps = {
  children: ReactNode;
  urlLocale?: string;
  cookieLocale?: string;
  initialLocale?: SupportedLocale;
  effectiveLocale?: SupportedLocale;
  countryCode?: string;
  onLocalePersisted?: (locale: SupportedLocale) => void;
};

export function LocaleProvider({
  children,
  urlLocale,
  cookieLocale,
  initialLocale,
  effectiveLocale,
  countryCode,
  onLocalePersisted,
}: LocaleProviderProps) {
  const derivedLocale = useMemo(
    () =>
      effectiveLocale ?? initialLocale ?? resolvePublicLocale({ urlLocale, cookieLocale }).locale,
    [effectiveLocale, initialLocale, urlLocale, cookieLocale],
  );

  const [manualLocale, setManualLocale] = useState<SupportedLocale | null>(null);

  useEffect(() => {
    setManualLocale(null);
  }, [derivedLocale]);

  const locale = manualLocale ?? derivedLocale;

  const setLocale = useCallback(
    (nextLocale: SupportedLocale) => {
      persistValidLocaleCookie(nextLocale);
      onLocalePersisted?.(nextLocale);
      setManualLocale(nextLocale);
    },
    [onLocalePersisted],
  );

  const value = useMemo<LocaleContextValue>(() => {
    const meta = LOCALE_META[locale];
    return {
      locale,
      setLocale,
      countryCode,
      lang: meta.lang,
      dir: meta.dir,
      displayName: meta.displayName,
    };
  }, [countryCode, locale, setLocale]);

  return <LocaleContext.Provider value={value}>{children}</LocaleContext.Provider>;
}

export function useLocale(): LocaleContextValue {
  const context = useContext(LocaleContext);
  if (!context) {
    throw new Error("useLocale must be used within a LocaleProvider");
  }
  return context;
}

/**
 * Locale for the shared 404/error boundaries. They may render outside
 * LocaleProvider, so this never throws: the live provider locale wins,
 * otherwise the shell's loader locale, otherwise DEFAULT_LOCALE.
 */
export const BoundaryLocaleContext = createContext<SupportedLocale>(DEFAULT_LOCALE);

export function useBoundaryLocale(): SupportedLocale {
  const context = useContext(LocaleContext);
  const shellLocale = useContext(BoundaryLocaleContext);
  if (context && isSupportedLocale(context.locale)) return context.locale;
  return isSupportedLocale(shellLocale) ? shellLocale : DEFAULT_LOCALE;
}

/** Keep explicit Egyptian Arabic on recovery links before the browser saves it. */
export const BoundaryKeepDefaultContext = createContext(false);

export function useBoundaryHomeSearch(locale: SupportedLocale): { locale?: SupportedLocale } {
  const keepDefault = useContext(BoundaryKeepDefaultContext);
  return locale !== DEFAULT_LOCALE || keepDefault ? { locale } : {};
}

export { DEFAULT_LOCALE };
