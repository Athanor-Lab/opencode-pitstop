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

test("the limits that come with a reply go to its own reader, and only when there is one", async () => {
  const heard: unknown[] = [];
  const read = Object.assign(async () => answer("Claude"), { hear: async (...what: unknown[]) => void heard.push(what) });
  const world = { has: true };
  const ask = createAsk({
    gauges: async () => (world.has ? answer("Gauges") : Promise.reject(new Error("rpc.not_found"))),
    hasGauges: async () => world.has,
    loadReader: async () => read,
  });
  // opencode-gauges hears them by itself.
  await ask("claude-agent", null);
  await ask.hear("main", { rateLimit: {} });
  expect(heard).toEqual([]);

  const alone = createAsk({ gauges: () => Promise.reject(new Error("rpc.not_found")), hasGauges: async () => false, loadReader: async () => read });
  await alone("claude-agent", null);
  await alone.hear("main", { rateLimit: {} });
  expect(heard).toEqual([["main", { rateLimit: {} }]]);
  // An older reader can't.
  const old = createAsk({ gauges: () => Promise.reject(new Error("rpc.not_found")), hasGauges: async () => false, loadReader: async () => async () => answer("Claude") });
  await old("claude-agent", null);
  await old.hear("main", { rateLimit: {} });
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
