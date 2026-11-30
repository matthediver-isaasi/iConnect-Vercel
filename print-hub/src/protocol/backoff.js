// Exponential backoff with jitter (50–100 % of the capped delay) so a fleet
// of hubs does not reconnect in lock-step after an outage.
export class Backoff {
  constructor({ baseMs = 1000, maxMs = 60000, random = Math.random } = {}) {
    this.baseMs = baseMs;
    this.maxMs = maxMs;
    this.random = random;
    this.failures = 0;
  }

  next() {
    const capped = Math.min(this.maxMs, this.baseMs * 2 ** this.failures);
    this.failures += 1;
    return Math.round(capped * (0.5 + this.random() * 0.5));
  }

  reset() {
    this.failures = 0;
  }
}

export function sleep(ms, signal) {
  return new Promise(resolve => {
    if (signal?.aborted) return resolve();
    const timer = setTimeout(done, ms);
    timer.unref?.();
    function done() { signal?.removeEventListener('abort', done); clearTimeout(timer); resolve(); }
    signal?.addEventListener('abort', done, { once: true });
  });
}
