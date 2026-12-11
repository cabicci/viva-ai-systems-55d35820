// Lesson sections can expand after scrolling into view. Follow those layout
// changes until the learner interacts again, even on a slow connection.
export function restoreReadingRatio(ratio: number, onStop: () => void) {
  let stopped = false;
  let height = -1;
  const move = () => {
    const next = Math.max(0, document.documentElement.scrollHeight - window.innerHeight);
    if (stopped || next === height) return;
    height = next;
    window.scrollTo({ top: ratio * height, behavior: "instant" });
  };
  const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(move);
  const input = ["wheel", "touchstart", "pointerdown", "keydown"] as const;
  function stop() {
    if (stopped) return;
    stopped = true;
    cancelAnimationFrame(frame);
    observer?.disconnect();
    window.removeEventListener("resize", move);
    for (const event of input) window.removeEventListener(event, stop, true);
    onStop();
  }
  const frame = requestAnimationFrame(move);
  observer?.observe(document.body);
  window.addEventListener("resize", move);
  for (const event of input) window.addEventListener(event, stop, { capture: true, passive: true });
  return stop;
}
