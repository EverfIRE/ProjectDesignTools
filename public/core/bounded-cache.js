/** Small LRU for derived values. Weight is retained UTF-16 text units, not a heap estimate. */
export function createBoundedCache({ maxEntries, maxWeight }) {
  const entries = new Map();
  let weight = 0;
  const remove = key => {
    const entry = entries.get(key);
    if (!entry) return false;
    entries.delete(key); weight -= entry.weight;
    return true;
  };
  return {
    get size() { return entries.size; },
    get weight() { return weight; },
    get(key) {
      const entry = entries.get(key);
      if (!entry) return undefined;
      entries.delete(key); entries.set(key, entry);
      return entry.value;
    },
    set(key, value, entryWeight = 1) {
      remove(key);
      // An oversized value is still usable by its caller; only retention is skipped.
      if (!Number.isFinite(entryWeight) || entryWeight < 0 || entryWeight > maxWeight || maxEntries < 1) return value;
      entries.set(key, { value, weight: entryWeight }); weight += entryWeight;
      while (entries.size > maxEntries || weight > maxWeight) remove(entries.keys().next().value);
      return value;
    },
    delete: remove,
    clear() { entries.clear(); weight = 0; },
  };
}
