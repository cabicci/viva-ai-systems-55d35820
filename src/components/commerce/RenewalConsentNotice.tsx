/** Presentation only: the caller supplies the state and both texts, already localized. */
export function RenewalConsentNotice({
  state,
  consentIssue,
  changedText,
  missingText,
}: {
  state: string;
  consentIssue?: "changed" | "missing" | null;
  changedText: string;
  missingText: string;
}) {
  if (state !== "needs_consent") return null;
  if (consentIssue !== "changed" && consentIssue !== "missing") return null;
  return (
    <p
      role="status"
      dir="auto"
      className="break-words rounded-xl border bg-muted/30 p-3 text-start text-sm"
    >
      {consentIssue === "changed" ? changedText : missingText}
    </p>
  );
}
