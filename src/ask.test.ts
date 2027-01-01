import { expect, test } from "bun:test";
import { createAsk } from "./ask.js";

const answer = (name: string) => ({ state: { name, rows: [{ id: "week", label: "Weekly", percent: 3, resetsAt: null }] } });

/** What the user has, which the test can change. */
function start(has: boolean | null | Error, doesAnswer = has === true) {
  const world = { has, doesAnswer, loaded: 0 };
  const ask = createAsk({
    gauges: async () => {
      if (!world.doesAnswer) throw new Error("rpc.not_found");
      return answer("Gauges");
    },
    hasGauges: async () => {
      if (world.has instanceof Error) throw world.has;
      return world.has;
    },
    loadReader: async () => (world.loaded++, async (id, maxAgeMs) => answer(`${id} ${maxAgeMs}`)),
  });
  return { world, ask };
}

test("who doesn't have opencode-gauges gets its reader, loaded once", async () => {
  const { ask, world } = start(false);
  expect((await ask("claude-agent", 60_000))?.provider).toBe("claude-agent 60000");
  await ask("claude-agent", null);
  expect(world.loaded).toBe(1);
  // Added later.
  Object.assign(world, { has: true, doesAnswer: true });
  expect((await ask("claude-agent", null))?.provider).toBe("Gauges");
});

test("who has it never gets a sign-in read here, whatever goes wrong", async () => {
  for (const has of [true, new Error("offline")]) {
    const { ask, world } = start(has, false);
    await expect(ask("claude-agent", null)).rejects.toThrow("rpc.not_found");
    expect(world.loaded).toBe(0);
  }
  // It was there a moment ago.
  const { ask, world } = start(true);
  await ask("claude-agent", null);
  Object.assign(world, { has: false, doesAnswer: false });
  await expect(ask("claude-agent", null)).rejects.toThrow("rpc.not_found");
  expect(world.loaded).toBe(0);
});

test("while the plugins start nobody is asked, and nothing is wrong", async () => {
  const { ask, world } = start(null);
  expect(await ask("claude-agent", null)).toBeNull();
  expect(world.loaded).toBe(0);
});

test("says so when nobody can answer", async () => {
  const ask = createAsk({
    gauges: () => Promise.reject(new Error("rpc.not_found")),
    hasGauges: async () => false,
    loadReader: () => Promise.reject(new Error("Cannot find package")),
  });
  await expect(ask("claude-agent", null)).rejects.toThrow("rpc.not_found");
});
