'use strict';

/** Cache mémoire process (par instance Cloud Function) avec TTL et borne de taille. */
function createTtlCache({ ttlMs, maxEntries = 200 }) {
  /** @type {Map<string, { at: number, value: unknown }>} */
  const store = new Map();

  return {
    get(key, now = Date.now()) {
      const hit = store.get(key);
      if (!hit) return undefined;
      if (now - hit.at > ttlMs) {
        store.delete(key);
        return undefined;
      }
      return hit.value;
    },
    set(key, value, now = Date.now()) {
      if (store.size >= maxEntries) {
        const oldest = store.keys().next().value;
        if (oldest !== undefined) store.delete(oldest);
      }
      store.set(key, { at: now, value });
    },
    clear() {
      store.clear();
    },
    get size() {
      return store.size;
    },
  };
}

module.exports = { createTtlCache };
