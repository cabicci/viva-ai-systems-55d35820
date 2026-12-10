import { useEffect, useRef } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useAuth } from "@/lib/auth-context";
import { curriculumCommand } from "./client";
import type { Delivery } from "@/components/course-intake/CurriculumActivity";
import type { CourseArea } from "../contract";
import type { SupportedLocale } from "@/lib/locale/types";

/** Called only by a displayed lesson, never by a query/read helper. */
export function useLessonVisit(
  key: string,
  delivery: Delivery | undefined,
  scope: {
    area: CourseArea;
    course: string;
    lesson: string;
    locale: SupportedLocale;
    profileId?: string;
  },
) {
  const auth = useAuth();
  const client = useQueryClient();
  const current = useRef(key);
  current.current = key;
  const { area, course, lesson, locale, profileId } = scope;
  const accountId = auth.user?.id;
  const { loading, authGeneration, isAuthGenerationCurrent } = auth;
  const version = delivery?.version;
  const reviewOnly = delivery?.reviewOnly;
  useEffect(() => {
    if (!version || reviewOnly || !accountId || loading) return;
    let active = true;
    void curriculumCommand<{ recordId: string; version: string }>("visit", {
      area,
      course,
      lesson,
      locale,
      profileId,
      version,
      expectedAccountId: accountId,
    })
      .then((result) => {
        if (
          !active ||
          current.current !== key ||
          !isAuthGenerationCurrent(authGeneration) ||
          result.version !== version
        )
          return;
        client.setQueryData<Delivery>(["curriculum-lesson", key, "lesson"], (previous) =>
          previous?.version === version ? { ...previous, recordId: result.recordId } : previous,
        );
        void client.invalidateQueries({ queryKey: ["learning-records", accountId] });
      })
      .catch(() => {
        // A failed activity write must not turn an authorized content read into a
        // failure or claim the visit was saved. A later page entry may retry it.
      });
    return () => {
      active = false;
    };
  }, [
    key,
    version,
    reviewOnly,
    accountId,
    loading,
    authGeneration,
    isAuthGenerationCurrent,
    client,
    area,
    course,
    lesson,
    locale,
    profileId,
  ]);
}
