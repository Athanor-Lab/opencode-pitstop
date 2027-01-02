import { expect, test } from "bun:test";
import { createTeller } from "./news.js";
import { BY_HAND, DEFAULT_LIMIT, DEFAULT_SETTINGS, type Status } from "./types.js";

const NOW = new Date(2026, 11, 31, 12, 0).getTime();
const HOUR = 3_600_000;
const status = (changes: Partial<Status> = {}): Status => ({ settings: DEFAULT_SETTINGS, stops: [], warnings: [], limits: [], ended: null, isBlind: false, unread: [], ...changes });
const STOP = {
  key: "claude-agent/five",
  limit: { provider: "Claude", label: "5-hour limit", percent: 98 },
  sinceMs: NOW,
  untilMs: NOW + 2 * HOUR,
  sessions: ["main"],
};
const WARNING = {
  name: "claude-agent/five", kind: "5-hour", provider: "Claude", label: "5-hour limit", percent: 91, resetsAtMs: NOW + 2 * HOUR, next: "wait" as const, settings: DEFAULT_LIMIT,
};
const titles = (news: Array<{ title: string }>) => news.map(({ title }) => title);

test("tells a warning once for each reset", () => {
  const { read } = createTeller();
  expect(titles(read(status({ warnings: [WARNING] }), NOW))).toEqual(["Pit stop ahead"]);
  expect(read(status({ warnings: [{ ...WARNING, percent: 93 }] }), NOW)).toEqual([]);
  expect(titles(read(status({ warnings: [{ ...WARNING, resetsAtMs: NOW + 7 * HOUR }] }), NOW))).toEqual(["Pit stop ahead"]);
});

test("tells a stop once, and its end, only where its agents are on screen", () => {
  const { read } = createTeller();
  const elsewhere = createTeller();
  expect(read(status({ stops: [STOP] }), NOW, ["main"])).toEqual([
    { title: "Pit stop", message: "Claude's 5-hour limit is at 98%. Your work goes on by itself at 14:00.", isForAway: true },
  ]);
  expect(read(status({ stops: [{ ...STOP, sessions: ["main", "child"] }] }), NOW, ["main"])).toEqual([]);
  expect(elsewhere.read(status({ stops: [STOP] }), NOW, ["other"])).toEqual([]);
  // Used up again right after its reset: the time is another one.
  expect(titles(read(status({ stops: [{ ...STOP, untilMs: NOW + 7 * HOUR }] }), NOW, ["main"]))).toEqual(["Pit stop"]);
  expect(titles(read(status(), NOW, ["main"]))).toEqual(["Pit stop over"]);
  expect(elsewhere.read(status(), NOW, ["other"])).toEqual([]);
  expect(read(status(), NOW, ["main"])).toEqual([]);
});

test("a stop of some minutes isn't worth a system notification", () => {
  const { read } = createTeller();
  const brief = status({ stops: [{ ...STOP, untilMs: NOW + 5 * 60_000 }] });
  expect([...read(brief, NOW), ...read(status(), NOW)].map(({ title, isForAway }) => [title, isForAway])).toEqual([["Pit stop", false], ["Pit stop over", false]]);
  expect([...read(status({ stops: [STOP] }), NOW), ...read(status(), NOW)].map(({ isForAway }) => isForAway)).toEqual([true, true]);
});

test("tells once that limits can't be read, until they are again", () => {
  const unread = (error = "network", sessions = ["main"]) => status({ unread: [{ key: "openai", provider: "ChatGPT", error, sessions }] });
  const { read } = createTeller();
  expect(read(unread(), NOW, ["main"])).toEqual([
    { title: "Limits can't be read", message: "Pit stop can't read ChatGPT's limits: there is no answer. Your work won't stop before a limit", isForAway: true },
  ]);
  // Another reason, another chat, or nobody that uses it for a moment.
  for (const next of [unread("expired"), unread("expired", ["other"]), unread("expired", []), unread()]) expect(read(next, NOW, ["main"])).toEqual([]);
  expect(read(status(), NOW, ["main"])).toEqual([]);
  expect(titles(read(unread(), NOW, ["main"]))).toEqual(["Limits can't be read"]);
});

test("limits that can't be read are told in every window, and outside OpenCode only once", () => {
  const unread = status({ unread: [{ key: "openai", provider: "ChatGPT", error: "expired", sessions: ["main"] }] });
  const isForAway = (shown?: string[]) => createTeller().read(unread, NOW, shown).map((news) => news.isForAway);
  expect([isForAway(["main"]), isForAway(["other"]), isForAway()]).toEqual([[true], [false], [true]]);
  expect(createTeller().read({ ...status(), unread: undefined } as never, NOW)).toEqual([]);
});

test("a request that the user interrupted doesn't go on", () => {
  const { read } = createTeller();
  read(status({ stops: [STOP] }), NOW, ["main"]);
  expect(read(status({ stops: [{ ...STOP, sessions: [] }] }), NOW, ["main"])).toEqual([]);
  expect(read(status(), NOW, ["main"])).toEqual([]);
});

test("a stop by hand isn't news, but its end is", () => {
  const { read } = createTeller();
  expect(read(status({ stops: [{ ...STOP, key: BY_HAND, limit: null, untilMs: null }] }), NOW)).toEqual([]);
  expect(titles(read(status(), NOW))).toEqual(["Pit stop over"]);
});

test("tells each request that ended, but not one from before the window opened", () => {
  const ended = (atMs: number) => status({ ended: { sessionID: "main", provider: "Claude", label: "Weekly", percent: 97, resetsAtMs: NOW + HOUR, atMs } });
  const { read } = createTeller();
  expect(read(ended(NOW), NOW, ["main"])).toEqual([]);
  expect(titles(read(ended(NOW + 1), NOW, ["main"]))).toEqual(["Request ended"]);
  expect(read(ended(NOW + 1), NOW, ["main"])).toEqual([]);
  expect(read(ended(NOW + 2), NOW, ["other"])).toEqual([]);
});
