import { useId, useRef } from "react";
import { Button } from "@/components/ui/button";
import { useLocale } from "@/lib/locale/locale-context";
import type { SupportedLocale } from "@/lib/locale/types";
import { CustomLearningPath, type LearningPathCourse } from "./CustomLearningPath";
import { RenewalBreakdown, type RenewalBreakdownItem } from "./RenewalBreakdown";
import {
  TrackPlanPicker,
  type TrackPlan,
  type TrackPlanPeriod,
  type TrackPlanSelection,
} from "./TrackPlanPicker";

const VIEWS = ["tracks", "courses", "assistant"] as const;
export type PricingView = (typeof VIEWS)[number];

export type AssistantOption = {
  id: string;
  name: string;
  description: string;
  /** Ready to show; never read, compared or added up here. */
  priceText: string;
};
export type AssistantWallet = { id: string; name: string };

/** One view at a time, so the assistant can never be mixed with courses or tracks. */
export type PricingChoice =
  | {
      view: "tracks";
      period: TrackPlanPeriod;
      /**
       * One entry per track and child: a kids track for two children is here twice, each time with
       * its own beneficiary, and never twice for the same child.
       */
      tracks: readonly { id: string; beneficiaryId?: string }[];
    }
  | { view: "courses"; courseIds: readonly string[] }
  | { view: "assistant"; optionId: string; walletId: string };

/** The server's answer, with the request, language and choice it was made for. */
export type PricingQuote =
  | { status: "waiting" }
  | { status: "error" | "cancelled"; requestId: string }
  | {
      status: "ready";
      requestId: string;
      locale: SupportedLocale;
      choice: PricingChoice;
      dueNowText: string;
      /** Ready discount texts from the server, shown just above what is paid now. */
      lines: readonly string[];
      items: readonly RenewalBreakdownItem[];
    };

const copy: Record<
  SupportedLocale,
  {
    title: string;
    switcher: string;
    view: Record<PricingView, string>;
    toSummary: string;
    summary: string;
    chosen: string;
    period: Record<TrackPlanPeriod, string>;
    empty: Record<PricingView, string>;
    needsChild: string;
    needsWallet: string;
    cancelled: string;
    review: string;
    reviewNote: string;
    assistantNote: string;
    option: string;
    wallet: string;
  }
> = {
  "ar-EG": {
    title: "الأسعار",
    switcher: "عايز تشترك في إيه؟",
    view: { tracks: "باقات المسارات", courses: "اختار مناهجك", assistant: "المساعد الذكي" },
    toSummary: "روح للملخص",
    summary: "ملخص اختيارك",
    chosen: "اللي اخترته",
    period: { month: "شهري", year: "سنوي" },
    empty: {
      tracks: "اختار مسار واحد على الأقل عشان يظهر الملخص.",
      courses: "اختار منهج واحد على الأقل عشان يظهر الملخص.",
      assistant: "اختار الباقة عشان يظهر الملخص.",
    },
    needsChild: "حدد طفل واحد على الأقل لمسار الأطفال عشان تكمّل.",
    needsWallet: "حدد الرصيد هيتضاف لمين عشان تكمّل.",
    cancelled: "الملخص ده اتلغى، ومش هينفع تكمّل بيه.",
    review: "راجع اختيارك",
    reviewNote: "دي مراجعة بس، من غير أي دفع.",
    assistantNote: "رصيد المساعد لوحده، ومش بيفتح مناهج أو مسارات.",
    option: "اختار الباقة",
    wallet: "الرصيد يتضاف لمين؟",
  },
  "ar-MSA": {
    title: "الأسعار",
    switcher: "بم تريد أن تشترك؟",
    view: { tracks: "باقات المسارات", courses: "اختر مناهجك", assistant: "المساعد الذكي" },
    toSummary: "الانتقال إلى الملخص",
    summary: "ملخص اختيارك",
    chosen: "ما اخترته",
    period: { month: "شهري", year: "سنوي" },
    empty: {
      tracks: "اختر مسارًا واحدًا على الأقل ليظهر الملخص.",
      courses: "اختر منهجًا واحدًا على الأقل ليظهر الملخص.",
      assistant: "اختر الباقة ليظهر الملخص.",
    },
    needsChild: "حدد طفلًا واحدًا على الأقل لمسار الأطفال حتى تتابع.",
    needsWallet: "حدد لمن يُضاف الرصيد حتى تتابع.",
    cancelled: "أُلغي هذا الملخص، ولا يمكنك المتابعة به.",
    review: "راجع اختيارك",
    reviewNote: "هذه مراجعة فقط، دون أي دفع.",
    assistantNote: "رصيد المساعد مستقل، ولا يفتح مناهج أو مسارات.",
    option: "اختر الباقة",
    wallet: "لمن يُضاف الرصيد؟",
  },
  "ar-Gulf": {
    title: "الأسعار",
    switcher: "وش تبي تشترك فيه؟",
    view: { tracks: "باقات المسارات", courses: "اختر مناهجك", assistant: "المساعد الذكي" },
    toSummary: "روح للملخص",
    summary: "ملخص اختيارك",
    chosen: "اللي اخترته",
    period: { month: "شهري", year: "سنوي" },
    empty: {
      tracks: "اختر مسار واحد على الأقل عشان يطلع الملخص.",
      courses: "اختر منهج واحد على الأقل عشان يطلع الملخص.",
      assistant: "اختر الباقة عشان يطلع الملخص.",
    },
    needsChild: "حدد طفل واحد على الأقل لمسار الأطفال عشان تكمّل.",
    needsWallet: "حدد الرصيد ينضاف لمين عشان تكمّل.",
    cancelled: "هالملخص انلغى، وما تقدر تكمّل فيه.",
    review: "راجع اختيارك",
    reviewNote: "هذي مراجعة بس، من دون أي دفع.",
    assistantNote: "رصيد المساعد لحاله، وما يفتح مناهج أو مسارات.",
    option: "اختر الباقة",
    wallet: "الرصيد ينضاف لمين؟",
  },
  en: {
    title: "Pricing",
    switcher: "What would you like to get?",
    view: { tracks: "Track plans", courses: "Choose your courses", assistant: "AI assistant" },
    toSummary: "Go to the summary",
    summary: "Summary of your choice",
    chosen: "What you chose",
    period: { month: "Monthly", year: "Yearly" },
    empty: {
      tracks: "Choose at least one track to see the summary.",
      courses: "Choose at least one course to see the summary.",
      assistant: "Choose a plan to see the summary.",
    },
    needsChild: "Choose at least one child for the kids track to go on.",
    needsWallet: "Choose who gets the credit to go on.",
    cancelled: "This summary was cancelled, so you cannot go on with it.",
    review: "Review your choice",
    reviewNote: "This is only a review. Nothing is paid here.",
    assistantNote: "Assistant credit is separate and does not open courses or tracks.",
    option: "Choose a plan",
    wallet: "Who gets the credit?",
  },
};

/** The same choice gives the same key, whatever order the ids come in. */
function choiceKey(choice: PricingChoice) {
  if (choice.view === "tracks") {
    const tracks = choice.tracks.map((t) => JSON.stringify([t.id, t.beneficiaryId ?? null]));
    return JSON.stringify([choice.view, choice.period, tracks.sort()]);
  }
  if (choice.view === "courses") return JSON.stringify([choice.view, [...choice.courseIds].sort()]);
  return JSON.stringify([choice.view, choice.optionId, choice.walletId]);
}

function AssistantRadios({
  legend,
  options,
  selectedId,
  onChange,
}: {
  legend: string;
  options: readonly (AssistantWallet & Partial<AssistantOption>)[];
  selectedId: string;
  onChange: (id: string) => void;
}) {
  const name = useId();
  return (
    <fieldset className="min-w-0 space-y-2">
      <legend className="mb-2 text-sm font-semibold">{legend}</legend>
      {options.map((option) => (
        <label
          key={option.id}
          className="flex min-h-11 cursor-pointer items-center gap-3 rounded-xl border bg-muted/30 p-3 text-sm has-checked:border-primary has-checked:bg-primary/10"
        >
          <input
            type="radio"
            name={name}
            className="size-4 shrink-0 accent-primary"
            checked={option.id === selectedId}
            onChange={() => onChange(option.id)}
          />
          <span className="min-w-0 flex-1 space-y-1 break-words">
            <span className="block font-medium">
              <bdi>{option.name}</bdi>
            </span>{" "}
            {option.description && (
              <span className="block text-muted-foreground">
                <bdi>{option.description}</bdi>
              </span>
            )}{" "}
            {option.priceText && (
              <span className="block font-medium">
                <bdi>{option.priceText}</bdi>
              </span>
            )}
          </span>
        </label>
      ))}
    </fieldset>
  );
}

/**
 * Presentation only, controlled by the parent: it holds no data, asks no server and pays nothing.
 * The parent gives every new choice a new `requestId` at the same moment. An answer is shown only
 * when its request, language and choice all match what is on screen; the review needs that too.
 */
export function PricingSelection({
  view,
  tracks,
  courses,
  assistant,
  requestId,
  quote,
  onViewChange,
  onTracksChange,
  onBeneficiariesChange,
  onContinueLearning,
  onCoursesChange,
  onPathNameChange,
  onAssistantOptionChange,
  onWalletChange,
  onReview,
}: {
  view: PricingView;
  tracks: {
    items: readonly TrackPlan[];
    selectedIds: readonly string[];
    period: TrackPlanPeriod;
    beneficiaryIds: Readonly<Record<string, readonly string[]>>;
    /** The track prices are being fetched again; until then no answer about tracks is shown. */
    updating: boolean;
  };
  courses: {
    items: readonly LearningPathCourse[];
    selectedIds: readonly string[];
    pathName: string;
  };
  assistant: {
    options: readonly AssistantOption[];
    wallets: readonly AssistantWallet[];
    /** Empty until the learner chooses. */
    optionId: string;
    walletId: string;
  };
  /** The request made for the choice on screen. */
  requestId: string;
  quote: PricingQuote;
  onViewChange: (view: PricingView) => void;
  onTracksChange: (selection: TrackPlanSelection) => void;
  onBeneficiariesChange: (trackId: string, beneficiaryIds: string[]) => void;
  onContinueLearning: (trackId: string) => void;
  onCoursesChange: (ids: string[]) => void;
  onPathNameChange: (name: string) => void;
  onAssistantOptionChange: (id: string) => void;
  onWalletChange: (id: string) => void;
  /** Opens a review of exactly this choice. It is not a purchase. */
  onReview: (review: { requestId: string; choice: PricingChoice }) => void;
}) {
  const { locale } = useLocale();
  const text = copy[locale];
  const id = useId();
  const summaryRef = useRef<HTMLElement>(null);

  // Only what can still be chosen counts, even if the parent lists something free, owned or gone.
  let choice: PricingChoice;
  let chosen: { id: string; name: string; note?: string }[];
  let missing: string | undefined;
  if (view === "tracks") {
    const picked = tracks.items
      .filter((t) => t.offers[tracks.period] === "available" && tracks.selectedIds.includes(t.id))
      .map((track) => ({
        track,
        children: track.beneficiaries?.filter((b) =>
          tracks.beneficiaryIds[track.id]?.includes(b.id),
        ),
      }));
    choice = {
      view,
      period: tracks.period,
      tracks: picked.flatMap(({ track, children }) =>
        children?.length
          ? children.map((child) => ({ id: track.id, beneficiaryId: child.id }))
          : [{ id: track.id }],
      ),
    };
    chosen = picked.flatMap(({ track, children }) =>
      children?.length
        ? children.map((child) => ({
            id: JSON.stringify([track.id, child.id]),
            name: track.name,
            note: child.name,
          }))
        : [{ id: track.id, name: track.name }],
    );
    if (picked.length === 0) missing = text.empty.tracks;
    else if (picked.some((p) => p.children?.length === 0)) missing = text.needsChild;
  } else if (view === "courses") {
    const picked = courses.items.filter(
      (c) => c.status === "available" && courses.selectedIds.includes(c.id),
    );
    choice = { view, courseIds: picked.map((c) => c.id) };
    chosen = picked;
    if (picked.length === 0) missing = text.empty.courses;
  } else {
    const option = assistant.options.find((o) => o.id === assistant.optionId);
    const wallet = assistant.wallets.find((w) => w.id === assistant.walletId);
    choice = { view, optionId: option?.id ?? "", walletId: wallet?.id ?? "" };
    chosen = option ? [{ id: option.id, name: option.name, note: wallet?.name }] : [];
    if (!option) missing = text.empty.assistant;
    else if (!wallet) missing = text.needsWallet;
  }

  // Anything about an older request or language, failures included, means "not answered yet"; so
  // does any answer about tracks while their own prices are being updated.
  // An answer that names this request but another choice is a contradiction, shown as an error.
  const answer =
    (view === "tracks" && tracks.updating) ||
    quote.status === "waiting" ||
    quote.requestId !== requestId ||
    (quote.status === "ready" && quote.locale !== locale)
      ? undefined
      : quote;
  const shown =
    !missing && answer?.status === "ready" && choiceKey(answer.choice) === choiceKey(choice)
      ? answer
      : undefined;
  const state = shown ? "ready" : answer ? "error" : "updating";
  const notice = missing ?? (answer?.status === "cancelled" ? text.cancelled : undefined);

  return (
    <div className="space-y-6 text-start">
      <h1 className="text-2xl font-bold">{text.title}</h1>
      <fieldset className="min-w-0">
        <legend className="mb-2 text-sm font-semibold">{text.switcher}</legend>
        <div className="grid gap-2 sm:grid-cols-3">
          {VIEWS.map((option) => (
            <label
              key={option}
              className="flex min-h-11 cursor-pointer items-center gap-2 rounded-xl border bg-muted/30 px-3 text-sm font-medium has-checked:border-primary has-checked:bg-primary/10"
            >
              <input
                type="radio"
                name={`${id}-view`}
                className="size-4 shrink-0 accent-primary"
                checked={option === view}
                onChange={() => onViewChange(option)}
              />
              {text.view[option]}
            </label>
          ))}
        </div>
      </fieldset>
      <Button
        type="button"
        className="h-11 w-full bg-foreground font-bold text-background hover:bg-foreground/90 lg:hidden"
        onClick={() => summaryRef.current?.focus()}
      >
        {text.toSummary}
      </Button>

      <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_20rem]">
        <div className="min-w-0">
          {view === "tracks" && (
            <TrackPlanPicker
              tracks={tracks.items}
              selectedIds={tracks.selectedIds}
              period={tracks.period}
              beneficiaryIds={tracks.beneficiaryIds}
              updating={tracks.updating}
              onSelectionChange={onTracksChange}
              onBeneficiariesChange={onBeneficiariesChange}
              onContinue={onContinueLearning}
            />
          )}
          {view === "courses" && (
            // Its own summary lines stay empty: the amounts are shown once, in the panel beside it.
            <CustomLearningPath
              courses={courses.items}
              selectedIds={courses.selectedIds}
              pathName={courses.pathName}
              summary={[]}
              onSelectedIdsChange={onCoursesChange}
              onPathNameChange={onPathNameChange}
            />
          )}
          {view === "assistant" && (
            <section aria-labelledby={`${id}-assistant`} className="space-y-4">
              <h2 id={`${id}-assistant`} className="text-lg font-bold">
                {text.view.assistant}
              </h2>
              <p className="text-sm text-muted-foreground">{text.assistantNote}</p>
              <AssistantRadios
                legend={text.option}
                options={assistant.options}
                selectedId={assistant.optionId}
                onChange={onAssistantOptionChange}
              />
              <AssistantRadios
                legend={text.wallet}
                options={assistant.wallets}
                selectedId={assistant.walletId}
                onChange={onWalletChange}
              />
            </section>
          )}
        </div>

        <aside
          ref={summaryRef}
          tabIndex={-1}
          aria-label={text.summary}
          className="min-w-0 space-y-3 break-words rounded-2xl border bg-card p-4 text-sm lg:sticky lg:top-24 lg:max-h-[calc(100dvh-7rem)] lg:overflow-y-auto"
        >
          {chosen.length > 0 && (
            <div>
              <h2 id={`${id}-chosen`} className="text-base font-bold">
                {text.chosen}
              </h2>
              {view === "tracks" && (
                <p className="text-muted-foreground">{text.period[tracks.period]}</p>
              )}
              <ul aria-labelledby={`${id}-chosen`} className="list-disc ps-5">
                {chosen.map((item) => (
                  <li key={item.id}>
                    <bdi>{item.name}</bdi>
                    {item.note && (
                      <>
                        {" "}
                        (<bdi>{item.note}</bdi>)
                      </>
                    )}
                  </li>
                ))}
              </ul>
            </div>
          )}
          {/* Stays mounted, so what is still missing is announced. */}
          <p role="status">{notice}</p>
          {!notice && (
            <RenewalBreakdown
              state={state}
              discountLines={shown?.lines}
              dueNowText={shown?.dueNowText ?? ""}
              items={shown?.items ?? []}
            />
          )}
          <Button
            type="button"
            // Dark and filled when it works; pale, dashed and not faded when it does not.
            className="h-11 w-full bg-foreground font-bold text-background disabled:border disabled:border-dashed disabled:border-muted-foreground disabled:bg-muted disabled:font-medium disabled:text-muted-foreground disabled:opacity-100 disabled:shadow-none"
            aria-describedby={`${id}-note`}
            disabled={!shown}
            onClick={() => onReview({ requestId, choice })}
          >
            {text.review}
          </Button>
          <p id={`${id}-note`} className="text-muted-foreground">
            {text.reviewNote}
          </p>
        </aside>
      </div>
    </div>
  );
}
