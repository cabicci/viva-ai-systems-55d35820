import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { RenewalConsentNotice } from "./RenewalConsentNotice";

afterEach(cleanup);

const texts = [
  {
    locale: "ar-EG",
    changedText: "راجع شروط التجديد الجديدة",
    missingText: "مطلوب موافقتك على التجديد",
  },
  {
    locale: "ar-MSA",
    changedText: "يُرجى مراجعة شروط التجديد الجديدة",
    missingText: "موافقتك على التجديد مطلوبة",
  },
  {
    locale: "ar-Gulf",
    changedText: "راجع شروط التجديد الجديدة لو سمحت",
    missingText: "نحتاج موافقتك على التجديد",
  },
  {
    locale: "en",
    changedText: "Review the new renewal terms",
    missingText: "Your consent to renewal is required",
  },
];

describe("RenewalConsentNotice", () => {
  describe.each(texts)("in $locale", ({ changedText, missingText }) => {
    it.each([
      { consentIssue: "changed" as const, shown: changedText, hidden: missingText },
      { consentIssue: "missing" as const, shown: missingText, hidden: changedText },
    ])("shows only the $consentIssue text", ({ consentIssue, shown, hidden }) => {
      render(
        <RenewalConsentNotice
          state="needs_consent"
          consentIssue={consentIssue}
          changedText={changedText}
          missingText={missingText}
        />,
      );

      const notice = screen.getByRole("status");
      expect(notice.textContent).toBe(shown);
      expect(notice.getAttribute("dir")).toBe("auto");
      expect(screen.queryByText(hidden)).toBeNull();
      expect(screen.queryByRole("button")).toBeNull();
    });
  });

  it.each([
    { state: "pending", consentIssue: "changed" as const },
    { state: "pending", consentIssue: "missing" as const },
    { state: "review", consentIssue: "changed" as const },
    { state: "review", consentIssue: "missing" as const },
    { state: "active", consentIssue: "changed" as const },
    { state: "", consentIssue: "missing" as const },
    { state: "needs_consent", consentIssue: null },
    { state: "needs_consent", consentIssue: undefined },
    { state: "needs_consent", consentIssue: "other" as unknown as "changed" },
  ])("shows nothing for state=$state and issue=$consentIssue", ({ state, consentIssue }) => {
    const { container } = render(
      <RenewalConsentNotice
        state={state}
        consentIssue={consentIssue}
        changedText={texts[0].changedText}
        missingText={texts[0].missingText}
      />,
    );

    expect(container.childElementCount).toBe(0);
  });
});
