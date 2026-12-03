import type { KIDS_LEVELS } from "@/lib/kids/catalogue";
import { parseKidsCatalogueTitles } from "@/lib/kids/catalogue-titles";
import type { SupportedLocale } from "@/lib/locale/types";
import { getPathDefinition } from "@/lib/path-story";
import type { Outline } from "./outline";

type Level = (typeof KIDS_LEVELS)[number];
const cache = new Map<string, { expires: number; outline: Outline }>();

async function fetchTitles(level: Level, locale: SupportedLocale) {
  const base = import.meta.env.VITE_SUPABASE_URL || process.env.SUPABASE_URL;
  const key = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY || process.env.SUPABASE_PUBLISHABLE_KEY;
  const url = new URL("/functions/v1/kids-catalogue", base);
  for (let attempt = 0; attempt < 2; attempt++) {
    let response: Response;
    try {
      // This public catalogue needs no learner session. Keep the fetch within its Worker request.
      response = await fetch(url, {
        method: "POST",
        headers: { apikey: key, "Content-Type": "application/json" },
        body: JSON.stringify({ levelId: level.id, locale }),
        redirect: "manual",
        signal: AbortSignal.timeout(6000),
      });
    } catch (error) {
      if (attempt === 0) continue;
      throw error;
    }
    if (response.ok) {
      const titles = parseKidsCatalogueTitles(await response.json(), level.id, locale);
      if (titles) return titles;
    } else {
      await response.body?.cancel();
      if (attempt === 0 && [502, 503, 504].includes(response.status)) continue;
    }
    break;
  }
  throw new Error("Kids catalogue unavailable");
}

export async function readKidsLevelOutline(
  level: Level,
  locale: SupportedLocale,
): Promise<Outline> {
  const key = level.id + ":" + locale;
  const cached = cache.get(key);
  if (cached && cached.expires > Date.now()) return cached.outline;
  const titles = await fetchTitles(level, locale);
  const copy = getPathDefinition("kids", locale, level.ages);
  const entry = "/kids/" + level.id;
  const steps = titles.map((title, i) => ({
    id: String(i + 1),
    title,
    entry: entry + "/" + (i + 1),
  }));
  const outline: Outline = {
    group: "levels",
    id: level.id,
    title: copy.title,
    description: copy.intro,
    entry,
    stations: [{ id: level.id, title: copy.title, steps }],
  };
  cache.set(key, { expires: Date.now() + 60_000, outline });
  return outline;
}
