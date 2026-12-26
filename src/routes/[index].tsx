import { createFileRoute, redirect } from "@tanstack/react-router";
import { isSupportedLocale } from "@/lib/locale/resolve-locale";

export const Route = createFileRoute("/index")({
  beforeLoad: ({ search }) => {
    const { locale } = search;
    throw redirect({ to: "/", search: isSupportedLocale(locale) ? { locale } : {}, replace: true });
  },
});