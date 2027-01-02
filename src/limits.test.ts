import { expect, test } from "bun:test";
import { limitsFor, readLimits } from "./limits.js";

test("reads what opencode-gauges answers, and leaves balances out", () => {
  const rows = [
    { id: "five", label: "5-hour limit", percent: 12.5, resetsAt: "2026-12-31T14:00:00Z", severity: "normal" },
    { id: "one", label: "Weekly \u00b7 Fable", percent: 0, resetsAt: null, isSingleModel: true },
    { id: "money", label: "Extra usage", percent: null, amount: { value: 3, unit: "USD" }, resetsAt: null },
  ];
  expect(readLimits({ state: { name: "Claude", rows } })).toEqual({
    provider: "Claude",
    limits: [
      { id: "five", label: "5-hour limit", percent: 12.5, resetsAtMs: Date.parse("2026-12-31T14:00:00Z"), isSingleModel: false },
      { id: "one", label: "Weekly \u00b7 Fable", percent: 0, resetsAtMs: null, isSingleModel: true },
    ],
  });
});

test("a limit that doesn't count messages is nobody's, and without the mark it's like before", () => {
  const row = (label: string, mark: object) => ({ id: label, label, percent: 100, resetsAt: "2026-12-31T14:00:00Z", ...mark });
  const rows = [row("Chat", {}), row("Completions", { isOtherUse: true }), row("Daily images", { isOtherUse: "yes" })];
  const { limits } = readLimits({ state: { name: "Any", rows } })!;
  expect(limitsFor(limits, "GPT-5.6 gpt-5.6").map(({ label }) => label)).toEqual(["Chat", "Daily images"]);
});

test("tells a failed reading only of a provider that can stop a request", () => {
  const failed = (state: object, id = "openai") => readLimits({ state: { name: "Any", rows: [], fetchedAtMs: null, error: "expired", ...state } }, id)?.failure;
  const row = (changes: object = {}) => ({ id: "a", label: "A limit", percent: 10, resetsAt: "2026-12-31T14:00:00Z", ...changes });
  expect(failed({ hasLimits: true })).toBe("expired");
  expect(failed({ hasLimits: false })).toBeUndefined();
  expect(failed({ hasLimits: true, error: null })).toBeUndefined();
  // The rows know better: a plan that turned out to be only a balance, and a key that has a limit.
  expect(failed({ hasLimits: true, fetchedAtMs: 1, rows: [row({ percent: null })] })).toBeUndefined();
  expect(failed({ hasLimits: true, fetchedAtMs: 1, rows: [row({ isOtherUse: true })] })).toBeUndefined();
  expect(failed({ hasLimits: false, fetchedAtMs: 1, rows: [row()] })).toBe("expired");
  expect(failed({ hasLimits: false, fetchedAtMs: 1, rows: [row({ resetsAt: null })] })).toBeUndefined();
  // A window that hasn't started has no reset yet.
  expect(failed({ hasLimits: true, fetchedAtMs: 1, rows: [row({ percent: 0, resetsAt: null })] })).toBe("expired");
  expect([failed({}), failed({}, "claude-agent")]).toEqual([undefined, "expired"]);
});

test("survives an answer of any shape", () => {
  for (const answer of [undefined, null, 3, "x", {}, { state: null }, { state: {} }, { state: { rows: "x" } }])
    expect(readLimits(answer)).toBeNull();
  const rows = [null, 1, {}, { percent: "9" }, { percent: 9 }, { percent: Infinity, label: "x" }];
  expect(readLimits({ state: { rows } })).toEqual({ provider: "The provider", limits: [] });
});

test("a model's own limit belongs to that model, however it is written", () => {
  const limit = (label: string) => ({ id: label, label, percent: 1, resetsAtMs: null, isSingleModel: true });
  const labels = (model: string) =>
    limitsFor([limit("Weekly \u00b7 Fable"), limit("gemini-3.1-pro")], model).map(({ label }) => label);
  expect(labels("Claude Fable 5.2 fable")).toEqual(["Weekly \u00b7 Fable"]);
  expect(labels("Gemini 3.1 Pro gemini-3.1-pro-preview")).toEqual(["gemini-3.1-pro"]);
  expect(labels("Claude Opus 5.6 opus")).toEqual([]);
});
