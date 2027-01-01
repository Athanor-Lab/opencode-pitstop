import { readLimits } from "./limits.js";
import type { Ask } from "./pit.js";

/** Answers as opencode-gauges does, whoever it is. */
export type Answer = (id: string, maxAgeMs: number | null) => Promise<unknown>;

/**
 * Asks opencode-gauges, so that the limits on screen and the ones used here are the same. Where
 * it isn't loaded, its own reader comes along as a dependency. Throws when there is neither.
 */
export function createAsk(gauges: Answer, loadReader: () => Promise<Answer>): Ask {
  let reader: Promise<Answer | null> | undefined;
  return async (id, maxAgeMs) => {
    try {
      return readLimits(await gauges(id, maxAgeMs));
    } catch (error) {
      const read = await (reader ??= loadReader().catch(() => null));
      if (!read) throw error;
      return readLimits(await read(id, maxAgeMs));
    }
  };
}
