/** What the windows say, in the terminal and in the desktop app. No UI here. */
import { DEFAULT_SETTINGS, type Settings, type Status, type Stop, type Warning } from "./types.js";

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

export const GO_ON = "go-on";
export const CANCEL = "cancel";

/** What a session says while its request waits. It stays still, so it doesn't count down. */
export function questionOf(stop: Stop, nowMs: number) {
  const { limit, untilMs } = stop;
  return {
    title: "Pit stop",
    // Not in the title, because the desktop app doesn't show it.
    text: [
      `Your request has been stopped${untilMs === null ? "" : ` until ${clockOf(untilMs, nowMs)}`}.`,
      limit
        ? `${reasonOf(stop)}. Nothing is running. It goes on by itself when the limit resets, so you can leave this open.`
        : "You stopped the agents. Nothing is running. It waits here until you let it go on.",
    ].join("\n"),
    options: [
      { value: GO_ON, label: "Go on now", description: limit ? "Use what is left of the limit" : "Every stopped agent goes on" },
      { value: CANCEL, label: "Cancel the request", description: "The same as Esc" },
    ],
  };
}

function reasonOf({ limit }: Stop): string {
  return limit ? `${limit.provider}'s ${labelOf(limit.label)} is at ${percentOf(limit.percent)}` : "Stopped by you";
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
export function warningOf({ provider, label, percent, resetsAtMs, isStopping }: Warning, settings: Settings, nowMs: number): string {
  const start = `${provider}'s ${labelOf(label)} is at ${percentOf(percent)}.`;
  if (isStopping && resetsAtMs !== null)
    return `${start} At ${settings.stopAt}% the agents stop, and go on at ${clockOf(resetsAtMs, nowMs)}.`;
  if (resetsAtMs === null) return `${start} Nobody knows when it resets, so the agents won't stop.`;
  return `${start} It resets in ${spanOf(resetsAtMs - nowMs)}, too late to wait, so the agents won't stop.`;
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

export const WAIT_CHOICES = [5, 12, 24, 72, 168].map((value) => ({
  value,
  title: `${value < 72 ? `${value} hours` : value === 168 ? "A week" : `${value / 24} days`}${value === DEFAULT_SETTINGS.maxWaitHours ? " (default)" : ""}`,
}));

/** The settings that follow from a choice of `STOP_CHOICES`. */
export const settingsFor = (stopAt: number): Partial<Settings> => (stopAt === 0 ? { isOn: false } : { isOn: true, stopAt });
export const choiceOf = ({ isOn, stopAt }: Settings): number => (isOn ? stopAt : 0);
