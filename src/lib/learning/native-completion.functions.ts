import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

export const completeNativeLesson = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator(
    z
      .object({
        expectedAccountId: z.string().uuid(),
        lessonId: z.string().min(1).max(200),
        locale: z.enum(["ar-EG", "ar-MSA", "ar-Gulf", "en"]),
      })
      .strict(),
  )
  .handler(async ({ data, context }) => {
    if (context.userId !== data.expectedAccountId) throw new Error("LESSON_ACCOUNT_CHANGED");
    const { completeNativeLessonForUser } = await import("./native-completion.server");
    return completeNativeLessonForUser(data, {
      userId: context.userId,
      supabase: context.supabase,
      verifiedSecondFactor: context.claims.aal === "aal2",
    });
  });
