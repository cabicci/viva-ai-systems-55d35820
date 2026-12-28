export type CheckoutReviewState = "idle" | "reviewWithAccess" | "reviewUnconfirmed";

/**
 * Presentation only: the caller decides the state from the server's answer.
 * The element stays mounted while idle so that later messages are announced.
 */
export function CheckoutReviewStatus({
  id,
  state,
  messages,
}: {
  id: string;
  state: CheckoutReviewState;
  messages: Record<Exclude<CheckoutReviewState, "idle">, string>;
}) {
  return (
    <p id={id} role="status" className="break-words text-start text-sm text-muted-foreground">
      {state === "idle" ? null : messages[state]}
    </p>
  );
}
