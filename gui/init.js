// Built from src/gui by `bun run build:gui`. Don't edit.
// src/types.ts
var RPC_ID = "opencode-pitstop";
var CHANGED_EVENT = `rpc.${RPC_ID}.changed`;
var SOON_HOURS = 24;
var DEFAULT_SETTINGS = { isOn: true, stopAt: 97, rules: {} };

// src/words.ts
function lineOf(status, nowMs, shown = []) {
  if (status.stops.some(({ asked }) => asked.some((id) => shown.includes(id))))
    return null;
  const stop = status.stops.find(({ sessions }) => sessions.some((id) => shown.includes(id))) ?? status.stops[0];
  if (stop)
    return { isStop: true, text: [reasonOf(stop), endOf(stop, nowMs), waitingOf(stop)].filter(Boolean).join(" · ") };
  if (status.isBlind)
    return { isStop: false, text: "opencode-pitstop needs opencode-gauges to know your limits" };
  return null;
}
function reasonOf({ limit }) {
  return limit ? `${nameOfLimit(limit)} is at ${percentOf(limit.percent)}` : "Stopped by you";
}
function endOf({ untilMs, sinceMs }, nowMs) {
  if (untilMs === null)
    return `since ${clockOf(sinceMs, nowMs)}`;
  if (untilMs <= nowMs)
    return "goes on in a moment";
  return `goes on at ${clockOf(untilMs, nowMs)}, in ${spanOf(untilMs - nowMs)}`;
}
function waitingOf({ sessions }) {
  if (sessions.length === 0)
    return "each agent stops after its current step";
  return `${sessions.length} ${sessions.length === 1 ? "agent waits" : "agents wait"}`;
}
function warningOf({ provider, label, percent, resetsAtMs, isStopping, rule }, settings, nowMs) {
  const start = `${nameOfLimit({ provider, label })} is at ${percentOf(percent)}.`;
  if (isStopping && resetsAtMs !== null)
    return `${start} At ${settings.stopAt}% your work stops, and goes on by itself at ${clockOf(resetsAtMs, nowMs)}.`;
  if (rule === "never")
    return `${start} You chose only to be warned about it.`;
  if (resetsAtMs === null)
    return `${start} Nobody knows when it resets, so your work won't stop for it.`;
  return `${start} It resets in ${spanOf(resetsAtMs - nowMs)}, too late to wait, so your work won't stop for it. /pitstop-settings can change that.`;
}
function labelOf(label) {
  const [first = "", ...others] = label.split("·").map((part) => part.trim());
  const name = first.replace(/ ?limit$/i, "").replace(/^[A-Z](?=[a-z])/, (letter) => letter.toLowerCase());
  const which = others.filter((part) => part !== "all models").join(" ");
  return `${name} limit${which ? ` for ${which}` : ""}`;
}
function percentOf(percent) {
  return `${percent < 100 ? Math.min(99, Math.round(percent)) : 100}%`;
}
var WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
var pad = (value) => String(value).padStart(2, "0");
function clockOf(ms, nowMs) {
  const time = new Date(ms);
  const clock = `${pad(time.getHours())}:${pad(time.getMinutes())}`;
  return time.toDateString() === new Date(nowMs).toDateString() ? clock : `${WEEKDAYS[time.getDay()]} ${clock}`;
}
function spanOf(ms) {
  const minutes = Math.max(1, Math.ceil(ms / 60000));
  const hours = Math.floor(minutes / 60);
  const [big, small] = hours >= 24 ? [`${Math.floor(hours / 24)}d`, hours % 24 && `${hours % 24}h`] : [hours && `${hours}h`, minutes % 60 && `${minutes % 60}m`];
  return [big, small].filter(Boolean).join(" ");
}
var STOP_CHOICES = [99, 97, 95, 90, 80, 0].map((value) => ({
  value,
  title: `${value === 0 ? "Never, only when I ask" : `At ${value}% of a limit`}${value === DEFAULT_SETTINGS.stopAt ? " (default)" : ""}`
}));
var RULE_CHOICES = [
  { value: "soon", title: `Stop if it resets within ${SOON_HOURS} hours (default)`, short: `stops within ${SOON_HOURS}h` },
  { value: "always", title: "Always stop, and wait", short: "always stops" },
  { value: "never", title: "Never stop, only warn me", short: "only warns" }
];
var nameOfLimit = ({ provider, label }) => `${provider}'s ${labelOf(label)}`;
var settingsFor = (stopAt) => stopAt === 0 ? { isOn: false } : { isOn: true, stopAt };
var choiceOf = ({ isOn, stopAt }) => isOn ? stopAt : 0;

// src/news.ts
function createTeller() {
  const told = new Map;
  let wasWaiting = false;
  function read(status, nowMs, shown) {
    const news = [];
    for (const warning of status.warnings) {
      const { name } = warning;
      if (told.has(name) && told.get(name) === warning.resetsAtMs)
        continue;
      told.set(name, warning.resetsAtMs);
      news.push({ title: "Pit stop ahead", message: warningOf(warning, status.settings, nowMs), isForAway: false });
    }
    if (wasWaiting && status.stops.length === 0)
      news.push({ title: "Pit stop over", message: "The agents go on", isForAway: true });
    const isWaiting = status.stops.some(({ sessions }) => sessions.some((id) => !shown || shown.includes(id)));
    wasWaiting = isWaiting || wasWaiting && status.stops.length > 0;
    return news;
  }
  return { read };
}

// src/gui/init.ts
var TICK_S = 5;
var GROUP = "Pit stop";
var plugin = require("@opencode/plugin");
var ui = require("@opencode/ui");
module.exports = plugin.defineWindow((ctx) => {
  const server = ctx.GetService("Server");
  const toast = ctx.GetService("Toast");
  const notifications = ctx.GetService("Notifications");
  const changed = ctx.CreateSignal();
  const teller = createTeller();
  let status = null;
  let shown;
  function show(next) {
    status = next;
    const now = Date.now();
    for (const { title, message, isForAway } of teller.read(next, now)) {
      toast.Show({ title, description: message });
      if (isForAway)
        notifications.Notify({ id: `${title} ${message}`, title, body: message, ...shown ? { sessionId: shown } : {} });
    }
    changed.Fire();
  }
  async function ask(method, input = {}) {
    const { ok, json } = await server.RpcAsync(RPC_ID, method, input);
    const output = json?.output;
    if (ok && output)
      show(output);
    else if (method !== "status")
      toast.Show({ title: "Pit stop isn't running", description: "Add opencode-pitstop to opencode.jsonc" });
  }
  const change = (settings) => void ask("change", settings);
  function lineAbove(text, isStop) {
    return ui.row({ w: "full", gap: 10, px: 12, py: 8, mb: 6, align: "center", radius: 8, border: "border-weak", fill: isStop ? "status-warning-bg" : "surface-1" }, [
      ui.icon("clock", { size: 14, color: isStop ? "status-warning" : "text-weak" }),
      ui.text(text, { size: 12, color: isStop ? "text-strong" : "text-weak", grow: 1, shrink: true, minW: 0, wrap: true }),
      ...isStop ? [ui.button({ text: "Go on now", size: "small", variant: "outline", onPress: () => void ask("goOn") })] : []
    ]);
  }
  ctx.AddSlot({
    id: "line",
    at: "composer.before",
    render: (view, { sessionId }) => {
      shown = sessionId;
      const line = status && lineOf(status, Date.now(), sessionId ? [sessionId] : []);
      return view.Memo("line", `${sessionId}:${changed.Version()}`, () => line ? lineAbove(line.text, line.isStop) : ui.col({}));
    }
  });
  ctx.AddCommand({
    id: "toggle",
    title: "Pit stop: stop the agents, or let them go on",
    group: GROUP,
    run: () => void ask(status?.stops.length ? "goOn" : "stop")
  });
  const choice = (id, title, description, value, options, choose) => ui.settingsRow({ id, title, description }, ui.select({
    label: title,
    value: String(value),
    options: options.map((option) => ({ value: String(option.value), label: option.title })),
    onChange: (event) => {
      const chosen = options.find((option) => String(option.value) === event.value);
      if (chosen)
        choose(chosen.value);
    }
  }));
  ctx.AddSettingsPage({
    id: "pitstop",
    title: GROUP,
    description: "Stops the agents just before your plan's limit runs out, and lets them go on when it resets",
    icon: "clock",
    render: (view) => view.Memo("settings", String(changed.Version()), () => {
      if (!status)
        return ui.text("Pit stop isn't running: add opencode-pitstop to opencode.jsonc", { size: 13, color: "text-weak" });
      const { settings, limits } = status;
      return ui.col({ w: "full" }, [
        choice("stop-at", "When your work stops", "It finishes the current step first. You can also stop it yourself from the command palette.", choiceOf(settings), STOP_CHOICES, (value) => change(settingsFor(value))),
        ...(settings.isOn ? limits : []).map((limit) => choice(limit.name, nameOfLimit(limit), `${Math.round(limit.percent)}% used`, limit.rule, RULE_CHOICES, (rule) => change({ rules: { [limit.name]: rule } })))
      ]);
    })
  });
  server.OnEvent(CHANGED_EVENT).Connect(({ data }) => show(data));
  server.Connected.Connect((isUp) => {
    if (isUp)
      ask("status");
  });
  let timer;
  function tick() {
    timer = task.delay(TICK_S, tick);
    if (!status)
      ask("status");
    else if (status.stops.length)
      changed.Fire();
  }
  ctx.Disposing.Connect(() => task.cancel(timer));
  tick();
});
