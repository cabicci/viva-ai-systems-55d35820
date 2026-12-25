import { Link } from "@tanstack/react-router";
import { uncertainCardCopy, type CardOutcome } from "@/lib/commerce/card-outcome";
import { useLocale } from "@/lib/locale/locale-context";

export function UncertainCardNotice({ card }: { card: CardOutcome }) {
  const { locale } = useLocale();
  const { uncertain, earlier, laterRefused, topupNotSent } = card;
  if (!uncertain && !earlier) return null;
  const copy = uncertainCardCopy(locale);
  return (
    <div className="space-y-2 rounded-xl border border-destructive/40 p-3 text-sm">
      {uncertain && (
        <p role="alert" className="font-semibold text-destructive">
          {copy.message}
        </p>
      )}
      {earlier && (
        <p role="alert" className="font-semibold text-destructive">
          {copy.earlierTopup}
        </p>
      )}
      {laterRefused && <p role="status">{copy.laterAttempt}</p>}
      {topupNotSent && <p role="status">{copy.topupNotSent}</p>}
      <p>{copy.help}</p>
      <Link
        to="/contact"
        search={{ locale }}
        className="inline-flex min-h-11 items-center font-bold text-primary underline"
      >
        {copy.contact}
      </Link>
    </div>
  );
}
