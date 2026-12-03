/**
 * One transaction at a time per action. A second tap on the same control —
 * or on a second control for the same policy — joins the request that is
 * already running instead of sending another transaction.
 */
import { useSyncExternalStore } from "react";

const flights = new Map<string, Promise<unknown>>();
const listeners = new Set<() => void>();

const emit = () => listeners.forEach((l) => l());

/** Run `fn` unless `key` is already running; then return the running promise. */
export function singleFlight<T>(key: string, fn: () => Promise<T>): Promise<T> {
  const running = flights.get(key) as Promise<T> | undefined;
  if (running) return running;
  let p: Promise<T>;
  try {
    p = Promise.resolve(fn());
  } catch (e) {
    p = Promise.reject(e);
  }
  const tracked = p.finally(() => {
    if (flights.get(key) === tracked) flights.delete(key);
    emit();
  });
  flights.set(key, tracked);
  emit();
  return tracked;
}

export const isInFlight = (key: string): boolean => flights.has(key);

/** How many actions are running, optionally only those whose key starts with `prefix`. */
export function inFlightCount(prefix = ""): number {
  let n = 0;
  for (const k of flights.keys()) if (k.startsWith(prefix)) n++;
  return n;
}

/** Subscribe to starts and finishes (for `useSyncExternalStore`). */
export function subscribeInFlight(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** True while any wallet transaction ("tx:" flight) is running. */
export function useTxBusy(): boolean {
  return useSyncExternalStore(
    subscribeInFlight,
    () => inFlightCount("tx:") > 0,
    () => false,
  );
}
