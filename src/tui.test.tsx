/** @jsxImportSource @opentui/solid */
import { RGBA } from "@opentui/core";
import { testRender, type JSX } from "@opentui/solid";
import { afterEach, expect, mock, test } from "bun:test";
import { CHANGED_EVENT, DEFAULT_SETTINGS, type KnownLimit, type Status } from "./types.js";

let current: unknown;
mock.module("@opencode/plugin/tui", () => ({ usePlugin: () => current, Plugin: { define: (plugin: unknown) => plugin } }));
const { default: plugin } = (await import("./tui.js")) as unknown as { default: { setup(context: unknown): () => void } };

const color = RGBA.fromHex;
const THEME = {
  text: { base: color("#eeeeee"), muted: color("#808080"), feedback: { warning: { base: color("#f3a300") } } },
  background: { base: color("#101010") },
};
const NOW = Date.now();
const LIMITS: KnownLimit[] = [
  { name: "claude-agent/five", provider: "Claude", label: "5-hour limit", percent: 12, resetsAtMs: 0, rule: "soon" },
  { name: "claude-agent/fable", provider: "Claude", label: "Weekly \u00b7 Fable", percent: 0, resetsAtMs: 0, rule: "never" },
];
const calm: Status = { settings: DEFAULT_SETTINGS, stops: [], warnings: [], limits: LIMITS, isBlind: false };
const stopped: Status = {
  ...calm,
  stops: [
    {
      key: "claude-agent/five",
      limit: { provider: "Claude", label: "5-hour limit", percent: 98 },
      sinceMs: NOW,
      untilMs: NOW + 7_800_000,
      sessions: ["child"],
      asked: [],
    },
  ],
};

const cleanups: Array<() => void> = [];
afterEach(() => cleanups.splice(0).forEach((clean) => clean()));

/** OpenCode as the plugin sees it, with a server part that answers what the test says. */
async function start(first: Status | Error = calm) {
  const world = { status: first, asked: [] as unknown[], choices: [] as unknown[], dialogs: [] as Array<{ title: string; current?: unknown; options: Array<{ title: string; description?: string }> }> };
  const toasts: Array<{ title?: string; message: string }> = [];
  const notified: string[] = [];
  const commands: Array<{ slash: { name: string }; run: () => unknown }> = [];
  let listener: (event: unknown) => void = () => {};
  let slot: (input: { sessionID: string }) => JSX.Element = () => null;
  const answer = (name: string) => async (input: object) => {
    world.asked.push(Object.keys(input).length ? [name, input] : name);
    if (world.status instanceof Error) throw world.status;
    if (name === "change") world.status = { ...world.status, settings: { ...world.status.settings, ...input } };
    return world.status;
  };
  current = {
    theme: THEME,
    client: { rpc: () => Object.fromEntries(["status", "stop", "goOn", "change"].map((name) => [name, answer(name)])) },
    data: {
      listen: (run: typeof listener) => ((listener = run), () => {}),
      session: { family: (id: string) => (id === "main" ? ["main", "child"] : [id]) },
    },
    attention: { notify: async ({ title }: { title: string }) => void notified.push(title) },
    ui: {
      router: { current: () => ({ type: "session", sessionID: "main" }) },
      toast: { show: (toast: (typeof toasts)[number]) => toasts.push(toast) },
      dialog: { select: async (dialog: (typeof world.dialogs)[number]) => (world.dialogs.push(dialog), world.choices.shift()) },
      slot: ({ render }: { render: typeof slot }) => (slot = render),
    },
    keymap: { layer: (layer: () => { commands: typeof commands }) => commands.push(...layer().commands) },
  };
  cleanups.push(plugin.setup(current));
  await Bun.sleep(5);
  const screen = await testRender(() => <box width={130}>{slot({ sessionID: "main" })}</box>, { width: 130, height: 6, consoleMode: "disabled" });
  cleanups.push(() => screen.renderer.destroy());
  const text = async () => {
    await Bun.sleep(5);
    await screen.renderOnce();
    return screen.captureCharFrame().trim().replace(/\s{2,}/g, "  ");
  };
  const emit = (status: Status) => listener({ details: { type: CHANGED_EVENT, data: status } });
  const run = (slash: string) => commands.find((command) => command.slash.name === slash)!.run();
  return { world, toasts, notified, screen, text, emit, run };
}

test("nothing shows while the agents work", async () => {
  const { text, toasts } = await start();
  expect(await text()).toBe("");
  expect(toasts).toEqual([]);
});

test("a stop shows its line and tells it, and a click lets them go", async () => {
  const { text, emit, toasts, notified, screen, world } = await start();
  emit(stopped);
  expect(await text()).toMatch(/^PIT STOP  ?Claude's 5-hour limit is at 98% \u00b7 goes on at .+, in 2h 10m \u00b7 1 agent waits +go on now$/);
  expect(toasts).toEqual([]);
  await screen.mockMouse.click(50, 0);
  expect(world.asked.at(-1)).toBe("goOn");
  emit(calm);
  expect(await text()).toBe("");
  expect(notified).toEqual(["Pit stop over"]);
});

test("the line leaves the word to the question in the chat", async () => {
  const { text, emit } = await start();
  emit({ ...stopped, stops: [{ ...stopped.stops[0]!, asked: ["child"] }] });
  expect(await text()).toBe("");
});

test("/pitstop stops, and then lets them go on", async () => {
  const { run, emit, world } = await start();
  await run("pitstop");
  expect(world.asked.at(-1)).toBe("stop");
  emit(stopped);
  await run("pitstop");
  expect(world.asked.at(-1)).toBe("goOn");
});

test("/pitstop-settings changes when to stop, and then the rule of each limit until Esc", async () => {
  const { run, world } = await start();
  world.choices = [90, "claude-agent/fable", "always", "claude-agent/five", undefined, undefined];
  await run("pitstop-settings");
  expect(world.asked.filter((asked) => typeof asked !== "string")).toEqual([
    ["change", { isOn: true, stopAt: 90 }],
    ["change", { rules: { "claude-agent/fable": "always" } }],
  ]);
  expect(world.dialogs[1]!.options).toEqual([
    { value: "claude-agent/five", title: "Claude's 5-hour limit", description: "stops within 24h" },
    { value: "claude-agent/fable", title: "Claude's weekly limit for Fable", description: "only warns" },
  ] as never);
  expect(world.dialogs[2]).toMatchObject({ title: "When Claude's weekly limit for Fable is almost used up", current: "never" });
  // Without a choice the list comes back, and only its Esc closes it.
  expect(world.dialogs).toHaveLength(6);
});

test("/pitstop-settings asks nothing about limits when it's off, and Esc changes nothing", async () => {
  const { run, world } = await start();
  world.choices = [0];
  await run("pitstop-settings");
  expect(world.asked.at(-1)).toEqual(["change", { isOn: false }]);
  expect(world.dialogs).toHaveLength(1);
  world.choices = [undefined];
  await run("pitstop-settings");
  expect(world.asked.at(-1)).toBe("status");
});

test("says when the server part isn't there", async () => {
  const { run, toasts, text } = await start(new Error("rpc.not_found"));
  expect(await text()).toBe("");
  await run("pitstop");
  await Bun.sleep(5);
  expect(toasts.at(-1)!.message).toContain("isn't running");
});
