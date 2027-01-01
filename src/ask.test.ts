import { expect, test } from "bun:test";
import { createAsk } from "./ask.js";

const answer = (name: string) => ({ state: { name, rows: [{ id: "week", label: "Weekly", percent: 3, resetsAt: null }] } });

test("opencode-gauges answers where it is, and else the reader that comes along", async () => {
  let isLoaded = false;
  let loaded = 0;
  const ask = createAsk(
    async () => {
      if (!isLoaded) throw new Error("rpc.not_found");
      return answer("Gauges");
    },
    async () => (loaded++, async (id, maxAgeMs) => answer(`${id} ${maxAgeMs}`)),
  );
  expect((await ask("claude-agent", 60_000))?.provider).toBe("claude-agent 60000");
  await ask("claude-agent", null);
  expect(loaded).toBe(1);
  // It can start a moment later.
  isLoaded = true;
  expect((await ask("claude-agent", null))?.provider).toBe("Gauges");
});

test("says so when there is neither", async () => {
  const ask = createAsk(async () => Promise.reject(new Error("rpc.not_found")), () => Promise.reject(new Error("Cannot find package")));
  await expect(ask("claude-agent", null)).rejects.toThrow("rpc.not_found");
  await expect(ask("claude-agent", null)).rejects.toThrow("rpc.not_found");
});
