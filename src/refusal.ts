/** What a provider says when it refuses a request, because a limit is used up already. */

/** The part of OpenCode's error that is used here. */
export interface Refusal {
  type: string;
  /** How long the provider asks to wait. */
  retryAfterMs?: number | undefined;
}

const LIMITS = /^provider\.(rate-limit|quota|chatgpt-limit|chatgpt-workspace-limit|go-limit|free-limit|budget-limit)$/;
/** OpenCode tries again by itself after a short wait, for a limit of requests in a minute. */
const SHORT_MS = 2 * 60_000;

export const isRefusal = ({ type }: Refusal): boolean => LIMITS.test(type);

/** When the limit resets. Null when the provider doesn't say, and undefined when it's only a moment. */
export function resetOf({ retryAfterMs }: Refusal, nowMs: number): number | null | undefined {
  if (retryAfterMs === undefined) return null;
  return retryAfterMs > SHORT_MS ? nowMs + retryAfterMs : undefined;
}
