import { createFileRoute, redirect } from "@tanstack/react-router";
import { parseLocaleSearchParam } from "@/lib/locale/locale-search";

// Bookmarks, login and provider return links may still point here.
export const Route = createFileRoute("/kids/pricing")({
  validateSearch: parseLocaleSearchParam,
  beforeLoad: ({ search }) => {
    throw redirect({ to: "/pricing", search: { locale: search.locale }, replace: true });
  },
});
