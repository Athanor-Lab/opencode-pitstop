/**
 * The window half of the plugin in OpenCode Desktop: the line above the message box, and a page
 * in the settings. `bun run build:gui` bundles it into `gui/init.js`.
 */
import { createTeller } from "../news.js";
import { parentOf, type Change } from "../settings.js";
import { CHANGED_EVENT, RPC_ID, type Action, type KnownLimit, type LimitSettings, type Status } from "../types.js";
import { ACTION_CHOICES, canBeFar, lineOf, STOP_CHOICES, titleIn, titleOf, usedOf, WAIT_CHOICES, WARN_CHOICES, type Choice } from "../words.js";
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
    for (const { title, message, isForAway } of teller.read(next, now)) {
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
  const change = (asked: Change) => void ask("change", asked);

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
      const line = status && lineOf(status, Date.now(), sessionId ? [sessionId] : []);
      return view.Memo("line", `${sessionId}:${changed.Version()}`, () => (line ? lineAbove(line.text, line.isStop) : ui.col({})));
    },
  });

  ctx.AddCommand({
    id: "toggle",
    title: "Pit stop: stop the agents, or let them go on",
    group: GROUP,
    run: () => void ask(status?.stops.length ? "goOn" : "stop"),
  });

  function select<T>(label: string, value: T, options: ReadonlyArray<Choice<T>>, choose: (value: T) => void): UiNode {
    // A value written in the file by hand.
    const known = options.some((option) => option.value === value) ? options : [...options, { value, title: titleIn(options, value) }];
    return ui.select({
      label,
      value: String(value),
      options: known.map((option) => ({ value: String(option.value), label: option.title })),
      onChange: (event: { value?: string }) => {
        const chosen = known.find((option) => String(option.value) === event.value);
        if (chosen) choose(chosen.value);
      },
    });
  }

  /** One row for each limit: what happens, where, and how long to wait. */
  function limitRow(limit: KnownLimit): UiNode {
    const { kind, follows, settings } = limit;
    const { action, stopAt, maxWaitHours } = settings;
    const title = titleOf(limit);
    const set = (own: Partial<LimitSettings> | null) => change({ limits: { [kind]: own } });
    const parent = parentOf(kind);
    const actions: Array<Choice<Action | "follow">> = [
      ...(parent ? [{ value: "follow" as const, title: `The same as the ${parent} limit` }] : []),
      ...ACTION_CHOICES,
    ];
    return ui.settingsRow(
      { id: kind, title, description: usedOf(limit) },
      ui.col({ gap: 6, align: "end" }, [
        select(`${title}: what happens`, follows ? "follow" : action, actions, (value) => set(value === "follow" ? null : { action: value })),
        ...(follows
          ? []
          : [
              ui.row({ gap: 6 }, [
                select(`${title}: where`, stopAt, STOP_CHOICES, (value) => set({ stopAt: value })),
                ...(action === "wait" && canBeFar(limit)
                  ? [select(`${title}: how long to wait`, maxWaitHours, WAIT_CHOICES, (value) => set({ maxWaitHours: value }))]
                  : []),
              ]),
            ]),
      ]),
    );
  }

  const ON_CHOICES: Array<Choice<boolean>> = [
    { value: true, title: "On" },
    { value: false, title: "Off" },
  ];
  ctx.AddSettingsPage({
    id: "pitstop",
    title: GROUP,
    description: "What happens when a limit of your plan is almost used up. Nothing is asked when it comes to that.",
    icon: "clock",
    render: (view) =>
      view.Memo("settings", String(changed.Version()), () => {
        if (!status) return ui.text("Pit stop isn't running: add opencode-pitstop to opencode.jsonc", { size: 13, color: "text-weak" });
        const { settings, limits } = status;
        return ui.col({ w: "full" }, [
          ui.settingsRow(
            { id: "on", title: "Pit stop", description: "When it's off, your work stops only if you do it yourself, from the command palette" },
            select("Pit stop", settings.isOn, ON_CHOICES, (isOn) => change({ isOn })),
          ),
          ...(settings.isOn
            ? [
                ...limits.map(limitRow),
                ui.settingsRow(
                  { id: "warn", title: "Warn me", description: "Before a limit gets there" },
                  select("Warn me", settings.warnBefore, WARN_CHOICES, (warnBefore) => change({ warnBefore })),
                ),
              ]
            : []),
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
