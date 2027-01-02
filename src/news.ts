import type { Status } from "./types.js";
import { endingOf, stopNewsOf, stopOn, unreadIn, unreadText, warningOf } from "./words.js";

export interface News {
  title: string;
  message: string;
  /** Worth a system notification. */
  isForAway: boolean;
}

/** Who is away doesn't need to know about a shorter stop. */
const BRIEF_MS = 15 * 60_000;

/** Tells what changed since the last status, once: a limit that runs out or can't be read, a stop and its end, a request that ended. */
export function createTeller() {
  /** Warnings already told, with the reset they were about. */
  const told = new Map<string, number | null>();
  /** The providers that can't be read, until they are again. */
  let toldUnread: string[] = [];
  let wasWaiting = false;
  /** The reset that the last told stop waits for. */
  let toldStop = "";
  let wasLong = false;
  /** Null until the first status: what ended before the window opened is old news. */
  let toldEndingMs: number | null = null;

  /** With `shown`, only what happens to one of those sessions is told. */
  function read(status: Status, nowMs: number, shown?: readonly string[]): News[] {
    const news: News[] = [];
    for (const warning of status.warnings) {
      const { name } = warning;
      if (told.has(name) && told.get(name) === warning.resetsAtMs) continue;
      told.set(name, warning.resetsAtMs);
      news.push({ title: "Pit stop ahead", message: warningOf(warning, nowMs), isForAway: false });
    }
    const { ended, stops } = status;
    const isShown = (sessionID: string) => !shown || shown.includes(sessionID);
    const unread = unreadIn(status);
    for (const item of unread.filter(({ key }) => !toldUnread.includes(key)))
      news.push({ title: "Limits can't be read", message: unreadText(item), isForAway: item.sessions.some(isShown) });
    toldUnread = unread.map(({ key }) => key);
    const endedMs = ended?.atMs ?? 0;
    if (ended && toldEndingMs !== null && endedMs > toldEndingMs && isShown(ended.sessionID))
      news.push({ title: "Request ended", message: endingOf(ended, nowMs), isForAway: true });
    toldEndingMs = endedMs;

    const stop = shown ? stopOn(status, shown) : stops.find(({ sessions }) => sessions.length > 0);
    const message = stop && stopNewsOf(stop, nowMs);
    const isLong = stop !== undefined && (stop.untilMs === null || stop.untilMs - stop.sinceMs > BRIEF_MS);
    const name = stop ? `${stop.key} ${stop.untilMs}` : "";
    if (message && name !== toldStop) news.push({ title: "Pit stop", message, isForAway: isLong });
    if (stop) [toldStop, wasLong] = [name, isLong];
    if (wasWaiting && stops.length === 0) news.push({ title: "Pit stop over", message: "The agents go on", isForAway: wasLong });
    // An interrupted request leaves its stop empty, and doesn't go on.
    wasWaiting = stop !== undefined;
    return news;
  }

  return { read };
}
