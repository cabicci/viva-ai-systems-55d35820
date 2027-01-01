import { z } from "zod";
import type { PackageAttempt } from "./package-attempt";

type ReadOrder = (
  name: "package_transfer_order" | "package_stripe_order",
  args: Record<string, unknown>,
) => PromiseLike<{ data: unknown; error: unknown }>;

const unknown = { status: "unknown" as const, until: null, order: null };
const id = z.string().uuid();

// Recovery must send an explicit SQL NULL. Omitting this argument means
// "new order" on both RPCs. Nothing from storage selects a price or a buyer.
export async function recoverAttempt(
  buyer: string,
  attempt: PackageAttempt,
  rpc: ReadOrder,
  cardAvailable: () => Promise<boolean>,
  continueCard?: (order: unknown) => Promise<string>,
  verifyExpiry?: (order: unknown) => Promise<boolean>,
) {
  if (buyer !== attempt.buyer) return unknown;
  const card = attempt.method === "stripe";
  const { data, error } = await rpc(card ? "package_stripe_order" : "package_transfer_order", {
    request_id: attempt.requestId,
    quote_id: attempt.quoteId,
    path_titles: null,
    ...(!card ? { rail: attempt.method } : {}),
  });
  if (error) {
    const result = z
      .object({ message: z.string(), details: z.string().nullish() })
      .safeParse(error);
    if (!result.success) return unknown;
    const { message, details } = result.data;
    if (message === "PACKAGE_ORDER_EXPIRED" || message === "PACKAGE_ATTEMPT_CLOSED")
      return { status: "closed" as const };
    if (message === "PACKAGE_ATTEMPT_PENDING" && details && /^\d{13}$/.test(details))
      return { status: "unknown" as const, until: Number(details), order: null };
    return unknown;
  }
  const row = card
    ? z
        .object({
          order: id,
          unresolved: z.boolean().optional(),
          amount: z.number().int().positive().optional(),
        })
        .safeParse(data)
    : null;
  const order = id.safeParse(card ? (row?.success ? row.data.order : null) : data);
  if (!order.success) return unknown;
  const unresolved = { ...unknown, order: order.data };
  if (row?.success && row.data.unresolved) {
    try {
      if (verifyExpiry && (await verifyExpiry(data))) return { status: "closed" as const };
    } catch {
      return unresolved;
    }
    return unresolved;
  }
  const statusPage = { status: "order" as const, order: order.data, url: null };
  if (!row?.success || !row.data.amount) return statusPage;
  try {
    if (!(await cardAvailable())) return unresolved;
    if (!continueCard) return { status: "card" as const, order: order.data };
    const url = await continueCard(data);
    return { ...statusPage, url };
  } catch {
    // The existing order was verified. Never start a different order here.
    return unresolved;
  }
}
