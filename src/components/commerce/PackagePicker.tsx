import { useId, useState, useEffect, useRef, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useLocale } from "@/lib/locale/locale-context";
import { getUiString } from "@/lib/locale/ui-strings";
import { canReceivePackage } from "@/lib/commerce/catalog/package-editor";
import type { DisplayPackage, PublishedOffers } from "@/lib/commerce/catalog/package-display";
import {
  pathTitle,
  personalTitle,
  type PackageChoice,
} from "@/lib/commerce/catalog/package-selection";
import type { RequestedDiscount } from "@/lib/commerce/catalog/package-rates";
import { CouponControls, PriceDetails, PriceTotal, type CouponGroup } from "./PackagePriceDetails";
import type { PackageReview } from "@/lib/commerce/catalog/package-review";
import { PackageDates } from "./PackageDates";
import { PackageCatalogue, type CatalogueLabel } from "./PackageCatalogue";

type Person = { id: string; name: string; assistantAllowed?: boolean };
type LearningPath = Extract<PackageReview, { ok: true }>["paths"][number];
const titleKey = (p: LearningPath) => JSON.stringify([p.beneficiaryId, [...p.courses].sort()]);
export type ReviewedChoices = {
  discount?: RequestedDiscount;
  choices: PackageChoice[];
  titles: { beneficiaryId: string; label: string | null }[];
};
export type PickerProps = {
  embedded?: boolean;
  source: PublishedOffers;
  // The server supplies the allowed recipients and changes snapshot whenever
  // offers, ownership or eligible access changes. No child profile is inferred.
  principal: string;
  recipients: readonly Person[];
  snapshot: string;
  review: (choices: PackageChoice[], discount?: RequestedDiscount) => Promise<PackageReview>;
  onRetry: () => void;
  onInvalidated?: () => void;
  // This outlet is only available for the exact reviewed choices. Path titles
  // go to the parent separately, never into the price request.
  renderReviewed?: (value: ReviewedChoices, totalMinor: number) => ReactNode;
};
type Translate = (key: CatalogueLabel) => string;
const field =
  "min-h-11 w-full min-w-0 rounded-xl border border-input bg-background px-3 py-2 text-sm text-foreground";
function eligible(card: DisplayPackage, { principal, recipients }: PickerProps, t: Translate) {
  const { audience } = card;
  if (audience === "family")
    return recipients.some((p) => p.id === principal)
      ? [{ id: principal, name: t("familyLabel") }]
      : [];
  return recipients.filter(
    (p) =>
      canReceivePackage(audience, principal, p.id) &&
      (audience !== "either" || p.id === principal || p.assistantAllowed === true),
  );
}
const slot = (c: PackageChoice) => c.packageId + "/" + c.beneficiaryId;
function message(reason: string): CatalogueLabel {
  switch (reason) {
    case "duplicate_product":
      return "duplicate";
    case "invalid_beneficiary":
      return "ineligible";
    case "offer_changed":
    case "unavailable_item":
      return "changed";
    case "partly_owned_package":
      return "someOwned";
    case "already_owned":
      return "owned";
    case "invalid_coupon":
      return "badCode";
    case "ambiguous_bundle":
    case "invalid_bundle":
      return "bundleError";
    case "invalid_catalog":
    case "invalid_total":
    case "invalid_context":
    case "invalid_selection":
    case "incompatible_items":
      return "priceError";
    default:
      return "checkFailed";
  }
}

function OfferButtons({
  card,
  people,
  choices,
  change,
  t,
}: {
  card: DisplayPackage;
  people: Person[];
  choices: PackageChoice[];
  change: (c: PackageChoice) => void;
  t: Translate;
}) {
  const [recipient, setRecipient] = useState("");
  const who = recipient ? people.find((p) => p.id === recipient) : people[0];
  if (!who && recipient && people.length)
    return (
      <label className="block text-sm font-medium">
        {t("beneficiary")}
        <select className={field} value="" onChange={(e) => setRecipient(e.target.value)}>
          <option disabled value="">
            {t("ineligible")}
          </option>
          {people.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </select>
      </label>
    );
  if (!who)
    return (
      <p className="text-sm text-muted-foreground">
        {t(card.audience === "child" ? "noChild" : "noRecipient")}
      </p>
    );
  const current = choices.find((c) => c.packageId === card.packageId && c.beneficiaryId === who.id);
  return (
    <fieldset className="min-w-0 space-y-3">
      <legend className="sr-only">{card.name}</legend>
      {people.length > 1 ? (
        <label className="block text-sm font-medium">
          {t("beneficiary")}
          <select className={field} value={who.id} onChange={(e) => setRecipient(e.target.value)}>
            {people.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        </label>
      ) : card.audience !== "family" ? (
        <p className="text-sm font-medium">
          <bdi>{who.name}</bdi>
        </p>
      ) : null}
      <div className="flex flex-wrap gap-2">
        {card.terms.map(({ term }) => {
          const picked = current?.term === term && current.revision === card.revision;
          return (
            <Button
              key={term}
              type="button"
              variant={picked ? "outline" : "default"}
              aria-pressed={picked}
              disabled={picked}
              className="h-auto min-h-11 min-w-0 flex-1 whitespace-normal py-2"
              onClick={() =>
                change({
                  packageId: card.packageId,
                  revision: card.revision,
                  term,
                  beneficiaryId: who.id,
                })
              }
            >
              {t(picked ? "added" : "add")} · {t(term)}
            </Button>
          );
        })}
      </div>
    </fieldset>
  );
}

function PathField({
  person,
  courseNames,
  value,
  onName,
  t,
}: {
  person: Person;
  courseNames: string[];
  value: string;
  onName: (name: string) => void;
  t: Translate;
}) {
  const uid = useId();
  const { locale } = useLocale();
  const valid = pathTitle.safeParse(value).success;
  return (
    <div className="space-y-2 rounded-2xl bg-primary/[0.06] p-4">
      <h3 className="font-bold">
        <bdi>{valid ? personalTitle(value, locale) : t("own")}</bdi> · <bdi>{person.name}</bdi>
      </h3>
      <ul className="list-disc ps-4">
        {courseNames.map((name, i) => (
          <li key={i}>
            <bdi>{name}</bdi>
          </li>
        ))}
      </ul>
      <label className="block text-sm font-medium" htmlFor={uid}>
        {t("pathName")} · <bdi>{person.name}</bdi>
      </label>
      <Input
        id={uid}
        dir="auto"
        value={value}
        onChange={(e) => onName(e.target.value)}
        maxLength={48}
        className="h-11"
        autoComplete="off"
        placeholder={t("own")}
        aria-invalid={!valid}
        aria-describedby={uid + "-hint"}
      />
      <p id={uid + "-hint"} className="text-sm">
        {t(valid ? "pathHint" : "wrongTitle")}
      </p>
    </div>
  );
}

function Basket({
  props,
  cards,
  choices,
  update,
  t,
}: {
  props: PickerProps;
  cards: DisplayPackage[];
  choices: PackageChoice[];
  update: (items: PackageChoice[]) => void;
  t: Translate;
}) {
  const [names, setNames] = useState<Record<string, string>>({});
  const [attempt, retry] = useState(0);
  const [answer, setAnswer] = useState<{
    request: string;
    items: PackageChoice[];
    result: PackageReview;
  }>();
  const { review, snapshot } = props;
  const rows = choices.map((c, index) => {
    const card = cards.find((o) => o.packageId === c.packageId);
    const people = card
      ? eligible(card, props, t).filter(
          (p) =>
            !choices.some(
              (other, i) =>
                i !== index && other.packageId === c.packageId && other.beneficiaryId === p.id,
            ),
        )
      : [];
    const person = people.find((p) => p.id === c.beneficiaryId);
    const changed = card?.revision !== c.revision || !card.terms.some((p) => p.term === c.term);
    return { c, card, people, person, changed, index };
  });
  const invalid = rows.some((r) => r.changed || !r.person);

  const [code, setCode] = useState("");
  const [opened, open] = useState(false);
  const [coupon, setCoupon] = useState<{
    items: PackageChoice[];
    snapshot: string;
    groups: CouponGroup[];
    group: string;
    editing: boolean;
    discount?: RequestedDiscount;
  }>();
  const active = coupon?.items === choices && coupon.snapshot === snapshot ? coupon : undefined;
  const discount = active?.discount;
  const editing = active?.editing ?? false;
  const request = JSON.stringify([snapshot, choices, invalid, attempt, discount, editing]);
  const result =
    answer?.request === request && answer.items === choices ? answer.result : undefined;
  const invalidated = useRef(props.onInvalidated);
  const currency = props.source.market === "EG" ? "EGP" : "USD";
  const latest = useRef(review);
  useEffect(() => {
    latest.current = review;
    invalidated.current = props.onInvalidated;
  }, [review, props.onInvalidated]);
  useEffect(() => {
    if (invalid || editing || !choices.length) return;
    let current = true;
    async function check() {
      // Defer dispatch until this effect survives the initial strict-mode cleanup.
      await Promise.resolve();
      if (!current) return;
      try {
        const result = discount
          ? await latest.current(choices, discount)
          : await latest.current(choices);
        if (!current) return;
        if (
          (result.ok && result.currency !== currency) ||
          (!result.ok && result.reason === "invalid_beneficiary")
        ) {
          if (invalidated.current) {
            invalidated.current();
            return;
          }
          setAnswer({ request, items: choices, result: { ok: false, reason: "offer_changed" } });
          return;
        }
        if (
          result.ok &&
          discount &&
          !result.groups.some((g) => g.key === discount.group && g.applied)
        ) {
          if (current)
            setAnswer({ request, items: choices, result: { ok: false, reason: "invalid_coupon" } });
          return;
        }
        if (current) {
          if (result.ok) {
            const activePaths = new Set(result.paths.map(titleKey));
            setNames((old) =>
              Object.fromEntries(Object.entries(old).filter(([key]) => activePaths.has(key))),
            );
          }
          setAnswer({ request, items: choices, result });
        }
      } catch {
        if (current)
          setAnswer({ request, items: choices, result: { ok: false, reason: "offline" } });
      }
    }
    void check();
    return () => {
      current = false;
    };
  }, [choices, invalid, request, discount, editing, currency]);
  if (!rows.length) return null;

  const groups: CouponGroup[] = result?.ok ? result.groups : (active?.groups ?? []);
  const group = groups.length === 1 ? groups[0].key : (active?.group ?? "");
  const applied = !!result?.ok && result.groups.some((g) => g.applied);
  const pending = !editing && !result;
  const unapplied = !!code && !applied && !!result?.ok;
  const lines = new Map(
    result?.ok
      ? result.groups.flatMap((g) => g.lines.map((line) => [line.index, line] as const))
      : [],
  );
  const error = result && !result.ok ? message(result.reason) : null;
  const edit = (value: string, target: string) => {
    // A target change with an empty code does not issue a new price request.
    if (value || code) setAnswer(undefined);
    setCode(value);
    setCoupon({ items: choices, snapshot, groups, group: target, editing: !!value });
  };
  const apply = () => {
    setCoupon({
      items: choices,
      snapshot,
      groups,
      group,
      editing: false,
      discount: { group, code: code.trim() },
    });
    retry((n) => n + 1);
  };
  const clear = () => {
    setCode("");
    setCoupon(undefined);
    retry((n) => n + 1);
  };

  const owned = new Set(result?.ok ? result.alreadyOwned.map(slot) : []);
  const replace = (index: number, choice: PackageChoice) =>
    update(choices.map((c, i) => (i === index ? choice : c)));
  return (
    <section
      id="package-choices"
      tabIndex={-1}
      aria-labelledby="choices-title"
      className="scroll-mt-40 space-y-4 rounded-3xl border border-primary/30 bg-card p-4 shadow-sm [overflow-wrap:anywhere] sm:p-6"
    >
      <h2 tabIndex={-1} id="choices-title" className="text-2xl font-black">
        {t("myChoices")}
      </h2>
      <ol className="divide-y">
        {rows.map(({ c, card, people, person, changed, index }) => {
          const line = lines.get(index);
          const issue: CatalogueLabel | null = changed
            ? "changed"
            : !person
              ? "ineligible"
              : owned.has(slot(c))
                ? "owned"
                : result && !result.ok && result.indices?.includes(index)
                  ? error
                  : null;
          return (
            <li className="space-y-2 py-4" key={c.packageId + "/" + index}>
              <div className="grid min-w-0 items-end gap-3 md:grid-cols-[2fr_1fr_1fr_auto]">
                <div className="min-w-0 self-center font-bold">
                  <bdi>{card?.name ?? t("missingOffer")}</bdi>
                </div>
                {people.length > 1 ? (
                  <label className="min-w-0 text-sm">
                    {t("beneficiary")}
                    <select
                      className={field}
                      value={c.beneficiaryId}
                      onChange={(e) => replace(index, { ...c, beneficiaryId: e.target.value })}
                    >
                      {people.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.name}
                        </option>
                      ))}
                    </select>
                  </label>
                ) : (
                  <span className="self-center">
                    <bdi>{person?.name}</bdi>
                  </span>
                )}
                {!changed && card && card.terms.length > 1 ? (
                  <label className="min-w-0 text-sm">
                    {t("period")}
                    <select
                      className={field}
                      value={c.term}
                      onChange={(e) => {
                        const term = card.terms.find((x) => x.term === e.target.value)?.term;
                        if (term) replace(index, { ...c, term });
                      }}
                    >
                      {card.terms.map((p) => (
                        <option key={p.term} value={p.term}>
                          {t(p.term)}
                        </option>
                      ))}
                    </select>
                  </label>
                ) : (
                  <span className="self-center">{t(c.term)}</span>
                )}
                <Button
                  type="button"
                  className="min-h-11"
                  variant="outline"
                  aria-label={[t("remove"), card?.name ?? t("missingOffer"), person?.name].join(
                    " ",
                  )}
                  onClick={() => {
                    const target =
                      rows.length > 1
                        ? "choices-title"
                        : card
                          ? "offer-" + card.packageId
                          : "package-plans-title";
                    document.getElementById(target)?.focus();
                    update(choices.filter((_, i) => i !== index));
                  }}
                >
                  {t("remove")}
                </Button>
              </div>
              {!invalid && !unapplied && line && result?.ok && (
                <>
                  <PriceDetails line={line} currency={result.currency} term={c.term} />
                  {line.timing && card && (
                    <PackageDates
                      timing={line.timing}
                      components={card.components.map((x) => x.name)}
                    />
                  )}
                </>
              )}
              {issue && (
                <p role="status" className="text-sm font-medium">
                  {t(issue)}
                </p>
              )}
            </li>
          );
        })}
      </ol>
      {!invalid &&
        groups.length > 0 &&
        (opened ? (
          <CouponControls
            groups={groups}
            recipients={rows.map((r) => r.person?.name)}
            code={code}
            group={group}
            applied={applied}
            pending={pending}
            onEdit={edit}
            onApply={apply}
            onClear={clear}
          />
        ) : (
          <Button type="button" className="min-h-11" variant="outline" onClick={() => open(true)}>
            {t("couponInput")}
          </Button>
        ))}
      {!invalid && (editing || unapplied) && <p role="status">{t("reapply")}</p>}
      {!invalid &&
        !editing &&
        !unapplied &&
        (!result ? (
          <p role="status">{t("reviewing")}</p>
        ) : result.ok ? (
          <>
            <p role="status" className="font-semibold">
              {t("ready")}
            </p>
            {result.paths.map((path) => {
              const person = props.recipients.find((p) => p.id === path.beneficiaryId);
              if (!person) return null;
              const labels = rows
                .filter(
                  (r) =>
                    r.c.beneficiaryId === person.id &&
                    r.c.term === "permanent" &&
                    !owned.has(slot(r.c)),
                )
                .flatMap((r) => r.card?.components ?? []);
              return (
                <PathField
                  key={person.id}
                  t={t}
                  person={person}
                  value={names[titleKey(path)] ?? ""}
                  onName={(name) => setNames((prev) => ({ ...prev, [titleKey(path)]: name }))}
                  courseNames={path.courses.map(
                    (id) => labels.find((x) => x.target === id)?.name ?? t("missingOffer"),
                  )}
                />
              );
            })}
            <PriceTotal result={result} />
            {(!code || applied) &&
              result.paths.every((p) => pathTitle.safeParse(names[titleKey(p)] ?? "").success) &&
              props.renderReviewed?.(
                {
                  ...(discount ? { discount } : {}),
                  choices: choices.filter((c) => !owned.has(slot(c))),
                  titles: result.paths.map((p) => ({
                    beneficiaryId: p.beneficiaryId,
                    label: names[titleKey(p)]?.trim() || null,
                  })),
                },
                result.totalMinor,
              )}
          </>
        ) : (
          <div className="space-y-2">
            {!result.indices?.length && <p role="alert">{t(error ?? "checkFailed")}</p>}
            {error === "changed" || error === "priceError" || error === "bundleError" ? (
              <Button type="button" onClick={props.onRetry}>
                {t("refreshPrices")}
              </Button>
            ) : error === "checkFailed" ? (
              <Button type="button" onClick={() => retry((n) => n + 1)}>
                {t("retry")}
              </Button>
            ) : null}
          </div>
        ))}
    </section>
  );
}

function Selection(props: PickerProps) {
  const { locale } = useLocale();
  const [choices, update] = useState<PackageChoice[]>([]);
  const t: Translate = (key) => getUiString(locale, `plans.catalogue.${key}`);
  const change = (next: PackageChoice) =>
    update((items) =>
      items.some((c) => slot(c) === slot(next))
        ? items.map((c) => (slot(c) === slot(next) ? next : c))
        : [...items, next],
    );
  return (
    <PackageCatalogue
      embedded={props.embedded}
      source={props.source}
      onRetry={props.onRetry}
      selectionCount={choices.length}
      renderChoice={(card) => {
        const people = eligible(card, props, t);
        const forChildren =
          card.audience === "family" ||
          people.some((p) => p.id !== props.principal) ||
          (card.audience === "either" && props.recipients.some((p) => p.id !== props.principal));
        return (
          <>
            {card.rights.monthlyQuestions > 0 && forChildren && (
              <p className="mb-3 text-sm text-muted-foreground">{t("childHelp")}</p>
            )}
            <OfferButtons card={card} people={people} choices={choices} change={change} t={t} />
          </>
        );
      }}
      renderSelection={(cards) =>
        choices.length ? (
          <Basket props={props} choices={choices} update={update} cards={cards} t={t} />
        ) : null
      }
    />
  );
}

export function PackagePicker(props: PickerProps) {
  const { locale } = useLocale();
  const recipients = props.recipients.map((p) =>
    p.id === props.principal ? { id: p.id, name: getUiString(locale, "plans.catalogue.self") } : p,
  );
  return (
    <Selection
      key={JSON.stringify([
        props.principal,
        props.source.market,
        recipients.map((p) => p.id).sort(),
      ])}
      {...props}
      recipients={recipients}
    />
  );
}
