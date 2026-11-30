import { useEffect, useState } from "react";
import type { SupportedLocale } from "@/lib/locale/types";
import words from "./library-desk-words.json";
import { draft, initialCards, reference, retrieve, revise } from "./library-desk";
import type { Book, Card, Entry, Field, Search } from "./library-desk";

type Desk = {
  reversed: boolean;
  cards: Card[];
  edits: Card[];
  book: Book;
  field: Field;
  result: Search | null;
  reply: string;
  log: Entry[];
};
const start: Desk = {
  reversed: false,
  cards: initialCards,
  edits: initialCards,
  book: "tide",
  field: "shelf",
  result: null,
  reply: "",
  log: [],
};
function readDesk(key: string): Desk {
  try {
    const value = JSON.parse(localStorage.getItem(key) || "null");
    if (
      value &&
      Array.isArray(value.cards) &&
      Array.isArray(value.edits) &&
      Array.isArray(value.log) &&
      [value.cards, value.edits].every(
        (rows) =>
          rows.length === 3 &&
          rows.every(
            (c: Card, i: number) =>
              c.id === initialCards[i].id &&
              c.book === initialCards[i].book &&
              Number.isInteger(c.revision) &&
              typeof c.active === "boolean" &&
              typeof c.shelf === "string" &&
              typeof c.illustrator === "string",
          ),
      ) &&
      ["tide", "wind"].includes(value.book) &&
      ["shelf", "illustrator"].includes(value.field) &&
      typeof value.reply === "string"
    )
      return value;
  } catch {
    /* Use the initial catalogue when this browser has no usable draft. */
  }
  return start;
}
export function LibraryDesk({ scope, locale }: { scope: string; locale: SupportedLocale }) {
  const key = scope + ":library-v1",
    w = words[locale];
  const [d, set] = useState<Desk>(start);
  const [loaded, setLoaded] = useState(false);
  const [storageError, setStorageError] = useState(false);
  useEffect(() => {
    set(readDesk(key));
    setLoaded(true);
  }, [key]);
  function update(change: Partial<Desk>) {
    const next = { ...d, ...change };
    set(next);
    try {
      localStorage.setItem(key, JSON.stringify(next));
      setStorageError(false);
    } catch {
      setStorageError(true);
    }
  }
  function edit(i: number, change: Partial<Card>) {
    update({
      edits: d.edits.map((c, j) => (j === i ? { ...c, ...change } : c)),
      result: null,
      reply: "",
    });
  }
  function search() {
    const result = retrieve(d.reversed ? [...d.cards].reverse() : d.cards, d.book, d.field);
    update({ result, reply: draft(result, w) });
  }
  function download() {
    const bytes = JSON.stringify(
      { course: "KAI-09", locale, catalogue: d.cards, tests: d.log },
      null,
      2,
    );
    const url = URL.createObjectURL(new Blob([bytes], { type: "application/json" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = "KAI-09-" + locale + ".json";
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  const dirty = JSON.stringify(d.edits) !== JSON.stringify(d.cards);
  const label = "flex flex-col gap-1 text-sm",
    input = "rounded border bg-background px-2 py-1 min-w-0 w-full";
  const button = "rounded border border-primary px-3 py-2 disabled:opacity-50";
  function evidence(s: Search) {
    return (
      <ul>
        {s.lines.map((l) => (
          <li key={l.id}>
            <bdi>{reference(l)}</bdi> · {w[s.book]} · {w[s.field]} · <bdi>{l.value || w.empty}</bdi>
          </li>
        ))}
      </ul>
    );
  }
  if (!loaded) return null;
  return (
    <section
      className="space-y-4 rounded-xl border p-4"
      aria-label={w.title}
      data-testid="library-desk"
    >
      <h3 className="text-xl font-bold">{w.catalogue}</h3>
      <p>{w.directions}</p>
      <div className="grid gap-3 md:grid-cols-3">
        {d.edits.map((c, i) => (
          <fieldset className="space-y-2 rounded border p-3 min-w-0" key={c.id}>
            <legend>
              <bdi>
                {c.id} v{d.cards[i].revision}
              </bdi>{" "}
              · {w[c.book]}
            </legend>
            {(["shelf", "illustrator"] as const).map((field) => (
              <label key={field} className={label}>
                {w[field]}
                <input
                  dir="auto"
                  maxLength={60}
                  className={input}
                  value={c[field]}
                  onChange={(e) => edit(i, { [field]: e.target.value })}
                />
              </label>
            ))}
            <label>
              <input
                type="checkbox"
                checked={c.active}
                onChange={(e) => edit(i, { active: e.target.checked })}
              />{" "}
              {w.active}
            </label>
          </fieldset>
        ))}
      </div>
      <button
        type="button"
        className={button}
        disabled={!dirty}
        onClick={() => {
          const cards = revise(d.cards, d.edits);
          update({ cards, edits: cards, result: null, reply: "" });
        }}
      >
        {w.apply}
      </button>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className={label}>
          {w.book}
          <select
            className={input}
            value={d.book}
            onChange={(e) => update({ book: e.target.value as Book, result: null, reply: "" })}
          >
            {(["tide", "wind"] as const).map((b) => (
              <option key={b} value={b}>
                {w[b]}
              </option>
            ))}
          </select>
        </label>
        <label className={label}>
          {w.field}
          <select
            className={input}
            value={d.field}
            onChange={(e) => update({ field: e.target.value as Field, result: null, reply: "" })}
          >
            {(["shelf", "illustrator"] as const).map((f) => (
              <option key={f} value={f}>
                {w[f]}
              </option>
            ))}
          </select>
        </label>
      </div>
      <label className="block">
        <input
          type="checkbox"
          checked={d.reversed}
          onChange={(e) => update({ reversed: e.target.checked, result: null, reply: "" })}
        />{" "}
        {w.reverse}
      </label>
      <button type="button" className={button} onClick={search} disabled={dirty}>
        {w.retrieve}
      </button>
      {d.result && (
        <div className="space-y-2">
          <div aria-live="polite">
            <h4 className="font-bold">{w.evidence}</h4>
            {d.result.lines.length ? evidence(d.result) : w.none}
            <h4 className="font-bold">{w.draft}</h4>
            <p>{draft(d.result, w)}</p>
          </div>
          <label className={label}>
            {w.reply}
            <textarea
              className={input}
              maxLength={600}
              value={d.reply}
              onChange={(e) => update({ reply: e.target.value })}
            />
          </label>
          <button
            type="button"
            className={button}
            disabled={!d.reply.trim() || d.log.length >= 50}
            onClick={() => {
              if (d.result)
                update({
                  log: [...d.log, { ...d.result, reply: d.reply.trim() }],
                  result: null,
                  reply: "",
                });
            }}
          >
            {w.save}
          </button>
        </div>
      )}
      <h4 className="font-bold">
        {w.history} ({d.log.length})
      </h4>
      <p>{w.snapshot}</p>
      <ol className="space-y-2">
        {d.log.map((entry, i) => (
          <li key={i}>
            <details>
              <summary>
                {w.test} {i + 1} · {w[entry.book]} · {w[entry.field]}
              </summary>
              <strong>{w.evidence}</strong>
              {evidence(entry)}
              <strong>{w.reply}</strong>
              <p>{entry.reply}</p>
            </details>
          </li>
        ))}
      </ol>
      {d.log.length > 0 && (
        <button type="button" className={button} onClick={download}>
          {w.download}
        </button>
      )}
      {d.log.length >= 50 && (
        <p>
          {w.full}{" "}
          <button
            type="button"
            className={button}
            onClick={() => {
              if (window.confirm(w.clear)) update({ log: [] });
            }}
          >
            {w.fresh}
          </button>
        </p>
      )}
      <p role="status" className="text-sm">
        {storageError ? w.storageFull : w.stored}
      </p>
    </section>
  );
}
