/** Providers whose limits can't be read: who is told, when, and where. The answers have the shape of opencode-gauges. */
import { expect, test } from "bun:test";
import { readLimits } from "./limits.js";
import { createPit, createShared, type Ask } from "./pit.js";

const START = Date.parse("2026-12-31T12:00:00Z");
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
/** As long as the plugins try by themselves before anything is said. */
const TRIES = 31_000;

const limit = (percent: number, resetsInMs: number | null = 2 * HOUR) => ({
  id: "five",
  label: "5-hour limit",
  percent,
  resetsAt: resetsInMs === null ? null : new Date(START + resetsInMs).toISOString(),
});
const BALANCE = { id: "left", label: "Credits left", percent: null, amount: { value: 5, unit: "USD" }, resetsAt: null };

interface State {
  name: string;
  rows: object[];
  fetchedAtMs: number | null;
  error: string | null;
  hasLimits?: boolean;
}
const NAMES: Record<string, string> = { "claude-agent": "Claude", openai: "ChatGPT", deepseek: "DeepSeek" };
/** A provider that was never read. */
const never = (key: string, error: string, hasLimits?: boolean): State => ({
  name: NAMES[key]!,
  rows: [],
  fetchedAtMs: null,
  error,
  ...(hasLimits === undefined ? {} : { hasLimits }),
});
const read = (key: string, changes: Partial<State> = {}): State => ({ name: NAMES[key]!, rows: [limit(20)], fetchedAtMs: START, error: null, hasLimits: true, ...changes });

/** A pit with a clock of its own and some providers, which the test can change. */
function open(states: Record<string, State | null>, shared = createShared()) {
  const world = { now: START, states, asked: [] as Array<[key: string, maxAgeMs: number | null]> };
  const pit = createPit({ file: null, shared, now: () => world.now, closingMs: 10 });
  const ask: Ask = async (key, maxAgeMs) => {
    world.asked.push([key, maxAgeMs]);
    return readLimits({ state: world.states[key] ?? null }, key);
  };
  pit.open();
  /** Sends a request, and tells whether it left. */
  async function send(sessionID: string, key = "openai", parents: string[] = []) {
    let hasLeft = false;
    void pit.gate({ sessionID, key, model: "A model", ask, parents: async () => parents }).then(() => (hasLeft = true));
    await Bun.sleep(5);
    return hasLeft;
  }
  const unread = () => pit.status().unread.map(({ provider, error, sessions }) => [provider, error, sessions.join(" ")].join(", "));
  const pass = async (ms: number) => {
    world.now += ms;
    await pit.tick();
  };
  return { world, pit, ask, send, unread, pass, shared };
}

test("a sign-in that is over is told soon, for every provider with a plan, and the request leaves", async () => {
  for (const error of ["expired", "no_credentials", "format"]) {
    const { pit, send, unread, pass } = open({ openai: never("openai", error, true), "claude-agent": read("claude-agent", { error }) });
    expect(await send("one")).toBe(true);
    expect(await send("two", "claude-agent")).toBe(true);
    expect(unread()).toEqual([]);
    await pass(TRIES);
    expect(unread()).toEqual([`ChatGPT, ${error}, one`, `Claude, ${error}, two`]);
    expect(pit.status().isBlind).toBe(false);
  }
});

test("what the plugins solve by themselves is never told", async () => {
  const { world, send, unread, pass } = open({ "claude-agent": never("claude-agent", "expired", true) });
  await send("main", "claude-agent");
  await pass(5_000);
  // The limits came with the first reply, and opencode-gauges has them now.
  world.states["claude-agent"] = read("claude-agent", { fetchedAtMs: START + 6_000 });
  for (let index = 0; index < 10; index++) {
    await pass(5_000);
    expect(unread()).toEqual([]);
  }
  // It only asked for what was already known, which costs nobody a request.
  expect(world.asked.filter(([, maxAgeMs]) => maxAgeMs !== null)).toHaveLength(1);
});

test("a provider that only has a balance is never told, read or not", async () => {
  const { send, unread, pass } = open({ deepseek: never("deepseek", "expired", false), openai: read("openai", { rows: [BALANCE], error: "expired" }) });
  await send("one", "deepseek");
  await send("two", "openai");
  await pass(HOUR);
  expect(unread()).toEqual([]);
});

test("a passing problem is told only when the last numbers are older than ten minutes", async () => {
  for (const error of ["network", "rate_limited", "http_503", "something_new"]) {
    const { send, unread, pass } = open({ openai: read("openai", { error }) });
    // However many times it answers the same.
    for (let index = 0; index < 5; index++) await send("main");
    await pass(10 * MINUTE);
    expect(unread()).toEqual([]);
    // Also in the middle of a long request.
    await pass(1);
    expect(unread()).toEqual([`ChatGPT, ${error}, main`]);
  }
});

test("without any number, a passing problem has to last ten minutes", async () => {
  const { send, unread, pass } = open({ openai: never("openai", "network", true) });
  await send("main");
  await pass(10 * MINUTE);
  expect(unread()).toEqual([]);
  await pass(1);
  expect(unread()).toEqual(["ChatGPT, network, main"]);
});

test("it's over when the limits are read again, also without a new request", async () => {
  const { world, send, unread, pass } = open({ openai: read("openai", { error: "expired" }) });
  await send("main");
  await pass(MINUTE);
  expect(unread()).toEqual(["ChatGPT, expired, main"]);
  world.states["openai"] = read("openai", { fetchedAtMs: START + 2 * MINUTE });
  await pass(3 * MINUTE);
  expect(unread()).toEqual(["ChatGPT, expired, main"]);
  await pass(MINUTE);
  expect(unread()).toEqual([]);
  // It asked for newer numbers, and not only for what was known.
  expect(world.asked.at(-1)).toEqual(["openai", MINUTE]);

  world.states["openai"] = read("openai", { fetchedAtMs: START + 2 * MINUTE, error: "expired" });
  await send("main");
  await pass(TRIES);
  expect(unread()).toHaveLength(1);
  // Signed in with a key that has no plan.
  world.states["openai"] = null;
  await send("main");
  expect(unread()).toEqual([]);
});

test("once nobody uses a provider, it's no longer asked for new numbers", async () => {
  const { world, send, pass } = open({ openai: never("openai", "expired", true) });
  await send("main");
  await pass(2 * HOUR);
  expect(world.asked.at(-1)).toEqual(["openai", null]);
});

test("what is known from before a new try isn't told, and a failed one is tried again soon", async () => {
  const { world, send, unread, pass } = open({ openai: read("openai", { error: "expired" }) });
  const answers = { ...world.states };
  // The user has signed in again since then, and the next try works.
  world.states = new Proxy(answers, {
    get: (known, key: string) => (world.asked.at(-1)![1] === null ? known[key] : read(key, { fetchedAtMs: START + 1 })),
  });
  await send("main");
  expect(world.asked).toEqual([["openai", null], ["openai", MINUTE]]);
  await pass(TRIES);
  expect(unread()).toEqual([]);
});

test("looking at every provider for the settings tells nothing", async () => {
  const { pit, ask, unread, pass } = open({ openai: never("openai", "expired", true) });
  await pit.look("openai", ask);
  await pass(HOUR);
  expect(unread()).toEqual([]);
});

test("another folder, with older numbers and no try of its own, doesn't take it back", async () => {
  const first = open({ openai: read("openai", { error: "expired", fetchedAtMs: START - MINUTE }) });
  const other = open({ openai: read("openai", { fetchedAtMs: START - HOUR }) }, first.shared);
  await first.send("main");
  await first.pass(TRIES);
  await other.pit.look("openai", other.ask);
  expect(first.unread()).toEqual(["ChatGPT, expired, main"]);
});

test("the last numbers still stop a request, until their reset", async () => {
  const { world, pit, send, unread, pass } = open({ openai: read("openai", { rows: [limit(98)], error: "expired" }) });
  expect(await send("main")).toBe(false);
  await pass(TRIES);
  expect(pit.status().stops).toHaveLength(1);
  expect(unread()).toEqual(["ChatGPT, expired, main"]);
  await pit.goOn();
  world.now = START + 2 * HOUR;
  expect(await send("main")).toBe(true);
});

test("each chat is told about the provider it uses now", async () => {
  const { send, unread, pass } = open({ openai: never("openai", "expired", true), "claude-agent": read("claude-agent") });
  await send("main", "claude-agent");
  await pass(TRIES);
  expect(unread()).toEqual([]);
  await send("main", "openai");
  await send("other", "openai");
  await pass(TRIES);
  expect(unread()).toEqual(["ChatGPT, expired, main other"]);
  await send("main", "claude-agent");
  expect(unread()).toEqual(["ChatGPT, expired, other"]);
});

test("a chat is told about its subagents' provider too, as long as they work", async () => {
  const { pit, send, unread, pass } = open({ openai: never("openai", "expired", true), "claude-agent": read("claude-agent") });
  await send("child", "openai", ["main"]);
  await send("main", "claude-agent");
  await pass(TRIES);
  expect(unread()).toEqual(["ChatGPT, expired, child main"]);
  pit.finish("child");
  expect(unread()).toEqual(["ChatGPT, expired, "]);
  // A chat that is done is still on screen.
  await send("main", "openai");
  pit.finish("main");
  expect(unread()).toEqual(["ChatGPT, expired, main"]);
});

test("a refused request is a real one too, and nothing is told while the plugin is off", async () => {
  const { world, pit, ask, unread, pass } = open({ openai: never("openai", "expired", true) });
  void pit.refused({ sessionID: "main", key: "openai", model: "A model", ask }, START + HOUR);
  await Bun.sleep(5);
  await pass(TRIES);
  expect(unread()).toEqual(["ChatGPT, expired, main"]);
  await pit.change({ isOn: false });
  expect(unread()).toEqual([]);
  const asked = world.asked.length;
  await pass(2 * 5 * MINUTE);
  expect(world.asked).toHaveLength(asked);
});

test("an older opencode-gauges doesn't say who has a plan, but Claude always does", async () => {
  const { send, unread, pass } = open({ "claude-agent": never("claude-agent", "no_credentials"), openai: never("openai", "expired"), deepseek: never("deepseek", "expired") });
  await send("one", "claude-agent");
  await send("two", "openai");
  await send("three", "deepseek");
  await pass(TRIES);
  expect(unread()).toEqual(["Claude, no_credentials, one"]);
});
