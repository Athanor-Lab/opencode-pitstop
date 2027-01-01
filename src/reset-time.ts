/** Finds in a provider's answer when a limit resets, for those that only write it in words. */

const SECOND = 1_000;
const MINUTE = 60 * SECOND;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
/** Anything later is more likely a wrong reading. */
const LATEST = 32 * DAY;

const UNITS: Record<string, number> = { d: DAY, h: HOUR, m: MINUTE, s: SECOND };
/** A time counts only right after one of these: "50 requests in 24 hours" is the limit, not the wait. */
const WORD = String.raw`\b(?:again|retry|resets?|wait|until|available|back|renews?|resumes?)\b[^\d.]{0,24}?`;
/** "2h 30m", "1 hour and 5 minutes", "45 min", "3600 seconds", "1.5 hours". */
const SPAN = new RegExp(String.raw`${WORD}((?:\d+(?:\.\d+)?\s*(?:days?|hours?|hrs?|minutes?|mins?|seconds?|secs?|[dhms])\b(?:\s*,?\s*(?:and\s+)?)?)+)`, "i");
const PART = /(\d+(?:\.\d+)?)\s*([dhms])/gi;
/** "2026-12-31T14:00:00Z", "2026-12-31 14:00:00 UTC", "2026-12-31 14:00". */
const DATE = /(\d{4}-\d\d-\d\d)[T ](\d\d:\d\d(?::\d\d)?)(?:\.\d+)?\s*(Z|UTC|GMT|[+-]\d\d:?\d\d)?/;
const DATE_IN_WORDS = new RegExp(WORD + DATE.source, "i");
/** "after 08:42", "resets 3pm (Europe/Rome)", "at 13:08 UTC". A bare hour needs "am" or "pm". */
const CLOCK = new RegExp(
  String.raw`${WORD}(\d{1,2})(?::(\d\d)(?::\d\d)?)?\s*([ap]\.?m\b\.?)?\s*\(?(Z\b|UTC|GMT|[A-Z][A-Za-z]+(?:\/[A-Za-z_-]+)+)?`,
  "i",
);
/** Fields of an error's JSON: a moment, in seconds, milliseconds or as a date, or how many seconds are left. */
const MOMENT = /"(?:resets?_?at|resets?_?time|next_?reset(?:_?at)?)"\s*:\s*"?([^",}\s][^",}]*)/i;
const LEFT = /"(?:resets?_?in(?:_?seconds)?|resets?_?after_?seconds|retry_?after(?:_?seconds)?)"\s*:\s*"?(\d+(?:\.\d+)?)"?\s*[,}]/i;

/** Null when it isn't there, or makes no sense. */
export function findReset(message: string, body: string | undefined, nowMs: number): number | null {
  const found = (body && fromFields(body, nowMs)) || fromWords(message, nowMs) || (body && fromWords(body, nowMs)) || null;
  return found !== null && found > nowMs && found < nowMs + LATEST ? found : null;
}

function fromFields(body: string, nowMs: number): number | null {
  // JSON inside JSON comes with its quotes escaped.
  const text = body.replaceAll("\\\"", '"');
  const moment = MOMENT.exec(text)?.[1];
  if (moment !== undefined) {
    const number = Number(moment);
    if (!Number.isFinite(number)) return dateIn(moment);
    return number < 1e11 ? number * SECOND : number;
  }
  const left = LEFT.exec(text)?.[1];
  return left === undefined ? null : nowMs + Number(left) * SECOND;
}

function fromWords(text: string, nowMs: number): number | null {
  const date = dateIn(DATE_IN_WORDS.exec(text)?.[0] ?? "");
  if (date !== null) return date;
  const span = SPAN.exec(text)?.[1];
  if (span !== undefined) {
    const total = [...span.matchAll(PART)].reduce((sum, [, count, unit]) => sum + Number(count) * UNITS[unit!.toLowerCase()]!, 0);
    return nowMs + total;
  }
  return clockIn(text, nowMs);
}

/** Without a zone it's UTC, as servers write it. */
function dateIn(text: string): number | null {
  const [found, day, time, zone = "Z"] = DATE.exec(text) ?? [];
  if (!found) return null;
  const ms = Date.parse(`${day}T${time}${/^(UTC|GMT)$/.test(zone) ? "Z" : zone}`);
  return Number.isFinite(ms) ? ms : null;
}

/** The next time that a clock shows that hour. Without a zone it's the clock of this computer. */
function clockIn(text: string, nowMs: number): number | null {
  const [found, hours, minutes, half, zone] = CLOCK.exec(text) ?? [];
  if (!found || (minutes === undefined && half === undefined)) return null;
  let hour = Number(hours);
  if (half) hour = (hour % 12) + (half.toLowerCase().startsWith("p") ? 12 : 0);
  if (hour > 23 || Number(minutes ?? 0) > 59) return null;
  const offset = offsetOf(zone, nowMs);
  if (offset === null) return null;
  const midnight = Math.floor((nowMs + offset) / DAY) * DAY - offset;
  const ms = midnight + hour * HOUR + Number(minutes ?? 0) * MINUTE;
  return ms > nowMs ? ms : ms + DAY;
}

/** How far a zone's clock is from UTC. Null when nobody knows the zone. */
function offsetOf(zone: string | undefined, nowMs: number): number | null {
  if (zone === undefined) return -new Date(nowMs).getTimezoneOffset() * MINUTE;
  if (/^(Z|UTC|GMT)$/i.test(zone)) return 0;
  try {
    const format = new Intl.DateTimeFormat("en-US", {
      timeZone: zone, hourCycle: "h23", year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric", second: "numeric",
    });
    const part = Object.fromEntries(format.formatToParts(nowMs).map(({ type, value }) => [type, Number(value)]));
    return Date.UTC(part["year"]!, part["month"]! - 1, part["day"], part["hour"], part["minute"], part["second"]) - Math.floor(nowMs / SECOND) * SECOND;
  } catch {
    return null;
  }
}
