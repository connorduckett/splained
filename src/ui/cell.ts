import { useSyncExternalStore } from "react";

/** A value outside React that components can subscribe to. */
export function cell<T>(value: T) {
  const subs = new Set<() => void>();
  return {
    get: () => value,
    set(v: T) { value = v; for (const f of subs) f(); },
    use: () => useSyncExternalStore((f) => { subs.add(f); return () => subs.delete(f); }, () => value),
  };
}
