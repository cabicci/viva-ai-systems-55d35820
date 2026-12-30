import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { PACKAGE_EDITOR_ENABLED } from "../admin-navigation";
import { editCommand } from "./package-editor";
export const packageEditorCommand = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => editCommand.parse(input))
  .handler(async ({ data, context }) => {
    if (!PACKAGE_EDITOR_ENABLED) throw new Error("EDITOR_DISABLED");
    const result = await context.supabase.rpc(
      "package_editor_command" as never,
      { cmd: data } as never,
    );
    if (result.error)
      throw new Error(
        result.error.message === "STALE_PACKAGE" ? "STALE_PACKAGE" : "PACKAGE_EDIT_FAILED",
      );
    return result.data;
  });
