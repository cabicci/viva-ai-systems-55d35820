import { cn } from "@/lib/utils";

export type CouponEntryState = "idle" | "checking" | "unavailable" | "connectionError";

/**
 * Presentation only: point the coupon field's aria-describedby at `id`.
 * The element stays mounted while idle so that later messages are announced.
 */
export function CouponEntryFeedback({
  id,
  state,
  messages,
}: {
  id: string;
  state: CouponEntryState;
  messages: Record<Exclude<CouponEntryState, "idle">, string>;
}) {
  return (
    <p
      id={id}
      role="status"
      className={cn(
        "break-words text-start text-sm",
        state === "checking" ? "text-muted-foreground" : "text-destructive",
      )}
    >
      {state === "idle" ? null : messages[state]}
    </p>
  );
}
