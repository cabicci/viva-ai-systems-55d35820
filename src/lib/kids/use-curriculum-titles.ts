import { useEffect, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { KIDS_LEVELS } from "./catalogue";
import type { KidsLevelId } from "./catalogue";
import type { SupportedLocale } from "@/lib/locale/types";

import { parseKidsCatalogueTitles } from "./catalogue-titles";
export { parseKidsCatalogueTitles } from "./catalogue-titles";

export function useKidsCurriculumTitles(locale: SupportedLocale) {
  const [catalogue, setCatalogue] = useState<{
    locale: SupportedLocale;
    titles: Partial<Record<KidsLevelId, string[]>>;
    unavailable: KidsLevelId[];
  } | null>(null);
  useEffect(() => {
    let active = true;
    void Promise.all(
      KIDS_LEVELS.map(async (level) => {
        try {
          const { data, error } = await supabase.functions.invoke("kids-catalogue", {
            body: { levelId: level.id, locale },
          });
          return {
            levelId: level.id,
            titles: error ? null : parseKidsCatalogueTitles(data, level.id, locale),
          };
        } catch {
          return { levelId: level.id, titles: null };
        }
      }),
    ).then((results) => {
      if (!active) return;
      setCatalogue({
        locale,
        titles: Object.fromEntries(
          results.filter((row) => row.titles).map((row) => [row.levelId, row.titles]),
        ),
        unavailable: results.filter((row) => !row.titles).map((row) => row.levelId),
      });
    });
    return () => {
      active = false;
    };
  }, [locale]);
  // A prior locale must never flash while the new catalogue is loading.
  return catalogue?.locale === locale ? catalogue : null;
}
