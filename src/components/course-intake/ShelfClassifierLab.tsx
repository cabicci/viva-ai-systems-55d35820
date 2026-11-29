import { useEffect, useState } from "react";
import {
  evaluate,
  initialLabels,
  pictureColour,
  picturePaths,
  testing,
  training,
  transfer,
} from "./shelf-classifier";
import type { ExampleLabel, Picture } from "./shelf-classifier";
import words from "./shelf-words.json";

type Session = { choices: ExampleLabel[]; latest: ExampleLabel[] | null; checked: boolean };
const fresh = (): Session => ({ choices: [...initialLabels], latest: null, checked: false });
function validLabels(input: unknown): input is ExampleLabel[] {
  return (
    Array.isArray(input) &&
    input.length === training.length &&
    input.every((x) => ["ring", "disk", "skip"].includes(x))
  );
}
function restore(key: string): Session {
  try {
    const data = JSON.parse(localStorage.getItem(key) || "null");
    if (
      data &&
      validLabels(data.choices) &&
      typeof data.checked === "boolean" &&
      (data.latest === null ||
        (validLabels(data.latest) && data.latest.includes("ring") && data.latest.includes("disk")))
    )
      return data;
  } catch {
    /* A fresh experiment works without device storage. */
  }
  return fresh();
}
const same = (a: ExampleLabel[], b: ExampleLabel[]) => a.every((v, i) => v === b[i]);

function Tile({ piece, label }: { piece: Picture; label: string }) {
  return (
    <svg
      role="img"
      aria-label={label}
      viewBox="0 0 24 24"
      width="68"
      height="68"
      style={{ background: "white", borderRadius: 8 }}
    >
      <path fill={pictureColour(piece)} d={picturePaths(piece.pixels)} />
    </svg>
  );
}

export function ShelfClassifierLab({
  locale,
  scope,
}: {
  locale: keyof typeof words;
  scope: string;
}) {
  const t = words[locale],
    key = "kai03:shelf:v1:" + scope;
  const [session, update] = useState<Session>(() => restore(key));
  const [saved, setSaved] = useState<boolean | null>(null);
  useEffect(() => {
    try {
      localStorage.setItem(key, JSON.stringify(session));
      setSaved(true);
    } catch {
      setSaved(false);
    }
  }, [key, session]);
  const { choices, latest, checked } = session;
  const ready = choices.includes("ring") && choices.includes("disk");
  const revised = latest && !same(latest, initialLabels);
  const dirty = latest && !same(choices, latest);
  const name = (s: ExampleLabel) => t[s === "ring" ? 2 : s === "disk" ? 3 : 4];
  const description = (p: Picture) =>
    [p.id, name(p.shape), t[p.colour === "coral" ? 18 : 19]].join(" · ");
  const result = (labels: ExampleLabel[], samples: Picture[], heading: string) => {
    const rows = evaluate(labels, samples);
    return (
      <section aria-label={heading} className="space-y-2">
        <h4 className="font-bold">{heading}</h4>
        <p>
          {t[samples === transfer ? 14 : 8]} ·{" "}
          <strong>
            {rows.filter((r) => r.missed).length} / {rows.length}
          </strong>
        </p>
        <ul className="grid gap-2 sm:grid-cols-2">
          {rows.map((r, i) => (
            <li className="rounded-lg border p-2" key={r.id}>
              <Tile piece={samples[i]} label={description(samples[i])} />
              <strong>
                {r.id} · {t[r.missed ? 22 : 21]}
              </strong>
              <div>
                {t[10]} · {name(r.predicted)}
              </div>
              <div>
                {t[11]} · {name(r.correct)}
              </div>
              <div>
                {t[12]} · {r.nearest}
              </div>
            </li>
          ))}
        </ul>
      </section>
    );
  };
  return (
    <section aria-label={t[0]} className="space-y-4 rounded-xl border p-4">
      <h3 className="text-lg font-bold">{t[0]}</h3>
      <p>{t[latest ? 15 : 20]}</p>
      <fieldset>
        <legend>{t[1]}</legend>
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          {training.map((piece, i) => (
            <label key={piece.id} className="flex flex-col items-start gap-1 rounded-lg border p-2">
              <Tile piece={piece} label={description(piece)} />
              <b>{piece.id}</b>
              <select
                aria-label={piece.id}
                className="max-w-full rounded border p-2"
                value={choices[i]}
                disabled={!latest || checked}
                onChange={(e) => {
                  const value = e.target.value as ExampleLabel;
                  update((s) => ({
                    ...s,
                    choices: s.choices.map((v, n) => (n === i ? value : v)),
                  }));
                }}
              >
                {(["skip", "ring", "disk"] as const).map((s) => (
                  <option key={s} value={s}>
                    {name(s)}
                  </option>
                ))}
              </select>
            </label>
          ))}
        </div>
      </fieldset>
      <button
        type="button"
        className="rounded-md border px-4 py-2 font-bold"
        disabled={!ready || checked}
        onClick={() => update((s) => ({ ...s, latest: [...s.choices] }))}
      >
        {t[5]}
      </button>
      <p role="status">
        {!ready ? t[16] : dirty ? t[23] : saved === false ? t[26] : saved ? t[25] : ""}
      </p>
      {latest && (
        <>
          {result(initialLabels, testing, t[6])}
          {revised && result(latest, testing, t[7])}
          <p>{t[checked ? 28 : revised ? 24 : 27]}</p>
          {!checked && (
            <button
              className="rounded-md border px-4 py-2"
              type="button"
              disabled={!revised || !!dirty}
              onClick={() => update((s) => ({ ...s, checked: true }))}
            >
              {t[13]}
            </button>
          )}
          {checked && result(latest, transfer, t[13])}
          <button
            className="rounded-md border px-4 py-2"
            type="button"
            onClick={() => update(fresh())}
          >
            {t[17]}
          </button>
        </>
      )}
    </section>
  );
}
