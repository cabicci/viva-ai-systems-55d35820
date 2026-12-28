import { useState } from "react";
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  RouterProvider,
} from "@tanstack/react-router";
import { act, cleanup, createEvent, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LOCALE_META, SUPPORTED_LOCALES, type SupportedLocale } from "@/lib/locale/types";
import { AdminRefreshNotice } from "./AdminRefreshNotice";

type State = Parameters<typeof AdminRefreshNotice>[0]["state"];

const texts: Record<SupportedLocale, Record<State | "retry" | "verify", string>> = {
  "ar-EG": {
    checking: "جارٍ التحقق من صلاحية الإدارة…",
    unavailable: "ماقدرناش نتأكد من صلاحية الإدارة مؤقتًا.",
    retry: "حاول تاني",
    verification: "محتاجين التحقق بخطوتين قبل ما تكمّل في الإدارة.",
    verify: "افتح التحقق في حسابك",
  },
  "ar-MSA": {
    checking: "جارٍ التحقق من صلاحية الإدارة…",
    unavailable: "تعذر التأكد من صلاحية الإدارة مؤقتًا.",
    retry: "أعد المحاولة",
    verification: "يلزم التحقق بخطوتين قبل المتابعة في الإدارة.",
    verify: "افتح التحقق في حسابك",
  },
  "ar-Gulf": {
    checking: "جارٍ التحقق من صلاحية الإدارة…",
    unavailable: "ما قدرنا نتأكد من صلاحية الإدارة مؤقتًا.",
    retry: "حاول مرة ثانية",
    verification: "نحتاج التحقق بخطوتين قبل ما تكمل في الإدارة.",
    verify: "افتح التحقق في حسابك",
  },
  en: {
    checking: "Checking administration access…",
    unavailable: "Administration access could not be confirmed for now.",
    retry: "Try again",
    verification: "Two-step verification is needed before you continue in administration.",
    verify: "Open verification in your account",
  },
};

/** The real router in memory, holding a page that owns the state, as the parent will. */
async function open(first: State, locale: SupportedLocale = "en") {
  const onRetry = vi.fn();
  let change!: (state: State) => void;
  function Page() {
    const [state, setState] = useState(first);
    change = setState;
    return <AdminRefreshNotice locale={locale} state={state} onRetry={onRetry} />;
  }
  const root = createRootRoute();
  const page = createRoute({ getParentRoute: () => root, path: "/admin", component: Page });
  const account = createRoute({
    getParentRoute: () => root,
    path: "/account",
    component: () => <h1>Account page</h1>,
  });
  const router = createRouter({
    routeTree: root.addChildren([page, account]),
    history: createMemoryHistory({ initialEntries: ["/admin"] }),
  });
  await act(() => router.load());
  const { container } = render(<RouterProvider router={router as never} />);
  await screen.findByRole("status");
  return {
    text: texts[locale],
    onRetry,
    router,
    card: container.querySelector<HTMLElement>("[lang]")!,
    show: (state: State) => act(() => change(state)),
  };
}

const actions = () => [...screen.queryAllByRole("button"), ...screen.queryAllByRole("link")];

/** A press at a chosen moment, in milliseconds. */
const pressAt = (button: HTMLElement, time: number) => {
  const press = createEvent.click(button);
  Object.defineProperty(press, "timeStamp", { value: time });
  fireEvent(button, press);
};

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe.each(SUPPORTED_LOCALES)("AdminRefreshNotice in %s", (locale) => {
  it("says that the check is going on, with nothing to press", async () => {
    const { text, card } = await open("checking", locale);
    expect(screen.getByRole("status")).toHaveTextContent(text.checking);
    expect(card).toHaveTextContent(text.checking);
    expect(card.textContent).toBe(text.checking);
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(screen.queryByRole("img")).not.toBeInTheDocument();
    expect(actions()).toHaveLength(0);
    expect(card).toHaveAttribute("dir", LOCALE_META[locale].dir);
    expect(card).toHaveAttribute("lang", LOCALE_META[locale].lang);
  });

  it("says that access could not be confirmed for now, with one retry", async () => {
    const { text, card, onRetry } = await open("unavailable", locale);
    expect(screen.getByRole("alert").textContent).toBe(text.unavailable);
    expect(screen.getByRole("status")).toBeEmptyDOMElement();
    expect(card.textContent).toBe(text.unavailable + text.retry);
    expect(actions()).toEqual([screen.getByRole("button", { name: text.retry })]);
    expect(onRetry).not.toHaveBeenCalled();
    fireEvent.click(actions()[0]!);
    expect(onRetry).toHaveBeenCalledExactlyOnceWith();
  });

  it("leads to the account's verification in the same language", async () => {
    const { text, card, onRetry, router } = await open("verification", locale);
    expect(screen.getByRole("status").textContent).toBe(text.verification);
    expect(card.textContent).toBe(text.verification + text.verify);
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    const link = screen.getByRole("link", { name: text.verify });
    expect(actions()).toEqual([link]);
    expect(link).toHaveAttribute("href", `/account?locale=${locale}#admin-verification`);
    fireEvent.click(link);
    expect(await screen.findByRole("heading", { name: "Account page" })).toBeVisible();
    expect(router.state.location).toMatchObject({
      pathname: "/account",
      search: { locale },
      hash: "admin-verification",
    });
    expect(onRetry).not.toHaveBeenCalled();
  });
});

describe("AdminRefreshNotice", () => {
  it("shows one state at a time while moving between them", async () => {
    const { text, card, show } = await open("checking");
    const region = screen.getByRole("status");
    const steps: [State, string][] = [
      ["unavailable", text.unavailable + text.retry],
      ["checking", text.checking],
      ["verification", text.verification + text.verify],
      ["unavailable", text.unavailable + text.retry],
      ["verification", text.verification + text.verify],
      ["checking", text.checking],
    ];
    for (const [state, content] of steps) {
      show(state);
      expect(card.textContent).toBe(content);
      expect(screen.getByRole("status")).toBe(region);
      expect(actions()).toHaveLength(state === "checking" ? 0 : 1);
    }
    // A change that nobody asked for here never moves the reader.
    expect(document.body).toHaveFocus();
  });

  it("asks once for a repeated press, and again after an answer", async () => {
    const { text, onRetry, show } = await open("unavailable");
    const button = () => screen.getByRole("button", { name: text.retry });
    pressAt(button(), 100);
    pressAt(button(), 110);
    pressAt(button(), 400);
    expect(onRetry).toHaveBeenCalledOnce();
    show("checking");
    expect(actions()).toHaveLength(0);
    show("unavailable");
    pressAt(button(), 600);
    expect(onRetry).toHaveBeenCalledTimes(2);
  });

  it("does not lock the retry when the page never answers", async () => {
    const { text, onRetry } = await open("unavailable");
    const button = screen.getByRole("button", { name: text.retry });
    pressAt(button, 100);
    pressAt(button, 1099);
    expect(onRetry).toHaveBeenCalledOnce();
    pressAt(button, 1100);
    expect(onRetry).toHaveBeenCalledTimes(2);
  });

  it("can be reached by keyboard, and keeps the place when the button goes", async () => {
    const { text, card, show } = await open("unavailable");
    const button = screen.getByRole("button", { name: text.retry });
    // A native button is what answers Enter and Space, and "button" never sends a form.
    expect(button.tagName).toBe("BUTTON");
    expect(button).toHaveAttribute("type", "button");
    expect(button).toBeEnabled();
    expect(card).toHaveAttribute("tabindex", "-1");
    button.focus();
    expect(button).toHaveFocus();
    fireEvent.click(button);
    show("checking");
    expect(card).toHaveFocus();
    show("verification");
    screen.getByRole("link", { name: text.verify }).focus();
    expect(screen.getByRole("link", { name: text.verify })).toHaveFocus();
  });

  it("leaves the focus alone when the reader has moved elsewhere", async () => {
    const { text, show } = await open("unavailable");
    const elsewhere = document.body.appendChild(document.createElement("input"));
    fireEvent.click(screen.getByRole("button", { name: text.retry }));
    elsewhere.focus();
    show("checking");
    expect(elsewhere).toHaveFocus();
    elsewhere.remove();
  });

  it("asks nothing of the network by itself", async () => {
    const request = vi.fn();
    vi.stubGlobal("fetch", request);
    const { onRetry, show } = await open("checking");
    show("unavailable");
    show("verification");
    expect(request).not.toHaveBeenCalled();
    expect(onRetry).not.toHaveBeenCalled();
  });
});
