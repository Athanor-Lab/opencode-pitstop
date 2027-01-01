import { expect, test } from "bun:test";
import { isRefusal, resetOf } from "./refusal.js";

test("knows a used up limit from any other failure", () => {
  const types = ["provider.rate-limit", "provider.quota", "provider.chatgpt-limit", "provider.go-limit", "provider.auth", "provider.transport", "provider.internal", "unknown"];
  expect(types.filter((type) => isRefusal({ type }))).toEqual(types.slice(0, 4));
});

test("leaves a short wait to OpenCode", () => {
  const reset = (retryAfterMs?: number) => resetOf({ type: "provider.rate-limit", retryAfterMs }, 1_000);
  expect([reset(20_000), reset(3_600_000), reset()]).toEqual([undefined, 3_601_000, null]);
});
