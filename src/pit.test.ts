import { expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Limit } from "./limits.js";
import { createPit, createShared, readSettings, type Ask, type Shared } from "./pit.js";
import { BY_HAND, DEFAULT_SETTINGS, type Status, type Stop } from "./types.js";

const START = Date.parse("2026-12-31T12:00:00Z");
const HOUR = 3_600_000;
const FIVE_HOURS: Limit = { id: "five", label: "5-hour limit", percent: 50, resetsAtMs: START + 2 * HOUR, isSingleModel: false };
const WEEK: Limit = { id: "week", label: "Weekly \u00b7 all models", percent: 50, resetsAtMs: START + 100 * HOUR, isSingleModel: false };
const FABLE: Limit = { ...WEEK, id: "fable", label: "Weekly \u00b7 Fable", isSingleModel: true, resetsAtMs: START + 5 * HOUR };

/** A pit with a clock of its own, and a provider with the given limits. */
function open(limits: Limit[] | null | Error, file: string | null = null, shared: Shared = createShared()) {
  const world = { now: START, limits, asked: [] as Array<number | null> };
  const pit = createPit({ file, shared, now: () => world.now, closingMs: 10 });
  const ask: Ask = async (_key, maxAgeMs) => {
    world.asked.push(maxAgeMs);
    if (world.limits instanceof Error) throw world.limits;
    return world.limits && { provider: "Claude", limits: world.limits };
  };
  const close = pit.open();
  /** Sends a request, and tells whether it left. */
  function send(sessionID: string, model = "Claude Opus 5.6 opus", key = "claude-agent") {
    const request = { hasLeft: false, said: [] as string[] };
    const announce = ({ untilMs }: Stop) => {
      request.said.push(`until ${untilMs === null ? "you say so" : (untilMs - START) / HOUR}`);
      return () => void request.said.push("over");
    };
    void pit.gate({ sessionID, key, model, ask, announce }).then(() => (request.hasLeft = true));
    return request;
  }
  const settle = () => Bun.sleep(5);
  return { world, pit, send, settle, close };
}

const at = (limit: Limit, percent: number): Limit => ({ ...limit, percent });

test("a request leaves while there is enough left", async () => {
  const { pit, send, settle, world } = open([at(FIVE_HOURS, 60), at(WEEK, 40)]);
  const request = send("main");
  await settle();
  expect(request.hasLeft).toBe(true);
  expect(pit.status()).toMatchObject({ settings: DEFAULT_SETTINGS, stops: [], warnings: [], isBlind: false });
  // It didn't wait for newer numbers.
  expect(world.asked).toEqual([null, 300_000]);
});

test("near the end every session waits, subagents too, and goes on after the reset", async () => {
  const { pit, send, settle, world } = open([at(FIVE_HOURS, 98), at(WEEK, 40)]);
  const main = send("main");
  const child = send("child");
  await settle();
  expect([main.hasLeft, child.hasLeft]).toEqual([false, false]);
  expect(world.asked).toContain(60_000);
  expect(pit.status().stops).toEqual([
    {
      key: "claude-agent/five",
      limit: { provider: "Claude", label: "5-hour limit", percent: 98 },
      sinceMs: START,
      untilMs: START + 2 * HOUR,
      sessions: ["main", "child"],
      asked: [],
    },
  ]);

  world.now = START + 2 * HOUR - 1;
  await pit.tick();
  await settle();
  expect(main.hasLeft).toBe(false);

  world.now = START + 2 * HOUR + 31_000;
  world.limits = [{ ...FIVE_HOURS, percent: 0, resetsAtMs: START + 7 * HOUR }, at(WEEK, 40)];
  await pit.tick();
  await settle();
  expect([main.hasLeft, child.hasLeft]).toEqual([true, true]);
  expect(pit.status().stops).toEqual([]);
});

test("a limit that is used up again right after its reset keeps them waiting", async () => {
  const { pit, send, settle, world } = open([at(FIVE_HOURS, 98)]);
  const request = send("main");
  await settle();
  world.now = START + 2 * HOUR + 31_000;
  world.limits = [{ ...FIVE_HOURS, percent: 99, resetsAtMs: START + 7 * HOUR }];
  await pit.tick();
  await settle();
  expect(request.hasLeft).toBe(false);
  expect(pit.status().stops[0]).toMatchObject({ untilMs: START + 7 * HOUR, limit: { percent: 99 } });
  // The new time is said too.
  expect(request.said).toEqual(["until 2", "over", "until 7"]);
});

test("they go on also when nobody can tell the new numbers", async () => {
  const { pit, send, settle, world } = open([at(FIVE_HOURS, 98)]);
  const request = send("main");
  await settle();
  world.now = START + 2 * HOUR + 31_000;
  world.limits = new Error("offline");
  await pit.tick();
  await settle();
  expect(request.hasLeft).toBe(true);
});

test("a limit that resets in days only warns", async () => {
  const { pit, send, settle } = open([at(WEEK, 98)]);
  const request = send("main");
  await settle();
  expect(request.hasLeft).toBe(true);
  expect(pit.status().warnings).toEqual([
    {
      name: "claude-agent/week",
      provider: "Claude",
      label: "Weekly \u00b7 all models",
      percent: 98,
      resetsAtMs: START + 100 * HOUR,
      isStopping: false,
      rule: "soon",
    },
  ]);
});

test("each limit has its own rule", async () => {
  const { pit, send, settle, world } = open([at(FIVE_HOURS, 98), at(WEEK, 98), at(FABLE, 10)]);
  await pit.change({ rules: { "claude-agent/five": "never" } });
  const first = send("one");
  await settle();
  // Nobody waits: one only warns, and the other resets in days.
  expect(first.hasLeft).toBe(true);
  expect(pit.status().warnings).toMatchObject([{ rule: "never", isStopping: false }, { rule: "soon", isStopping: false }]);

  await pit.change({ rules: { "claude-agent/week": "always" } });
  expect(pit.status().settings.rules).toEqual({ "claude-agent/five": "never", "claude-agent/week": "always" });
  const second = send("two");
  await settle();
  expect(second.hasLeft).toBe(false);
  expect(pit.status().stops).toMatchObject([{ key: "claude-agent/week", untilMs: START + 100 * HOUR }]);

  // Back to what it does by itself.
  await pit.change({ rules: { "claude-agent/week": "soon" } });
  await settle();
  expect(second.hasLeft).toBe(true);
  expect(pit.status().settings.rules).toEqual({ "claude-agent/five": "never" });
  // In its last day the week is worth waiting for.
  world.now = START + 80 * HOUR;
  const third = send("three");
  await settle();
  expect(third.hasLeft).toBe(false);
});

test("tells the limits that the user has, and no longer one that is gone", async () => {
  const { pit, send, settle, world } = open([at(FIVE_HOURS, 10), at(FABLE, 0)]);
  expect(pit.status().limits).toEqual([]);
  await pit.look("claude-agent", async () => ({ provider: "Claude", limits: [at(FIVE_HOURS, 10), at(FABLE, 0)] }));
  await pit.change({ rules: { "claude-agent/fable": "always" } });
  expect(pit.status().limits).toEqual([
    { name: "claude-agent/five", provider: "Claude", label: "5-hour limit", percent: 10, resetsAtMs: START + 2 * HOUR, rule: "soon" },
    { name: "claude-agent/fable", provider: "Claude", label: "Weekly \u00b7 Fable", percent: 0, resetsAtMs: START + 5 * HOUR, rule: "always" },
  ]);
  world.limits = [at(WEEK, 20)];
  send("main");
  await settle();
  expect(pit.status().limits.map(({ name }) => name)).toEqual(["claude-agent/week"]);
});

test("warns before stopping, and forgets the warning after the reset", async () => {
  const { pit, send, settle, world } = open([at(FIVE_HOURS, 92)]);
  const request = send("main");
  await settle();
  expect(request.hasLeft).toBe(true);
  expect(pit.status().warnings).toMatchObject([{ label: "5-hour limit", percent: 92, isStopping: true }]);
  world.now = START + 2 * HOUR;
  await pit.tick();
  expect(pit.status().warnings).toEqual([]);
});

test("a limit without a reset, or already past it, never stops", async () => {
  for (const resetsAtMs of [null, START - 1]) {
    const { send, settle } = open([{ ...FIVE_HOURS, percent: 100, resetsAtMs }]);
    const request = send("main");
    await settle();
    expect([resetsAtMs, request.hasLeft]).toEqual([resetsAtMs, true]);
  }
});

test("a model's own limit stops only that model", async () => {
  const { send, settle } = open([at(FABLE, 99)]);
  const opus = send("one", "Claude Opus 5.6 opus");
  const fable = send("two", "Claude Fable 5.2 fable");
  await settle();
  expect([opus.hasLeft, fable.hasLeft]).toEqual([true, false]);
});

test("with two limits used up, waits for the later one and goes past both when told", async () => {
  const later = { ...at(FIVE_HOURS, 99), id: "day", label: "Daily", resetsAtMs: START + 6 * HOUR };
  const { pit, send, settle } = open([at(FIVE_HOURS, 99), later]);
  const request = send("main");
  await settle();
  expect(pit.status().stops).toMatchObject([{ untilMs: START + 6 * HOUR }]);
  await pit.goOn();
  await settle();
  expect(request.hasLeft).toBe(true);
  expect(pit.status().stops).toEqual([]);
  // The user knows, so there is nothing to warn about.
  expect(pit.status().warnings).toEqual([]);
  // The next one doesn't ask again.
  const next = send("main");
  await settle();
  expect(next.hasLeft).toBe(true);
});

test("a stop by hand holds every provider until the user goes on, also when the plugin is off", async () => {
  const { pit, send, settle } = open([at(FIVE_HOURS, 10)]);
  await pit.change({ isOn: false });
  await pit.stop();
  const claude = send("one");
  const other = send("two", "GPT", "openai");
  await settle();
  expect([claude.hasLeft, other.hasLeft]).toEqual([false, false]);
  expect(pit.status().stops).toEqual([{ key: BY_HAND, limit: null, sinceMs: START, untilMs: null, sessions: ["one", "two"], asked: [] }]);
  await pit.tick();
  await pit.goOn();
  await settle();
  expect([claude.hasLeft, other.hasLeft]).toEqual([true, true]);
});

test("an interrupted session leaves the stop, and the last one takes it away", async () => {
  const { pit, send, settle } = open([at(FIVE_HOURS, 98)]);
  send("one");
  send("two");
  await settle();
  pit.forget("one");
  await settle();
  expect(pit.status().stops).toMatchObject([{ sessions: ["two"] }]);
  pit.forget("two");
  await pit.tick();
  expect(pit.status().stops).toEqual([]);
});

test("a request says that it waits, and takes it back however it ends", async () => {
  const { pit, send, settle } = open([at(FIVE_HOURS, 98)]);
  const [one, two] = [send("one"), send("two")];
  await settle();
  pit.forget("one");
  await pit.goOn();
  await settle();
  expect([one.said, two.said]).toEqual([["until 2", "over"], ["until 2", "over"]]);
  await pit.stop();
  const byHand = send("three");
  await settle();
  expect(byHand.said).toEqual(["until you say so"]);
});

test("a question is known to every copy of the plugin, and answered once", async () => {
  const shared = createShared();
  const [one, other] = [open([at(FIVE_HOURS, 98)], null, shared), open([], null, shared)];
  one.send("main");
  await one.settle();
  one.pit.addQuestion("frm_1", { sessionID: "main", hasOptions: false });
  expect(other.pit.status().stops).toMatchObject([{ sessions: ["main"], asked: ["main"] }]);
  expect(other.pit.takeQuestion("frm_1")).toMatchObject({ sessionID: "main" });
  expect(one.pit.takeQuestion("frm_1")).toBeUndefined();
  expect(one.pit.status().stops).toMatchObject([{ asked: [] }]);
});

test("changing the settings lets go who no longer has to wait", async () => {
  for (const change of [{ isOn: false }, { stopAt: 99 }, { rules: { "claude-agent/five": "never" as const } }]) {
    const { pit, send, settle } = open([at(FIVE_HOURS, 98)]);
    const request = send("main");
    await settle();
    await pit.change({ stopAt: 98 });
    await settle();
    expect(request.hasLeft).toBe(false);
    await pit.change(change);
    await settle();
    expect([change, request.hasLeft]).toEqual([change, true]);
  }
});

test("without opencode-gauges every request leaves, and the plugin says so", async () => {
  const { pit, send, settle } = open(new Error("rpc.not_found"));
  const requests = [send("one"), send("two")];
  await settle();
  expect(requests.every((request) => request.hasLeft)).toBe(true);
  expect(pit.status().isBlind).toBe(true);
});

test("a provider without limits is left alone", async () => {
  const { pit, send, settle } = open(null);
  const request = send("main");
  await settle();
  expect(request.hasLeft).toBe(true);
  expect(pit.status().isBlind).toBe(false);
});

test("OpenCode loads a copy for each folder, and they share one pit", async () => {
  const shared = createShared();
  const one = open([at(FIVE_HOURS, 98)], null, shared);
  const other = open([at(FIVE_HOURS, 98)], null, shared);
  const request = one.send("main");
  await one.settle();
  expect(other.pit.status().stops).toMatchObject([{ sessions: ["main"] }]);
  await other.pit.goOn();
  await one.settle();
  expect(request.hasLeft).toBe(true);
  await one.pit.change({ stopAt: 80 });
  expect(other.pit.status().settings.stopAt).toBe(80);
});

test("a reload of the plugin keeps them waiting, and when it's gone nobody stays behind", async () => {
  const shared = createShared();
  const old = open([at(FIVE_HOURS, 98)], null, shared);
  const request = old.send("main");
  await old.settle();
  old.close();
  const fresh = open([at(FIVE_HOURS, 98)], null, shared);
  await Bun.sleep(30);
  expect(request.hasLeft).toBe(false);
  fresh.close();
  await Bun.sleep(30);
  expect(request.hasLeft).toBe(true);
});

test("the settings, a stop by hand and what was let past survive a restart", async () => {
  const folder = await mkdtemp(join(tmpdir(), "pitstop-"));
  try {
    const file = join(folder, "deep", "state.json");
    const first = open([at(FIVE_HOURS, 98)], file);
    await first.pit.change({ stopAt: 95 });
    first.send("main");
    await first.settle();
    await first.pit.goOn();
    await first.pit.stop();

    const second = open([at(FIVE_HOURS, 98)], file);
    // A slow disk takes its time.
    await second.pit.ready;
    const request = second.send("main");
    await second.settle();
    expect(second.pit.status()).toMatchObject({ settings: { stopAt: 95 }, stops: [{ key: BY_HAND, sinceMs: START }] });
    await second.pit.goOn();
    await second.settle();
    expect(request.hasLeft).toBe(true);
  } finally {
    await rm(folder, { recursive: true });
  }
});

test("two choices at the same moment are both saved", async () => {
  const folder = await mkdtemp(join(tmpdir(), "pitstop-"));
  try {
    const file = join(folder, "state.json");
    const { pit } = open([], file);
    await Promise.all([pit.change({ stopAt: 95 }), pit.stop(), pit.change({ rules: { week: "always" } })]);
    const { pit: next } = open([], file);
    await next.ready;
    expect(next.status()).toMatchObject({ settings: { stopAt: 95, rules: { week: "always" } }, stops: [{ key: BY_HAND }] });
  } finally {
    await rm(folder, { recursive: true });
  }
});

test("tells each change once, to the last who listens", async () => {
  const { pit, send, settle } = open([at(FIVE_HOURS, 98)]);
  const heard: Array<[string, Status]> = [];
  pit.listen((status) => heard.push(["first", status]));
  const stopListening = pit.listen((status) => heard.push(["second", status]));
  send("main");
  await settle();
  await pit.tick();
  expect(heard.map(([who, { stops }]) => [who, stops.length])).toEqual([["second", 1]]);
  stopListening();
  await pit.goOn();
  expect(heard.at(-1)![0]).toBe("first");
});

test("settings that make no sense become the default ones", () => {
  expect(readSettings(undefined)).toEqual(DEFAULT_SETTINGS);
  expect(readSettings({ stopAt: 900, rules: { a: "soon", b: "sometimes" as never } })).toEqual(DEFAULT_SETTINGS);
  expect(readSettings({ stopAt: Number.NaN, rules: null as never })).toEqual(DEFAULT_SETTINGS);
  expect(readSettings({ rules: { a: "always", b: "never" } }).rules).toEqual({ a: "always", b: "never" });
  expect(readSettings({ isOn: false, stopAt: 80 })).toEqual({ ...DEFAULT_SETTINGS, isOn: false, stopAt: 80 });
});
