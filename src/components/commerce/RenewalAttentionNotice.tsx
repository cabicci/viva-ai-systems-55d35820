/** Presentation only: the caller supplies the state and all texts, already localized. */
export function RenewalAttentionNotice({
  state,
  stopSaved,
  mayHaveCharged,
  canStopReservation,
  texts,
}: {
  state: string;
  stopSaved: boolean;
  mayHaveCharged: boolean;
  canStopReservation?: boolean;
  texts: {
    /** A payment whose result is still being checked. */
    payment: string;
    waiting: string;
    stopHint: string;
    review: string;
    /** The earlier renewal agreement ended; says nothing about the lesson. */
    ended: string;
  };
}) {
  if (stopSaved) return null;

  const lines: string[] = [];
  if (state === "pending") {
    if (mayHaveCharged) {
      lines.push(texts.payment);
    } else {
      lines.push(texts.waiting);
      if (canStopReservation === true) lines.push(texts.stopHint);
    }
  } else if (state === "review" || state === "ended") {
    lines.push(texts[state]);
    if (mayHaveCharged) lines.push(texts.payment);
  } else {
    return null;
  }

  return (
    <div
      role="status"
      dir="auto"
      className="space-y-2 break-words rounded-xl border bg-muted/30 p-3 text-start text-sm"
    >
      {lines.map((line, index) => (
        <p key={index} dir="auto">
          {line}
        </p>
      ))}
    </div>
  );
}
