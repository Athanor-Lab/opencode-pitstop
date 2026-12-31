import type { Status } from "./types.js";
import { warningOf } from "./words.js";

export interface News {
  title: string;
  message: string;
  /** Worth a system notification. */
  isForAway: boolean;
}

/**
 * Tells what changed since the last status, once: a limit that runs out, and the end of a stop.
 * The stop itself is a question, and OpenCode already tells those.
 */
export function createTeller() {
  /** Warnings already told, with the reset they were about. */
  const told = new Map<string, number | null>();
  let wasWaiting = false;

  /** With `shown`, only the end of a stop that held one of those sessions is told. */
  function read(status: Status, nowMs: number, shown?: readonly string[]): News[] {
    const news: News[] = [];
    for (const warning of status.warnings) {
      const name = `${warning.key} ${warning.label}`;
      if (told.has(name) && told.get(name) === warning.resetsAtMs) continue;
      told.set(name, warning.resetsAtMs);
      news.push({ title: "Pit stop ahead", message: warningOf(warning, status.settings, nowMs), isForAway: false });
    }
    if (wasWaiting && status.stops.length === 0) news.push({ title: "Pit stop over", message: "The agents go on", isForAway: true });
    const isWaiting = status.stops.some(({ sessions }) => sessions.some((id) => !shown || shown.includes(id)));
    wasWaiting = isWaiting || (wasWaiting && status.stops.length > 0);
    return news;
  }

  return { read };
}
