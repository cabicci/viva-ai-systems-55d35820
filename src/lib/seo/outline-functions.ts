import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { COURSE_AREAS } from "@/lib/course-system/contract";
import { groups, nativeGroup, outlinePath } from "./outline";

const locale = z.enum(["ar-EG", "ar-MSA", "ar-Gulf", "en"]);
export const fetchOutline = createServerFn({ method: "GET" })
  .validator(
    z.object({
      group: z.enum(groups),
      locale,
      id: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9-]{0,79}$/),
    }),
  )
  .handler(async ({ data }) => {
    const { readOutlines } = await import("./outlines.server");
    return (
      (await readOutlines(data.group, data.locale)).find((course) => course.id === data.id) ?? null
    );
  });
export const fetchDirectory = createServerFn({ method: "GET" })
  .validator(z.object({ area: z.enum(COURSE_AREAS), locale }))
  .handler(async ({ data }) => {
    const { readOutlines } = await import("./outlines.server");
    const lists = await Promise.all([
      readOutlines(data.area, data.locale),
      readOutlines(nativeGroup[data.area], data.locale),
    ]);
    return lists.flat().map((c) => ({
      title: c.title,
      path: outlinePath(c.group, c.id),
      description: c.description,
    }));
  });
