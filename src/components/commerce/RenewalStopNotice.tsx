/** Presentation only: the caller supplies the outcome and all texts, already localized. */
export function RenewalStopNotice({
  stopSaved,
  mayHaveCharged,
  lesson,
  untilLabel,
  savedText,
  lessonText,
  paymentText,
}: {
  stopSaved: boolean;
  mayHaveCharged: boolean;
  lesson: { open: boolean; review: boolean };
  untilLabel?: string;
  savedText: string;
  lessonText: string;
  paymentText: string;
}) {
  if (!stopSaved) return null;
  const until = lesson.open && !lesson.review ? untilLabel?.trim() : undefined;
  return (
    <div
      role="status"
      dir="auto"
      className="space-y-2 break-words rounded-xl border bg-muted/30 p-3 text-start text-sm"
    >
      <p dir="auto">{savedText}</p>
      {until && (
        <p dir="auto">
          {lessonText} <bdi>{until}</bdi>
        </p>
      )}
      {mayHaveCharged && <p dir="auto">{paymentText}</p>}
    </div>
  );
}
