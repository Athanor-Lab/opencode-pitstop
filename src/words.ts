/** What the windows say, in the terminal and in the desktop app. No UI here. */
import { DEFAULT_SETTINGS, SOON_HOURS, type KnownLimit, type Rule, type Settings, type Status, type Stop, type Warning } from "./types.js";

export interface Line {
  /** Whether requests are waiting, or the plugin has a problem. */
  isStop: boolean;
  text: string;
}

/**
 * The line above the message box, or null when there is nothing to say. `shown` are the sessions
 * on screen: one of them that waits has a question instead.
 */
export function lineOf(status: Status, nowMs: number, shown: readonly string[] = []): Line | null {
  if (status.stops.some(({ asked }) => asked.some((id) => shown.includes(id)))) return null;
  // The one that holds a session on screen comes first.
  const stop = status.stops.find(({ sessions }) => sessions.some((id) => shown.includes(id))) ?? status.stops[0];
  if (stop) return { isStop: true, text: [reasonOf(stop), endOf(stop, nowMs), waitingOf(stop)].filter(Boolean).join(" \u00b7 ") };
  if (status.isBlind) return { isStop: false, text: "opencode-pitstop needs opencode-gauges to know your limits" };
  return null;
}

export const OPTIONS = "options";
export const WAIT = "wait";
export const GO_ON = "go-on";
export const CANCEL = "cancel";

/**
 * What a session says while its request waits. There is nothing to do, so the choices stay behind
 * one more step, for who looks for them. It stays still, so it doesn't count down.
 */
export function questionOf(stop: Stop, nowMs: number, hasOptions = false) {
  const { limit, untilMs } = stop;
  // Not in the title, because the desktop app doesn't show it.
  const say = (first: string, second: string) => `${first}\n${second}`;
  const cancel = { value: CANCEL, label: "Cancel the request", description: "Nothing is sent" };
  if (!limit || untilMs === null)
    return {
      text: say("Your request has been stopped.", "You used /pitstop, so it waits here until you let it go on."),
      options: [{ value: GO_ON, label: "Go on now", description: "With everything else that you stopped" }, cancel],
    };
  const time = clockOf(untilMs, nowMs);
  const stopped = `Your request has been stopped until ${time}.`;
  if (!hasOptions)
    return {
      text: say(stopped, `${nameOfLimit(limit)} is almost used up. You don't have to do anything: it goes on by itself.`),
      options: [{ value: OPTIONS, label: "Show the options", description: "Only if you don't want to wait" }],
    };
  const left = Math.round(100 - limit.percent);
  return {
    text: say(stopped, "What would you like to do?"),
    // The first one is what Enter does.
    options: [
      { value: WAIT, label: "Keep waiting", description: `It goes on by itself at ${time}` },
      { value: GO_ON, label: "Go on now", description: left > 0 ? `Uses the last ${left}% of the limit` : "The limit is used up, so it can fail" },
      cancel,
    ],
  };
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
export function warningOf({ provider, label, percent, resetsAtMs, isStopping, rule }: Warning, settings: Settings, nowMs: number): string {
  const start = `${nameOfLimit({ provider, label })} is at ${percentOf(percent)}.`;
  if (isStopping && resetsAtMs !== null)
    return `${start} At ${settings.stopAt}% your work stops, and goes on by itself at ${clockOf(resetsAtMs, nowMs)}.`;
  if (rule === "never") return `${start} You chose only to be warned about it.`;
  if (resetsAtMs === null) return `${start} Nobody knows when it resets, so your work won't stop for it.`;
  return `${start} It resets in ${spanOf(resetsAtMs - nowMs)}, too late to wait, so your work won't stop for it. /pitstop-settings can change that.`;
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

/** The two biggest units: "4d 16h", "2h 10m", "5m". */
export function spanOf(ms: number): string {
  const minutes = Math.max(1, Math.ceil(ms / 60_000));
  const hours = Math.floor(minutes / 60);
  const [big, small] =
    hours >= 24
      ? [`${Math.floor(hours / 24)}d`, hours % 24 && `${hours % 24}h`]
      : [hours && `${hours}h`, minutes % 60 && `${minutes % 60}m`];
  return [big, small].filter(Boolean).join(" ");
}

/** 0 turns the stop off. */
export const STOP_CHOICES = [99, 97, 95, 90, 80, 0].map((value) => ({
  value,
  title: `${value === 0 ? "Never, only when I ask" : `At ${value}% of a limit`}${value === DEFAULT_SETTINGS.stopAt ? " (default)" : ""}`,
}));

export const RULE_CHOICES: ReadonlyArray<{ value: Rule; title: string; short: string }> = [
  { value: "soon", title: `Stop if it resets within ${SOON_HOURS} hours (default)`, short: `stops within ${SOON_HOURS}h` },
  { value: "always", title: "Always stop, and wait", short: "always stops" },
  { value: "never", title: "Never stop, only warn me", short: "only warns" },
];
/** Beside the limit's name in a list, where there is little room. */
export const ruleText = (rule: Rule): string => RULE_CHOICES.find(({ value }) => value === rule)!.short;

/** "Claude's weekly limit for Fable". */
export const nameOfLimit = ({ provider, label }: Pick<KnownLimit, "provider" | "label">): string => `${provider}'s ${labelOf(label)}`;

/** The settings that follow from a choice of `STOP_CHOICES`. */
export const settingsFor = (stopAt: number): Partial<Settings> => (stopAt === 0 ? { isOn: false } : { isOn: true, stopAt });
export const choiceOf = ({ isOn, stopAt }: Settings): number => (isOn ? stopAt : 0);
