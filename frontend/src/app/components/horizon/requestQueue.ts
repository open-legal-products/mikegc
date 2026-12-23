/**
 * Sends requests one after another, so that changes to the same thing are made,
 * and answered, in the order they were asked for.
 */
export function createRequestQueue() {
  let last: Promise<unknown> = Promise.resolve();
  let asked = 0;
  return {
    run<T>(request: () => Promise<T>): Promise<T> {
      asked += 1;
      const answer = last.then(request);
      // One that fails doesn't stop those behind it.
      last = answer.catch(() => {});
      return answer;
    },
    /** How many requests there have been. */
    count: () => asked,
    /** Waits until every request asked for has been answered. */
    async idle() {
      let waitedFor: Promise<unknown> | null = null;
      while (waitedFor !== last) {
        waitedFor = last;
        await waitedFor;
      }
    },
  };
}
