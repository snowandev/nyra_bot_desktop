import { useState } from "react";
import { useNow } from "./useNow";

// Whole seconds since since (a Date.now() time) or, without it, since the component appeared; counting while active
export function useElapsedSeconds(active: boolean, since?: number) {
  const [mountedAt] = useState(() => Date.now());
  const now = useNow(1000, active);
  const startedAt = since ?? mountedAt;

  // After a pause the last tick is older than a new start until the next one: it never counts below zero
  return Math.floor(Math.max(0, now - startedAt) / 1000);
}
