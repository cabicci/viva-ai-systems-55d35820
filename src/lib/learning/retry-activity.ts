/** A transient failure of an idempotent, account-bound activity write. */
export class LearningActivityUnavailable extends Error {}

export function transientActivityFailure(status: number, code: string | undefined) {
  return status === 0 || status === 408 || status === 429 || status >= 500 || code === "57014";
}

/** Only retry while the originating view and identity still own this activity. */
export function retryLearningActivity(
  current: () => boolean,
  send: () => Promise<void>,
): () => void {
  let stopped = false;
  let sending = false;
  let delay = 1000;
  let timer: ReturnType<typeof setTimeout> | undefined;

  function stop() {
    stopped = true;
    clearTimeout(timer);
    window.removeEventListener("online", attempt);
  }

  async function attempt() {
    if (stopped || !current()) return stop();
    if (sending) return;
    clearTimeout(timer);
    sending = true;
    try {
      await send();
      stop();
    } catch (error) {
      if (stopped || !current() || !(error instanceof LearningActivityUnavailable)) return stop();
      timer = setTimeout(attempt, delay);
      delay = Math.min(delay * 2, 60000);
    } finally {
      sending = false;
    }
  }

  window.addEventListener("online", attempt);
  void attempt();
  return stop;
}
