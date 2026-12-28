import type { ComponentProps } from "react";
import { RenewalAttentionNotice } from "./RenewalAttentionNotice";
import { RenewalConsentNotice } from "./RenewalConsentNotice";
import { RenewalStopNotice } from "./RenewalStopNotice";

type StopProps = ComponentProps<typeof RenewalStopNotice>;
type ConsentProps = ComponentProps<typeof RenewalConsentNotice>;
type AttentionProps = ComponentProps<typeof RenewalAttentionNotice>;

/** One reading of the server's answer; both parts must come from the same response. */
export type RenewalNoticeSnapshot = {
  lesson: { open: boolean; review: boolean; untilMs?: number | null };
  renewal: {
    state: string;
    stopSaved: boolean;
    mayHaveCharged: boolean;
    consentIssue?: ConsentProps["consentIssue"];
    canStopReservation?: boolean;
  };
};

export type RenewalNoticeTexts = {
  stop: Pick<StopProps, "savedText" | "lessonText" | "paymentText">;
  consent: Pick<ConsentProps, "changedText" | "missingText">;
  attention: AttentionProps["texts"];
};

const LAST_DATE_MS = 8.64e15;

function isUsableDate(ms: number | null | undefined): ms is number {
  return typeof ms === "number" && ms > 0 && ms <= LAST_DATE_MS;
}

/** Presentation only: picks at most one notice and decides nothing about money or access. */
export function RenewalNoticeGroup({
  snapshot: { lesson, renewal },
  texts,
  formatUntil,
}: {
  snapshot: RenewalNoticeSnapshot;
  texts: RenewalNoticeTexts;
  formatUntil: (untilMs: number) => string;
}) {
  const { state, stopSaved, mayHaveCharged, consentIssue, canStopReservation } = renewal;

  if (stopSaved) {
    return (
      <RenewalStopNotice
        stopSaved
        mayHaveCharged={mayHaveCharged}
        lesson={lesson}
        untilLabel={isUsableDate(lesson.untilMs) ? formatUntil(lesson.untilMs) : undefined}
        {...texts.stop}
      />
    );
  }

  const attention = (shownState: "pending" | "review" | "ended") => (
    <RenewalAttentionNotice
      state={shownState}
      stopSaved={false}
      mayHaveCharged={mayHaveCharged}
      canStopReservation={canStopReservation}
      texts={texts.attention}
    />
  );
  // A pending notice with a possible charge shows the payment text alone.
  const paymentOnly = () => attention("pending");

  switch (state) {
    case "pending":
    case "review":
    case "ended":
      return attention(state);
    case "on":
    case "none":
      return mayHaveCharged ? paymentOnly() : null;
    case "needs_consent":
      if (mayHaveCharged) return paymentOnly();
      if (consentIssue === "changed" || consentIssue === "missing") {
        return (
          <RenewalConsentNotice state={state} consentIssue={consentIssue} {...texts.consent} />
        );
      }
      return attention("review");
    default:
      // Unknown, or stopped without a saved stop: neutral review.
      return attention("review");
  }
}
