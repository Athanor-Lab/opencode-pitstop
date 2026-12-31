import { expect, test } from "bun:test";
import { BY_HAND, DEFAULT_SETTINGS, type Status, type Stop } from "./types.js";
import { choiceOf, clockOf, lineOf, nameOfLimit, questionOf, RULE_CHOICES, ruleText, settingsFor, spanOf, STOP_CHOICES, warningOf } from "./words.js";

const NOW = new Date(2026, 11, 31, 12, 0).getTime();
const HOUR = 3_600_000;
const stop = (changes: Partial<Stop> = {}): Stop => ({
  key: "claude-agent/five",
  limit: { provider: "Claude", label: "5-hour limit", percent: 97.6 },
  sinceMs: NOW,
  untilMs: NOW + 2 * HOUR + 600_000,
  sessions: ["main", "child"],
  asked: [],
  ...changes,
});
const status = (stops: Stop[], isBlind = false): Status => ({ settings: DEFAULT_SETTINGS, stops, warnings: [], limits: [], isBlind });
const text = (stops: Stop[], sessionID?: string, now = NOW) => lineOf(status(stops), now, sessionID ? [sessionID] : [])?.text;

test("the line tells why, until when and who waits", () => {
  expect(text([stop()])).toBe("Claude's 5-hour limit is at 98% \u00b7 goes on at 14:10, in 2h 10m \u00b7 2 agents wait");
  expect(text([stop({ sessions: ["main"] })])).toEndWith("1 agent waits");
  expect(text([stop()], "main", NOW + 3 * HOUR)).toContain("goes on in a moment");
  expect(text([])).toBeUndefined();
});

test("a stop by hand says so, also before anyone waits", () => {
  const byHand = stop({ key: BY_HAND, limit: null, untilMs: null, sessions: [] });
  expect(text([byHand])).toBe("Stopped by you \u00b7 since 12:00 \u00b7 each agent stops after its current step");
});

test("the session on screen comes first", () => {
  const other = stop({ limit: { provider: "ChatGPT", label: "Weekly", percent: 99 }, sessions: ["other"] });
  expect(text([stop(), other], "other")).toStartWith("ChatGPT's weekly limit is at 99%");
  expect(text([stop(), other], "elsewhere")).toStartWith("Claude's 5-hour limit");
});

test("there is no line where a question already tells it", () => {
  const asked = stop({ asked: ["child"] });
  expect(lineOf(status([asked]), NOW, ["main", "child"])).toBeNull();
  expect(lineOf(status([asked]), NOW, ["other"])?.isStop).toBe(true);
});

test("a stopped request says until when, and that there is nothing to do", () => {
  expect(questionOf(stop(), NOW)).toMatchObject({
    text: "Your request has been stopped until 14:10.\nClaude's 5-hour limit is almost used up. You don't have to do anything: it goes on by itself.",
    options: [{ label: "Show the options" }],
  });
  const labels = (percent: number) =>
    questionOf(stop({ limit: { provider: "Claude", label: "5-hour limit", percent } }), NOW, true).options.map(({ label, description }) => `${label}: ${description}`);
  // Enter, which takes the first one, changes nothing.
  expect(labels(97.6)).toEqual(["Keep waiting: It goes on by itself at 14:10", "Go on now: Uses the last 2% of the limit", "Cancel the request: Nothing is sent"]);
  expect(labels(100)[1]).toBe("Go on now: The limit is used up, so it can fail");
  expect(questionOf(stop({ limit: null, untilMs: null }), NOW)).toMatchObject({
    text: "Your request has been stopped.\nYou used /pitstop, so it waits here until you let it go on.",
    options: [{ label: "Go on now" }, { label: "Cancel the request" }],
  });
});

test("says what is missing, but a stop is more important", () => {
  expect(lineOf(status([], true), NOW)).toEqual({ isStop: false, text: "opencode-pitstop needs opencode-gauges to know your limits" });
  expect(lineOf(status([stop()], true), NOW)?.isStop).toBe(true);
});

test("a warning tells what is going to happen", () => {
  const warning = { name: "claude-agent/week", rule: "soon" as const, provider: "Claude", label: "Weekly \u00b7 all models", percent: 91 };
  const tell = (resetsAtMs: number | null, isStopping: boolean) => warningOf({ ...warning, resetsAtMs, isStopping }, DEFAULT_SETTINGS, NOW);
  expect(tell(NOW + 2 * HOUR, true)).toBe("Claude's weekly limit is at 91%. At 97% your work stops, and goes on by itself at 14:00.");
  expect(tell(NOW + 112 * HOUR, false)).toBe("Claude's weekly limit is at 91%. It resets in 4d 16h, too late to wait, so your work won't stop for it. /pitstop-settings can change that.");
  expect(tell(null, false)).toBe("Claude's weekly limit is at 91%. Nobody knows when it resets, so your work won't stop for it.");
  expect(warningOf({ ...warning, resetsAtMs: NOW + HOUR, isStopping: false, rule: "never" }, DEFAULT_SETTINGS, NOW)).toBe(
    "Claude's weekly limit is at 91%. You chose only to be warned about it.",
  );
  expect(warningOf({ ...warning, label: "Weekly \u00b7 Fable", resetsAtMs: null, isStopping: false }, DEFAULT_SETTINGS, NOW)).toStartWith("Claude's weekly limit for Fable");
});

test("times", () => {
  expect(clockOf(NOW + 24 * HOUR, NOW)).toBe("Fri 12:00");
  expect([spanOf(1), spanOf(HOUR), spanOf(26 * HOUR), spanOf(48 * HOUR)]).toEqual(["1m", "1h", "1d 2h", "2d"]);
});

test("the choices hold the default settings, and can be read back", () => {
  expect(STOP_CHOICES.filter(({ title }) => title.endsWith("(default)"))).toEqual([{ value: 97, title: "At 97% of a limit (default)" }]);
  expect(RULE_CHOICES.map(({ title }) => title)).toEqual([
    "Stop if it resets within 24 hours (default)",
    "Always stop, and wait",
    "Never stop, only warn me",
  ]);
  expect(ruleText("always")).toBe("always stops");
  expect(nameOfLimit({ provider: "Claude", label: "Weekly \u00b7 Fable" })).toBe("Claude's weekly limit for Fable");
  for (const { value } of STOP_CHOICES) expect(choiceOf({ ...DEFAULT_SETTINGS, ...settingsFor(value) })).toBe(value);
});
