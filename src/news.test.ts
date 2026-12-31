import { expect, test } from "bun:test";
import { createTeller } from "./news.js";
import { DEFAULT_SETTINGS, type Status } from "./types.js";

const NOW = new Date(2026, 11, 31, 12, 0).getTime();
const HOUR = 3_600_000;
const status = (changes: Partial<Status> = {}): Status => ({ settings: DEFAULT_SETTINGS, stops: [], warnings: [], limits: [], isBlind: false, ...changes });
const STOP = {
  key: "claude-agent/five",
  limit: { provider: "Claude", label: "5-hour limit", percent: 98 },
  sinceMs: NOW,
  untilMs: NOW + 2 * HOUR,
  sessions: ["main"],
  asked: ["main"],
};
const WARNING = { name: "claude-agent/five", rule: "soon" as const, provider: "Claude", label: "5-hour limit", percent: 91, resetsAtMs: NOW + 2 * HOUR, isStopping: true };
const titles = (news: Array<{ title: string }>) => news.map(({ title }) => title);

test("tells a warning once for each reset", () => {
  const { read } = createTeller();
  expect(titles(read(status({ warnings: [WARNING] }), NOW))).toEqual(["Pit stop ahead"]);
  expect(read(status({ warnings: [{ ...WARNING, percent: 93 }] }), NOW)).toEqual([]);
  expect(titles(read(status({ warnings: [{ ...WARNING, resetsAtMs: NOW + 7 * HOUR }] }), NOW))).toEqual(["Pit stop ahead"]);
});

test("tells the end of a stop, only where its agents are on screen", () => {
  const { read } = createTeller();
  const elsewhere = createTeller();
  expect(read(status({ stops: [STOP] }), NOW, ["main"])).toEqual([]);
  expect(elsewhere.read(status({ stops: [STOP] }), NOW, ["other"])).toEqual([]);
  expect(titles(read(status(), NOW, ["main"]))).toEqual(["Pit stop over"]);
  expect(elsewhere.read(status(), NOW, ["other"])).toEqual([]);
  expect(read(status(), NOW, ["main"])).toEqual([]);
});
