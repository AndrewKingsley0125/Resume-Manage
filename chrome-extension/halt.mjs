// Stop, made immediate. A step of a job is a chain of awaits: calls into the job page, into its
// ChatGPT tab, and waits between them. Stopping a job rejects the call it is waiting on now and
// every one it tries after, so the step unwinds at once instead of running to its end. The job
// counts as halted until its step has let go of the job's lock: until then nothing that step
// does reaches a page, and nothing it writes can make the job run again.
export const STOPPED = 'Stopped by you.';
export const stoppedError = () => Object.assign(new Error(STOPPED), {stopped:true, final:true});
export const isStopped = error => !!error?.stopped || String(error?.message || error || '').includes(STOPPED);
// What says a job is running. A halted step may finish a line it was on, but not change these.
const RUN_STATE = ['fullAuto','autopilot','flow','submitWatch','responseMonitor','autoSummary','fullAutoBlocker','pickFields','resumeReceipt','answerReceipt','answerFieldIds','askedIds','autoOpenError'];
export const withoutRunState = patch => Object.fromEntries(Object.entries(patch).filter(([key]) => !RUN_STATE.includes(key)));
// `holdsLock(id)` says whether a step still holds that job.
export function createHalts(holdsLock) {
  const halts = new Map(), inFlight = new Map(), stops = new Map();
  const stoppedKey = key => [...halts.values()].some(halt => halt.keys.has(key));
  const settle = id => {const halt = halts.get(id);if (halt && !halt.stopping && !holdsLock(id)) halts.delete(id);};
  return {
    // Stopped, and its last step has not let go yet.
    has: id => halts.has(id),
    // Begins the halt. `keys` are the job's id and its tabs: whatever waits on one is rejected.
    start(id) {
      if (!halts.has(id)) halts.set(id, {keys:new Set(), stopping:true});
      halts.get(id).stopping = true;
      this.cover(id, id);
    },
    cover(id, ...keys) {
      const halt = halts.get(id);if (!halt) return;
      for (const key of keys) {
        if (key == null) continue;
        halt.keys.add(key);stops.set(key, (stops.get(key) || 0) + 1);
        for (const cancel of [...(inFlight.get(key) || [])]) cancel();
      }
    },
    // The stop itself is written down: the halt ends when the old step lets go (or already has).
    finish(id) {const halt = halts.get(id);if (halt) {halt.stopping = false;settle(id);}},
    released: settle,
    // Runs `work` unless the job (or tab) is stopped; rejects the moment it is.
    async guard(key, work) {
      if (stoppedKey(key)) throw stoppedError();
      let cancel;
      const stopped = new Promise((_, reject) => {cancel = () => reject(stoppedError());});
      stopped.catch(() => {});
      const waiting = inFlight.get(key) || new Set();
      inFlight.set(key, waiting);waiting.add(cancel);
      try {return await Promise.race([work(), stopped]);}
      finally {waiting.delete(cancel);if (!waiting.size && inFlight.get(key) === waiting) inFlight.delete(key);}
    },
    // For work that carries on behind a rejected guard (a retry after a wait): call the returned
    // check before each further action. It throws if there was a stop since, even one that ended.
    since(key) {
      const count = stops.get(key) || 0;
      return () => {if ((stops.get(key) || 0) !== count) throw stoppedError();};
    },
  };
}
