import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { useLocale } from "@/lib/locale/locale-context";
import type { SupportedLocale } from "@/lib/locale/types";
import type { LearningPathCourse } from "./CustomLearningPath";
import {
  PricingSelection,
  type AssistantOption,
  type AssistantWallet,
  type PricingChoice,
  type PricingQuote,
  type PricingView,
} from "./PricingSelection";
import type { TrackPlan, TrackPlanPeriod } from "./TrackPlanPicker";

type WithDescriptions<T> = T extends TrackPlan
  ? Omit<T, "description"> & {
      /** One text per period; a period that is not offered never has its text shown. */
      descriptions: Record<TrackPlanPeriod, string>;
    }
  : never;
export type PricingTrack = WithDescriptions<TrackPlan>;

export type PricingOffers = {
  /** Changes with every change to the data below, so an answer about older data is dropped. */
  version: string;
  /** Changes with the family; the children, the wallet and the typed name never carry over. */
  familyContext: string;
  tracks: readonly PricingTrack[];
  tracksUpdating: boolean;
  courses: readonly LearningPathCourse[];
  assistantOptions: readonly AssistantOption[];
  assistantWallets: readonly AssistantWallet[];
};

export type PricingQuoteRequest = {
  /** Matches an answer to the screen. It is not an order or payment number. */
  requestId: string;
  locale: SupportedLocale;
  choice: PricingChoice;
  couponCode?: string;
};

export type PricingReview = {
  requestId: string;
  choice: PricingChoice;
  /** Only for two courses or more; left out when the learner kept the default name. */
  pathName?: string;
};

const retryText: Record<SupportedLocale, string> = {
  "ar-EG": "اطلب السعر تاني",
  "ar-MSA": "اطلب السعر مرة أخرى",
  "ar-Gulf": "اطلب السعر مرة ثانية",
  en: "Get the price again",
};

const start = {
  view: "tracks" as PricingView,
  period: "month" as TrackPlanPeriod,
  trackIds: [] as readonly string[],
  /** Chosen family members per track id. */
  beneficiaryIds: {} as Readonly<Record<string, readonly string[]>>,
  courseIds: [] as readonly string[],
  pathName: "",
  optionId: "",
  walletId: "",
};
type Selection = typeof start;

/** Drops what is no longer offered, so nothing comes back chosen by itself if it returns. */
function keepOffered(selection: Selection, offers: PricingOffers): Selection {
  const { period, beneficiaryIds } = selection;
  const tracks = offers.tracks.filter(
    (t) => t.offers[period] === "available" && selection.trackIds.includes(t.id),
  );
  const has = (list: readonly { id: string }[], id: string) => list.some((item) => item.id === id);
  return {
    ...selection,
    trackIds: tracks.map((t) => t.id),
    // Goes with its track: one that is chosen again later starts with no child.
    beneficiaryIds: Object.fromEntries(
      tracks.map((t) => [
        t.id,
        (t.beneficiaries ?? []).map((b) => b.id).filter((b) => beneficiaryIds[t.id]?.includes(b)),
      ]),
    ),
    courseIds: offers.courses
      .filter((c) => c.status === "available" && selection.courseIds.includes(c.id))
      .map((c) => c.id),
    optionId: has(offers.assistantOptions, selection.optionId) ? selection.optionId : "",
    walletId: has(offers.assistantWallets, selection.walletId) ? selection.walletId : "",
  };
}

/** The choice to ask a price for, or nothing while a part of it is still missing. */
function completeChoice(selection: Selection, offers: PricingOffers): PricingChoice | undefined {
  const { view, period, trackIds, beneficiaryIds, courseIds, optionId, walletId } = selection;
  if (view === "courses") return courseIds.length > 0 ? { view, courseIds } : undefined;
  if (view === "assistant") return optionId && walletId ? { view, optionId, walletId } : undefined;
  const picked = offers.tracks.filter((t) => trackIds.includes(t.id));
  if (picked.length === 0 || picked.some((t) => t.beneficiaries && !beneficiaryIds[t.id]?.length)) {
    return undefined;
  }
  return {
    view,
    period,
    // One entry per track and child.
    tracks: picked.flatMap((t) =>
      t.beneficiaries
        ? beneficiaryIds[t.id].map((beneficiaryId) => ({ id: t.id, beneficiaryId }))
        : [{ id: t.id }],
    ),
  };
}

/** The same choice gives the same key, whatever order the ids come back in. */
function choiceKey(choice: PricingChoice) {
  if (choice.view === "tracks") {
    const tracks = choice.tracks.map((t) => JSON.stringify([t.id, t.beneficiaryId ?? null]));
    return JSON.stringify([choice.view, choice.period, tracks.sort()]);
  }
  if (choice.view === "courses") return JSON.stringify([choice.view, [...choice.courseIds].sort()]);
  return JSON.stringify([choice.view, choice.optionId, choice.walletId]);
}

/** Who and what can be chosen in a view. An answer made before any of it changed is not used. */
function availability(view: PricingView, offers: PricingOffers) {
  if (view === "courses") return offers.courses.map((c) => [c.id, c.status]);
  if (view === "assistant") {
    return [offers.assistantOptions.map((o) => o.id), offers.assistantWallets.map((w) => w.id)];
  }
  return offers.tracks.map((t) => [
    t.id,
    t.offers.month,
    t.offers.year,
    t.beneficiaries?.map((b) => [b.id, b.name]),
  ]);
}

/** Card texts for the period on screen, or for the one that is offered when this one is not. */
function toPlan({ descriptions, ...track }: PricingTrack, period: TrackPlanPeriod): TrackPlan {
  const both: TrackPlanPeriod[] = [period, period === "month" ? "year" : "month"];
  const offered = both.find((p) => track.offers[p] !== "unavailable");
  return { ...track, description: offered ? descriptions[offered] : "" };
}

/**
 * Holds the learner's choice and asks for one price per choice. It works out no amount, discount
 * or right, keeps nothing after it closes, and reaches the outside only through its props.
 */
export function PricingController({
  offers,
  couponCode,
  requestQuote,
  onReview,
  onContinueLearning,
}: {
  offers: PricingOffers;
  couponCode?: string;
  /** Called once per request. A rejection counts as an error the learner can retry. */
  requestQuote: (request: PricingQuoteRequest) => Promise<PricingQuote>;
  /** Settles when the review closes or fails; until then the same review is not opened again. */
  onReview: (review: PricingReview) => Promise<void>;
  onContinueLearning: (trackId: string) => void;
}) {
  const { locale } = useLocale();
  const [stored, setStored] = useState({ ...start, familyContext: offers.familyContext });
  const [attempt, setAttempt] = useState(0);
  const [answer, setAnswer] = useState<{ requestId: string; quote: PricingQuote }>();
  const container = useRef<HTMLDivElement>(null);
  const sentId = useRef("");
  const reviewingId = useRef("");

  const family = offers.familyContext;
  const selection = {
    ...keepOffered(
      stored.familyContext === family
        ? stored
        : { ...stored, beneficiaryIds: {}, walletId: "", pathName: "" },
      offers,
    ),
    familyContext: family,
  };
  // Adjusted while rendering, so the screen never shows a choice that is no longer there.
  if (JSON.stringify(selection) !== JSON.stringify(stored)) setStored(selection);
  const change = (part: Partial<Selection>) => setStored((old) => ({ ...old, ...part }));

  const pricesUpdating = selection.view === "tracks" && offers.tracksUpdating;
  const choice = pricesUpdating ? undefined : completeChoice(selection, offers);

  // Everything that can change a price. The path name is not here: it changes none.
  const priced = JSON.stringify([
    choice && choiceKey(choice),
    availability(selection.view, offers),
    locale,
    offers.version,
    family,
    couponCode,
    attempt,
  ]);
  // A new number at the very moment something changes, going back to an earlier choice included.
  const [session] = useState(() => crypto.randomUUID());
  const [request, setRequest] = useState({ priced, count: 1 });
  if (request.priced !== priced) setRequest({ priced, count: request.count + 1 });
  const requestId = `${session}-${request.count}`;

  useEffect(() => {
    if (!choice || sentId.current === requestId) return;
    sentId.current = requestId;
    const ask = async (): Promise<PricingQuote> => {
      try {
        const quote = await requestQuote({
          requestId,
          locale,
          choice,
          ...(couponCode ? { couponCode } : {}),
        });
        const fits =
          quote.status !== "waiting" &&
          quote.requestId === requestId &&
          (quote.status !== "ready" ||
            (quote.locale === locale && choiceKey(quote.choice) === choiceKey(choice)));
        return fits ? quote : { status: "error", requestId };
      } catch {
        return { status: "error", requestId };
      }
    };
    void ask().then((quote) => {
      // An older answer that comes late must not push out the newer one.
      if (sentId.current === requestId) setAnswer({ requestId, quote });
    });
  });

  const quote: PricingQuote =
    answer?.requestId === requestId ? answer.quote : { status: "waiting" };

  const review = async (id: string, reviewed: PricingChoice) => {
    if (reviewingId.current === id) return;
    reviewingId.current = id;
    const pathName = selection.pathName.trim();
    const named = reviewed.view === "courses" && reviewed.courseIds.length > 1 && pathName;
    try {
      await onReview({ requestId: id, choice: reviewed, ...(named ? { pathName } : {}) });
    } catch {
      // The parent shows its own failure; here the review only becomes possible again.
    } finally {
      if (reviewingId.current === id) reviewingId.current = "";
    }
  };

  return (
    <div ref={container} className="space-y-4">
      <PricingSelection
        view={selection.view}
        tracks={{
          items: offers.tracks.map((track) => toPlan(track, selection.period)),
          selectedIds: selection.trackIds,
          period: selection.period,
          beneficiaryIds: selection.beneficiaryIds,
          updating: offers.tracksUpdating,
        }}
        courses={{
          items: offers.courses,
          selectedIds: selection.courseIds,
          pathName: selection.pathName,
        }}
        assistant={{
          options: offers.assistantOptions,
          wallets: offers.assistantWallets,
          optionId: selection.optionId,
          walletId: selection.walletId,
        }}
        requestId={requestId}
        quote={quote}
        onViewChange={(view) => change({ view })}
        onTracksChange={({ trackIds, period }) => change({ trackIds, period })}
        onBeneficiariesChange={(trackId, ids) =>
          setStored((old) => ({
            ...old,
            beneficiaryIds: { ...old.beneficiaryIds, [trackId]: ids },
          }))
        }
        onContinueLearning={onContinueLearning}
        onCoursesChange={(courseIds) => change({ courseIds })}
        onPathNameChange={(pathName) => change({ pathName })}
        onAssistantOptionChange={(optionId) => change({ optionId })}
        onWalletChange={(walletId) => change({ walletId })}
        onReview={(shown) => void review(shown.requestId, shown.choice)}
      />
      {choice && (quote.status === "error" || quote.status === "cancelled") && (
        <Button
          type="button"
          variant="outline"
          className="ms-auto flex h-11 w-full lg:w-80"
          onClick={() => {
            setAttempt(attempt + 1);
            // This button goes away now, so the focus moves to where the answer will show.
            container.current?.querySelector<HTMLElement>("aside")?.focus();
          }}
        >
          {retryText[locale]}
        </Button>
      )}
    </div>
  );
}
