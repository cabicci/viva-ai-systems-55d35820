import { useId } from "react";
import { useLocale } from "@/lib/locale/locale-context";
import { LOCALE_META, type SupportedLocale } from "@/lib/locale/types";

export type OwnedCourseItem = {
  /** Stable id, never shown; names may repeat for different beneficiaries. */
  id: string;
  name: string;
  beneficiaryName?: string;
};

const copy: Record<SupportedLocale, { title: string; body: string; beneficiary: string }> = {
  "ar-EG": {
    title: "المناهج اللي اخترتها موجودة بالفعل",
    body: "مفيش حاجة جديدة تتضاف لطلبك.",
    beneficiary: "لمين",
  },
  "ar-MSA": {
    title: "المناهج التي اخترتها موجودة بالفعل",
    body: "لا يوجد ما يُضاف إلى طلبك.",
    beneficiary: "المستفيد",
  },
  "ar-Gulf": {
    title: "المناهج اللي اخترتها موجودة بالفعل",
    body: "ما فيه شي جديد ينضاف لطلبك.",
    beneficiary: "لمين",
  },
  en: {
    title: "The curricula you chose are already owned",
    body: "There is nothing new to add to your order.",
    beneficiary: "For",
  },
};

const isText = (value: unknown): value is string =>
  typeof value === "string" && value.trim() !== "";

/** Every entry has to be sound: a list with a gap is no ground for saying anything is owned. */
const isSound = (items: unknown): items is readonly OwnedCourseItem[] =>
  Array.isArray(items) &&
  items.length > 0 &&
  items.every(
    (item) =>
      typeof item === "object" &&
      item !== null &&
      isText(item.id) &&
      isText(item.name) &&
      (item.beneficiaryName === undefined || typeof item.beneficiaryName === "string"),
  ) &&
  new Set(items.map((item) => item.id)).size === items.length;

/**
 * Presentation only: says that every curriculum the learner chose is owned already, and names
 * them. It offers nothing to buy, press or follow. The list is the server's word; when it is
 * empty or not sound, nothing is shown and nothing is claimed.
 */
export function OwnedCoursesNotice({ items }: { items: readonly OwnedCourseItem[] }) {
  const { locale } = useLocale();
  const text = copy[locale];
  const id = useId();
  if (!isSound(items)) return null;

  return (
    <section
      dir={LOCALE_META[locale].dir}
      aria-labelledby={`${id}-title`}
      className="min-w-0 space-y-3 rounded-xl border bg-muted/30 p-3 text-start text-sm [overflow-wrap:anywhere]"
    >
      <h2 id={`${id}-title`} className="text-base font-bold">
        {text.title}
      </h2>
      <p className="text-muted-foreground">{text.body}</p>
      <ul aria-labelledby={`${id}-title`} className="space-y-2">
        {items.map((item) => (
          <li key={item.id} className="space-y-1 rounded-md border bg-background p-3">
            <p className="font-medium">
              <bdi>{item.name.trim()}</bdi>
            </p>
            {isText(item.beneficiaryName) && (
              <p className="text-muted-foreground">
                {text.beneficiary}: <bdi>{item.beneficiaryName.trim()}</bdi>
              </p>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}
