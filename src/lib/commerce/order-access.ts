import type { Order, Entitlement } from "./contracts";

// The order detail includes receipts. Only my_list establishes the buyer's access.
export function orderAccess(
  order: Pick<Order, "id" | "user_id" | "package" | "review_status" | "entitlement">,
  rights: readonly Entitlement[],
  buyer: string,
) {
  if (order.review_status !== "confirmed" || order.user_id !== buyer) return;
  const matches = rights.filter(
    (right) =>
      right.user_id === buyer &&
      right.package === order.package &&
      (right.order_id === order.id ||
        (right.order_id === null && right.grant_id && right.id === order.entitlement?.id)),
  );
  return matches.length === 1 ? matches[0] : undefined;
}
