import { StrictMode, useLayoutEffect } from "react";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AuthContinuity, AuthGeneration } from "@/lib/auth-context";
import { FacebookConnect } from "./FacebookConnect";

const mock = vi.hoisted(() => ({
  auth: vi.fn(),
  call: vi.fn(),
  assign: vi.fn(),
  outbound: vi.fn(() => {
    throw new Error("Unexpected transport");
  }),
}));

vi.mock("@/lib/auth-context", () => ({ useAuth: mock.auth }));
vi.mock("@/lib/facebook-connect.functions", () => ({ facebookConnect: mock.call }));
vi.mock("@tanstack/react-start", () => ({ useServerFn: (fn: unknown) => fn }));

const first = "viewer-one";
const second = "viewer-two";
const page = { name: "Example Support Page", id: "50123" };
const redirect = { status: "redirect", url: "https://example.invalid/continue" };
const choose = { status: "choose", page };
const connected = { status: "connected", page };
const button = () => screen.getByRole("button", { name: "Connect Facebook" });
const confirm = () => screen.getByRole("button", { name: "Confirm Page connection" });
const status = () => screen.getByRole("status");
const listCall = { data: { action: "list" } };
const startCall = { data: { action: "start", lang: "en" } };
const confirmCall = { data: { action: "confirm", id: page.id } };

type Change = "SIGNED_IN" | "SIGNED_OUT" | "TOKEN_REFRESHED";
let identity: string | null;
let generation: AuthGeneration;
let continuity: AuthContinuity;
const current = (captured: AuthGeneration) => captured === generation;

// Publish the reference change independently of React committing another view.
function publish(id: string | null, event: Change = id ? "SIGNED_IN" : "SIGNED_OUT") {
  const changed = id !== identity || !id;
  if (changed || event === "SIGNED_IN") {
    generation = Object.freeze({ value: generation.value + 1 });
  }
  if (changed) continuity = Object.freeze({ continuity: continuity.continuity + 1 });
  identity = id;
  const user = id ? { id } : null;
  mock.auth.mockReturnValue({
    user,
    session: user ? { user } : null,
    loading: false,
    authError: null,
    authGeneration: generation,
    authContinuity: continuity,
    isAuthGenerationCurrent: current,
  });
}

type Pending = { resolve: (value: unknown) => void; reject: (error: Error) => void };
const waiting: Pending[] = [];

// Same jsdom boundary as uncertain-card-session.test.tsx. Never change Location.
async function finish(value: unknown, redraw?: () => void) {
  const step = waiting.shift();
  if (!step) throw new Error("Expected a pending call");
  const realWindow = window;
  vi.stubGlobal(
    "window",
    new Proxy(realWindow, {
      get(target, property) {
        if (property === "location") return { assign: mock.assign };
        const member = Reflect.get(target, property, target);
        const method = typeof member === "function" && /^[a-z]/.test(String(property));
        return method ? member.bind(target) : member;
      },
    }),
  );
  try {
    await act(async () => {
      if (value instanceof Error) step.reject(value);
      else step.resolve(value);
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    if (redraw) {
      redraw();
      await act(async () => {
        await Promise.resolve();
      });
    }
  } finally {
    vi.stubGlobal("window", realWindow);
  }
}

const initialPath = location.pathname + location.search + location.hash;
const scroll = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "scrollIntoView");

function callback() {
  history.replaceState(null, "", "#facebook-choose");
}

beforeEach(() => {
  identity = null;
  generation = Object.freeze({ value: 0 });
  continuity = Object.freeze({ continuity: 0 });
  publish(first);
  waiting.length = 0;
  mock.assign.mockReset();
  mock.outbound.mockClear();
  mock.call.mockReset();
  mock.call.mockImplementation(
    () => new Promise<unknown>((resolve, reject) => waiting.push({ resolve, reject })),
  );
  vi.stubGlobal("fetch", mock.outbound);
  vi.stubGlobal("open", mock.outbound);
  vi.stubGlobal("XMLHttpRequest", mock.outbound);
  Object.defineProperty(HTMLElement.prototype, "scrollIntoView", {
    configurable: true,
    value: vi.fn(),
  });
  history.replaceState(null, "", location.pathname);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  if (scroll) Object.defineProperty(HTMLElement.prototype, "scrollIntoView", scroll);
  else Reflect.deleteProperty(HTMLElement.prototype, "scrollIntoView");
  history.replaceState(null, "", initialPath);
  expect(mock.outbound).not.toHaveBeenCalled();
});

function idle() {
  expect(button()).toBeEnabled();
  expect(status()).toBeEmptyDOMElement();
  expect(screen.queryByRole("radio")).toBeNull();
  expect(document.body).not.toHaveTextContent(page.name);
  expect(document.body).not.toHaveTextContent(page.id);
}

function start() {
  const view = render(<FacebookConnect english />);
  fireEvent.click(button());
  expect(mock.call.mock.calls).toEqual([[startCall]]);
  expect(button()).toBeDisabled();
  return view;
}

async function selectPage() {
  expect(mock.call.mock.calls).toEqual([[listCall]]);
  await finish(choose);
  expect(confirm()).toBeDisabled();
  fireEvent.click(screen.getByRole("radio"));
  expect(screen.getByRole("radio")).toBeChecked();
  expect(confirm()).toBeEnabled();
}

describe("Facebook connection ownership", () => {
  it("navigates exactly once for a current start", async () => {
    start();
    await finish(redirect);
    expect(mock.assign.mock.calls).toEqual([[redirect.url]]);
    expect(mock.call.mock.calls).toEqual([[startCall]]);
  });

  it.each(["switch", "sign out", "unmount", "switch back", "before render"])(
    "ignores a late redirect after %s",
    async (change) => {
      const view = start();
      if (change === "unmount") {
        view.unmount();
      } else {
        publish(change === "sign out" ? null : second);
        if (change !== "before render") view.rerender(<FacebookConnect english />);
        if (change === "switch back") {
          publish(first);
          view.rerender(<FacebookConnect english />);
        }
      }
      await finish(redirect);
      expect(mock.assign).not.toHaveBeenCalled();
      expect(mock.call.mock.calls).toEqual([[startCall]]);
      if (change === "sign out" || change === "unmount") {
        expect(view.container).toBeEmptyDOMElement();
      }
      if (change === "switch" || change === "switch back") idle();
    },
  );

  it("does not render or request a list for an absent identity", () => {
    publish(null);
    callback();
    const view = render(<FacebookConnect english />);
    expect(view.container).toBeEmptyDOMElement();
    expect(mock.call).not.toHaveBeenCalled();
  });

  it("never commits the previous selection for the next viewer", async () => {
    const observations: string[] = [];
    function Probe() {
      useLayoutEffect(() => {
        if (identity === second) observations.push(document.body.textContent ?? "");
      });
      return <FacebookConnect english />;
    }
    callback();
    const view = render(<Probe />);
    await selectPage();
    expect(document.body).toHaveTextContent(page.name);
    expect(document.body).toHaveTextContent(page.id);
    publish(second);
    view.rerender(<Probe />);
    expect(observations.length).toBeGreaterThan(0);
    for (const text of observations) {
      expect(text).not.toContain(page.name);
      expect(text).not.toContain(page.id);
    }
    idle();
    expect(mock.call.mock.calls).toEqual([[listCall]]);
  });

  it("clears a selected page on sign out even if the first viewer returns", async () => {
    callback();
    const view = render(<FacebookConnect english />);
    await selectPage();
    publish(null);
    view.rerender(<FacebookConnect english />);
    expect(view.container).toBeEmptyDOMElement();
    publish(first);
    view.rerender(<FacebookConnect english />);
    idle();
    expect(mock.call.mock.calls).toEqual([[listCall]]);
  });

  it("breaks selection continuity across two changes batched into one render", async () => {
    callback();
    const view = render(<FacebookConnect english />);
    await selectPage();
    publish(second);
    publish(first);
    view.rerender(<FacebookConnect english />);
    idle();
    expect(mock.call.mock.calls).toEqual([[listCall]]);
  });

  function mountDuringChange(change: () => void) {
    // The child's layout has committed. Its passive return effect has not run yet.
    function Probe() {
      useLayoutEffect(() => {
        change();
      }, []);
      return <FacebookConnect english />;
    }
    callback();
    const initial = generation;
    const view = render(<Probe />);
    expect(generation).not.toBe(initial);
    expect(mock.call).not.toHaveBeenCalled();
    return { redraw: () => view.rerender(<Probe />), unmount: view.unmount };
  }

  it("starts one return list after a same-viewer sign-in between commit and effect", async () => {
    const view = mountDuringChange(() => publish(first, "SIGNED_IN"));
    view.redraw();
    expect(mock.call.mock.calls).toEqual([[listCall]]);
    expect(button()).toBeDisabled();
    publish(first, "SIGNED_IN");
    view.redraw();
    await selectPage();
    publish(first, "SIGNED_IN");
    view.redraw();
    expect(screen.getByRole("radio")).toBeChecked();
    expect(mock.call.mock.calls).toEqual([[listCall]]);
    expect(mock.assign).not.toHaveBeenCalled();
  });

  it("never hands a waiting return list to a switched or re-entered account", () => {
    for (const change of [
      () => publish(second),
      () => {
        publish(null);
        publish(first);
      },
    ]) {
      publish(first);
      const view = mountDuringChange(change);
      expect(location.hash).toBe("#facebook-choose");
      view.redraw();
      idle();
      publish(identity, "SIGNED_IN");
      view.redraw();
      idle();
      expect(mock.call).not.toHaveBeenCalled();
      expect(mock.assign).not.toHaveBeenCalled();
      view.unmount();
    }
  });

  it("finishes one StrictMode list and keeps the selection after TOKEN_REFRESHED", async () => {
    callback();
    const panel = () => (
      <StrictMode>
        <FacebookConnect english />
      </StrictMode>
    );
    const view = render(panel());
    await selectPage();
    publish(first, "TOKEN_REFRESHED");
    view.rerender(panel());
    expect(screen.getByRole("radio")).toBeChecked();
    expect(confirm()).toBeEnabled();
    expect(mock.call.mock.calls).toEqual([[listCall]]);
    fireEvent.click(confirm());
    await finish(connected);
    expect(mock.call.mock.calls).toEqual([[listCall], [confirmCall]]);
    expect(status()).toHaveTextContent("Connected.");
    expect(document.body).toHaveTextContent(page.name);
    expect(mock.assign).not.toHaveBeenCalled();
  });

  it.each(["before", "after"])(
    "resumes start %s render for the same uninterrupted account",
    async (timing) => {
      const view = start();
      publish(first, "SIGNED_IN");
      const redraw = () => view.rerender(<FacebookConnect english />);
      if (timing === "after") {
        redraw();
        expect(button()).toBeDisabled();
      }
      await finish(
        redirect,
        timing === "before"
          ? () => {
              expect(mock.assign).not.toHaveBeenCalled();
              redraw();
            }
          : undefined,
      );
      expect(mock.assign.mock.calls).toEqual([[redirect.url]]);
      expect(mock.call.mock.calls).toEqual([[startCall]]);
    },
  );

  it.each([
    ["list", "before"],
    ["list", "after"],
    ["confirm", "before"],
    ["confirm", "after"],
    ["error", "before"],
    ["error", "after"],
  ])("preserves a %s result %s the same viewer redraws", async (action, timing) => {
    callback();
    const view = render(<FacebookConnect english />);
    if (action !== "list") {
      await selectPage();
      fireEvent.click(confirm());
    }
    const calls = action === "list" ? [[listCall]] : [[listCall], [confirmCall]];
    expect(mock.call.mock.calls).toEqual(calls);
    publish(first, "SIGNED_IN");
    if (timing === "after") {
      view.rerender(<FacebookConnect english />);
      expect(button()).toBeDisabled();
    }
    await finish(
      action === "list" ? choose : action === "confirm" ? connected : new Error("Offline"),
    );
    if (timing === "before") {
      expect(status()).toHaveTextContent("Checking Facebook access");
      view.rerender(<FacebookConnect english />);
      await act(async () => {
        await Promise.resolve();
      });
    }
    if (action === "list") {
      expect(screen.getByRole("radio")).not.toBeChecked();
      expect(confirm()).toBeDisabled();
    } else if (action === "confirm") {
      expect(status()).toHaveTextContent("Connected.");
    } else {
      expect(status()).toHaveTextContent("Could not verify");
      expect(button()).toBeEnabled();
    }
    expect(mock.call.mock.calls).toEqual(calls);
    expect(mock.assign).not.toHaveBeenCalled();
  });

  it("drops a deferred reply when sign-out and return interrupt the same account", async () => {
    callback();
    const view = render(<FacebookConnect english />);
    await selectPage();
    fireEvent.click(confirm());
    publish(first, "SIGNED_IN");
    await finish(connected);
    publish(null);
    publish(first);
    view.rerender(<FacebookConnect english />);
    await act(async () => {
      await Promise.resolve();
    });
    idle();
    expect(mock.call.mock.calls).toEqual([[listCall], [confirmCall]]);
  });

  it.each(["list", "confirm"])("ignores the previous viewer's %s result", async (action) => {
    callback();
    const view = render(<FacebookConnect english />);
    if (action === "confirm") {
      await selectPage();
      fireEvent.click(confirm());
    }
    const calls = action === "list" ? [[listCall]] : [[listCall], [confirmCall]];
    expect(mock.call.mock.calls).toEqual(calls);
    // Keep the callback fragment present while the new viewer mounts.
    callback();
    publish(second);
    view.rerender(<FacebookConnect english />);
    idle();
    expect(mock.call.mock.calls).toEqual(calls);
    await finish(action === "list" ? choose : connected);
    idle();
    expect(mock.call.mock.calls).toEqual(calls);
    expect(mock.assign).not.toHaveBeenCalled();
  });

  it.each(["server error", "rejected call"])("ignores a stale confirmation %s", async (failure) => {
    callback();
    const view = render(<FacebookConnect english />);
    await selectPage();
    fireEvent.click(confirm());
    expect(mock.call.mock.calls).toEqual([[listCall], [confirmCall]]);
    publish(second);
    view.rerender(<FacebookConnect english />);
    await finish(failure === "server error" ? { status: "error" } : new Error("Offline"));
    idle();
    expect(mock.call.mock.calls).toEqual([[listCall], [confirmCall]]);
    expect(mock.assign).not.toHaveBeenCalled();
  });
});
