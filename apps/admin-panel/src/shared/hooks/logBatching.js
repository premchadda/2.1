export function mergeLogRows(previous, incoming, limit = 10000) {
  if (!incoming.length) return previous;
  let ascending = true;
  let last = previous.at(-1)?.id ?? -Infinity;
  for (const row of incoming) {
    if (!(row.id > last)) { ascending = false; break; }
    last = row.id;
  }
  if (ascending) return previous.concat(incoming).slice(-limit);
  const rows = new Map(previous.map((row) => [row.id, row]));
  for (const row of incoming) rows.set(row.id, row);
  return [...rows.values()].sort((a, b) => a.id - b.id).slice(-limit);
}

export function createLogBatcher(onFlush, intervalMs = 250, limit = 10000) {
  let pending = [];
  let timer;
  const clear = () => {
    clearTimeout(timer);
    timer = undefined;
    pending = [];
  };
  const flush = () => {
    const batch = pending;
    clear();
    if (batch.length) onFlush(batch);
  };
  return {
    push(row) {
      pending.push(row);
      if (pending.length > limit) pending.splice(0, pending.length - limit);
      if (timer === undefined) timer = setTimeout(flush, intervalMs);
    },
    flush,
    clear,
  };
}
