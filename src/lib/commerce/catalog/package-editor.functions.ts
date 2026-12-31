import { PACKAGE_CARDS_ENABLED, discountAction, cardList, cardReceipt } from "./package-discounts";
import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { PACKAGE_EDITOR_ENABLED } from "../admin-navigation";
import { editCommand, editHistory, editorStorageCommand } from "./package-editor";
export const packageEditorCommand = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => editCommand.parse(input))
  .handler(async ({ data, context }) => {
    if (!PACKAGE_EDITOR_ENABLED) throw new Error("EDITOR_DISABLED");
    const result = await context.supabase.rpc(
      "package_editor_command" as never,
      { cmd: editorStorageCommand(data) } as never,
    );
    if (result.error)
      throw new Error(
        result.error.message === "STALE_PACKAGE" ? "STALE_PACKAGE" : "PACKAGE_EDIT_FAILED",
      );
    return data.action === "list" ? editHistory.parse(result.data) : result.data;
  });

export const packageCardCommand = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => discountAction.parse(input))
  .handler(async ({ data, context }) => {
    if (!PACKAGE_EDITOR_ENABLED || !PACKAGE_CARDS_ENABLED) throw new Error("CARDS_DISABLED");
    const result = await context.supabase.rpc(
      "package_discount_command" as never,
      { cmd: data } as never,
    );
    if (result.error) throw new Error("CARD_COMMAND_FAILED");
    return data.action === "list" ? cardList.parse(result.data) : cardReceipt.parse(result.data);
  });
