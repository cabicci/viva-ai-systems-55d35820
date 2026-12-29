import "@testing-library/jest-dom/vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LocaleProvider } from "@/lib/locale/locale-context";
import { LOCALE_META, SUPPORTED_LOCALES, type SupportedLocale } from "@/lib/locale/types";
import { UnfinishedOrderAction, type UnfinishedOrderOutcome } from "./UnfinishedOrderAction";
import type { UnfinishedOrderNoticeResult } from "./UnfinishedOrderNotice";

// Invented contexts; no real learner, order, product or provider.
const result: UnfinishedOrderNoticeResult = { contextKey: "ctx-a", status: "ownOpen" };
const words = {
  "ar-EG": { review: "شوف حالة الطلب", notOpened: "ما فتحناش الطلب. تقدر تجرّب تاني." },
  "ar-MSA": { review: "اعرض حالة الطلب", notOpened: "لم نفتح الطلب. يمكنك المحاولة مرة أخرى." },
  "ar-Gulf": { review: "شوف حالة الطلب", notOpened: "ما فتحنا الطلب. تقدر تجرّب مرة ثانية." },
  en: {
    review: "See the order status",
    notOpened: "We did not open the order. You can try again.",
  },
} satisfies Record<SupportedLocale, object>;

type Reply = UnfinishedOrderOutcome | "failed";
/** An `open` whose answers the test gives by hand, one per call. */
function parentOpen() {
  const calls: { say: (reply: unknown) => void; fail: () => void }[] = [];
  const open = vi.fn<() => Promise<Reply>>(
    () =>
      new Promise<Reply>((say, fail) => {
        calls.push({ say: say as (reply: unknown) => void, fail: () => fail(new Error("sample")) });
      }),
  );
  return { open, calls };
}

type Setup = {
  locale?: SupportedLocale;
  contextKey?: unknown;
  result?: unknown;
  open?: () => Promise<Reply>;
};
function show(setup: Setup = {}) {
  const parent = parentOpen();
  const onOutcome = vi.fn<(outcome: UnfinishedOrderOutcome) => void>();
  const page = (now: Setup) => (
    <LocaleProvider effectiveLocale={now.locale ?? "en"}>
      <UnfinishedOrderAction
        contextKey={("contextKey" in now ? now.contextKey : "ctx-a") as string}
        result={("result" in now ? now.result : result) as UnfinishedOrderNoticeResult}
        open={now.open ?? parent.open}
        onOutcome={onOutcome}
      />
    </LocaleProvider>
  );
  const view = render(page(setup));
  return {
    ...parent,
    onOutcome,
    container: view.container,
    leave: view.unmount,
    again: (next: Setup) => view.rerender(page({ ...setup, ...next })),
  };
}
/** Lets the awaited answer reach the screen. */
const settle = () => act(async () => {});

afterEach(cleanup);

describe.each(SUPPORTED_LOCALES)("UnfinishedOrderAction in %s", (locale) => {
  const text = words[locale];
  const button = () => screen.getByRole("button", { name: text.review });

  it("shows the notice once, with no failure line, and asks nothing before a press", () => {
    const { open, container } = show({ locale });
    expect(container.firstElementChild).toHaveAttribute("dir", LOCALE_META[locale].dir);
    expect(screen.getAllByRole("region")).toHaveLength(1);
    expect(screen.getAllByRole("button")).toHaveLength(1);
    expect(screen.getByRole("alert")).toBeEmptyDOMElement();
    expect(open).not.toHaveBeenCalled();
  });

  it("says shortly that the order was not opened and frees the button for the learner's own retry", async () => {
    const { open, calls, onOutcome, container } = show({ locale });
    fireEvent.click(button());
    await settle();
    expect(button()).toHaveAttribute("aria-disabled", "true");
    calls[0].say("failed");
    await settle();
    expect(screen.getByRole("alert")).toHaveTextContent(text.notOpened);
    expect(button()).toHaveAttribute("aria-disabled", "false");
    expect(button()).toHaveFocus();
    expect(screen.getByRole("status")).toBeEmptyDOMElement();
    expect(open).toHaveBeenCalledTimes(1);
    expect(onOutcome).not.toHaveBeenCalled();
    expect(container.textContent).not.toMatch(/[0-9٠-٩@]|ctx-a/);
    expect(container.querySelector("a, form, input, img, [href]")).toBeNull();

    fireEvent.click(button());
    await settle();
    expect(open).toHaveBeenCalledTimes(2);
    expect(screen.getByRole("alert")).toBeEmptyDOMElement();
    calls[1].say("one");
    await settle();
    expect(onOutcome).toHaveBeenCalledTimes(1);
    expect(onOutcome).toHaveBeenCalledWith("one");
  });
});

describe("UnfinishedOrderAction", () => {
  const text = words.en;
  const button = () => screen.getByRole("button", { name: text.review });

  it.each<UnfinishedOrderOutcome>(["one", "many", "closed"])(
    "hands %s to the parent once and keeps the button held",
    async (outcome) => {
      const { open, calls, onOutcome } = show();
      fireEvent.click(button());
      fireEvent.click(button());
      await settle();
      fireEvent.click(button());
      expect(open).toHaveBeenCalledTimes(1);
      expect(open).toHaveBeenCalledWith();
      expect(onOutcome).not.toHaveBeenCalled();
      calls[0].say(outcome);
      await settle();
      expect(onOutcome).toHaveBeenCalledTimes(1);
      expect(onOutcome).toHaveBeenCalledWith(outcome);
      expect(button()).toHaveAttribute("aria-disabled", "true");
      expect(screen.getByRole("alert")).toBeEmptyDOMElement();
      fireEvent.click(button());
      await settle();
      expect(open).toHaveBeenCalledTimes(1);
    },
  );

  it.each<[string, unknown]>([
    ["nothing", undefined],
    ["an empty answer", null],
    ["an unknown word", "opened"],
    ["a word in other letters", "ONE"],
    ["a yes", true],
    ["a list", ["one"]],
    ["an order's data", { status: "one", orderText: "TEST-ORDER" }],
  ])("treats %s from the parent as not opened", async (_, reply) => {
    const { calls, onOutcome, container } = show();
    fireEvent.click(button());
    await settle();
    calls[0].say(reply);
    await settle();
    expect(screen.getByRole("alert")).toHaveTextContent(text.notOpened);
    expect(button()).toHaveAttribute("aria-disabled", "false");
    expect(onOutcome).not.toHaveBeenCalled();
    expect(container.textContent).not.toContain("TEST-ORDER");
  });

  it("treats a refused promise as not opened, without trying again by itself", async () => {
    const { open, calls, onOutcome } = show();
    fireEvent.click(button());
    await settle();
    calls[0].fail();
    await settle();
    await settle();
    expect(screen.getByRole("alert")).toHaveTextContent(text.notOpened);
    expect(button()).toHaveAttribute("aria-disabled", "false");
    expect(open).toHaveBeenCalledTimes(1);
    expect(onOutcome).not.toHaveBeenCalled();
  });

  it("treats an open that throws at once as not opened", async () => {
    const open = vi.fn<() => Promise<Reply>>(() => {
      throw new Error("sample");
    });
    const { onOutcome } = show({ open });
    fireEvent.click(button());
    await settle();
    expect(screen.getByRole("alert")).toHaveTextContent(text.notOpened);
    expect(button()).toHaveAttribute("aria-disabled", "false");
    expect(open).toHaveBeenCalledTimes(1);
    expect(onOutcome).not.toHaveBeenCalled();
  });

  it.each<[string, Reply]>([
    ["a late found order", "one"],
    ["a late failure", "failed"],
  ])("drops %s after the context changed", async (_, reply) => {
    const { again, open, calls, onOutcome } = show();
    fireEvent.click(button());
    await settle();
    again({ contextKey: "ctx-b", result: { contextKey: "ctx-b", status: "ownOpen" } });
    calls[0].say(reply);
    await settle();
    expect(onOutcome).not.toHaveBeenCalled();
    expect(screen.getByRole("alert")).toBeEmptyDOMElement();
    expect(button()).toHaveAttribute("aria-disabled", "false");
    fireEvent.click(button());
    await settle();
    calls[1].say("many");
    await settle();
    expect(open).toHaveBeenCalledTimes(2);
    expect(onOutcome).toHaveBeenCalledTimes(1);
    expect(onOutcome).toHaveBeenCalledWith("many");
  });

  it.each<[string, unknown]>([
    ["is taken away", null],
    ["turns to another status", { contextKey: "ctx-a", status: "closed" }],
    ["gains a part", { ...result, orderText: "TEST-ORDER" }],
    ["is for another context", { contextKey: "ctx-b", status: "ownOpen" }],
  ])("drops a late answer when the result %s, even if it comes back", async (_, changed) => {
    const { again, calls, onOutcome, container } = show();
    fireEvent.click(button());
    await settle();
    again({ result: changed });
    expect(container).toBeEmptyDOMElement();
    again({ result });
    calls[0].say("one");
    await settle();
    expect(onOutcome).not.toHaveBeenCalled();
    expect(button()).toHaveAttribute("aria-disabled", "false");
  });

  it.each<[string, Reply | null]>([
    ["an answer", "closed"],
    ["a failure", "failed"],
    ["a refusal", null],
  ])("drops %s that arrives after the screen is left", async (_, reply) => {
    const { leave, calls, onOutcome } = show();
    fireEvent.click(button());
    await settle();
    leave();
    if (reply === null) calls[0].fail();
    else calls[0].say(reply);
    await settle();
    expect(onOutcome).not.toHaveBeenCalled();
  });

  it("keeps waiting on the same answer when the parent hands in an equal result again", async () => {
    const { again, open, calls, onOutcome } = show();
    fireEvent.click(button());
    await settle();
    again({ result: { contextKey: "ctx-a", status: "ownOpen" } });
    fireEvent.click(button());
    calls[0].say("many");
    await settle();
    expect(open).toHaveBeenCalledTimes(1);
    expect(onOutcome).toHaveBeenCalledWith("many");
  });

  it.each<[string, Setup]>([
    ["no answer", { result: null }],
    ["an answer for another context", { result: { ...result, contextKey: "ctx-b" } }],
    ["a blank context", { contextKey: " ", result: { ...result, contextKey: " " } }],
    ["another status", { result: { ...result, status: "otherOpen" } }],
    ["a part beside the answer", { result: { ...result, name: "SAMPLE NAME" } }],
  ])("shows nothing at all for %s", (_, setup) => {
    const { container, open } = show(setup);
    expect(container).toBeEmptyDOMElement();
    expect(open).not.toHaveBeenCalled();
  });
});
