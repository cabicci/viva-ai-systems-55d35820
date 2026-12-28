import { useId } from "react";

/** Presentation only: the caller supplies both texts, already localized. */
export function OrderTimingNote({ title, description }: { title: string; description: string }) {
  const titleId = useId();
  return (
    <section
      aria-labelledby={titleId}
      className="min-w-0 space-y-1 rounded-xl border p-3 text-start text-sm"
    >
      <h3 id={titleId} dir="auto" className="break-words font-semibold text-foreground">
        {title}
      </h3>
      <p dir="auto" className="break-words text-muted-foreground">
        {description}
      </p>
    </section>
  );
}
