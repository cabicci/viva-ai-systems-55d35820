// @vitest-environment node
import "@/lib/commerce/connected-month-dom";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { cleanup, fireEvent, render, within, act, waitFor } from "@testing-library/react";
import { expect, it, vi, afterEach } from "vitest";
import { SUPPORTED_LOCALES, type SupportedLocale } from "@/lib/locale/types";
import { getUiString } from "@/lib/locale/ui-strings";
import { openDatabase } from "@/lib/commerce/connected-month-database";
import { packagePrice } from "@/lib/commerce/catalog/package-editor";
import { selectPackages, confirmedTerms } from "@/lib/commerce/catalog/package-selection";
import { membershipsForSession } from "@/lib/commerce/catalog/package-memberships.server";
import { isolatedMemberships } from "@/lib/commerce/catalog/package-memberships.fixture";
import type {
  MembershipSnapshot,
  MembershipCommand,
} from "@/lib/commerce/catalog/package-memberships";
import type { CatalogueLabel } from "./PackageCatalogue";
import type { AccountCommand } from "@/lib/commerce/catalog/package-account";
import { PackageMemberships } from "./PackageMemberships";

const settings = vi.hoisted(() => ({ locale: "en" as SupportedLocale }));
vi.mock("@/lib/locale/locale-context", () => ({ useLocale: () => settings }));
afterEach(() => {
  cleanup();
  settings.locale = "en";
});
const user = randomUUID(),
  other = randomUUID(),
  admin = randomUUID();
const labels = (k: CatalogueLabel) => getUiString(settings.locale, `plans.catalogue.${k}`);
const snapshot = (accountId: string = user): MembershipSnapshot => ({
  actorUserId: accountId,
  serverTime: new Date().toISOString(),
  groups: [
    {
      name: "Parent",
      items: [
        { active: false, term: "month", name: "New choice", path: null, ref: "a".repeat(64) },
        {
          active: true,
          term: "month",
          name: "First plan",
          path: null,
          ref: "b".repeat(64),
          balance: { limit: 20, used: 2, reserved: 1, remaining: 17, status: "paused" },
          components: ["First track"],
          timing: {
            estimate: false,
            rights: [
              {
                status: "paused",
                component: 0,
                questions: 0,
                starts: Date.now() - 3600000,
                ends: Date.now() + 86400000,
                freeDelay: true,
                nextCycle: null,
                afterCredit: false,
              },
            ],
            renewal: {
              state: "confirmed",
              due: Date.now() + 86400000,
              amountMinor: 20000,
              currency: "EGP",
            },
          },
          stop: "c".repeat(64),
          accept: null,
        },
      ],
    },
  ],
});
it.each(SUPPORTED_LOCALES)(
  "shows a disputed payment without offering use or blocking a renewal stop in %s",
  async (locale) => {
    settings.locale = locale;
    const data = snapshot();
    const card = data.groups[0].items[1];
    if (!card.active) throw new Error("Missing subscription");
    const account = {
      ...data,
      groups: [
        {
          ...data.groups[0],
          items: [
            {
              ...card,
              timing: {
                ...card.timing,
                renewal: {
                  ...card.timing.renewal,
                  state: "disputed" as const,
                  due: null,
                  amountMinor: null,
                },
              },
            },
          ],
        },
      ],
    };
    const ui = render(
      <PackageMemberships accountId={user} read={async () => account} change={vi.fn()} />,
    );
    await ui.findByText(labels("paymentDisputed"));
    expect(ui.queryByText("17 / 20")).toBeNull();
    expect(ui.getByRole("button", { name: labels("myStop") })).toBeTruthy();
  },
);
it.each(SUPPORTED_LOCALES)(
  "separates inactive choices and preserved credit in %s",
  async (locale) => {
    settings.locale = locale;
    const change = vi.fn();
    const ui = render(
      <PackageMemberships accountId={user} read={async () => snapshot()} change={change} />,
    );
    await ui.findByText(labels("myPending"));
    const pending = within(ui.getByRole("article", { name: "New choice" }));
    expect(pending.queryByRole("button")).toBeNull();
    expect(pending.queryByText(labels("myUsage"))).toBeNull();
    expect(pending.queryByText(labels("datesActual"))).toBeNull();
    expect(ui.getByText("17 / 20")).toBeTruthy();
    expect(ui.queryByText(locale === "en" ? "Videos" : "فيديوهات")).toBeNull();
    expect(ui.queryByText(locale === "en" ? "Task reviews" : "مراجعة المهام")).toBeNull();
    expect(ui.getByText(labels("mySaved"))).toBeTruthy();
    const click = (k: CatalogueLabel) =>
      fireEvent.click(ui.getByRole("button", { name: labels(k) }));
    click("myStop");
    expect(document.activeElement?.textContent).toBe(labels("myCancel"));
    click("myCancel");
    expect(document.activeElement?.textContent).toBe(labels("myStop"));
    expect(change).not.toHaveBeenCalled();
  },
);
it.each(SUPPORTED_LOCALES)(
  "embeds one read-only group and waits for both lists before showing empty in %s",
  async (locale) => {
    settings.locale = locale;
    const full = snapshot();
    full.groups[0].items = full.groups[0].items.filter((i) => i.active);
    const ui = render(
      <PackageMemberships
        accountId={user}
        read={async () => full}
        embedded={{ empty: "Empty account" }}
      />,
    );
    await ui.findByRole("article", { name: "First plan" });
    expect(ui.queryByRole("main")).toBeNull();
    expect(ui.queryByRole("heading", { level: 1 })).toBeNull();
    expect(ui.queryByRole("button")).toBeNull();
    expect(ui.queryByText("Empty account")).toBeNull();
    const empty = vi.fn(async () => ({ ...snapshot(other), groups: [] }));
    ui.rerender(<PackageMemberships accountId={other} read={empty} embedded={{ empty: null }} />);
    expect(ui.queryByText("First plan")).toBeNull();
    await waitFor(() => expect(ui.container.textContent).toBe(""));
    ui.rerender(
      <PackageMemberships accountId={other} read={empty} embedded={{ empty: "Empty account" }} />,
    );
    expect(ui.getAllByText("Empty account")).toHaveLength(1);
    expect(empty).toHaveBeenCalledTimes(1);
  },
);
it("keeps the current account visible when package loading fails and retries only this reader", async () => {
  const read = vi
    .fn(async () => ({ ...snapshot(), groups: [] }))
    .mockRejectedValueOnce(new Error("offline"));
  const ui = render(
    <>
      <p>Existing access</p>
      <PackageMemberships accountId={user} read={read} embedded={{ empty: null }} />
    </>,
  );
  await ui.findByText(labels("myPackagesFailed"));
  expect(ui.getByText("Existing access")).toBeTruthy();
  fireEvent.click(ui.getByRole("button", { name: labels("retry") }));
  await waitFor(() => expect(ui.container.textContent).toBe("Existing access"));
  expect(read).toHaveBeenCalledTimes(2);
});
it("drops late household responses, rejects a mismatched snapshot and retries safely", async () => {
  let send!: (v: MembershipSnapshot) => void;
  const late = new Promise<MembershipSnapshot>((resolve) => {
    send = resolve;
  });
  const change = vi.fn();
  const ui = render(<PackageMemberships accountId={user} read={() => late} change={change} />);
  await act(async () => {
    await Promise.resolve();
  });
  const otherRead = vi
    .fn(async (): Promise<MembershipSnapshot> => ({ ...snapshot(other), groups: [] }))
    .mockImplementationOnce(async () => snapshot());
  ui.rerender(<PackageMemberships accountId={other} read={otherRead} change={change} />);
  await ui.findByText(labels("myFailed"));
  await act(async () => {
    send(snapshot());
    await late;
  });
  expect(ui.queryByText("First plan")).toBeNull();
  fireEvent.click(ui.getByRole("button", { name: labels("retry") }));
  await ui.findByText(labels("myEmpty"));
  expect(change).not.toHaveBeenCalled();
});
it("waits for the actual read after an ambiguous result and blocks rapid duplicate confirmation", async () => {
  let done!: () => void;
  const change = vi.fn(() =>
    new Promise<void>((resolve) => {
      done = resolve;
    }).then(() => {
      throw new Error("interrupted");
    }),
  );
  const read = vi.fn(async () => snapshot());
  const ui = render(<PackageMemberships accountId={user} read={read} change={change} />);
  fireEvent.click(await ui.findByRole("button", { name: labels("myStop") }));
  const btn = ui.getByRole("button", { name: labels("myConfirmStop") });
  act(() => {
    btn.click();
    btn.click();
  });
  expect(change).toHaveBeenCalledTimes(1);
  expect(ui.queryByText(labels("datesStop"))).toBeNull();
  await act(async () => {
    done();
  });
  await ui.findByText(labels("myStale"));
  expect(read).toHaveBeenCalledTimes(2);
  expect(ui.getByText(labels("datesAgreed"))).toBeTruthy();
});
it("saves stop, remounts from the disposable database, then requests consent for the current offer", async () => {
  const db = await openDatabase(user, admin, other);
  try {
    for (const proposal of [
      "editor",
      "selection",
      "pricing",
      "balances",
      "renewals",
      "access",
      "questions",
      "memberships",
    ]) {
      await db.exec(readFileSync("drizzle/proposed/package_" + proposal + ".sql", "utf8"));
    }
    const packageId = randomUUID(),
      sid = randomUUID();
    const draft = {
      name: "Practice",
      description: "Example",
      lines: ["ai"],
      courses: [],
      rights: { videos: true, reviews: true, monthlyQuestions: 20 },
      prices: [packagePrice("EGP", "month", "200")],
    };
    await db.query(
      `INSERT INTO billing.package_editor_events(package_id,revision,action,document,effective_at,author_id,request_id) VALUES
 ($1,1,'save',$2::jsonb,NULL,$3,gen_random_uuid()),($1,2,'schedule',$2::jsonb,now()-interval '1 hour',$3,gen_random_uuid())`,
      [packageId, JSON.stringify(draft), admin],
    );
    const quote = selectPackages(
      [{ packageId, revision: 2, draft }],
      [{ packageId, revision: 2, term: "month", beneficiaryId: user }],
      {
        person: user,
        authorizedBeneficiaries: [user],
        market: "EG",
        currency: "EGP",
        nowMs: Date.now(),
      },
    );
    if (!quote.ok) throw new Error(quote.reason);
    await db.query("SELECT billing.confirm_package_price($1,$2,'EG',ARRAY[$2::uuid],$3::jsonb)", [
      sid,
      user,
      JSON.stringify(confirmedTerms(quote)),
    ]);
    await db.query(
      "INSERT INTO billing.package_activations(selection_id,source_line,evidence_id) SELECT selection_id,source_line,gen_random_uuid() FROM billing.package_chosen_terms WHERE selection_id=$1",
      [sid],
    );
    const launch = () => {
      const service = membershipsForSession(
        isolatedMemberships(db),
        user,
        [{ id: user, name: "Myself" }],
        {},
      );
      const change = vi.fn((c: MembershipCommand) => service.change(c));
      const page = render(
        <PackageMemberships accountId={user} read={service.read} change={change} />,
      );
      const click = async (k: CatalogueLabel) =>
        fireEvent.click(await page.findByRole("button", { name: labels(k) }, { timeout: 5000 }));
      return { page, click, change };
    };
    const first = launch();
    await first.click("myReview");
    await first.click("myConsent");
    await first.click("myStop");
    const before = Array.from(first.page.container.querySelectorAll("time"))
      .slice(0, 2)
      .map((t) => t.dateTime);
    expect(before).toHaveLength(2);
    await first.click("myConfirmStop");
    await first.page.findByText(labels("datesStop"), {}, { timeout: 5000 });
    expect(first.change).toHaveBeenCalledTimes(2);
    first.page.unmount();
    const second = launch();
    await second.page.findByText(labels("datesStop"), {}, { timeout: 5000 });
    expect(
      Array.from(second.page.container.querySelectorAll("time"))
        .slice(0, 2)
        .map((t) => t.dateTime),
    ).toEqual(before);
    expect(second.page.getByText("20 / 20")).toBeTruthy();
    expect(second.page.queryByText(/EGP/)).toBeNull();
    await second.click("myRestart");
    expect(second.page.getByText(/EGP\s*200/)).toBeTruthy();
    expect(second.change).not.toHaveBeenCalled();
    await second.click("myConsent");
    await waitFor(() => expect(second.page.getByText(labels("datesAgreed"))).toBeTruthy(), {
      timeout: 5000,
    });
    expect(second.change).toHaveBeenCalledTimes(1);
  } finally {
    cleanup();
    await db.exec("ROLLBACK");
    await db.close();
  }
}, 90000);

it("keeps the same decision open across a refresh with a fast device clock", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  try {
    const data = snapshot();
    data.serverTime = new Date(Date.now() - 60000).toISOString();
    const read = vi.fn(async () => ({ ...data }));
    const ui = render(<PackageMemberships accountId={user} read={read} change={vi.fn()} />);
    await act(async () => {
      await Promise.resolve();
    });
    fireEvent.click(ui.getByRole("button", { name: labels("myStop") }));
    const cancel = ui.getByRole("button", { name: labels("myCancel") });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(59999);
    });
    expect(read).toHaveBeenCalledTimes(1);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1);
    });
    expect(read).toHaveBeenCalledTimes(2);
    expect(document.activeElement).toBe(cancel);
    expect(ui.getByRole("button", { name: labels("myConfirmStop") })).toBeTruthy();
  } finally {
    vi.useRealTimers();
  }
});
it("shows only a buyer's withdrawal control after a family link ends", async () => {
  const prior = { ref: "a".repeat(64), stop: "d".repeat(64), approvedAt: Date.now() };
  const change = vi.fn(async (_: MembershipCommand) => {});
  const ui = render(
    <PackageMemberships
      accountId={user}
      read={async () => ({
        ...snapshot(),
        groups: [],
        previous: change.mock.calls.length ? [] : [prior],
      })}
      change={change}
    />,
  );
  fireEvent.click(await ui.findByRole("button", { name: labels("myStop") }));
  expect(ui.queryByText("Parent")).toBeNull();
  expect(ui.queryByText(labels("myUsage"))).toBeNull();
  expect(ui.getByText(labels("myEarlierCancel"))).toBeTruthy();
  fireEvent.click(ui.getByRole("button", { name: labels("myConfirmStop") }));
  await ui.findByText(labels("myEmpty"));
  expect(change).toHaveBeenCalledTimes(1);
  expect(change).toHaveBeenCalledWith({
    ref: prior.ref,
    actionKey: prior.stop,
    decision: "stop",
    requestId: expect.any(String),
  });
});

function pathAccount(path: string | null): MembershipSnapshot {
  const data = snapshot();
  const item = data.groups[0].items[1];
  if (!item.active) throw new Error("Missing path");
  data.groups[0].items = [
    {
      ...item,
      term: "permanent",
      path,
      rename: true,
      stop: null,
      balance: null,
      components: ["First course", "Second course"],
      timing: {
        estimate: false,
        renewal: { state: "none", due: null, amountMinor: null, currency: "EGP" },
        rights: [0, 1].map((component) => ({
          ...item.timing.rights[0],
          component,
          status: "permanent" as const,
          freeDelay: false,
          ends: null,
        })),
      },
    },
  ];
  return data;
}

it.each(SUPPORTED_LOCALES)(
  "names an eligible path from the account, then restores its default in %s",
  async (locale) => {
    settings.locale = locale;
    let path: string | null = null;
    const read = vi.fn(async () => pathAccount(path));
    const manage = vi.fn(async (command: AccountCommand) => {
      if (command.decision === "rename") path = command.title || null;
      return true;
    });
    const ui = render(
      <PackageMemberships
        accountId={user}
        read={read}
        manage={manage}
        embedded={{ empty: null }}
      />,
    );
    const button = (k: CatalogueLabel) => ui.getByRole("button", { name: labels(k) });
    await ui.findByText(labels("own"));
    expect(ui.queryByRole("button", { name: labels("myReview") })).toBeNull();
    fireEvent.click(button("myEditPath"));
    const field = ui.getByRole("textbox", { name: labels("pathName") });
    const name = "م".repeat(47) + "🌱";
    fireEvent.change(field, { target: { value: name + "x" } });
    expect(ui.getByText(labels("wrongTitle"))).toBeTruthy();
    fireEvent.click(button("mySavePath"));
    expect(manage).not.toHaveBeenCalled();
    fireEvent.change(field, { target: { value: name } });
    fireEvent.click(button("mySavePath"));
    await ui.findByText(name);
    expect(manage).toHaveBeenCalledWith({
      ref: "b".repeat(64),
      decision: "rename",
      title: name,
      expectedPath: null,
    });
    fireEvent.click(button("myEditPath"));
    fireEvent.click(button("myDefaultPath"));
    expect(manage).toHaveBeenCalledTimes(1);
    fireEvent.click(button("mySavePath"));
    await ui.findByText(labels("own"));
    expect(manage).toHaveBeenLastCalledWith({
      ref: "b".repeat(64),
      decision: "rename",
      title: "",
      expectedPath: name,
    });
    expect(read).toHaveBeenCalledTimes(3);
  },
);

it("retains a draft on refresh, refuses stale edits and discards it on account switch", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  try {
    const manage = vi.fn();
    const read = vi.fn(async () => pathAccount("Original"));
    const ui = render(
      <PackageMemberships
        accountId={user}
        read={read}
        manage={manage}
        embedded={{ empty: null }}
      />,
    );
    await act(async () => {
      await Promise.resolve();
    });
    fireEvent.click(ui.getByRole("button", { name: labels("myEditPath") }));
    const field = ui.getByRole("textbox");
    fireEvent.change(field, { target: { value: "Private draft" } });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(60000);
    });
    expect(ui.getByDisplayValue("Private draft")).toBe(field);
    read.mockResolvedValueOnce(pathAccount("New name"));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(60000);
    });
    expect(ui.getByText(labels("myPathChanged"))).toBeTruthy();
    fireEvent.click(ui.getByRole("button", { name: labels("mySavePath") }));
    const otherRead = async () => ({ ...snapshot(other), groups: [] });
    ui.rerender(
      <PackageMemberships
        accountId={other}
        read={otherRead}
        manage={manage}
        embedded={{ empty: null }}
      />,
    );
    await act(async () => {
      await Promise.resolve();
    });
    expect(ui.queryByRole("textbox")).toBeNull();
    expect(ui.queryByText("New name")).toBeNull();
    expect(manage).not.toHaveBeenCalled();
  } finally {
    vi.useRealTimers();
  }
});

it.each(SUPPORTED_LOCALES)(
  "reads the saved decision after losing the renewal response in the embedded account in %s",
  async (locale) => {
    settings.locale = locale;
    const approved = snapshot();
    const pending = snapshot();
    const item = pending.groups[0].items[1];
    if (!item.active || item.timing.renewal.due === null) throw new Error("Missing plan");
    const key = "f".repeat(64);
    item.stop = null;
    item.timing.renewal.state = "needsConsent";
    item.accept = { key, due: item.timing.renewal.due, currency: "EGP", amountMinor: 20000 };
    const manage = vi.fn(async () => {
      throw new Error("Lost response");
    });
    const read = vi.fn(async () => (manage.mock.calls.length ? approved : pending));
    const ui = render(
      <PackageMemberships
        accountId={user}
        read={read}
        manage={manage}
        embedded={{ empty: null }}
      />,
    );
    fireEvent.click(await ui.findByRole("button", { name: labels("myReview") }));
    expect(ui.getByText(labels("myDecisionOnly"))).toBeTruthy();
    expect(manage).not.toHaveBeenCalled();
    const approve = ui.getByRole("button", { name: labels("myConsent") });
    act(() => {
      approve.click();
      approve.click();
    });
    await ui.findByText(labels("myStale"));
    expect(ui.getByText(labels("datesAgreed"))).toBeTruthy();
    expect(ui.getByRole("button", { name: labels("myStop") })).toBeTruthy();
    expect(read).toHaveBeenCalledTimes(2);
    expect(manage).toHaveBeenCalledTimes(1);
    expect(manage).toHaveBeenCalledWith({
      ref: item.ref,
      decision: "accept",
      actionKey: key,
      requestId: expect.any(String),
    });
  },
);

it("keeps withdrawal available in an otherwise empty account after a link ends", async () => {
  const prior = { ref: "a".repeat(64), stop: "d".repeat(64), approvedAt: Date.now() };
  const manage = vi.fn(async () => true);
  const read = async () => ({
    ...snapshot(),
    groups: [],
    previous: manage.mock.calls.length ? [] : [prior],
  });
  const ui = render(
    <PackageMemberships
      accountId={user}
      read={read}
      manage={manage}
      embedded={{ empty: "Empty account" }}
    />,
  );
  fireEvent.click(await ui.findByRole("button", { name: labels("myStop") }));
  expect(ui.queryByText("Empty account")).toBeNull();
  expect(ui.queryByText("Parent")).toBeNull();
  expect(ui.queryByText(labels("myUsage"))).toBeNull();
  expect(ui.queryByText(labels("myOffer"))).toBeNull();
  expect(ui.container.textContent).not.toContain(prior.ref);
  expect(ui.container.textContent).not.toContain(prior.stop);
  fireEvent.click(ui.getByRole("button", { name: labels("myConfirmStop") }));
  await ui.findByText("Empty account");
  expect(ui.queryByText(labels("myEarlier"))).toBeNull();
  expect(manage).toHaveBeenCalledWith({
    ref: prior.ref,
    decision: "stop",
    actionKey: prior.stop,
    requestId: expect.any(String),
  });
});
