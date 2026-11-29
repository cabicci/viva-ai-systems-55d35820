import { useEffect, useState } from "react";
import labels from "./riddle-copy.json";
import "./riddle-lab.css";

type Locale = keyof typeof labels;
type Clue = { text: string; axes: number[] };
type Turn = { marked: number[]; guess: number | null };
type Round = { secret: number; clues: Clue[]; turns: Turn[] };
type State = {
  mode: "edit" | "ready" | "play" | "report";
  secret: number;
  clues: Clue[];
  turns: Turn[];
  marked: number[];
  guess: number | null;
  first: Round | null;
  last: Round | null;
  reason: string;
};
type Words = typeof labels.en & { names: string; features: string };
const ids = [0, 1, 2, 3, 4, 5, 6, 7];
const order = [3, 0, 6, 5, 1, 7, 4, 2];
const axes = [0, 1, 2, 3];
function bit(id: number, axis: number) {
  return (id >> (2 - axis)) & 1;
}
function tokens(id: number, w: Words) {
  return [0, 1, 2].map((a) => w.features.split("|")[2 * a + bit(id, a)]);
}
function initial(secret: number, w: Words): State {
  const attrs = tokens(secret, w);
  return {
    mode: "edit",
    secret,
    clues: [[0, 1, 2], [1], [2]].map((group) => ({
      text: group.map((a) => attrs[a]).join(" · "),
      axes: group,
    })),
    turns: [],
    marked: [],
    guess: null,
    first: null,
    last: null,
    reason: "",
  };
}
function blank(secret: number, w: Words): State {
  return { ...initial(secret, w), clues: [0, 1, 2].map(() => ({ text: "", axes: [] })) };
}
function fitting(round: Round, turn: number) {
  const used = round.clues.slice(0, turn + 1).flatMap((c) => c.axes);
  return ids.filter((id) =>
    used.every((a) => (a === 3 ? id === round.secret : bit(id, a) === bit(round.secret, a))),
  );
}
function facts(round: Round) {
  return {
    unique: round.turns.findIndex((_, i) => fitting(round, i).length === 1) + 1,
    guess: round.turns.findIndex((t) => t.guess === round.secret) + 1,
  };
}
function valid(s: State) {
  const isClue = (c: Clue) =>
    typeof c?.text === "string" &&
    c.text.length <= 500 &&
    Array.isArray(c.axes) &&
    c.axes.every((a) => axes.includes(a));
  const isTurn = (t: Turn) =>
    Array.isArray(t?.marked) &&
    t.marked.every((n) => ids.includes(n)) &&
    (t.guess === null || ids.includes(t.guess));
  const isRound = (r: Round | null) =>
    r === null ||
    (ids.includes(r?.secret) &&
      r.clues?.length === 3 &&
      r.clues.every(isClue) &&
      r.turns?.length === 3 &&
      r.turns.every(isTurn));
  return (
    s &&
    ["edit", "ready", "play", "report"].includes(s.mode) &&
    ids.includes(s.secret) &&
    s.clues?.length === 3 &&
    s.clues.every(isClue) &&
    Array.isArray(s.turns) &&
    s.turns.length <= 3 &&
    s.turns.every(isTurn) &&
    isTurn(s) &&
    typeof s.reason === "string" &&
    isRound(s.first) &&
    isRound(s.last) &&
    (s.mode !== "report" || !!s.last) &&
    (s.mode !== "play" || s.turns.length < 3)
  );
}
function Badge({ id, w }: { id: number; w: Words }) {
  return (
    <span className="riddle-badge">
      <span aria-hidden="true" className={"riddle-chip c" + bit(id, 0) + " s" + bit(id, 1)}>
        {bit(id, 2) ? "★" : "☾"}
      </span>
      <span>
        <b>{w.names.split("|")[id]}</b>
        <small>{tokens(id, w).join(" · ")}</small>
      </span>
    </span>
  );
}
export function RiddleLab({
  locale,
  scope,
  drafts = [],
  board,
}: {
  locale: Locale;
  scope: string;
  drafts?: string[][];
  board: string[];
}) {
  const cards = board.map((row) => row.split(" · "));
  if (cards.length !== 8 || cards.some((row) => row.length !== 4)) return null;
  const words = {
    ...labels[locale],
    names: cards.map((row) => row[0]).join("|"),
    features: [cards[0][1], cards[4][1], cards[0][2], cards[2][2], cards[0][3], cards[1][3]].join(
      "|",
    ),
  };
  return (
    <RiddleGame
      key={scope}
      w={words}
      locale={locale}
      scope={scope}
      drafts={drafts.filter((row) => row.length === 2)}
    />
  );
}
function RiddleGame({
  w,
  locale,
  scope,
  drafts,
}: {
  w: Words;
  locale: Locale;
  scope: string;
  drafts: string[][];
}) {
  const names = w.names.split("|"),
    key = "moon-riddle:v1:" + scope;
  const [s, update] = useState<State>(() => initial(0, w));
  const [loaded, setLoaded] = useState(false),
    [saveOk, setSaveOk] = useState(true),
    [request, selectRequest] = useState(0);
  useEffect(() => {
    try {
      const item = localStorage.getItem(key);
      if (item) {
        const v = JSON.parse(item);
        if (valid(v)) update(v);
      }
    } catch {
      setSaveOk(false);
    }
    setLoaded(true);
  }, [key]);
  useEffect(() => {
    if (loaded) {
      try {
        localStorage.setItem(key, JSON.stringify(s));
      } catch {
        setSaveOk(false);
      }
    }
  }, [s, key, loaded]);
  function patch(p: Partial<State>) {
    update((prev) => ({ ...prev, ...p }));
  }
  function edit(i: number, changes: Partial<Clue>) {
    patch({ clues: s.clues.map((c, j) => (i === j ? { ...c, ...changes } : c)) });
  }
  function record() {
    const turns = [...s.turns, { marked: s.marked, guess: s.guess }];
    if (turns.length === 3) {
      const round = { secret: s.secret, clues: s.clues, turns };
      patch({ turns, first: s.first ?? round, last: round, mode: "report" });
    } else patch({ turns, mode: "ready", guess: null });
  }
  function report(r: Round, title: string) {
    const f = facts(r);
    return (
      <section>
        <h4>
          {title} · {names[r.secret]}
        </h4>
        <p>
          {w.firstGuess} · {f.guess || w.none}
          <br />
          {w.unique} · {f.unique || w.none}
        </p>
        <ol>
          {r.turns.map((t, i) => (
            <li key={i}>
              <b>{r.clues[i].text}</b>
              <br />
              {w.agentCount} ·{" "}
              {fitting(r, i)
                .map((n) => names[n])
                .join(" / ")}
              <br />
              {w.playerCount} · {t.marked.map((n) => names[n]).join(" / ")}
              <br />
              {w.guess} · {t.guess === null ? w.skip : names[t.guess]}
            </li>
          ))}
        </ol>
      </section>
    );
  }
  const changed =
    s.last && s.first
      ? s.last.clues.flatMap((c, i) =>
          c.text !== s.first!.clues[i].text || String(c.axes) !== String(s.first!.clues[i].axes)
            ? [i + 1]
            : [],
        )
      : [];
  function exportRounds() {
    const el = document.createElement("a");
    const rows = document.getElementById("moon-rounds")?.innerText ?? "";
    const blob = new Blob([w.title + "\n\n" + rows + "\n\n" + w.reason + "\n" + s.reason], {
      type: "text/plain;charset=utf-8",
    });
    const url = URL.createObjectURL(blob);
    el.href = url;
    el.download = "KAI-04-" + locale + ".txt";
    el.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  const board = (selectable: boolean) => (
    <div className="riddle-grid">
      {order.map((id) =>
        selectable ? (
          <button
            type="button"
            key={id}
            aria-pressed={s.marked.includes(id)}
            onClick={() =>
              patch({
                marked: s.marked.includes(id)
                  ? s.marked.filter((n) => n !== id)
                  : [...s.marked, id],
              })
            }
          >
            <Badge id={id} w={w} />
          </button>
        ) : (
          <div key={id}>
            <Badge id={id} w={w} />
          </div>
        ),
      )}
    </div>
  );
  const complete = s.clues.every((c) => c.text.trim() && c.axes.length);
  return (
    <section className="riddle-lab" dir={locale === "en" ? "ltr" : "rtl"} aria-label={w.stage}>
      <h3>{w.stage}</h3>
      <p>{w.privacy}</p>
      {s.mode === "edit" && (
        <>
          <h4>{w.deck}</h4>
          {board(false)}
          {drafts.length === 2 && (
            <section className="riddle-draft">
              <h4>{w.reference}</h4>
              <Badge id={0} w={w} />
              <label>
                {w.request}
                <select value={request} onChange={(e) => selectRequest(Number(e.target.value))}>
                  <option value={0}>{w.broad}</option>
                  <option value={1}>{w.narrow}</option>
                </select>
              </label>
              <p>{drafts[request][0]}</p>
              <h4>{w.generated}</h4>
              <blockquote>{drafts[request][1]}</blockquote>
              <p>{w.guide}</p>
              <button
                type="button"
                disabled={s.secret !== 0}
                onClick={() => edit(0, { text: drafts[request][1].slice(0, 500), axes: [] })}
              >
                {w.use}
              </button>
            </section>
          )}
          <label>
            {w.badge}
            <select
              disabled={!!s.first}
              value={s.secret}
              onChange={(e) => update(blank(Number(e.target.value), w))}
            >
              {ids.map((n) => (
                <option key={n} value={n}>
                  {names[n]}
                </option>
              ))}
            </select>
          </label>
          <p>{w.attributes}</p>
          {s.clues.map((c, i) => (
            <fieldset key={i}>
              <legend>
                {w.clue} {i + 1}
              </legend>
              <label>
                {w.clue} {i + 1}
                <textarea
                  maxLength={500}
                  value={c.text}
                  onChange={(e) => edit(i, { text: e.target.value })}
                />
              </label>
              <div className="riddle-axes">
                {axes.map((a) => (
                  <label key={a}>
                    <input
                      type="checkbox"
                      checked={c.axes.includes(a)}
                      onChange={() =>
                        edit(i, {
                          axes: c.axes.includes(a) ? c.axes.filter((n) => n !== a) : [...c.axes, a],
                        })
                      }
                    />
                    {w.axes.split("|")[a]}
                  </label>
                ))}
              </div>
            </fieldset>
          ))}
          {!complete && <p>{w.missing}</p>}
          <button
            type="button"
            disabled={!complete}
            onClick={() => patch({ turns: [], marked: [], guess: null, mode: "ready" })}
          >
            {w.start}
          </button>
        </>
      )}
      {s.mode === "ready" && (
        <>
          <p>{w.behind}</p>
          <button type="button" onClick={() => patch({ mode: "play" })}>
            {w.open} {s.turns.length + 1}
          </button>
        </>
      )}
      {s.mode === "play" && (
        <>
          <ol>
            {s.clues.slice(0, s.turns.length + 1).map((c, i) => (
              <li key={i}>{c.text}</li>
            ))}
          </ol>
          <p>{w.mark}</p>
          {board(true)}
          <label>
            {w.guess}
            <select
              value={s.guess ?? ""}
              onChange={(e) =>
                patch({ guess: e.target.value === "" ? null : Number(e.target.value) })
              }
            >
              <option value="">{w.skip}</option>
              {order.map((n) => (
                <option key={n} value={n}>
                  {names[n]}
                </option>
              ))}
            </select>
          </label>
          <button type="button" disabled={!s.marked.length} onClick={record}>
            {w.record}
          </button>
        </>
      )}
      {s.mode === "report" && s.first && s.last && (
        <>
          <div id="moon-rounds">
            <h4>{w.results}</h4>
            {report(s.first, w.baseline)}
            {JSON.stringify(s.first) !== JSON.stringify(s.last) && report(s.last, w.revision)}
            <p>
              {w.delta} · {changed.join(", ") || w.none}
            </p>
            <p>{w.compare}</p>
          </div>
          <label>
            {w.reason}
            <textarea
              maxLength={500}
              value={s.reason}
              onChange={(e) => patch({ reason: e.target.value })}
            />
          </label>
          <button type="button" onClick={() => patch({ mode: "edit" })}>
            {w.edit}
          </button>
          <button type="button" onClick={exportRounds}>
            {w.export}
          </button>
          <button
            type="button"
            onClick={() => {
              if (window.confirm(w.redo + "?")) update(blank((s.secret + 1) % 8, w));
            }}
          >
            {w.redo}
          </button>
        </>
      )}
      <small role="status">{saveOk ? w.saved : w.unsaved}</small>
    </section>
  );
}
