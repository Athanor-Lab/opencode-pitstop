import type { Status } from "./types.js";
import { lineOf, warningOf } from "./words.js";

export interface News {
  title: string;
  message: string;
  isImportant: boolean;
  /** Worth a system notification. Only the windows that show one of the agents say these. */
  isForAway: boolean;
}

/** Tells what changed since the last status, once: a limit that runs out, a stop, and going on. */
export function createTeller() {
  /** Warnings already told, with the reset they were about. */
  const told = new Map<string, number | null>();
  /** The stops of the last status that held an agent on screen. */
  let held = new Set<string>();
  let isFirst = true;

  function read(status: Status, nowMs: number, isOnScreen: (sessions: readonly string[]) => boolean): News[] {
    const news: News[] = [];
    for (const warning of status.warnings) {
      const name = `${warning.key} ${warning.label}`;
      if (told.has(name) && told.get(name) === warning.resetsAtMs) continue;
      told.set(name, warning.resetsAtMs);
      news.push({ title: "Pit stop ahead", message: warningOf(warning, status.settings, nowMs), isImportant: false, isForAway: false });
    }

    const stops = status.stops.filter(({ sessions }) => isOnScreen(sessions));
    for (const stop of stops) {
      // A window that opens during a stop already has the line that tells it.
      if (held.has(stop.key) || isFirst || !stop.limit) continue;
      news.push({ title: "Pit stop", message: lineOf({ ...status, stops: [stop] }, nowMs)!.text, isImportant: true, isForAway: true });
    }
    const isOver = [...held].some((key) => !status.stops.some((stop) => stop.key === key));
    if (isOver && status.stops.length === 0) news.push({ title: "Pit stop over", message: "The agents go on", isImportant: false, isForAway: true });
    held = new Set([...stops.map(({ key }) => key), ...[...held].filter((key) => status.stops.some((stop) => stop.key === key))]);
    isFirst = false;
    return news;
  }

  return { read };
}
