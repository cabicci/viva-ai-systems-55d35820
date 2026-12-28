import { useId } from "react";
import { LineLogo } from "@/components/site/LearningLines";
import { Button } from "@/components/ui/button";
import type { LearningLine } from "@/lib/learning-lines";
import { useLocale } from "@/lib/locale/locale-context";
import type { SupportedLocale } from "@/lib/locale/types";

const PERIODS = ["month", "year"] as const;
export type TrackPlanPeriod = (typeof PERIODS)[number];

export type TrackPlan = {
  id: string;
  name: string;
  description: string;
  /** Shows the approved logo of that line; a track without one shows its name only. */
  line?: Exclude<LearningLine, "kids">;
  /** Ready to show; never read, compared or converted here. */
  priceTexts: Record<TrackPlanPeriod, string>;
  offer: "available" | "free" | "unavailable";
  /** The server's answer. It adds a way back to learning and never blocks buying more time. */
  hasAccess: boolean;
};

export type TrackPlanSelection = { trackIds: string[]; period: TrackPlanPeriod };

const copy: Record<
  SupportedLocale,
  {
    title: string;
    period: string;
    month: string;
    year: string;
    updating: string;
    count: string;
    free: string;
    unavailable: string;
    access: string;
    extend: string;
    continueLearning: string;
  }
> = {
  "ar-EG": {
    title: "اختار مساراتك",
    period: "مدة الاشتراك",
    month: "شهري",
    year: "سنوي",
    updating: "بنحدّث الأسعار، استنى لحظة.",
    count: "عدد المسارات المختارة: {count}.",
    free: "مجاني",
    unavailable: "مش متاح للاشتراك دلوقتي",
    access: "المسار ده مفتوح ليك.",
    extend: "المسار ده مفتوح ليك، وتقدر تختاره عشان تمدّد.",
    continueLearning: "كمّل التعلّم",
  },
  "ar-MSA": {
    title: "اختر مساراتك",
    period: "مدة الاشتراك",
    month: "شهري",
    year: "سنوي",
    updating: "جارٍ تحديث الأسعار، يُرجى الانتظار.",
    count: "عدد المسارات المختارة: {count}.",
    free: "مجاني",
    unavailable: "غير متاح للاشتراك الآن",
    access: "هذا المسار مفتوح لك.",
    extend: "هذا المسار مفتوح لك، ويمكنك اختياره للتمديد.",
    continueLearning: "متابعة التعلّم",
  },
  "ar-Gulf": {
    title: "اختر مساراتك",
    period: "مدة الاشتراك",
    month: "شهري",
    year: "سنوي",
    updating: "نحدّث الأسعار الحين، انتظر لحظة.",
    count: "عدد المسارات المختارة: {count}.",
    free: "مجاني",
    unavailable: "مو متاح للاشتراك الحين",
    access: "هالمسار مفتوح لك.",
    extend: "هالمسار مفتوح لك، وتقدر تختاره عشان تمدّد.",
    continueLearning: "كمّل التعلّم",
  },
  en: {
    title: "Choose your tracks",
    period: "Subscription period",
    month: "Monthly",
    year: "Yearly",
    updating: "Updating the prices, one moment.",
    count: "Number of chosen tracks: {count}.",
    free: "Free",
    unavailable: "Not available for subscription now",
    access: "This track is open to you.",
    extend: "This track is open to you, and you can choose it to extend.",
    continueLearning: "Continue learning",
  },
};

/**
 * Presentation only, controlled by the parent. It reports track ids and the period; amounts,
 * rights and availability come ready from the server.
 */
export function TrackPlanPicker({
  tracks,
  selectedIds,
  period,
  updating,
  onSelectionChange,
  onContinue,
}: {
  tracks: readonly TrackPlan[];
  selectedIds: readonly string[];
  period: TrackPlanPeriod;
  /** Hides every price, so an old one is never left on screen; choosing stays possible. */
  updating: boolean;
  onSelectionChange: (selection: TrackPlanSelection) => void;
  onContinue: (trackId: string) => void;
}) {
  const { locale } = useLocale();
  const text = copy[locale];
  const id = useId();

  const chosen = new Set(selectedIds);
  // Free and unavailable tracks are never reported, even if the parent still lists them.
  const trackIds = tracks
    .filter((track) => track.offer === "available" && chosen.has(track.id))
    .map((track) => track.id);

  const toggle = (trackId: string, checked: boolean) => {
    const others = trackIds.filter((other) => other !== trackId);
    onSelectionChange({ trackIds: checked ? [...others, trackId] : others, period });
  };

  return (
    <section aria-labelledby={`${id}-title`} className="space-y-4 text-start">
      <h2 id={`${id}-title`} className="text-lg font-bold">
        {text.title}
      </h2>
      <fieldset className="min-w-0">
        <legend className="mb-2 text-sm font-semibold">{text.period}</legend>
        <div className="grid max-w-sm grid-cols-2 gap-2">
          {PERIODS.map((option) => (
            <label
              key={option}
              className="flex min-h-11 cursor-pointer items-center gap-2 rounded-xl border bg-muted/30 px-3 text-sm has-checked:border-primary has-checked:bg-primary/10"
            >
              <input
                type="radio"
                name={`${id}-period`}
                className="size-4 shrink-0 accent-primary"
                checked={option === period}
                onChange={() => onSelectionChange({ trackIds, period: option })}
              />
              {text[option]}
            </label>
          ))}
        </div>
      </fieldset>
      <p role="status" className="text-sm text-muted-foreground">
        {updating && <>{text.updating} </>}
        {text.count.replace("{count}", String(trackIds.length))}
      </p>
      <ul aria-labelledby={`${id}-title`} className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {tracks.map((track) => {
          const own = `${id}-${track.id}`;
          const available = track.offer === "available";
          const details = (
            <span className="block min-w-0 flex-1 space-y-2 break-words">
              {track.line && (
                <span aria-hidden="true" className="block w-32">
                  <LineLogo line={track.line} />
                </span>
              )}
              <span id={`${own}-name`} className="block font-bold">
                <bdi>{track.name}</bdi>
              </span>
              <span id={`${own}-about`} className="block space-y-2">
                <span className="block text-muted-foreground">
                  <bdi>{track.description}</bdi>
                </span>{" "}
                {track.offer !== "available" ? (
                  <span className="block font-medium">{text[track.offer]}</span>
                ) : updating ? (
                  <span
                    aria-hidden="true"
                    className="block h-5 w-24 animate-pulse rounded-md bg-primary/10"
                  />
                ) : (
                  <span className="block font-medium">
                    <bdi>{track.priceTexts[period]}</bdi>
                  </span>
                )}{" "}
                {track.hasAccess && (
                  <span className="block text-muted-foreground">
                    {available ? text.extend : text.access}
                  </span>
                )}
              </span>
            </span>
          );
          return (
            <li
              key={track.id}
              className="flex min-w-0 flex-col gap-3 rounded-2xl border bg-card p-4 text-sm has-checked:border-primary has-checked:bg-primary/10"
            >
              {available ? (
                <label className="flex flex-1 cursor-pointer items-start gap-3">
                  <input
                    type="checkbox"
                    aria-labelledby={`${own}-name`}
                    aria-describedby={`${own}-about`}
                    className="mt-0.5 size-5 shrink-0 accent-primary"
                    checked={chosen.has(track.id)}
                    onChange={(e) => toggle(track.id, e.target.checked)}
                  />
                  {details}
                </label>
              ) : (
                <div className="flex flex-1">{details}</div>
              )}
              {(track.hasAccess || track.offer === "free") && (
                <Button
                  type="button"
                  id={`${own}-continue`}
                  aria-labelledby={`${own}-continue ${own}-name`}
                  className="h-11 w-full"
                  onClick={() => onContinue(track.id)}
                >
                  {text.continueLearning}
                </Button>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
