import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";

export const readNativeLesson = createServerFn({ method: "POST" })
  .validator(z.object({ lessonId: z.string().regex(/^[a-z0-9-]{1,160}$/) }).strict())
  .handler(async ({ data }) => {
    const { setResponseHeader } = await import("@tanstack/react-start/server");
    setResponseHeader("Cache-Control", "private, no-store");
    const { deliverNativeLesson } = await import("./read-native-lesson.server");
    return deliverNativeLesson(data.lessonId);
  });
