import { useMemo, useSyncExternalStore } from "react";
import type { Query } from "./types.js";

interface QueryStore<T> {
  getSnapshot(): T[];
  subscribe(onChange: () => void): () => void;
}

/**
 * Renders the current result of a query and re-renders after commits that
 * change it. Define the query once, or memoize it, so the subscription
 * survives renders.
 */
export function useLiveQuery<T>(query: Query<T>): T[] {
  const store = useMemo<QueryStore<T>>(() => {
    let snapshot = query.exec();
    return {
      getSnapshot: () => snapshot,
      subscribe: (onChange) => {
        let initial = true;
        return query.subscribe((rows) => {
          snapshot = rows;
          if (initial) {
            initial = false;
            return;
          }
          onChange();
        });
      },
    };
  }, [query]);

  return useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot);
}
