import { loadTokenRatios, saveTokenRatio } from "@/shared/storage/settings";

// Before a request goes out its size is estimated by its characters; the provider counts the real tokens after. Each
// reply compares both for its model, so the next estimates measure against a context in the same units. One ratio per
// model: tokenizers differ, and so do the languages and code each one is used with.

// A short request says little: its fixed parts weigh more than what changes
const MIN_SAMPLE_TOKENS = 1000;
// Outside this the count isn't of the same text (a provider that reported only part of the prompt): not learned
const MIN_RATIO = 0.4;
const MAX_RATIO = 2.5;
// Each reply moves it this share of the way, so one odd request doesn't swing it
const WEIGHT = 0.3;

export function nextRatio(previous: number | undefined, estimated: number, real: number) {
  if (estimated < MIN_SAMPLE_TOKENS || real <= 0) return undefined;
  const sample = real / estimated;
  if (sample < MIN_RATIO || sample > MAX_RATIO) return undefined;
  const next = previous === undefined ? sample : previous + (sample - previous) * WEIGHT;
  return Math.round(next * 1000) / 1000;
}

export const tokenRatioOf = (modelId: string) => loadTokenRatios()[modelId] ?? 1;

// A context of real tokens, in the units the estimates count: with a ratio below 1 the estimates run high, so more of
// them fit
export function asEstimated(tokens: number, ratio: number): number;
export function asEstimated(tokens: number | undefined, ratio: number): number | undefined;
export function asEstimated(tokens: number | undefined, ratio: number) {
  return tokens === undefined ? undefined : Math.floor(tokens / ratio);
}

export function recordTokens(modelId: string, estimated: number, real: number) {
  const ratio = nextRatio(loadTokenRatios()[modelId], estimated, real);
  if (ratio !== undefined) saveTokenRatio(modelId, ratio);
}
