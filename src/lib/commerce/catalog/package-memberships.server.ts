import {
  membershipCommand,
  membershipSnapshot,
  type MembershipCommand,
} from "./package-memberships";
import type { PublishedOffers } from "./package-display";
import type { SupportedLocale } from "@/lib/locale/types";

// Only an authenticated server adapter may supply this information.
// Never take a buyer, recipient roster, title catalogue or test flag from the browser.
export type MembershipReader = {
  rows: (
    actor: string,
    recipients: string[],
  ) => Promise<{
    at: string;
    previous: unknown[];
    people: { recipient: string; items: unknown[] }[];
  }>;
  execute: (actor: string, command: MembershipCommand) => Promise<number>;
};
export function membershipsForSession(
  store: MembershipReader,
  actor: string,
  people: readonly { id: string; name: string }[],
  courses: PublishedOffers["courses"],
  includeUnactivated = false,
) {
  const names = new Map(people.map((p) => [p.id, p.name]));
  return {
    async read(locale: SupportedLocale) {
      const view = await store.rows(actor, [...names.keys()]);
      if (
        view.people.length !== names.size ||
        new Set(view.people.map((p) => p.recipient)).size !== names.size
      )
        throw new Error("ACCOUNT_CHANGED");
      return membershipSnapshot(
        actor,
        view.at,
        view.people.map((p) => {
          const name = names.get(p.recipient);
          if (!name) throw new Error("ACCOUNT_CHANGED");
          return { recipient: p.recipient, name, rows: p.items };
        }),
        locale,
        courses,
        includeUnactivated,
        view.previous,
      );
    },
    async change(input: unknown) {
      return store.execute(actor, membershipCommand.parse(input));
    },
  };
}
