// Start checks as providers answer. A slow lookup must never use up the
// whole playback budget before the first media check can even start.
export function probePool<T, R extends { alive: boolean }>(
  lookups: readonly Promise<readonly T[]>[],
  probe: (entry: T) => Promise<R>,
  limit: number,
  budgetMs: number,
  graceMs: number,
): Promise<{ entry: T; probe: R }[]> {
  return new Promise((resolve) => {
    const results: { entry: T; probe: R }[] = [];
    const queue: T[] = [];
    let remaining = lookups.length;
    let active = 0;
    let closed = false;
    let grace: ReturnType<typeof setTimeout> | undefined;
    const deadline = setTimeout(finish, budgetMs);

    function finish() {
      closed = true;
      clearTimeout(deadline);
      clearTimeout(grace);
      resolve(results);
    }

    function pump() {
      if (closed) return;
      while (active < limit && queue.length) {
        const entry = queue.shift()!;
        active++;
        void check(entry);
      }
      if (!remaining && !active) finish();
    }

    async function check(entry: T) {
      try {
        const result = await probe(entry);
        if (closed) return;
        results.push({ entry, probe: result });
        // Leave time for alternate qualities and backup servers.
        if (result.alive && !grace) grace = setTimeout(finish, graceMs);
      } catch {
        // A single broken server should not discard other results.
      } finally {
        active--;
        pump();
      }
    }

    for (const lookup of lookups) {
      void lookup.then((entries) => {
        if (!closed) queue.push(...entries);
      }, () => {}).finally(() => {
        remaining--;
        pump();
      });
    }
    pump();
  });
}
