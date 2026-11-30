export type Field = "shelf" | "illustrator";
export type Book = "tide" | "wind";
export type Card = {
  id: string;
  book: Book;
  revision: number;
  active: boolean;
  shelf: string;
  illustrator: string;
};
export type Search = ReturnType<typeof retrieve>;
export type Entry = Search & { reply: string };
export const initialCards: Card[] = [
  { id: "C17", book: "tide", revision: 1, active: true, shelf: "N3", illustrator: "" },
  { id: "C28", book: "tide", revision: 1, active: false, shelf: "N5", illustrator: "" },
  { id: "C41", book: "wind", revision: 1, active: true, shelf: "W2", illustrator: "" },
];
export function retrieve(cards: Card[], book: Book, field: Field) {
  const lines = cards
    .filter((c) => c.active && c.book === book)
    .map((c) => ({
      id: c.id,
      revision: c.revision,
      value: c[field].trim(),
    }));
  const values = [...new Set(lines.map((l) => l.value).filter(Boolean))];
  const status: "missing" | "supported" | "conflict" =
    values.length === 0 ? "missing" : values.length === 1 ? "supported" : "conflict";
  return { book, field, lines, status };
}
export function revise(previous: Card[], edits: Card[]) {
  return previous.map((old, i) => {
    const next = edits[i];
    const shelf = next.shelf.trim(),
      illustrator = next.illustrator.trim();
    if (shelf === old.shelf && illustrator === old.illustrator && next.active === old.active)
      return old;
    return { ...old, shelf, illustrator, active: next.active, revision: old.revision + 1 };
  });
}
export function reference(l: Search["lines"][number]) {
  return l.id + " v" + l.revision;
}
export function draft(
  s: Search,
  w: { says: string; missing: string; conflict: string; none: string },
) {
  const refs = (s.status === "supported" ? s.lines.filter((l) => l.value) : s.lines)
    .map(reference)
    .join(" / ");
  const content =
    s.status === "supported" ? w.says + " " + s.lines.find((l) => l.value)?.value : w[s.status];
  return content + " [" + (refs || w.none) + "]";
}
