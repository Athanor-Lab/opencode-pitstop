import { expect, test } from "bun:test";
import { BY_HAND, DEFAULT_LIMIT, DEFAULT_SETTINGS, type LimitSettings, type Status, type Stop, type Unread, type Warning } from "./types.js";
import { ACTION_CHOICES, clockOf, endingOf, lineOf, shortOf, spanOf, STOP_CHOICES, stopNewsOf, summaryOf, titleIn, titleOf, unreadText, usedOf, WAIT_CHOICES, WARN_CHOICES, warningOf } from "./words.js";

const NOW = new Date(2026, 11, 31, 12, 0).getTime();
const HOUR = 3_600_000;
const stop = (changes: Partial<Stop> = {}): Stop => ({
  key: "claude-agent/five",
  limit: { provider: "Claude", label: "5-hour limit", percent: 97.6 },
  sinceMs: NOW,
  untilMs: NOW + 2 * HOUR + 600_000,
  sessions: ["main", "child"],
  ...changes,
});
const status = (stops: Stop[], isBlind = false): Status => ({ settings: DEFAULT_SETTINGS, stops, warnings: [], limits: [], ended: null, isBlind, unread: [] });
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

test("a stop says when it's over, and asks nothing", () => {
  expect(stopNewsOf(stop(), NOW)).toBe("Claude's 5-hour limit is at 98%. Your work goes on by itself at 14:10.");
  expect(shortOf(stop(), NOW)).toBe("stopped until 14:10");
  expect(shortOf(stop(), NOW + 3 * HOUR)).toBe("goes on in a moment");
  // The user knows about a stop by hand.
  const byHand = stop({ key: BY_HAND, limit: null, untilMs: null });
  expect([stopNewsOf(byHand, NOW), shortOf(byHand, NOW)]).toEqual([null, "stopped by you"]);
});

test("a request that ended says why, and where to change it", () => {
  const ended = { sessionID: "main", provider: "Claude", label: "Weekly \u00b7 all models", percent: 97, resetsAtMs: NOW + 24 * HOUR, atMs: NOW };
  expect(endingOf(ended, NOW)).toBe("Claude's weekly limit is at 97%, and you chose to end requests there. It resets at Fri 12:00. /pitstop-settings can change that.");
});

test("says what is missing, but a stop is more important", () => {
  expect(lineOf(status([], true), NOW)).toEqual({ isStop: false, text: "Pit stop can't read your limits: add opencode-gauges" });
  expect(lineOf(status([stop()], true), NOW)?.isStop).toBe(true);
});

const unread = (changes: Partial<Unread> = {}): Unread => ({ key: "openai", provider: "ChatGPT", error: "expired", sessions: ["main"], ...changes });

test("says whose limits can't be read, only in the chats that use them", () => {
  const blind: Status = { ...status([]), unread: [unread(), unread({ key: "claude-agent", provider: "Claude", sessions: ["other", "parent"] })] };
  const at = (id: string, changes: Partial<Status> = {}) => lineOf({ ...blind, ...changes }, NOW, [id]);
  expect(at("main")).toEqual({ isStop: false, text: "Pit stop can't read ChatGPT's limits: it refused the login. Your work won't stop before a limit" });
  expect(at("parent")?.text).toStartWith("Pit stop can't read Claude's limits");
  expect([at("elsewhere"), lineOf(blind, NOW)]).toEqual([null, null]);
  // A stop says more, and without opencode-gauges there is something else to do.
  expect(at("main", { stops: [stop()] })?.isStop).toBe(true);
  expect(at("main", { isBlind: true })?.text).toContain("add opencode-gauges");
  // A server part of another version.
  expect(lineOf({ ...status([]), unread: undefined } as never, NOW, ["main"])).toBeNull();
});

test("says why the limits can't be read, and how to sign in to Claude again", () => {
  const why = (error: string, key = "openai") => unreadText(unread({ error, key, provider: key === "openai" ? "ChatGPT" : "Claude" }));
  const end = "Your work won't stop before a limit";
  expect(why("expired", "claude-agent")).toBe(`Pit stop can't read Claude's limits: the login has expired. ${end}. To sign in again: claude auth login`);
  expect(why("no_credentials", "claude-agent")).toBe(`Pit stop can't read Claude's limits: nobody is signed in to Claude Code. ${end}. To sign in: claude auth login`);
  expect(why("format", "claude-agent")).toBe(`Pit stop can't read Claude's limits: it sent an unknown answer. ${end}`);
  expect(["no_credentials", "network", "rate_limited", "http_503", "something_new"].map((error) => why(error))).toEqual([
    `Pit stop can't read ChatGPT's limits: nobody is signed in. ${end}`,
    `Pit stop can't read ChatGPT's limits: there is no answer. ${end}`,
    `Pit stop can't read ChatGPT's limits: it was asked too often. ${end}`,
    `Pit stop can't read ChatGPT's limits: it answered HTTP 503. ${end}`,
    `Pit stop can't read ChatGPT's limits: something went wrong. ${end}`,
  ]);
  for (const error of ["expired", "no_credentials", "format", "network"]) expect(why(error)).not.toContain("gauges");
});

test("a warning tells what is going to happen", () => {
  const tell = (changes: Partial<Warning>, settings: Partial<LimitSettings> = {}) =>
    warningOf(
      { name: "x", kind: "weekly", provider: "Claude", label: "Weekly \u00b7 all models", percent: 91, resetsAtMs: NOW + 2 * HOUR, next: null, ...changes, settings: { ...DEFAULT_LIMIT, ...settings } },
      NOW,
    );
  expect(tell({ next: "wait" })).toBe("Claude's weekly limit is at 91%. At 97% your work stops, and goes on by itself at 14:00.");
  expect(tell({ next: "end" }, { action: "end", stopAt: 95 })).toBe("Claude's weekly limit is at 91%. At 95% your requests end, until it resets at 14:00.");
  expect(tell({ resetsAtMs: NOW + 112 * HOUR })).toBe("Claude's weekly limit is at 91%. It resets in 4d 16h, longer than you want to wait, so your work won't stop for it. /pitstop-settings can change that.");
  expect(tell({ resetsAtMs: null })).toBe("Claude's weekly limit is at 91%. Nobody knows when it resets, so your work won't stop for it.");
  expect(tell({}, { action: "warn" })).toBe("Claude's weekly limit is at 91%. You chose only to be warned about it.");
  expect(tell({ label: "Weekly \u00b7 Fable", resetsAtMs: null })).toStartWith("Claude's weekly limit for Fable");
});

test("times", () => {
  expect(clockOf(NOW + 24 * HOUR, NOW)).toBe("Fri 12:00");
  expect([spanOf(1), spanOf(HOUR), spanOf(26 * HOUR), spanOf(48 * HOUR)]).toEqual(["1m", "1h", "1d 2h", "2d"]);
});

test("each list has its default, once", () => {
  const defaults = [ACTION_CHOICES, STOP_CHOICES, WAIT_CHOICES, WARN_CHOICES].map((list) =>
    list.filter(({ title }) => title.endsWith("(default)")).map(({ value }) => value),
  );
  expect(defaults).toEqual([[DEFAULT_LIMIT.action], [DEFAULT_LIMIT.stopAt], [DEFAULT_LIMIT.maxWaitHours], [DEFAULT_SETTINGS.warnBefore]] as never);
  expect([titleIn(STOP_CHOICES, 97), titleIn(STOP_CHOICES, 42), titleIn(WAIT_CHOICES, null)]).toEqual(["At 97%", "42", "As long as it takes"]);
});

test("a limit tells what it does in a few words", () => {
  const summary = (kind: string, settings: Partial<LimitSettings> = {}) =>
    summaryOf({ kind, label: kind, used: [], follows: null, settings: { ...DEFAULT_LIMIT, ...settings } });
  expect(summary("5-hour")).toBe("stops at 97%, then goes on");
  expect(summary("weekly")).toBe("stops at 97%, waits up to 24h");
  expect(summary("weekly", { maxWaitHours: 72, stopAt: 90 })).toBe("stops at 90%, waits up to 3d");
  expect(summary("weekly", { maxWaitHours: null })).toBe("stops at 97%, then goes on");
  expect(summary("weekly", { action: "end", stopAt: 95 })).toBe("ends requests at 95%");
  expect(summary("weekly", { action: "warn" })).toBe("only warns");
  expect(titleOf({ label: "Weekly \u00b7 Fable" })).toBe("Weekly limit for Fable");
  expect(usedOf({ used: [{ provider: "Claude", percent: 24 }, { provider: "ChatGPT", percent: 3 }] } as never)).toBe("Claude 24%, ChatGPT 3% used");
  expect(usedOf({ used: [] } as never)).toBe("None of your plans has it now");
});
