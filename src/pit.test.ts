import { expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { readLimits, type Limit } from "./limits.js";
import { createPit, createShared, type Ask, type Shared } from "./pit.js";
import type { Change } from "./settings.js";
import { BY_HAND, DEFAULT_LIMIT, DEFAULT_SETTINGS, type Status } from "./types.js";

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
    const request = { hasLeft: false, isEnded: false };
    const end = async () => void (request.isEnded = true);
    void pit.gate({ sessionID, key, model, ask, end }).then(() => (request.hasLeft = true));
    return request;
  }
  /** The provider refuses a request, and tells what follows. */
  function refuse(sessionID: string, resetsAtMs: number | null, key = "claude-agent") {
    const refusal = { next: undefined as string | null | undefined };
    void pit.refused({ sessionID, key, model: "Claude Opus 5.6 opus", ask, provider: "OpenRouter" }, resetsAtMs).then((next) => (refusal.next = next));
    return refusal;
  }
  const settle = () => Bun.sleep(5);
  return { world, pit, send, refuse, settle, close };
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
      kind: "weekly",
      provider: "Claude",
      label: "Weekly \u00b7 all models",
      percent: 98,
      resetsAtMs: START + 100 * HOUR,
      next: null,
      settings: DEFAULT_LIMIT,
    },
  ]);
});

test("the 5-hour and the weekly limit have settings of their own", async () => {
  const { pit, send, settle, world } = open([at(FIVE_HOURS, 92), at(WEEK, 92), at(FABLE, 10)]);
  await pit.change({ limits: { "5-hour": { stopAt: 90 } } });
  const five = send("one");
  await settle();
  expect(pit.status().stops).toMatchObject([{ key: "claude-agent/five", sessions: ["one"] }]);

  // The other way round: the 5-hour limit only warns, and the weekly one is waited for as long as it takes.
  await pit.change({ limits: { "5-hour": { action: "warn" }, weekly: { stopAt: 90, maxWaitHours: null } } });
  await settle();
  expect(five.hasLeft).toBe(false);
  expect(pit.status().stops).toMatchObject([{ key: "claude-agent/week", untilMs: START + 100 * HOUR, sessions: ["one"] }]);
  expect(pit.status().warnings).toMatchObject([{ kind: "5-hour", next: null, settings: { action: "warn" } }]);

  // Up to 3 days isn't enough for a reset in 100 hours, until its last days.
  await pit.change({ limits: { weekly: { maxWaitHours: 72 } } });
  await settle();
  expect(five.hasLeft).toBe(true);
  world.now = START + 30 * HOUR;
  const late = send("two");
  await settle();
  expect(late.hasLeft).toBe(false);
});

test("a request can end instead of waiting, and never leaves", async () => {
  const { pit, send, settle } = open([at(FIVE_HOURS, 40), at(WEEK, 98)]);
  await pit.change({ limits: { weekly: { action: "end" } } });
  const request = send("main");
  await settle();
  // It doesn't matter how far the reset is.
  expect(request).toEqual({ hasLeft: false, isEnded: true });
  expect(pit.status()).toMatchObject({
    stops: [],
    ended: { sessionID: "main", provider: "Claude", percent: 98, resetsAtMs: START + 100 * HOUR, atMs: START },
  });
  // OpenCode says that the session was interrupted, and nothing stays behind.
  pit.forget("main");
  await settle();
  expect(request.hasLeft).toBe(true);
});

test("a request that the provider refuses waits for the reset, and is tried again", async () => {
  // Nothing was known yet about what another computer used.
  const { pit, refuse, settle, world } = open([at(FIVE_HOURS, 100), at(WEEK, 60)]);
  const refusal = refuse("main", START + 2 * HOUR + 60_000);
  await settle();
  expect(refusal.next).toBeUndefined();
  expect(world.asked).toEqual([0]);
  expect(pit.status().stops).toMatchObject([{ key: "claude-agent/five", limit: { provider: "Claude", percent: 100 }, untilMs: START + 2 * HOUR, sessions: ["main"] }]);
  world.now = START + 2 * HOUR + 31_000;
  world.limits = [{ ...FIVE_HOURS, percent: 1, resetsAtMs: START + 7 * HOUR }];
  await pit.tick();
  await settle();
  expect(refusal.next).toBe("retry");
});

test("waits also where nobody tells the limits, and the other sessions with it", async () => {
  const { pit, refuse, send, settle, world } = open(null);
  const refusal = refuse("main", START + 3 * HOUR, "openrouter");
  await settle();
  const other = send("other", "GPT", "openrouter");
  const elsewhere = send("elsewhere", "GPT", "openai");
  await settle();
  expect([other.hasLeft, elsewhere.hasLeft]).toEqual([false, true]);
  expect(pit.status().stops).toMatchObject([{ limit: { provider: "OpenRouter", label: "Usage limit", percent: 100 }, untilMs: START + 3 * HOUR, sessions: ["main", "other"] }]);
  world.now = START + 3 * HOUR + 31_000;
  await pit.tick();
  await settle();
  expect([refusal.next, other.hasLeft]).toEqual(["retry", true]);
});

test("they go on before the reset when the limit is back earlier", async () => {
  const { pit, send, refuse, settle, world } = open([at(FIVE_HOURS, 98)]);
  const main = send("main");
  await settle();
  const refusal = refuse("other", null);
  await settle();
  const later = async (minutes: number, percent: number) => {
    world.now += minutes * 60_000;
    world.limits = [at(FIVE_HOURS, percent)];
    await pit.tick();
    await settle();
    return main.hasLeft;
  };
  world.asked.length = 0;
  expect(await later(4, 3)).toBe(false);
  // Not at every tick.
  expect(world.asked).toEqual([]);
  // A number that is only a little lower isn't a reset.
  expect(await later(1, 92)).toBe(false);
  expect(await later(5, 3)).toBe(true);
  // The last two are of the request that leaves.
  expect(world.asked).toEqual([60_000, 60_000, null, 300_000]);
  expect(refusal.next).toBeNull();
  expect(pit.status().stops).toEqual([]);
});

test("a wait of some minutes is held whatever the settings, and a word is enough to try at once", async () => {
  const { pit, refuse, settle, world } = open(null);
  await pit.change({ limits: { "5-hour": { action: "end" }, weekly: { action: "end" } } });
  const refusal = refuse("child", START + 10 * 60_000, "openrouter");
  await settle();
  expect(refusal.next).toBeUndefined();
  await pit.goOn();
  await settle();
  expect(refusal.next).toBe("retry");
  const again = refuse("child", START + 10 * 60_000, "openrouter");
  await settle();
  world.now = START + 10 * 60_000;
  await pit.tick();
  await settle();
  expect(again.next).toBe("retry");
});

test("a refusal does what was chosen for its limit", async () => {
  const { pit, refuse, settle } = open([at(FIVE_HOURS, 100)]);
  const five = async (own: object, resetsAtMs: number | null = START + 2 * HOUR) => {
    await pit.change({ limits: { "5-hour": own } });
    const refusal = refuse("main", resetsAtMs);
    await settle();
    return refusal.next;
  };
  expect(await five({ action: "end" })).toBe("end");
  // Left to OpenCode.
  expect(await five({ action: "warn" })).toBeNull();
  await pit.change({ isOn: false });
  expect(await five({ action: "wait" })).toBeNull();
  await pit.change({ isOn: true });
  // A limit that only the provider knows resets in 4 days, and the weekly one is waited for only up to 24 hours.
  expect(await five({}, START + 96 * HOUR)).toBeNull();
  await pit.change({ limits: { weekly: { maxWaitHours: null } } });
  expect(await five({}, START + 96 * HOUR)).toBeUndefined();
});

test("a refusal that says nothing waits only for a limit that is surely used up", async () => {
  const { refuse, settle, world } = open([at(FIVE_HOURS, 98)]);
  const first = refuse("one", null);
  await settle();
  expect(first.next).toBeNull();
  world.limits = [at(FIVE_HOURS, 100)];
  const second = refuse("two", null);
  await settle();
  expect(second.next).toBeUndefined();
});

test("going on lets a refused request try again, and an interrupted one is left alone", async () => {
  const { pit, refuse, settle } = open([at(FIVE_HOURS, 100)]);
  const [one, two] = [refuse("one", null), refuse("two", null)];
  await settle();
  pit.forget("one");
  await settle();
  expect([one.next, two.next]).toEqual([null, undefined]);
  await pit.goOn();
  await settle();
  expect(two.next).toBe("retry");
  // Refused again: what was let past doesn't count any more.
  const again = refuse("two", null);
  await settle();
  expect(again.next).toBeUndefined();
});

test("a refused request obeys a stop by hand too", async () => {
  const { pit, refuse, settle, world } = open([at(FIVE_HOURS, 100)]);
  const refusal = refuse("main", null);
  await settle();
  await pit.stop();
  world.now = START + 2 * HOUR + 31_000;
  world.limits = [{ ...FIVE_HOURS, percent: 0, resetsAtMs: START + 7 * HOUR }];
  await pit.tick();
  await settle();
  // The limit is back, but the user hasn't let it go.
  expect(refusal.next).toBeUndefined();
  expect(pit.status().stops).toMatchObject([{ key: BY_HAND, sessions: ["main"] }]);
  await pit.goOn();
  await settle();
  expect(refusal.next).toBe("retry");
});

test("who waits ends too, when the user chooses it in the meantime", async () => {
  const { pit, send, settle } = open([at(FIVE_HOURS, 98)]);
  const request = send("main");
  await settle();
  expect(request).toEqual({ hasLeft: false, isEnded: false });
  await pit.change({ limits: { "5-hour": { action: "end" } } });
  await settle();
  expect(request).toEqual({ hasLeft: false, isEnded: true });
});

test("a limit for one model does the same as the weekly one, until it's changed", async () => {
  const { pit, send, settle } = open([at(FABLE, 92)]);
  const fable = (sessionID: string) => send(sessionID, "Claude Fable 5.2 fable");
  await pit.change({ limits: { weekly: { stopAt: 90 } } });
  const first = fable("one");
  await settle();
  expect(first.hasLeft).toBe(false);
  await pit.change({ limits: { "weekly/fable": { action: "warn" } } });
  await settle();
  expect(first.hasLeft).toBe(true);
  await pit.change({ limits: { "weekly/fable": null } });
  const second = fable("two");
  await settle();
  expect(second.hasLeft).toBe(false);
});

test("the settings list the 5-hour and the weekly limit also when no plan has them, and the others seen", async () => {
  const { pit, send, settle, world } = open([at(WEEK, 20), at(FABLE, 0)]);
  const kinds = () => pit.status().limits.map(({ kind, used }) => [kind, used.map(({ percent }) => percent)]);
  expect(kinds()).toEqual([["5-hour", []], ["weekly", []]]);
  await pit.look("claude-agent", async () => ({ provider: "Claude", limits: [at(WEEK, 20), at(FABLE, 0)] }));
  await pit.look("openai", async () => ({ provider: "ChatGPT", limits: [at(FIVE_HOURS, 3), { ...at(WEEK, 7), label: "Weekly limit" }] }));
  expect(kinds()).toEqual([["5-hour", [3]], ["weekly", [20, 7]], ["weekly/fable", [0]]]);
  expect(pit.status().limits.map(({ follows }) => follows)).toEqual([null, null, "weekly"]);
  // One that is gone.
  world.limits = [at(WEEK, 21)];
  send("main");
  await settle();
  expect(kinds()).toEqual([["5-hour", [3]], ["weekly", [21, 7]]]);
});

test("the early warning can come sooner, or not at all", async () => {
  const { pit, send, settle, world } = open([at(FIVE_HOURS, 84), at(WEEK, 40)]);
  const warned = async () => {
    send("main");
    await settle();
    return pit.status().warnings.map(({ kind }) => kind);
  };
  expect(await warned()).toEqual([]);
  await pit.change({ warnBefore: 15 });
  expect(await warned()).toEqual(["5-hour"]);
  await pit.change({ warnBefore: 0 });
  expect(pit.status().warnings).toEqual([]);
  // A limit that only warns still does, when it gets there.
  await pit.change({ limits: { weekly: { action: "warn" } } });
  world.limits = [at(FIVE_HOURS, 96), at(WEEK, 98)];
  expect(await warned()).toEqual(["weekly"]);
});

test("warns before stopping, and forgets the warning after the reset", async () => {
  const { pit, send, settle, world } = open([at(FIVE_HOURS, 92)]);
  const request = send("main");
  await settle();
  expect(request.hasLeft).toBe(true);
  expect(pit.status().warnings).toMatchObject([{ label: "5-hour limit", percent: 92, next: "wait" }]);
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

test("a limit that isn't about the request never stops it, whatever the provider", async () => {
  const resetsAt = new Date(START + 2 * HOUR).toISOString();
  const rowsOf = (...rows: Array<[label: string, percent: number, mark?: object]>) =>
    readLimits({ state: { name: "Any", rows: rows.map(([label, percent, mark]) => ({ id: label, label, percent, resetsAt, ...mark })) } })!.limits;
  const other = { isOtherUse: true };
  const cases = {
    chatgpt: rowsOf(["5-hour limit", 10], ["5-hour \u00b7 GPT-5.3-Codex-Spark", 99, { isSingleModel: true }]),
    nanogpt: rowsOf(["Daily tokens", 10], ["Daily images", 100, other]),
    copilot: rowsOf(["Premium requests", 10], ["Chat", 10], ["Completions", 100, other]),
    glm: rowsOf(["5-hour limit", 10], ["Tools, monthly", 100, other]),
  };
  for (const [name, limits] of Object.entries(cases)) {
    const { pit, send, settle } = open(limits);
    const request = send("main", "GPT-5.6 Codex gpt-5.6-codex");
    await settle();
    expect([name, request.hasLeft, pit.status().stops, pit.status().warnings]).toEqual([name, true, [], []]);
    // Nothing to decide about these, so they aren't in the settings.
    expect(pit.status().limits.map(({ kind }) => kind).filter((kind) => /images|completions|tools/.test(kind))).toEqual([]);
  }

  const { send, settle } = open(cases.chatgpt);
  const spark = send("main", "GPT-5.3 Codex Spark gpt-5.3-codex-spark");
  await settle();
  expect(spark.hasLeft).toBe(false);
});

test("a refused request doesn't wait for a limit that isn't about it", async () => {
  const images: Limit = { id: "images", label: "Daily images", percent: 100, resetsAtMs: START + 20 * HOUR, isSingleModel: false, isOtherUse: true };
  const { pit, refuse, settle } = open([at(FIVE_HOURS, 100), images]);
  refuse("main", null);
  await settle();
  expect(pit.status().stops).toMatchObject([{ key: "claude-agent/five" }]);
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
  expect(pit.status().stops).toEqual([{ key: BY_HAND, limit: null, sinceMs: START, untilMs: null, sessions: ["one", "two"] }]);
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
  const heard: number[][] = [];
  pit.listen(({ stops }) => heard.push(stops.map(({ sessions }) => sessions.length)));
  pit.forget("two");
  expect(pit.status().stops).toEqual([]);
  // First that nobody waits, so that it isn't told as a stop that is over.
  expect(heard).toEqual([[0], []]);
});

test("changing the settings lets go who no longer has to wait", async () => {
  const five = (own: object): Change => ({ limits: { "5-hour": own } });
  for (const change of [{ isOn: false }, five({ stopAt: 99 }), five({ action: "warn" })]) {
    const { pit, send, settle } = open([at(FIVE_HOURS, 98)]);
    const request = send("main");
    await settle();
    await pit.change(five({ stopAt: 98 }));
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
  await one.pit.change({ warnBefore: 15 });
  expect(other.pit.status().settings.warnBefore).toBe(15);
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
    await first.pit.change({ limits: { "5-hour": { stopAt: 95 } } });
    first.send("main");
    await first.settle();
    await first.pit.goOn();
    await first.pit.stop();

    const second = open([at(FIVE_HOURS, 98)], file);
    // A slow disk takes its time.
    await second.pit.ready;
    const request = second.send("main");
    await second.settle();
    expect(second.pit.status()).toMatchObject({ settings: { limits: { "5-hour": { stopAt: 95 } } }, stops: [{ key: BY_HAND, sinceMs: START }] });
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
    await Promise.all([pit.change({ warnBefore: 3 }), pit.stop(), pit.change({ limits: { weekly: { action: "end" } } })]);
    const { pit: next } = open([], file);
    await next.ready;
    expect(next.status()).toMatchObject({ settings: { warnBefore: 3, limits: { weekly: { action: "end" } } }, stops: [{ key: BY_HAND }] });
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
