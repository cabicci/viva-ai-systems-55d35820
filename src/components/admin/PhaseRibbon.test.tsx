import { act, cleanup, render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/** The real ribbon and role hook, over made-up accounts and counts. */
const mocks = vi.hoisted(() => ({
  account: null as string | null,
  role: vi.fn(),
  stats: vi.fn(),
}));

vi.mock("@tanstack/react-start", () => ({ useServerFn: (fn: unknown) => fn }));
vi.mock("@tanstack/react-router", () => ({
  Link: ({ to, children }: { to: string; children: ReactNode }) => <a href={to}>{children}</a>,
}));
vi.mock("@/lib/roadmap.functions", () => ({ getRoadmapPhaseStats: mocks.stats }));
vi.mock("@/lib/auth-context", () => ({
  useAuth: () => ({ user: mocks.account ? { id: mocks.account } : null, loading: false }),
}));
vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    rpc: async (name: string, args?: { _user_id: string }) => {
      if (name === "has_role") return mocks.role(args?._user_id);
      if (name === "get_my_billing_access_tier") return { data: "free", error: null };
      return { data: null, error: { message: "not part of this test" } };
    },
  },
}));
import { PhaseRibbon } from "./PhaseRibbon";

const KEY = "roadmap-phase-stats";
const DONE: Record<string, number> = { first: 11, second: 22 };
const counts = (account: string) => `${DONE[account]}/99`;
const answer = (done: number) => ({
  currentPhase: "A",
  stats: { A: { phase: "A", total: 99, done, in_progress: 0, todo: 0, deferred: 0 } },
});

const later = () => {
  let release!: () => void;
  const promise = new Promise<void>((resolve) => (release = resolve));
  return { promise, release };
};

/** Lets ready answers arrive; far too short for any refresh. */
const settle = async () => {
  for (let turn = 0; turn < 3; turn++)
    await act(async () => void (await vi.advanceTimersByTimeAsync(20)));
};

const clients: QueryClient[] = [];
function mount() {
  const client = new QueryClient();
  clients.push(client);
  const tree = (shown = true) => (
    <QueryClientProvider client={client}>{shown && <PhaseRibbon />}</QueryClientProvider>
  );
  const { container, rerender } = render(tree());
  return {
    client,
    container,
    change: (account: string | null) => {
      mocks.account = account;
      rerender(tree());
    },
    leave: () => rerender(tree(false)),
    comeBack: () => rerender(tree()),
  };
}
/** Who was signed in at each request for the counts. */
let asked: (string | null)[] = [];

beforeEach(() => {
  vi.useFakeTimers();
  vi.resetAllMocks();
  mocks.account = "first";
  mocks.role.mockResolvedValue({ data: true, error: null });
  asked = [];
  mocks.stats.mockImplementation(async () => {
    asked.push(mocks.account);
    return answer(DONE[mocks.account!]!);
  });
});
afterEach(() => {
  cleanup();
  clients.splice(0).forEach((client) => client.clear());
  vi.useRealTimers();
});

describe("PhaseRibbon", () => {
  it("shows the counts to an administrator, from one request", async () => {
    const { container } = mount();
    expect(container).toBeEmptyDOMElement();
    await settle();
    expect(screen.getByRole("link")).toHaveAttribute("href", "/roadmap");
    expect(screen.getByRole("link")).toHaveTextContent(counts("first"));
    expect(asked).toEqual(["first"]);
  });

  it("does not show one administrator's counts to the next, even for a moment", async () => {
    const { change, container } = mount();
    await settle();
    const next = later();
    mocks.stats.mockImplementation(async () => {
      asked.push(mocks.account);
      await next.promise;
      return answer(DONE.second!);
    });
    change("second");
    expect(container).toBeEmptyDOMElement();
    await settle();
    expect(container).toBeEmptyDOMElement();
    expect(asked).toEqual(["first", "second"]);
    next.release();
    await settle();
    expect(container).toHaveTextContent(counts("second"));
    expect(container).not.toHaveTextContent(counts("first"));
  });

  it.each(["before", "after"])(
    "keeps a late answer for the account that asked, when it comes %s the next one",
    async (order) => {
      const held: Record<string, ReturnType<typeof later>> = { first: later(), second: later() };
      mocks.stats.mockImplementation(async () => {
        const account = mocks.account!;
        asked.push(account);
        await held[account]!.promise;
        return answer(DONE[account]!);
      });
      const { change, container } = mount();
      await settle();
      change("second");
      await settle();
      expect(asked).toEqual(["first", "second"]);
      if (order === "before") {
        held.first!.release();
        await settle();
        expect(container).toBeEmptyDOMElement();
        held.second!.release();
        await settle();
      } else {
        held.second!.release();
        await settle();
        held.first!.release();
        await settle();
      }
      expect(container).toHaveTextContent(counts("second"));
      expect(container).not.toHaveTextContent(counts("first"));

      // Back to the first account: its own answer, without asking again.
      change("first");
      await settle();
      expect(container).toHaveTextContent(counts("first"));
      expect(container).not.toHaveTextContent(counts("second"));
      expect(asked).toEqual(["first", "second"]);
    },
  );

  it("shows and asks for nothing once signed out, and starts anew for the next account", async () => {
    const { change, container } = mount();
    await settle();
    change(null);
    expect(container).toBeEmptyDOMElement();
    await settle();
    expect(container).toBeEmptyDOMElement();
    expect(asked).toEqual(["first"]);
    change("second");
    expect(container).toBeEmptyDOMElement();
    await settle();
    expect(container).toHaveTextContent(counts("second"));
    expect(asked).toEqual(["first", "second"]);
  });

  it("shows and asks for nothing without an account from the start", async () => {
    mocks.account = null;
    const { client, container } = mount();
    // Counts left without an owner are nobody's.
    client.setQueryData([KEY], answer(DONE.first!));
    client.setQueryData([KEY, null], answer(DONE.first!));
    await settle();
    expect(container).toBeEmptyDOMElement();
    expect(asked).toEqual([]);
  });

  it("shows and asks for nothing for an ordinary account, late answer included", async () => {
    const held = later();
    mocks.stats.mockImplementation(async () => {
      asked.push(mocks.account);
      await held.promise;
      return answer(DONE.first!);
    });
    const { change, container } = mount();
    await settle();
    mocks.role.mockResolvedValue({ data: false, error: null });
    change("ordinary");
    await settle();
    held.release();
    await settle();
    expect(container).toBeEmptyDOMElement();
    expect(asked).toEqual(["first"]);
  });

  it("asks for nothing while the role is not known", async () => {
    mocks.role.mockReturnValue(new Promise(() => {}));
    const { container } = mount();
    await settle();
    expect(container).toBeEmptyDOMElement();
    expect(asked).toEqual([]);
  });

  it("asks again when the roadmap marks its counts as changed", async () => {
    const { client, container, change } = mount();
    await settle();
    change("second");
    await settle();
    mocks.stats.mockImplementation(async () => {
      asked.push(mocks.account);
      return answer(77);
    });
    // Exactly what the roadmap pages do after an edit.
    act(() => void client.invalidateQueries({ queryKey: [KEY] }));
    await settle();
    expect(container).toHaveTextContent("77/99");
    expect(asked).toEqual(["first", "second", "second"]);
    // The other account's counts are out of date too, and are read anew on its return.
    change("first");
    await settle();
    expect(asked).toEqual(["first", "second", "second", "first"]);
    expect(container).toHaveTextContent("77/99");
  });

  it("does not ask again when the same account leaves the page and comes back", async () => {
    const { leave, comeBack, container } = mount();
    await settle();
    leave();
    expect(container).toBeEmptyDOMElement();
    comeBack();
    await settle();
    expect(container).toHaveTextContent(counts("first"));
    expect(asked).toEqual(["first"]);
  });
});
