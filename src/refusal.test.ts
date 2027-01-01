import { expect, test } from "bun:test";
import { isRefusal, resetOf } from "./refusal.js";

test("knows a used up limit from any other failure", () => {
  const types = ["provider.rate-limit", "provider.quota", "provider.chatgpt-limit", "provider.go-limit", "provider.auth", "provider.transport", "provider.internal", "unknown"];
  expect(types.filter((type) => isRefusal({ type }))).toEqual(types.slice(0, 4));
});

test("leaves a short wait to OpenCode", () => {
  const reset = (retryAfterMs?: number) => resetOf({ type: "provider.rate-limit", message: "Too many requests", retryAfterMs }, 1_000);
  expect([reset(20_000), reset(3_600_000), reset()]).toEqual([undefined, 3_601_000, null]);
});

test("reads the reset in the message, or in the answer, when it isn't said otherwise", () => {
  const error = { type: "provider.quota", message: "Usage limit reached. Try again in 2 hours." };
  expect(resetOf(error, 0)).toBe(7_200_000);
  expect(resetOf({ ...error, message: "Usage limit reached", response: { body: '{"resets_in_seconds":7200}' } }, 0)).toBe(7_200_000);
  // What the provider asks in its own way comes first.
  expect(resetOf({ ...error, retryAfterMs: 3_600_000 }, 0)).toBe(3_600_000);
  expect(resetOf({ ...error, message: "Try again in 30 seconds" }, 0)).toBeUndefined();
});
