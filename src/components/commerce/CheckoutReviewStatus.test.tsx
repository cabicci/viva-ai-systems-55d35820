import type { ComponentProps } from "react";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { CheckoutReviewStatus, type CheckoutReviewState } from "./CheckoutReviewStatus";

afterEach(cleanup);

type Messages = ComponentProps<typeof CheckoutReviewStatus>["messages"];

const copies: { locale: string; dir: "rtl" | "ltr"; messages: Messages }[] = [
  {
    locale: "ar-EG",
    dir: "rtl",
    messages: {
      reviewWithAccess: "طلبك تحت المراجعة، وتقدر تكمّل درسك دلوقتي",
      reviewUnconfirmed: "طلبك تحت المراجعة، ولسه ماقدرناش نتأكد إذا كان درسك مفتوح",
    },
  },
  {
    locale: "ar-MSA",
    dir: "rtl",
    messages: {
      reviewWithAccess: "طلبك قيد المراجعة، ويمكنك متابعة درسك الآن",
      reviewUnconfirmed: "طلبك قيد المراجعة، وتعذّر التأكد من فتح درسك حتى الآن",
    },
  },
  {
    locale: "ar-Gulf",
    dir: "rtl",
    messages: {
      reviewWithAccess: "طلبك تحت المراجعة، وتقدر تكمل درسك الحين",
      reviewUnconfirmed: "طلبك تحت المراجعة، وللحين ما قدرنا نتأكد إذا درسك مفتوح",
    },
  },
  {
    locale: "en",
    dir: "ltr",
    messages: {
      reviewWithAccess: "Your order is under review, and you can continue your lesson now",
      reviewUnconfirmed:
        "Your order is under review, and we could not confirm yet whether your lesson is open",
    },
  },
];

const shown = ["reviewWithAccess", "reviewUnconfirmed"] as const;

describe.each(copies)("CheckoutReviewStatus in $locale", ({ dir, messages }) => {
  const view = (state: CheckoutReviewState) => (
    <div dir={dir}>
      <CheckoutReviewStatus id="review-status" state={state} messages={messages} />
    </div>
  );

  it.each(shown)("shows only the %s message", (state) => {
    render(view(state));

    const status = screen.getByRole("status");
    expect(status.id).toBe("review-status");
    expect(status.textContent).toBe(messages[state]);
    // Polite by its role, and never raised to an interrupting announcement.
    expect(status.getAttribute("aria-live")).toBeNull();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.queryByRole("button")).toBeNull();
    expect(screen.queryByRole("link")).toBeNull();
    // The direction comes from the surrounding page.
    expect(status.getAttribute("dir")).toBeNull();
    expect(status.closest("[dir]")?.getAttribute("dir")).toBe(dir);
  });

  it.each([
    { from: "reviewWithAccess", to: "reviewUnconfirmed" },
    { from: "reviewUnconfirmed", to: "reviewWithAccess" },
  ] as const)("replaces the $from claim at once with $to, then clears", ({ from, to }) => {
    const { container, rerender } = render(view("idle"));
    const status = screen.getByRole("status");
    expect(status).toBeEmptyDOMElement();

    rerender(view(from));
    expect(container.textContent).toBe(messages[from]);

    rerender(view(to));
    expect(container.textContent).toBe(messages[to]);

    rerender(view("idle"));
    expect(container.textContent).toBe("");
    expect(screen.getAllByRole("status")).toEqual([status]);
  });

  it.each(shown)("does not touch the page again while %s stays the same", (state) => {
    const { container, rerender } = render(view(state));
    const observer = new MutationObserver(() => {});
    observer.observe(container, {
      attributes: true,
      characterData: true,
      childList: true,
      subtree: true,
    });

    rerender(view(state));
    rerender(view(state));
    expect(observer.takeRecords()).toEqual([]);

    // The same observer does see a real change.
    rerender(view("idle"));
    expect(observer.takeRecords()).not.toEqual([]);
    observer.disconnect();
  });
});
