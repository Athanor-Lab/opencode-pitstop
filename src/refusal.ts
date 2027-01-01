import { findReset } from "./reset-time.js";

/** What a provider says when it refuses a request, because a limit is used up already. */

/** The part of OpenCode's error that is used here. */
export interface Refusal {
  type: string;
  /** How long the provider asks to wait. */
  retryAfterMs?: number | undefined;
  message: string;
  response?: { body: string } | undefined;
}

const LIMITS = /^provider\.(rate-limit|quota|chatgpt-limit|chatgpt-workspace-limit|go-limit|free-limit|budget-limit)$/;
/** OpenCode tries again by itself after a wait as short as this. */
const SHORT_MS = 60_000;

export const isRefusal = ({ type }: Pick<Refusal, "type">): boolean => LIMITS.test(type);

/** When the limit resets. Null when the provider doesn't say, and undefined when it's only a moment. */
export function resetOf({ retryAfterMs, message, response }: Refusal, nowMs: number): number | null | undefined {
  // Some providers write it only in the message.
  const resetsAtMs = retryAfterMs === undefined ? findReset(message, response?.body, nowMs) : nowMs + retryAfterMs;
  if (resetsAtMs === null) return null;
  return resetsAtMs - nowMs > SHORT_MS ? resetsAtMs : undefined;
}
