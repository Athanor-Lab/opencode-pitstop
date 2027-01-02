import { readLimits } from "./limits.js";
import type { Ask } from "./pit.js";

/** Answers as opencode-gauges does, whoever it is. */
export interface Answer {
  (id: string, maxAgeMs: number | null): Promise<unknown>;
  /** Takes the limits that came with a reply. Only a newer reader can. */
  hear?(sessionID: string, native: unknown): Promise<void>;
}

interface Sources {
  /** The plugin, over RPC. */
  gauges: Answer;
  /** Whether the user has that plugin, also if it doesn't answer. Null while the plugins start. */
  hasGauges: () => Promise<boolean | null>;
  /** Its reader, which comes along as a dependency and reads sign-ins in here. */
  loadReader: () => Promise<Answer>;
}

/**
 * Asks opencode-gauges, so that the limits on screen and the ones used here are the same. Only
 * who doesn't have it gets its reader instead. Throws when nobody can answer.
 */
export function createAsk({ gauges, hasGauges, loadReader }: Sources): Ask & Required<Pick<Answer, "hear">> {
  let hasAnswered = false;
  let reader: Promise<Answer | null> | undefined;
  const ask: Ask = async (id, maxAgeMs) => {
    try {
      const answer = await gauges(id, maxAgeMs);
      hasAnswered = true;
      return readLimits(answer, id);
    } catch (error) {
      // With a doubt, it's there: a request without limits is better than reading a sign-in here too.
      const isThere = hasAnswered || (await hasGauges().catch(() => true));
      if (isThere === null) return null;
      if (isThere) throw error;
      const read = await (reader ??= loadReader().catch(() => null));
      if (!read) throw error;
      return readLimits(await read(id, maxAgeMs), id);
    }
  };
  // opencode-gauges hears the replies by itself.
  const hear = async (sessionID: string, native: unknown) => void (await (await reader)?.hear?.(sessionID, native));
  return Object.assign(ask, { hear });
}
