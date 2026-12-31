import { expect, test } from "bun:test";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { buildGui, OUTPUT } from "../../scripts/build-gui.js";
import { CHANGED_EVENT, DEFAULT_SETTINGS, type KnownLimit, type Status } from "../types.js";

const ROOT = join(import.meta.dir, "..", "..");
type Node = { type: string; props: Record<string, any>; children: Node[] };

/** Runs the bundle as the app does, with a server part that answers what the test says. */
async function start(first: Status | null) {
  const world = { status: first, asked: [] as unknown[] };
  const toasts: string[] = [];
  const notified: string[] = [];
  const commands: Record<string, () => void> = {};
  const listeners: Record<string, (value: any) => void> = {};
  let slot: any;
  let page: any;
  let version = 0;
  const node = (type: string) => (...args: any[]) => {
    const text = typeof args[0] === "string" ? { text: args.shift() } : {};
    const [props = {}, children = []] = args;
    return { type, props: { ...props, ...text }, children: [children].flat() };
  };
  const signal = (name: string) => ({ Connect: (run: (value: any) => void) => (listeners[name] = run) });
  const services: Record<string, unknown> = {
    Server: {
      RpcAsync: async (_id: string, method: string, input: object) => {
        world.asked.push(Object.keys(input).length ? [method, input] : method);
        return { ok: world.status !== null, json: { output: world.status } };
      },
      OnEvent: signal,
      Connected: signal("connected"),
    },
    Toast: { Show: ({ title }: { title: string }) => void toasts.push(title) },
    Notifications: { Notify: ({ title }: { title: string }) => void notified.push(title) },
  };
  const context = {
    CreateSignal: () => ({ Connect: () => {}, Fire: () => version++, Version: () => version }),
    GetService: (name: string) => services[name],
    AddCommand: ({ id, run }: { id: string; run: () => void }) => (commands[id] = run),
    AddSlot: (spec: unknown) => (slot = spec),
    AddSettingsPage: (spec: unknown) => (page = spec),
    Disposing: signal("disposing"),
  };
  const modules: Record<string, unknown> = {
    "@opencode/plugin": { defineWindow: (setup: (ctx: unknown) => void) => setup },
    "@opencode/ui": new Proxy({}, { get: (_, type: string) => node(type) }),
  };
  const module = { exports: undefined as unknown };
  const task = { delay: () => 0, cancel: () => {} };
  new Function("module", "require", "task", await readFile(OUTPUT, "utf-8"))(module, (name: string) => modules[name], task);
  (module.exports as (ctx: unknown) => void)(context);
  const settle = () => Bun.sleep(2);
  await settle();
  const view = { Memo: (_key: string, _version: string, build: () => Node) => build() };
  return {
    world, toasts, notified, commands, settle, slot,
    line: () => slot.render(view, { sessionId: "main" }) as Node,
    page: () => page.render(view) as Node,
    emit: (status: Status) => listeners[CHANGED_EVENT]!(({ type: CHANGED_EVENT, data: status })),
  };
}

const all = (node: Node): Node[] => [node, ...node.children.filter(Boolean).flatMap(all)];
const LIMITS: KnownLimit[] = [
  { name: "claude-agent/five", provider: "Claude", label: "5-hour limit", percent: 12, resetsAtMs: 0, rule: "soon" },
  { name: "claude-agent/fable", provider: "Claude", label: "Weekly \u00b7 Fable", percent: 0, resetsAtMs: 0, rule: "never" },
];
const calm: Status = { settings: DEFAULT_SETTINGS, stops: [], warnings: [], limits: LIMITS, isBlind: false };
const stopped: Status = {
  ...calm,
  stops: [{ key: "x", limit: { provider: "Claude", label: "5-hour limit", percent: 98 }, sinceMs: 0, untilMs: Date.now() + 7_800_000, sessions: ["main"], asked: [] }],
};

test("the bundle is up to date: run `bun run build:gui` after changing src", async () => {
  expect(await readFile(OUTPUT, "utf-8")).toBe(await buildGui());
});

test("the app part has the version of the package", async () => {
  const { version } = JSON.parse(await readFile(join(ROOT, "package.json"), "utf-8"));
  expect(Bun.TOML.parse(await readFile(join(ROOT, "gui", "plugin.toml"), "utf-8"))).toMatchObject({ version });
});

test("the line is above the message box only during a stop, with a button to go on", async () => {
  const app = await start(calm);
  expect(app.slot.at).toBe("composer.before");
  expect(all(app.line())).toHaveLength(1);
  app.emit(stopped);
  const nodes = all(app.line());
  expect(nodes.find(({ type }) => type === "text")!.props["text"]).toStartWith("Claude's 5-hour limit is at 98%");
  expect([app.toasts, app.notified]).toEqual([[], []]);
  nodes.find(({ type }) => type === "button")!.props["onPress"]();
  expect(app.world.asked.at(-1)).toBe("goOn");
  app.emit({ ...stopped, stops: [{ ...stopped.stops[0]!, asked: ["main"] }] });
  expect(all(app.line())).toHaveLength(1);
  app.emit(calm);
  expect(app.notified).toEqual(["Pit stop over"]);
});

test("the command stops, and then lets them go on", async () => {
  const app = await start(calm);
  app.commands["toggle"]!();
  expect(app.world.asked.at(-1)).toBe("stop");
  app.emit(stopped);
  app.commands["toggle"]!();
  expect(app.world.asked.at(-1)).toBe("goOn");
});

test("the settings page changes when to stop, and the rule of each limit", async () => {
  const app = await start(calm);
  const rows = () => all(app.page());
  const selects = rows().filter(({ type }) => type === "select");
  expect(selects.map(({ props }) => [props["label"], props["value"]])).toEqual([
    ["When your work stops", "97"],
    ["Claude's 5-hour limit", "soon"],
    ["Claude's weekly limit for Fable", "never"],
  ]);
  selects[1]!.props["onChange"]({ value: "always" });
  selects[2]!.props["onChange"]({ value: "something else" });
  selects[0]!.props["onChange"]({ value: "0" });
  expect(app.world.asked.slice(-2)).toEqual([["change", { rules: { "claude-agent/five": "always" } }], ["change", { isOn: false }]]);
  app.emit({ ...calm, settings: { ...DEFAULT_SETTINGS, isOn: false } });
  expect(rows().filter(({ type }) => type === "select")).toHaveLength(1);
});

test("says when the server part isn't there", async () => {
  const app = await start(null);
  expect(all(app.page())[0]!.props["text"]).toContain("isn't running");
  app.commands["toggle"]!();
  await app.settle();
  expect(app.toasts).toEqual(["Pit stop isn't running"]);
});
