import { useEffect, useRef, useState } from "react";
import type { MouseEvent } from "react";
import copy from "./station-game-copy.json";

type Locale = keyof typeof copy;
type Settings = { big: boolean; ring: boolean; labels: boolean };
type Input = "keyboard" | "touch" | "mouse" | "other";
type Device = "unknown" | "sim" | "physical";
type Round = { version: "A" | "B"; settings: Settings; device: Device; errors: number; inputs: Input[] };
type Game = { round: Round; progress: number; adjusted: Settings; history: Round[]; prediction: string; interpretation: string };
const defaults: Settings = { big: false, ring: false, labels: false };
const shapes = ["triangle", "circle", "star"] as const;
const symbols = { triangle: "△", circle: "○", star: "★" };
const board = [1, 2, 0];
const settingKeys = ["big", "ring", "labels"] as const;
const control = "min-h-11 rounded-lg border px-3 py-2";
const fresh = (version: Round["version"], settings: Settings, device: Device): Round =>
  ({ version, settings: { ...settings }, device, errors: 0, inputs: [] });
const initial = (): Game => ({ round: fresh("A", defaults, "unknown"), progress: 0, adjusted: { ...defaults }, history: [], prediction: "", interpretation: "" });

export function StationGame({ locale, scope }: { locale: Locale; scope: string }) {
  const w = copy[locale];
  const storage = "station-game:v1:" + scope;
  const [game, setGame] = useState(initial);
  const [loaded, setLoaded] = useState(false);
  const [saveError, setSaveError] = useState(false);
  const [notice, setNotice] = useState("");
  const input = useRef<Input>("other");
  useEffect(() => {
    try {
      const raw = localStorage.getItem(storage);
      if (raw) {
        const saved: Game = JSON.parse(raw);
        if (saved.round && saved.adjusted && Array.isArray(saved.history) && Number.isInteger(saved.progress) && saved.progress >= 0 && saved.progress <= 3) setGame(saved);
      }
    } catch { setSaveError(true); }
    setLoaded(true);
  }, [storage]);
  useEffect(() => {
    if (!loaded) return;
    try { localStorage.setItem(storage, JSON.stringify(game)); setSaveError(false); }
    catch { setSaveError(true); }
  }, [storage, game, loaded]);
  const { round, progress, history } = game;
  function restart(version = round.version, adjusted = game.adjusted, device = round.device) {
    input.current = "other";
    setNotice("");
    setGame(g => ({ ...g, progress: 0, adjusted, round: fresh(version, version === "A" ? defaults : adjusted, device) }));
  }
  function select(station: number, event: MouseEvent<HTMLButtonElement>) {
    const native = event.nativeEvent as PointerEvent;
    const source: Input = native.pointerType === "touch" ? "touch" : input.current;
    input.current = "other";
    if (progress === 3) return;
    const correct = station === progress;
    setNotice(correct ? w.right : w.wrong);
    setGame(g => {
      if (g.progress === 3) return g;
      const hit = station === g.progress;
      const updated = { ...g.round, errors: g.round.errors + Number(!hit), inputs: [...new Set([...g.round.inputs, source])] };
      const next = g.progress + Number(hit);
      return { ...g, round: updated, progress: next, history: next === 3 ? [...g.history, updated] : g.history };
    });
  }
  function summary(r: Round) {
    const method = r.inputs.map(i => w[i]).join(" / ");
    const flags = settingKeys.filter(k => r.settings[k]).map(k => w[k]);
    return [r.version === "A" ? w.before+" A" : w.after+" B", w.readout+" · "+method,
      w.errors+" · "+r.errors, w.configuration+" · "+(r.settings.big ? 56 : 32)+" px"+(flags.length ? " · "+flags.join(" / ") : ""),
      ...(r.inputs.includes("touch") ? [w.source+" · "+w[r.device]] : [])].join(" | ");
  }
  function download() {
    const lines = [w.title, w.report, w.prediction, game.prediction, ...history.map((r,i) => w.round+" "+(i+1)+" · "+summary(r)), w.interpret, game.interpretation, w.limits];
    const href = URL.createObjectURL(new Blob(["\uFEFF"+lines.join("\r\n\r\n")], {type:"text/plain;charset=utf-8"}));
    const a = document.createElement("a");
    a.href = href; a.download = "KAI-12-"+locale+".txt"; a.click();
    setTimeout(() => URL.revokeObjectURL(href), 1000);
  }
  if (!loaded) return null;
  return <section aria-label={w.title} className="space-y-4 rounded-xl border p-4">
    <h3 className="text-lg font-bold">{w.title} · {round.version}</h3><p>{w.intro}</p>
    <p>{w.deviceNote}</p>
    <div className="flex flex-wrap gap-2"><button type="button" className={control} onClick={() => restart(round.version === "A" ? "B" : "A")}>{w.version} · {round.version === "A" ? "B" : "A"}</button>
    <button type="button" className={control} onClick={() => restart()}>{w.restart}</button></div>
    {round.version === "B" && <fieldset className="space-y-1"><legend className="font-bold">{w.settings}</legend>{settingKeys.map(k =>
      <label className="flex min-h-11 items-center gap-2" key={k}><input type="checkbox" checked={game.adjusted[k]} onChange={e => restart("B", {...game.adjusted, [k]:e.target.checked})}/>{w[k]}</label>)}</fieldset>}
    <label className="block">{w.device}<select className={control+" block max-w-full"} value={round.device} onChange={e => restart(round.version, game.adjusted, e.target.value as Device)}>
      {(["unknown","sim","physical"] as const).map(k => <option value={k} key={k}>{w[k]}</option>)}</select></label>
    <p role="status" aria-live="polite">{notice} {progress === 3 ? w.complete : w.next+" · "+w[shapes[progress]]} · {w.errors} {round.errors}</p>
    <div className="flex flex-wrap items-start justify-around gap-3 rounded-xl border p-3" dir="ltr">
      {board.map(i => <div className="grid justify-items-center gap-1" key={i}><button type="button" aria-label={w[shapes[i]]} disabled={progress === 3}
        className={"grid place-items-center rounded border-2 font-bold focus-visible:outline focus-visible:outline-blue-700 "+(round.settings.ring ? "focus-visible:outline-[5px] focus-visible:outline-offset-4" : "focus-visible:outline-2 focus-visible:outline-offset-2")}
        style={{width:round.settings.big ? 56 : 32,height:round.settings.big ? 56 : 32,fontSize:round.settings.big ? 30 : 19}}
        onPointerDown={e => { input.current = e.pointerType === "touch" ? "touch" : e.pointerType === "mouse" ? "mouse" : "other"; }}
        onPointerCancel={() => { input.current = "other"; }}
        onKeyDown={e => { if (e.key === "Enter" || e.key === " ") input.current = "keyboard"; }}
        onClick={e => select(i,e)}>{symbols[shapes[i]]}</button>{round.settings.labels && <span>{w[shapes[i]]}</span>}</div>)}
    </div>
    <h4 className="font-bold">{w.report}</h4>
    <label className="block">{w.prediction}<textarea className="block w-full rounded border p-2" maxLength={1200} value={game.prediction} onChange={e => setGame({...game,prediction:e.target.value})}/></label>
    {history.length ? <ol className="list-inside list-decimal space-y-2">{history.map((r,i) => <li key={i}>{summary(r)}</li>)}</ol> : <p>{w.empty}</p>}
    <p>{w.limits}</p><label className="block">{w.interpret}<textarea className="block w-full rounded border p-2" maxLength={2400} value={game.interpretation} onChange={e => setGame({...game,interpretation:e.target.value})}/></label>
    <button type="button" className={control} onClick={download} disabled={!history.length}>{w.export}</button>
    {saveError && <p role="alert">{w.localError}</p>}
  </section>;
}
