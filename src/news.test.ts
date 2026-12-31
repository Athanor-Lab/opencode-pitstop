import { expect, test } from "bun:test";
import { createTeller } from "./news.js";
import { DEFAULT_SETTINGS, type Status } from "./types.js";

const NOW = new Date(2026, 11, 31, 12, 0).getTime();
const HOUR = 3_600_000;
const status = (changes: Partial<Status> = {}): Status => ({ settings: DEFAULT_SETTINGS, stops: [], warnings: [], isBlind: false, ...changes });
const STOP = {
  key: "claude-agent/five",
  limit: { provider: "Claude", label: "5-hour limit", percent: 98 },
  sinceMs: NOW,
  untilMs: NOW + 2 * HOUR,
  sessions: ["main"],
};
const WARNING = { key: "claude-agent", provider: "Claude", label: "5-hour limit", percent: 91, resetsAtMs: NOW + 2 * HOUR, isStopping: true };
const titles = (news: Array<{ title: string }>) => news.map(({ title }) => title);
const all = () => true;

test("tells a warning once for each reset", () => {
  const { read } = createTeller();
  expect(titles(read(status({ warnings: [WARNING] }), NOW, all))).toEqual(["Pit stop ahead"]);
  expect(read(status({ warnings: [{ ...WARNING, percent: 93 }] }), NOW, all)).toEqual([]);
  expect(titles(read(status({ warnings: [{ ...WARNING, resetsAtMs: NOW + 7 * HOUR }] }), NOW, all))).toEqual(["Pit stop ahead"]);
});

test("tells a stop and its end, only where its agents are on screen", () => {
  const { read } = createTeller();
  const elsewhere = createTeller();
  for (const teller of [{ read }, elsewhere]) teller.read(status(), NOW, all);
  expect(titles(read(status({ stops: [STOP] }), NOW, all))).toEqual(["Pit stop"]);
  expect(elsewhere.read(status({ stops: [STOP] }), NOW, () => false)).toEqual([]);
  expect(read(status({ stops: [{ ...STOP, sessions: ["main", "child"] }] }), NOW, all)).toEqual([]);
  expect(titles(read(status(), NOW, all))).toEqual(["Pit stop over"]);
  expect(elsewhere.read(status(), NOW, all)).toEqual([]);
});

test("a window that opens during a stop only tells when it's over", () => {
  const { read } = createTeller();
  expect(read(status({ stops: [STOP] }), NOW, all)).toEqual([]);
  expect(titles(read(status(), NOW, all))).toEqual(["Pit stop over"]);
});
