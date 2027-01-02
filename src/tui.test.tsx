/** @jsxImportSource @opentui/solid */
import { RGBA } from "@opentui/core";
import { testRender, type JSX } from "@opentui/solid";
import { createRoot, createSignal, Show } from "solid-js";
import { afterEach, expect, mock, test } from "bun:test";
import { CHANGED_EVENT, DEFAULT_LIMIT, DEFAULT_SETTINGS, type KnownLimit, type Status } from "./types.js";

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
  { kind: "5-hour", label: "5-hour limit", used: [], settings: DEFAULT_LIMIT, follows: null },
  { kind: "weekly", label: "Weekly \u00b7 all models", used: [{ provider: "Claude", percent: 24 }], settings: DEFAULT_LIMIT, follows: null },
  { kind: "weekly/fable", label: "Weekly \u00b7 Fable", used: [{ provider: "Claude", percent: 0 }], settings: DEFAULT_LIMIT, follows: "weekly" },
];
const calm: Status = { settings: DEFAULT_SETTINGS, stops: [], warnings: [], limits: LIMITS, ended: null, isBlind: false, unread: [] };
const stopped: Status = {
  ...calm,
  stops: [
    {
      key: "claude-agent/five",
      limit: { provider: "Claude", label: "5-hour limit", percent: 98 },
      sinceMs: NOW,
      untilMs: NOW + 7_830_000,
      sessions: ["child"],
    },
  ],
};

const cleanups: Array<() => void> = [];
afterEach(() => cleanups.splice(0).forEach((clean) => clean()));

type Render = (input: { sessionID: string }) => JSX.Element;

/** OpenCode as the plugin sees it, with a server part that answers what the test says. */
async function start(first: Status | Error = calm) {
  const world = { status: first, asked: [] as unknown[] };
  const toasts: Array<{ title?: string; message: string }> = [];
  const notified: string[] = [];
  const commands: Array<{ slash: { name: string }; run: () => unknown }> = [];
  let listener: (event: unknown) => void = () => {};
  const [slots, setSlots] = createSignal<Record<string, Render>>({});
  const answer = (name: string) => async (input: object) => {
    world.asked.push(Object.keys(input).length ? [name, input] : name);
    if (world.status instanceof Error) throw world.status;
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
      dialog: { select: async () => undefined },
      slot: ({ append, replace, render }: { append?: string; replace?: string; render: Render }) => {
        const name = append ?? replace!;
        setSlots((all) => ({ ...all, [name]: render }));
        return () => setSlots(({ [name]: _, ...others }) => others);
      },
    },
    keymap: { layer: (layer: () => { commands: typeof commands }) => commands.push(...layer().commands) },
  };
  cleanups.push(createRoot((dispose) => (plugin.setup(current), dispose)));
  await Bun.sleep(5);
  const at = (name: string) => <Show when={slots()[name]}>{(render) => render()({ sessionID: "main" })}</Show>;
  const screen = await testRender(
    () => (
      <box width={130} flexDirection="column">
        {at("session.composer.top")}
        {at("prompt.footer.status")}
      </box>
    ),
    { width: 130, height: 6, consoleMode: "disabled" },
  );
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

test("a stop shows its line, tells it and stands still, and a click lets them go", async () => {
  const { text, emit, toasts, notified, screen, world } = await start();
  emit(stopped);
  const [line, footer] = (await text()).split("  \u2016 ");
  expect(line).toMatch(/^PIT STOP  ?Claude's 5-hour limit is at 98% \u00b7 goes on at .+, in 2h 10m \u00b7 1 agent waits +go on now$/);
  // In place of OpenCode's animation.
  expect(footer).toMatch(/^stopped until .+ esc interrupt$/);
  expect(toasts.map(({ title }) => title)).toEqual(["Pit stop"]);
  await screen.mockMouse.click(50, 0);
  expect(world.asked.at(-1)).toBe("goOn");
  emit(calm);
  expect(await text()).toBe("");
  expect(notified).toEqual(["Pit stop", "Pit stop over"]);
});

test("limits that can't be read have a line of their own, told once, until they are read again", async () => {
  const { text, emit, toasts, notified, screen, world } = await start();
  const blind: Status = { ...calm, unread: [{ key: "claude-agent", provider: "Claude", error: "expired", sessions: ["child"] }] };
  emit(blind);
  const line = "Pit stop can't read Claude's limits: the login has expired. Your work won't stop before a limit. To sign in again: claude auth login";
  expect((await text()).replace(/\s+/g, " ")).toBe(line);
  emit({ ...blind, warnings: [] });
  expect([toasts, notified]).toEqual([[expect.objectContaining({ title: "Limits can't be read", message: line })], ["Limits can't be read"]]);
  // There is nobody to let go.
  const asked = world.asked.length;
  await screen.mockMouse.click(20, 0);
  expect(world.asked).toHaveLength(asked);
  emit({ ...blind, unread: [{ ...blind.unread[0]!, sessions: ["elsewhere"] }] });
  expect(await text()).toBe("");
  emit(calm);
  expect(await text()).toBe("");
  expect(toasts).toHaveLength(1);
});

test("OpenCode's animation stays while only sessions elsewhere wait", async () => {
  const { text, emit } = await start();
  emit({ ...stopped, stops: [{ ...stopped.stops[0]!, sessions: ["other"] }] });
  const shown = await text();
  expect(shown).toContain("PIT STOP");
  expect(shown).not.toContain("interrupt");
});

test("/pitstop stops, and then lets them go on", async () => {
  const { run, emit, world } = await start();
  await run("pitstop");
  expect(world.asked.at(-1)).toBe("stop");
  emit(stopped);
  await run("pitstop");
  expect(world.asked.at(-1)).toBe("goOn");
});

test("says when the server part isn't there", async () => {
  const { run, toasts, text } = await start(new Error("rpc.not_found"));
  expect(await text()).toBe("");
  await run("pitstop");
  await Bun.sleep(5);
  expect(toasts.at(-1)!.message).toContain("isn't running");
});
