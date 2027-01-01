import { expect, test } from "bun:test";
import { changed, kindOf, readSettings, settingsOf } from "./settings.js";
import { DEFAULT_LIMIT, DEFAULT_SETTINGS } from "./types.js";

test("a kind of limit is the same for every provider", () => {
  const kinds = ["5-hour limit", "Weekly \u00b7 all models", "Weekly limit", "Weekly", "Weekly \u00b7 Fable", "Daily limit", "Key limit, monthly", "gemini-3.1-pro"];
  expect(kinds.map(kindOf)).toEqual(["5-hour", "weekly", "weekly", "weekly", "weekly/fable", "daily", "key, monthly", "gemini-3.1-pro"]);
});

test("each limit has settings of its own, and one for a single model follows the wider one", () => {
  let settings = changed(DEFAULT_SETTINGS, { limits: { "5-hour": { stopAt: 90 }, weekly: { action: "end" } } });
  expect(settingsOf(settings, "5-hour")).toEqual({ ...DEFAULT_LIMIT, stopAt: 90 });
  expect(settingsOf(settings, "weekly")).toEqual({ ...DEFAULT_LIMIT, action: "end" });
  expect(settingsOf(settings, "weekly/fable")).toEqual(settingsOf(settings, "weekly"));
  expect(settingsOf(settings, "daily")).toEqual(DEFAULT_LIMIT);

  settings = changed(settings, { limits: { "weekly/fable": { action: "warn" }, weekly: { maxWaitHours: null } } });
  expect(settingsOf(settings, "weekly/fable")).toEqual({ action: "warn", stopAt: 97, maxWaitHours: null });
  // What was already chosen stays.
  expect(settings.limits["weekly"]).toEqual({ action: "end", maxWaitHours: null });
  expect(changed(settings, { limits: { "weekly/fable": null } }).limits).toEqual({ "5-hour": { stopAt: 90 }, weekly: { action: "end", maxWaitHours: null } });
});

test("settings that make no sense are left out", () => {
  for (const value of [undefined, null, 3, "x", [], { limits: 3 }, { limits: { weekly: null, daily: "x" } }]) expect(readSettings(value)).toEqual(DEFAULT_SETTINGS);
  const strange = { action: "sometimes", stopAt: 900, maxWaitHours: Number.NaN };
  expect(readSettings({ isOn: "yes", warnBefore: -1, limits: { weekly: strange } })).toEqual(DEFAULT_SETTINGS);
  expect(readSettings({ isOn: false, warnBefore: 0, limits: { weekly: { ...strange, stopAt: 80 } } })).toEqual({ isOn: false, warnBefore: 0, limits: { weekly: { stopAt: 80 } } });
  // As an earlier version wrote them.
  expect(readSettings({ isOn: true, stopAt: 90, rules: { "claude-agent/five": "never" } })).toEqual(DEFAULT_SETTINGS);
});
