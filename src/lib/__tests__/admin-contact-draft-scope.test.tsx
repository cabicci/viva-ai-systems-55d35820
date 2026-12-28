import type { ComponentType } from "react";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { onlineManager, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * What an administrator types, filters by or is told on the contact requests screen belongs to that
 * administrator alone. The real page, session gate and account provider, over made-up accounts.
 */
type Session = { access_token: string; user: { id: string; email: string } } | null;
const mocks = vi.hoisted(() => ({
  page: null as ComponentType | null,
  session: null as Session,
  announce: (_event: string, _session: Session) => {},
  load: vi.fn(),
  withdraw: vi.fn(),
  close: vi.fn(),
}));

vi.mock("@tanstack/react-start", () => ({ useServerFn: (fn: unknown) => fn }));
vi.mock("@tanstack/react-router", () => ({
  createFileRoute: () => (options: { component: ComponentType }) => {
    mocks.page = options.component;
    return options;
  },
  Link: () => null,
  redirect: vi.fn(),
  useNavigate: () => vi.fn(),
}));
vi.mock("@/lib/admin-route-guard", () => ({ requireAdminBeforeLoad: vi.fn() }));
vi.mock("@/lib/account-welcome.functions", () => ({ requestAccountWelcome: vi.fn() }));
vi.mock("@/lib/auth-access-token-cookie", () => ({ syncAccessTokenCookie: vi.fn() }));
vi.mock("@/lib/communications/communications.functions", () => ({
  getCommunicationsReadiness: () => new Promise(() => {}),
}));
vi.mock("@/components/communications/PhoneAdministration", () => ({
  PhoneAdministration: () => null,
}));
vi.mock("@/lib/contact-automation-admin.functions", () => ({
  getContactAutomationAdministration: mocks.load,
  withdrawContactProcessing: mocks.withdraw,
  closeContactIntakeManually: mocks.close,
}));
vi.mock("@/lib/locale/locale-context", () => ({
  useLocale: () => ({ locale: "en", dir: "ltr" }),
}));
vi.mock("@/integrations/supabase/client", () => {
  const channel = { on: () => channel, subscribe: () => channel };
  const noRow = { select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: null }) }) }) };
  return {
    supabase: {
      auth: {
        onAuthStateChange: (listener: typeof mocks.announce) => {
          mocks.announce = listener;
          return { data: { subscription: { unsubscribe: () => {} } } };
        },
        getSession: async () => ({ data: { session: mocks.session }, error: null }),
      },
      rpc: async () => ({ data: null, error: null }),
      from: () => noRow,
      channel: () => channel,
      removeChannel: async () => {},
    },
  };
});
import { AuthProvider } from "@/lib/auth-context";
import "@/routes/admin.communications";

const requestId = "11111111-1111-4111-8111-111111111111";
const closed = /^Closed for manual handling/;
const referenceNeeded = /^Enter a support\/review reference/;

/** Rows as the server would give them to whoever is signed in when it is asked. */
const rowsFor = (account: string) => ({
  ownerConfigured: true,
  total: 1,
  counts: {
    awaitingOwner: 0,
    ownerReconciliation: 0,
    retryWindowExpired: 0,
    intakeReconciliation: 1,
    messageWindowExpired: 0,
  },
  recent: [
    {
      id: requestId,
      recipientMasked: `row-for-${account}`,
      locale: "en",
      stream: "sales",
      createdAt: "2026-01-01T00:00:00Z",
      dueAt: null,
      ackState: "intake_reserved",
      followupState: "awaiting_preparation",
      inFlight: false,
      withdrawnAt: null,
      closedAt: null,
      resolutionReference: null,
    },
  ],
});
const later = () => {
  let resolve!: () => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<void>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
};
const signedIn = (id: string, turn = 0) => ({
  access_token: `made.up.${turn}`,
  user: { id, email: `${id}@example.test` },
});

const settle = async () => {
  for (let turn = 0; turn < 4; turn++)
    await act(async () => void (await vi.advanceTimersByTimeAsync(50)));
};
/** Announces one or more changes together, as a neighbouring tab does. */
const announce = (...changes: [string, Session][]) =>
  act(() => {
    for (const [event, session] of changes) {
      mocks.session = session;
      mocks.announce(event, session);
    }
  });
const switchTo = (id: string) => announce(["SIGNED_IN", signedIn(id)]);

const clients: QueryClient[] = [];
async function open() {
  mocks.session = signedIn("first");
  const client = new QueryClient();
  clients.push(client);
  const Page = mocks.page!;
  render(
    <QueryClientProvider client={client}>
      <AuthProvider>
        <Page />
      </AuthProvider>
    </QueryClientProvider>,
  );
  await settle();
  expect(asked()).toEqual([["first", {}]]);
  expect(row("first")).toBeVisible();
}
const search = () => screen.getByLabelText<HTMLInputElement>("Contact request reference");
const reference = () => screen.getByLabelText<HTMLInputElement>("Review reference");
const box = () => within(search().closest("section")!);
const press = (name: RegExp | string) => fireEvent.click(box().getByRole("button", { name }));
const row = (account: string) => screen.getByText(new RegExp(`row-for-${account}$`));
const type = (field: HTMLInputElement, value: string) =>
  fireEvent.change(field, { target: { value } });
/** Who was signed in at each read, and what was asked for. */
const reads: [string, unknown][] = [];
const asked = () => [...reads];

/** Keeps every text that was on the page, even for a moment. */
function watch() {
  const seen: string[] = [document.body.textContent!];
  const observer = new MutationObserver(() => seen.push(document.body.textContent!));
  observer.observe(document.body, { childList: true, subtree: true, characterData: true });
  return { seen, stop: () => observer.disconnect() };
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.resetAllMocks();
  reads.length = 0;
  mocks.load.mockImplementation(async ({ data }: { data: unknown }) => {
    const account = mocks.session?.user.id ?? "nobody";
    reads.push([account, data]);
    return rowsFor(account);
  });
  mocks.close.mockResolvedValue(undefined);
  mocks.withdraw.mockResolvedValue(undefined);
});
afterEach(() => {
  cleanup();
  clients.splice(0).forEach((client) => client.clear());
  vi.useRealTimers();
});

describe("the same administrator", () => {
  it("keeps what was typed, and the search, through a refresh and a renewed session", async () => {
    await open();
    type(search(), requestId);
    press("Search");
    await settle();
    type(reference(), "DRAFT-1");
    const expectKept = () => {
      expect(search()).toHaveValue(requestId);
      expect(reference()).toHaveValue("DRAFT-1");
      expect(row("first")).toBeVisible();
    };
    press("Refresh");
    await settle();
    expectKept();
    announce(["TOKEN_REFRESHED", signedIn("first", 1)]);
    await settle();
    expectKept();
    announce(["SIGNED_IN", signedIn("first", 2)]);
    await settle();
    expectKept();
    expect(asked()).toEqual([
      ["first", {}],
      ["first", { requestId }],
      ["first", { requestId }],
    ]);
  });

  it("closes a request with its reference, reads again and says so", async () => {
    await open();
    type(reference(), "DRAFT-1");
    press(/^Close for manual/);
    await settle();
    expect(mocks.close).toHaveBeenCalledExactlyOnceWith({
      data: { requestId, reference: "DRAFT-1" },
    });
    expect(screen.getByText(closed)).toBeVisible();
    expect(asked()).toHaveLength(2);
  });
});

describe("another administrator in the same tab", () => {
  it("starts with empty fields, all requests and no earlier message", async () => {
    await open();
    type(search(), requestId);
    press("Search");
    await settle();
    type(reference(), "DRAFT-1");
    press(/^Close for manual/);
    await settle();
    expect(screen.getByText(closed)).toBeVisible();

    switchTo("second");
    expect(search()).toHaveValue("");
    expect(screen.queryByText(closed)).not.toBeInTheDocument();
    expect(screen.queryByText(/row-for/)).not.toBeInTheDocument();
    await settle();
    expect(row("second")).toBeVisible();
    expect(search()).toHaveValue("");
    expect(reference()).toHaveValue("");
    expect(asked().at(-1)).toEqual(["second", {}]);

    // Nothing waits for the first one either.
    switchTo("first");
    await settle();
    expect(search()).toHaveValue("");
    expect(reference()).toHaveValue("");
    expect(screen.queryByText(closed)).not.toBeInTheDocument();
  });

  it("never sends the first one's reference", async () => {
    await open();
    type(reference(), "DRAFT-1");
    switchTo("second");
    await settle();
    press(/^Close for manual/);
    await settle();
    expect(mocks.close).not.toHaveBeenCalled();
    expect(screen.getByText(referenceNeeded)).toBeVisible();
    type(reference(), "OWN-2");
    press(/^Close for manual/);
    await settle();
    expect(mocks.close).toHaveBeenCalledExactlyOnceWith({
      data: { requestId, reference: "OWN-2" },
    });
  });

  it("does not see rows that the first one was still waiting for", async () => {
    await open();
    const read = later();
    mocks.load.mockImplementationOnce(() => read.promise.then(() => rowsFor("first")));
    press("Refresh");
    await settle();
    switchTo("second");
    const { seen, stop } = watch();
    await settle();
    read.resolve();
    await settle();
    stop();
    expect(row("second")).toBeVisible();
    expect(seen.join()).not.toContain("row-for-first");
  });

  it.each([
    ["a closure that succeeds", "close", "resolve", "Closed for manual handling"],
    ["a closure that fails", "close", "reject", "Closure failed"],
    ["a withdrawal that succeeds", "withdraw", "resolve", "Consent withdrawal recorded"],
  ] as const)("is not touched by %s after the switch", async (_, action, end, message) => {
    await open();
    const answer = later();
    mocks[action].mockReturnValue(answer.promise);
    type(reference(), "DRAFT-1");
    press(action === "close" ? /^Close for manual/ : /^Record consent/);
    await settle();
    expect(mocks[action]).toHaveBeenCalledOnce();
    switchTo("second");
    await settle();
    expect(box().getByRole("button", { name: /^Close for manual/ })).toBeEnabled();
    expect(box().getByRole("button", { name: /^Record consent/ })).toBeEnabled();
    const before = asked();
    expect(before).toEqual([
      ["first", {}],
      ["second", {}],
    ]);
    const second = watch();
    if (end === "resolve") answer.resolve();
    else answer.reject(new Error("unavailable"));
    await settle();
    second.stop();
    // The screen that is gone neither speaks nor reads with the next one's session.
    expect(second.seen.join()).not.toContain(message);
    expect(asked()).toEqual(before);

    const first = later();
    mocks.load.mockImplementation(async ({ data }: { data: unknown }) => {
      reads.push([mocks.session!.user.id, data]);
      await first.promise;
      return rowsFor("first");
    });
    switchTo("first");
    const back = watch();
    await settle();
    first.resolve();
    await settle();
    back.stop();
    expect(row("first")).toBeVisible();
    expect(back.seen.join()).not.toContain("row-for-second");
    expect(asked().at(-1)).toEqual(["first", {}]);
  });
});

describe("a session that was interrupted", () => {
  it("clears everything on sign-out, and for whoever comes next", async () => {
    await open();
    type(search(), "typed");
    type(reference(), "DRAFT-1");
    announce(["SIGNED_OUT", null]);
    await settle();
    expect(screen.queryByLabelText("Contact request reference")).not.toBeInTheDocument();
    expect(screen.queryByText(/row-for/)).not.toBeInTheDocument();
    switchTo("second");
    await settle();
    expect(search()).toHaveValue("");
    expect(reference()).toHaveValue("");
  });

  it("clears it for the same account too, even when the gap was never drawn", async () => {
    await open();
    type(search(), "typed");
    type(reference(), "DRAFT-1");
    announce(["SIGNED_OUT", null], ["SIGNED_IN", signedIn("first", 1)]);
    expect(search()).toHaveValue("");
    await settle();
    expect(row("first")).toBeVisible();
    expect(reference()).toHaveValue("");
  });
});

describe("a session that changes before the screen is drawn again", () => {
  const nextTask = globalThis.setImmediate;
  /** The account provider knows at once; drawing waits for the browser's next task, as on the site. */
  const announceUndrawn = (session: Session) => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", false);
    mocks.session = session;
    mocks.announce("SIGNED_IN", session);
  };
  /** Lets answers through while nothing is drawn. */
  const answersOnly = async () => {
    for (let turn = 0; turn < 20; turn++) await Promise.resolve();
  };
  const draw = async () => {
    await new Promise((resolve) => nextTask(resolve));
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    await settle();
  };
  const actions = {
    close: { button: /^Close for manual/, message: "Closed for manual handling" },
    withdraw: { button: /^Record consent/, message: "Consent withdrawal recorded" },
  };
  const failures = { close: "Closure failed", withdraw: "Withdrawal could not be recorded" };
  const names = ["close", "withdraw"] as const;
  async function start(name: (typeof names)[number]) {
    await open();
    type(reference(), "DRAFT-1");
    const answer = later();
    mocks[name].mockReturnValue(answer.promise);
    press(actions[name].button);
    await settle();
    expect(mocks[name]).toHaveBeenCalledOnce();
    expect(box().getByRole("button", { name: actions[name].button })).toBeDisabled();
    return answer;
  }
  afterEach(() => vi.unstubAllGlobals());

  it.each(names.flatMap((name) => [[name, "succeeds"] as const, [name, "fails"] as const]))(
    "does not read or speak for the first when its %s %s in between",
    async (name, end) => {
      const answer = await start(name);
      const { seen, stop } = watch();
      announceUndrawn(signedIn("second"));
      if (end === "succeeds") answer.resolve();
      else answer.reject(new Error("unavailable"));
      await answersOnly();
      // Still the first one's screen, with the second one's session.
      expect(row("first")).toBeVisible();
      expect(asked()).toEqual([["first", {}]]);
      await draw();
      stop();
      expect(row("second")).toBeVisible();
      expect(box().getByRole("button", { name: actions[name].button })).toBeEnabled();
      expect(asked()).toEqual([
        ["first", {}],
        ["second", {}],
      ]);
      expect(seen.join()).not.toContain(
        end === "succeeds" ? actions[name].message : failures[name],
      );

      const back = watch();
      switchTo("first");
      const atOnce = document.body.textContent;
      back.seen.length = 0;
      await settle();
      back.stop();
      expect([atOnce, ...back.seen].join()).not.toContain("row-for-second");
      expect(row("first")).toBeVisible();
      expect(asked().at(-1)).toEqual(["first", {}]);
    },
  );

  it.each(names)(
    "does not speak for the first when it changes during the read after a %s",
    async (name) => {
      const answer = await start(name);
      const read = later();
      mocks.load.mockImplementationOnce(({ data }: { data: unknown }) => {
        reads.push([mocks.session!.user.id, data]);
        return read.promise.then(() => rowsFor("first"));
      });
      answer.resolve();
      await settle();
      expect(asked()).toHaveLength(2);
      const { seen, stop } = watch();
      announceUndrawn(signedIn("second"));
      read.resolve();
      await answersOnly();
      await draw();
      stop();
      expect(row("second")).toBeVisible();
      expect(seen.join()).not.toContain(actions[name].message);
      expect(asked()).toEqual([
        ["first", {}],
        ["first", {}],
        ["second", {}],
      ]);
    },
  );

  it.each(names.flatMap((name) => [[name, "succeeds"] as const, [name, "fails"] as const]))(
    "finishes for the same account, signed in again in between, when its %s %s",
    async (name, end) => {
      const answer = await start(name);
      announceUndrawn(signedIn("first", 1));
      if (end === "succeeds") answer.resolve();
      else answer.reject(new Error("unavailable"));
      await answersOnly();
      await draw();
      expect(
        screen.getByText(new RegExp(end === "succeeds" ? actions[name].message : failures[name])),
      ).toBeVisible();
      expect(box().getByRole("button", { name: actions[name].button })).toBeEnabled();
      expect(reference()).toHaveValue("DRAFT-1");
      expect(asked()).toEqual(
        end === "succeeds"
          ? [
              ["first", {}],
              ["first", {}],
            ]
          : [["first", {}]],
      );
    },
  );

  it("finishes for the same account, signed in again and drawn while the answer is on its way", async () => {
    const answer = await start("close");
    announce(["SIGNED_IN", signedIn("first", 1)]);
    await settle();
    expect(box().getByRole("button", { name: actions.close.button })).toBeDisabled();
    answer.resolve();
    await settle();
    expect(screen.getByText(closed)).toBeVisible();
    expect(box().getByRole("button", { name: actions.close.button })).toBeEnabled();
    expect(asked()).toHaveLength(2);
  });

  it.each(names)("starts no %s for the first with the second one's session", async (name) => {
    await open();
    type(reference(), "DRAFT-1");
    announceUndrawn(signedIn("second"));
    expect(row("first")).toBeVisible();
    press(actions[name].button);
    await answersOnly();
    expect(mocks[name]).not.toHaveBeenCalled();
    await draw();
    expect(mocks[name]).not.toHaveBeenCalled();
    expect(row("second")).toBeVisible();
    expect(box().getByRole("button", { name: actions[name].button })).toBeEnabled();
    expect(reference()).toHaveValue("");
    expect(asked()).toEqual([
      ["first", {}],
      ["second", {}],
    ]);
  });

  it.each(names)(
    "starts one %s for the same account, pressed just as it signs in again",
    async (name) => {
      await open();
      type(reference(), "DRAFT-1");
      announceUndrawn(signedIn("first", 1));
      press(actions[name].button);
      press(actions[name].button);
      await answersOnly();
      await draw();
      expect(mocks[name]).toHaveBeenCalledExactlyOnceWith({
        data: name === "close" ? { requestId, reference: "DRAFT-1" } : { requestId },
      });
      expect(screen.getByText(new RegExp(actions[name].message))).toBeVisible();
      expect(box().getByRole("button", { name: actions[name].button })).toBeEnabled();
      expect(asked()).toHaveLength(2);
    },
  );

  // The change may fall on any of the small steps between the answer and the read.
  const steps = [0, 1, 2, 3, 4, 5, 6];
  const after = (count: number, run: () => void): void =>
    count === 0 ? run() : queueMicrotask(() => after(count - 1, run));

  it.each(names.flatMap((name) => steps.map((step) => [name, step] as const)))(
    "never reads with the second one's session after a %s, %i steps after its answer",
    async (name, step) => {
      const answer = await start(name);
      answer.resolve();
      after(step, () => announceUndrawn(signedIn("second")));
      await answersOnly();
      expect(row("first")).toBeVisible();
      expect(asked().filter(([account]) => account === "second")).toEqual([]);
      await draw();
      expect(row("second")).toBeVisible();
      expect(asked().filter(([account]) => account === "second")).toHaveLength(1);
      expect(document.body).not.toHaveTextContent(actions[name].message);
    },
  );

  it.each(names.flatMap((name) => steps.map((step) => [name, step] as const)))(
    "finishes a %s for the same account, signed in again %i steps after its answer",
    async (name, step) => {
      const answer = await start(name);
      answer.resolve();
      after(step, () => announceUndrawn(signedIn("first", 1)));
      await answersOnly();
      await draw();
      expect(screen.getByText(new RegExp(actions[name].message))).toBeVisible();
      expect(box().getByRole("button", { name: actions[name].button })).toBeEnabled();
      expect(asked()).toHaveLength(2);
    },
  );

  const online = (value: boolean) => act(() => onlineManager.setOnline(value));
  /** Every way a read may begin again on this screen without a new key. */
  const readStarts = {
    "press on refresh": { before: () => {}, begin: () => press("Refresh") },
    "restored connection": {
      before: () => online(false),
      begin: () => onlineManager.setOnline(true),
    },
    "refresh that waited for the connection": {
      before: () => {
        online(false);
        press("Refresh");
      },
      begin: () => onlineManager.setOnline(true),
    },
  };
  const readNames = Object.keys(readStarts) as (keyof typeof readStarts)[];
  afterEach(() => onlineManager.setOnline(true));

  it.each(readNames)("starts no read for the first on a %s", async (name) => {
    await open();
    readStarts[name].before();
    await settle();
    const { seen, stop } = watch();
    announceUndrawn(signedIn("second"));
    readStarts[name].begin();
    await answersOnly();
    expect(row("first")).toBeVisible();
    expect(asked()).toEqual([["first", {}]]);
    await draw();
    stop();
    expect(row("second")).toBeVisible();
    expect(box().getByRole("button", { name: "Refresh" })).toBeEnabled();
    expect(asked()).toEqual([
      ["first", {}],
      ["second", {}],
    ]);
    expect(seen.join()).not.toContain("could not be loaded");

    const back = watch();
    switchTo("first");
    const atOnce = document.body.textContent;
    back.seen.length = 0;
    await settle();
    back.stop();
    expect([atOnce, ...back.seen].join()).not.toMatch(/row-for-second|could not be loaded/);
    expect(row("first")).toBeVisible();
    expect(asked()).toHaveLength(3);
    expect(asked().at(-1)).toEqual(["first", {}]);
  });

  it.each(readNames)("reads once for the same account, signed in again, on a %s", async (name) => {
    await open();
    readStarts[name].before();
    await settle();
    type(reference(), "DRAFT-1");
    announceUndrawn(signedIn("first", 1));
    readStarts[name].begin();
    await answersOnly();
    await draw();
    expect(asked()).toEqual([
      ["first", {}],
      ["first", {}],
    ]);
    expect(row("first")).toBeVisible();
    expect(reference()).toHaveValue("DRAFT-1");
    expect(box().getByRole("button", { name: "Refresh" })).toBeEnabled();
    press("Refresh");
    await settle();
    expect(asked()).toHaveLength(3);
  });

  it.each(readNames)("starts no read on a %s when the first signs out", async (name) => {
    await open();
    readStarts[name].before();
    await settle();
    announceUndrawn(null);
    readStarts[name].begin();
    await answersOnly();
    await draw();
    expect(asked()).toEqual([["first", {}]]);
    switchTo("first");
    await settle();
    expect(row("first")).toBeVisible();
    expect(asked()).toHaveLength(2);
  });

  it("drops the first one's waiting refresh once the second one is on screen", async () => {
    await open();
    online(false);
    press("Refresh");
    await settle();
    switchTo("second");
    await settle();
    expect(asked()).toEqual([["first", {}]]);
    online(true);
    await settle();
    expect(row("second")).toBeVisible();
    expect(asked()).toEqual([
      ["first", {}],
      ["second", {}],
    ]);
    switchTo("first");
    await settle();
    expect(row("first")).toBeVisible();
    expect(box().getByRole("button", { name: "Refresh" })).toBeEnabled();
    expect(asked().at(-1)).toEqual(["first", {}]);
  });

  it.each(["in one step", "a moment later"])(
    "reads afresh when the first comes back before anything is drawn, then drawn %s",
    async (drawing) => {
      await open();
      mocks.load.mockImplementationOnce(async ({ data }: { data: unknown }) => {
        reads.push([mocks.session!.user.id, data]);
        return { ...rowsFor("first"), ownerConfigured: false };
      });
      announceUndrawn(signedIn("second"));
      press("Refresh");
      await answersOnly();
      if (drawing === "in one step") {
        vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
        announce(["SIGNED_IN", signedIn("first", 1)]);
        await settle();
      } else {
        announceUndrawn(signedIn("first", 1));
        await answersOnly();
        await draw();
      }
      expect(row("first")).toBeVisible();
      expect(screen.getByText(/^Owner address is not configured/)).toBeVisible();
      expect(box().getByRole("button", { name: "Refresh" })).toBeEnabled();
      expect(asked()).toEqual([
        ["first", {}],
        ["first", {}],
      ]);
    },
  );
});
