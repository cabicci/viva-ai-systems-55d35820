import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";

export const readLearnerPackage = createServerFn({ method: "POST" })
  .inputValidator((input: unknown) =>
    z
      .object({
        lessonId: z.string().regex(/^[a-z0-9-]{1,160}$/),
        locale: z.enum(["ar-MSA", "ar-Gulf", "en"]),
      })
      .strict()
      .parse(input),
  )
  .handler(async ({ data }) => {
    const { setResponseHeader } = await import("@tanstack/react-start/server");
    setResponseHeader("Cache-Control", "private, no-store");
    const { deliverLearnerPackage } = await import("./read-learner-package.server");
    return deliverLearnerPackage(data);
  });
