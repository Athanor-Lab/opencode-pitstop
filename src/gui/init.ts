/**
 * The window half of the plugin in OpenCode Desktop: the line above the message box, and a page
 * in the settings. `bun run build:gui` bundles it into `gui/init.js`.
 */
import { createTeller } from "../news.js";
import { CHANGED_EVENT, RPC_ID, type Settings, type Status } from "../types.js";
import { choiceOf, lineOf, settingsFor, STOP_CHOICES, WAIT_CHOICES } from "../words.js";
import type { Task, Ui, UiNode, WindowContext } from "./host.js";

const TICK_S = 5;
const GROUP = "Pit stop";

declare const module: { exports: unknown };
declare const task: Task;

const plugin = require("@opencode/plugin") as { defineWindow(setup: (ctx: WindowContext) => void): unknown };
const ui = require("@opencode/ui") as Ui;

module.exports = plugin.defineWindow((ctx) => {
  const server = ctx.GetService("Server");
  const toast = ctx.GetService("Toast");
  const notifications = ctx.GetService("Notifications");
  const changed = ctx.CreateSignal();
  const teller = createTeller();
  /** Null until the server part tells it. */
  let status: Status | null = null;
  /** The session above whose message box the line was last drawn. */
  let shown: string | undefined;

  function show(next: Status): void {
    status = next;
    const now = Date.now();
    // Here the subagents of a session aren't known, so every stop counts.
    for (const { title, message, isForAway } of teller.read(next, now, () => true)) {
      toast.Show({ title, description: message });
      // The same ID in two windows makes one notification.
      if (isForAway) notifications.Notify({ id: `${title} ${message}`, title, body: message, ...(shown ? { sessionId: shown } : {}) });
    }
    changed.Fire();
  }

  async function ask(method: "status" | "stop" | "goOn" | "change", input: object = {}): Promise<void> {
    const { ok, json } = await server.RpcAsync(RPC_ID, method, input);
    const output = (json as { output?: Status } | undefined)?.output;
    if (ok && output) show(output);
    // The server part starts a little after the window.
    else if (method !== "status") toast.Show({ title: "Pit stop isn't running", description: "Add opencode-pitstop to opencode.jsonc" });
  }
  const change = (settings: Partial<Settings>) => void ask("change", settings);

  function lineAbove(text: string, isStop: boolean): UiNode {
    return ui.row(
      { w: "full", gap: 10, px: 12, py: 8, mb: 6, align: "center", radius: 8, border: "border-weak", fill: isStop ? "status-warning-bg" : "surface-1" },
      [
        ui.icon("clock", { size: 14, color: isStop ? "status-warning" : "text-weak" }),
        ui.text(text, { size: 12, color: isStop ? "text-strong" : "text-weak", grow: 1, shrink: true, minW: 0, wrap: true }),
        ...(isStop ? [ui.button({ text: "Go on now", size: "small", variant: "outline", onPress: () => void ask("goOn") })] : []),
      ],
    );
  }

  ctx.AddSlot({
    id: "line",
    at: "composer.before",
    render: (view, { sessionId }) => {
      shown = sessionId;
      const line = status && lineOf(status, Date.now(), sessionId);
      return view.Memo("line", `${sessionId}:${changed.Version()}`, () => (line ? lineAbove(line.text, line.isStop) : ui.col({})));
    },
  });

  ctx.AddCommand({
    id: "toggle",
    title: "Pit stop: stop the agents, or let them go on",
    group: GROUP,
    run: () => void ask(status?.stops.length ? "goOn" : "stop"),
  });

  const choice = (id: string, title: string, description: string, value: number, options: typeof STOP_CHOICES, choose: (value: number) => void) =>
    ui.settingsRow(
      { id, title, description },
      ui.select({
        label: title,
        value: String(value),
        options: options.map((option) => ({ value: String(option.value), label: option.title })),
        onChange: (event: { value?: string }) => choose(Number(event.value)),
      }),
    );
  ctx.AddSettingsPage({
    id: "pitstop",
    title: GROUP,
    description: "Stops the agents just before your plan's limit runs out, and lets them go on when it resets",
    icon: "clock",
    render: (view) =>
      view.Memo("settings", String(changed.Version()), () => {
        if (!status) return ui.text("Pit stop isn't running: add opencode-pitstop to opencode.jsonc", { size: 13, color: "text-weak" });
        const { settings } = status;
        return ui.col({ w: "full" }, [
          choice(
            "stop-at",
            "When the agents stop",
            "They finish their current step first. You can also stop them yourself from the command palette.",
            choiceOf(settings),
            STOP_CHOICES,
            (value) => change(settingsFor(value)),
          ),
          choice(
            "max-wait",
            "How long they can wait",
            "A limit that resets later than this only warns you.",
            settings.maxWaitHours,
            WAIT_CHOICES,
            (value) => change({ maxWaitHours: value }),
          ),
        ]);
      }),
  });

  server.OnEvent(CHANGED_EVENT).Connect(({ data }) => show(data as Status));
  server.Connected.Connect((isUp) => {
    if (isUp) void ask("status");
  });

  let timer: unknown;
  function tick(): void {
    timer = task.delay(TICK_S, tick);
    if (!status) void ask("status");
    // The time left moves.
    else if (status.stops.length) changed.Fire();
  }
  ctx.Disposing.Connect(() => task.cancel(timer));
  tick();
});
