import { useSyncExternalStore } from "react";
import { decisionStore } from "@/shared/lib/decisions";

// Between a reply's tasks and their card: letting them run with a paid API, and stopping one while the rest go on

const consents = decisionStore<boolean>();

// Settles with the user's choice, or with no if the reply stops first
export const waitForConsent = (id: string, signal: AbortSignal) => consents.wait(id, signal, false);

export const decideTasks = (id: string, run: boolean) => consents.decide(id, run);

export function useAwaitingConsent(id: string) {
  const read = () => consents.isWaiting(id);
  return useSyncExternalStore(consents.subscribe, read, read);
}

const running = new Map<string, AbortController>();
const listeners = new Set<() => void>();
const notify = () => listeners.forEach((listener) => listener());

export function trackTask(id: string, controller: AbortController) {
  running.set(id, controller);
  notify();
}

export function untrackTask(id: string) {
  running.delete(id);
  notify();
}

export const stopTask = (id: string) => running.get(id)?.abort();

// Whether the task still runs in this window: false for one stored from an earlier session
export function useCanStopTask(id: string) {
  const read = () => running.has(id);
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    read,
    read,
  );
}
