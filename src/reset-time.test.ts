import { expect, test } from "bun:test";
import { findReset } from "./reset-time.js";

const NOW = Date.parse("2026-12-31T10:00:00Z");
const MINUTE = 60_000;
/** In minutes from now. */
const inWords = (message: string, body?: string) => {
  const found = findReset(message, body, NOW);
  return found === null ? null : (found - NOW) / MINUTE;
};

test("reads how long to wait", () => {
  const cases: Array<[string, number]> = [
    ["Rate limited. Try again in 2h 30m.", 150],
    ["Usage limit reached. Please try again in 1 hour and 5 minutes", 65],
    ["Please wait 45 min before the next request", 45],
    ["Quota exceeded, retry after 3600 seconds", 60],
    ["Limit resets in 1 day, 2 hours", 26 * 60],
    ["Try again in about 1.5 hours", 90],
  ];
  for (const [message, minutes] of cases) expect([message, inWords(message)]).toEqual([message, minutes]);
});

test("reads a date, which is in UTC without a zone", () => {
  for (const date of ["2026-12-31T14:00:00Z", "2026-12-31 14:00:00 UTC", "2026-12-31 14:00", "2026-12-31T15:00:00+01:00", "2026-12-31T14:00:00.123Z"])
    expect([date, inWords(`Your limit resets at ${date}.`)]).toEqual([date, 240]);
});

test("reads the hour of a clock, today or tomorrow", () => {
  expect(inWords("You've hit your limit \u00b7 resets 3pm (Europe/Rome)")).toBe(4 * 60);
  expect(inWords("You've hit your limit \u00b7 resets 9:30am (America/New_York)")).toBe(4.5 * 60);
  expect(inWords("Try again at 13:08 UTC")).toBe(188);
  // Already past today.
  expect(inWords("Try again after 08:42 UTC")).toBe(22 * 60 + 42);
  // On the clock of this computer.
  const local = new Date(NOW + 90 * MINUTE);
  const clock = `${String(local.getHours()).padStart(2, "0")}:${String(local.getMinutes()).padStart(2, "0")}`;
  expect(inWords(`You have reached your limit. Try again after ${clock}.`)).toBe(90);
});

test("reads the fields of an error, also inside another one", () => {
  const at = NOW + 90 * MINUTE;
  const bodies = [
    { error: { type: "usage_limit_reached", resets_at: at / 1000 } },
    { resetsAt: at },
    { error: { reset_time: new Date(at).toISOString() } },
    { error: { resets_in_seconds: 5400 } },
    { retry_after: "5400" },
    { message: JSON.stringify({ error: { resets_at: at / 1000 } }) },
  ];
  for (const body of bodies) expect([body, inWords("Usage limit reached", JSON.stringify(body))]).toEqual([body, 90]);
  expect(inWords("Usage limit reached", "Try again in 20 minutes")).toBe(20);
});

test("finds nothing where there is nothing, or where it makes no sense", () => {
  const messages = [
    "", "Usage limit reached", "Too many requests: 50 in 24 hours allowed", "Refused at 11:30 UTC", "Sent 2026-12-31T11:30:00Z", "Try again after 5 attempts", "Model at 3 of 5",
    "Try again at 25:00", "resets 3pm (Nowhere/Land)", "Your limit reset at 2026-12-30T10:00:00Z", "Try again in 400 days",
  ];
  for (const message of messages) expect([message, inWords(message)]).toEqual([message, null]);
  expect(inWords("x", '{"resets_at": 12, "retry_after": null}')).toBeNull();
});
