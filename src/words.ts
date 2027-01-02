/** What the windows say, in the terminal and in the desktop app. No UI here. */
import { CLAUDE_ID, DEFAULT_LIMIT, DEFAULT_SETTINGS, type Action, type Ending, type KnownLimit, type LimitName, type Status, type Stop, type Unread, type Warning } from "./types.js";

export interface Line {
  /** Whether requests are waiting, or the plugin has a problem. */
  isStop: boolean;
  text: string;
}

/** The line above the message box, or null when there is nothing to say. `shown` are the sessions on screen. */
export function lineOf(status: Status, nowMs: number, shown: readonly string[] = []): Line | null {
  // The one that holds a session on screen comes first.
  const stop = stopOn(status, shown) ?? status.stops[0];
  if (stop) return { isStop: true, text: [reasonOf(stop), endOf(stop, nowMs), waitingOf(stop)].filter(Boolean).join(" \u00b7 ") };
  if (status.isBlind) return { isStop: false, text: "Pit stop can't read your limits: add opencode-gauges" };
  const unread = unreadIn(status).find(({ sessions }) => sessions.some((id) => shown.includes(id)));
  return unread ? { isStop: false, text: unreadText(unread) } : null;
}

/** A server part of another version can leave them out. */
export const unreadIn = ({ unread }: Partial<Pick<Status, "unread">>): Unread[] => unread ?? [];

/** Whose limits can't be read, why, and what it means. */
export function unreadText({ key, provider, error }: Unread): string {
  const start = `Pit stop can't read ${provider}'s limits: ${whyOf(error, key === CLAUDE_ID)}. Your work won't stop before a limit`;
  if (key !== CLAUDE_ID) return start;
  if (error === "expired") return `${start}. To sign in again: claude auth login`;
  return error === "no_credentials" ? `${start}. To sign in: claude auth login` : start;
}

function whyOf(error: string, isClaude: boolean): string {
  switch (error) {
    case "expired":
      return isClaude ? "the login has expired" : "it refused the login";
    case "no_credentials":
      return isClaude ? "nobody is signed in to Claude Code" : "nobody is signed in";
    case "format":
      return "it sent an unknown answer";
    case "network":
      return "there is no answer";
    case "rate_limited":
      return "it was asked too often";
    default:
      return /^http_\d+$/.test(error) ? `it answered HTTP ${error.slice("http_".length)}` : "something went wrong";
  }
}

/** The stop that holds one of the given sessions. */
export const stopOn = ({ stops }: Status, shown: readonly string[]): Stop | undefined =>
  stops.find(({ sessions }) => sessions.some((id) => shown.includes(id)));

/** In place of the animation of a request that runs. */
export function shortOf({ untilMs }: Stop, nowMs: number): string {
  if (untilMs === null) return "stopped by you";
  return untilMs <= nowMs ? "goes on in a moment" : `stopped until ${clockOf(untilMs, nowMs)}`;
}

function reasonOf({ limit }: Stop): string {
  return limit ? `${nameOfLimit(limit)} is at ${percentOf(limit.percent)}` : "Stopped by you";
}

function endOf({ untilMs, sinceMs }: Stop, nowMs: number): string {
  if (untilMs === null) return `since ${clockOf(sinceMs, nowMs)}`;
  if (untilMs <= nowMs) return "goes on in a moment";
  return `goes on at ${clockOf(untilMs, nowMs)}, in ${spanOf(untilMs - nowMs)}`;
}

function waitingOf({ sessions }: Stop): string {
  // A stop by hand catches each session at its next request.
  if (sessions.length === 0) return "each agent stops after its current step";
  return `${sessions.length} ${sessions.length === 1 ? "agent waits" : "agents wait"}`;
}

/** What to tell once, when a limit is running out. */
export function warningOf({ provider, label, percent, resetsAtMs, next, settings }: Warning, nowMs: number): string {
  const start = `${nameOfLimit({ provider, label })} is at ${percentOf(percent)}.`;
  if (next === "wait") return `${start} At ${settings.stopAt}% your work stops, and goes on by itself at ${clockOf(resetsAtMs!, nowMs)}.`;
  if (next === "end") return `${start} At ${settings.stopAt}% your requests end, until it resets at ${clockOf(resetsAtMs!, nowMs)}.`;
  if (settings.action === "warn") return `${start} You chose only to be warned about it.`;
  if (resetsAtMs === null) return `${start} Nobody knows when it resets, so your work won't stop for it.`;
  return `${start} It resets in ${spanOf(resetsAtMs - nowMs)}, longer than you want to wait, so your work won't stop for it. /pitstop-settings can change that.`;
}

/** What to tell when a stop begins. Nothing is asked: the settings already say what happens. */
export function stopNewsOf({ limit, untilMs }: Stop, nowMs: number): string | null {
  if (!limit || untilMs === null) return null;
  return `${nameOfLimit(limit)} is at ${percentOf(limit.percent)}. Your work goes on by itself at ${clockOf(untilMs, nowMs)}.`;
}

export function endingOf({ provider, label, percent, resetsAtMs }: Ending, nowMs: number): string {
  const start = `${nameOfLimit({ provider, label })} is at ${percentOf(percent)}, and you chose to end requests there.`;
  return `${start} It resets at ${clockOf(resetsAtMs, nowMs)}. /pitstop-settings can change that.`;
}

/** "5-hour limit" stays as it is, and "Weekly · all models" becomes "weekly limit". */
function labelOf(label: string): string {
  const [first = "", ...others] = label.split("\u00b7").map((part) => part.trim());
  const name = first.replace(/ ?limit$/i, "").replace(/^[A-Z](?=[a-z])/, (letter) => letter.toLowerCase());
  const which = others.filter((part) => part !== "all models").join(" ");
  return `${name} limit${which ? ` for ${which}` : ""}`;
}

function percentOf(percent: number): string {
  return `${percent < 100 ? Math.min(99, Math.round(percent)) : 100}%`;
}

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const pad = (value: number) => String(value).padStart(2, "0");

/** "14:00", or "Fri 14:00" on another day. */
export function clockOf(ms: number, nowMs: number): string {
  const time = new Date(ms);
  const clock = `${pad(time.getHours())}:${pad(time.getMinutes())}`;
  return time.toDateString() === new Date(nowMs).toDateString() ? clock : `${WEEKDAYS[time.getDay()]} ${clock}`;
}

/** The two biggest units, rounded down as opencode-gauges does: "4d 16h", "2h 10m", "5m". */
export function spanOf(ms: number): string {
  const minutes = Math.max(1, Math.floor(ms / 60_000));
  const hours = Math.floor(minutes / 60);
  const [big, small] =
    hours >= 24
      ? [`${Math.floor(hours / 24)}d`, hours % 24 && `${hours % 24}h`]
      : [hours && `${hours}h`, minutes % 60 && `${minutes % 60}m`];
  return [big, small].filter(Boolean).join(" ");
}

/** "Claude's weekly limit for Fable". */
export const nameOfLimit = ({ provider, label }: LimitName): string => `${provider}'s ${labelOf(label)}`;

/** "Weekly limit for Fable", for every provider that has one. */
export function titleOf({ label }: Pick<KnownLimit, "label">): string {
  const text = labelOf(label);
  return text[0]!.toUpperCase() + text.slice(1);
}

export interface Choice<T> {
  value: T;
  title: string;
}
const choices = <T>(standard: T, titles: ReadonlyArray<readonly [T, string]>): Array<Choice<T>> =>
  titles.map(([value, title]) => ({ value, title: value === standard ? `${title} (default)` : title }));

export const ACTION_CHOICES = choices<Action>(DEFAULT_LIMIT.action, [
  ["wait", "Wait for the reset, then go on by itself"],
  ["end", "End the request"],
  ["warn", "Don't stop, only warn me"],
]);
/** Beside a title, where there is little room. */
export const SHORT_ACTIONS: Record<Action, string> = { wait: "wait, then go on", end: "end the request", warn: "only warn me" };
export const STOP_CHOICES = choices(DEFAULT_LIMIT.stopAt, [99, 97, 95, 90, 80, 70, 50].map((value) => [value, `At ${value}%`] as const));
export const WAIT_CHOICES = choices<number | null>(DEFAULT_LIMIT.maxWaitHours, [
  [5, "Up to 5 hours"],
  [24, "Up to 24 hours"],
  [72, "Up to 3 days"],
  [null, "As long as it takes"],
]);
export const WARN_CHOICES = choices(DEFAULT_SETTINGS.warnBefore, [
  [15, "15 points before"],
  [7, "7 points before"],
  [3, "3 points before"],
  [0, "No early warning"],
]);
/** Also for a value that isn't among the choices, written in the file by hand. */
export const titleIn = <T>(list: ReadonlyArray<Choice<T>>, value: T): string =>
  list.find((choice) => choice.value === value)?.title.replace(" (default)", "") ?? String(value);

/** A 5-hour limit always resets soon, so there is no wait to choose. */
export const canBeFar = ({ kind }: Pick<KnownLimit, "kind">): boolean => !/^\d-hour/.test(kind);

/** What a limit does, beside its name in a list, where there is little room. */
export function summaryOf(limit: KnownLimit): string {
  const { action, stopAt, maxWaitHours } = limit.settings;
  if (action === "warn") return "only warns";
  if (action === "end") return `ends requests at ${stopAt}%`;
  if (!canBeFar(limit) || maxWaitHours === null) return `stops at ${stopAt}%, then goes on`;
  return `stops at ${stopAt}%, waits up to ${maxWaitHours < 48 ? `${maxWaitHours}h` : `${Math.round(maxWaitHours / 24)}d`}`;
}

/** "Claude 24%, ChatGPT 3%". */
export const usedOf = ({ used }: KnownLimit): string =>
  used.length ? `${used.map(({ provider, percent }) => `${provider} ${percentOf(percent)}`).join(", ")} used` : "None of your plans has it now";
