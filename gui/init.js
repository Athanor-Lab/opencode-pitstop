// Built from src/gui by `bun run build:gui`. Don't edit.
// src/types.ts
var RPC_ID = "opencode-pitstop";
var CHANGED_EVENT = `rpc.${RPC_ID}.changed`;
var DEFAULT_LIMIT = { action: "wait", stopAt: 97, maxWaitHours: 24 };
var DEFAULT_SETTINGS = { isOn: true, warnBefore: 7, limits: {} };
var CLAUDE_ID = "claude-agent";

// src/words.ts
function lineOf(status, nowMs, shown = []) {
  const stop = stopOn(status, shown) ?? status.stops[0];
  if (stop)
    return { isStop: true, text: [reasonOf(stop), endOf(stop, nowMs), waitingOf(stop)].filter(Boolean).join(" · ") };
  if (status.isBlind)
    return { isStop: false, text: "Pit stop can't read your limits: add opencode-gauges" };
  const unread = unreadIn(status).find(({ sessions }) => sessions.some((id) => shown.includes(id)));
  return unread ? { isStop: false, text: unreadText(unread) } : null;
}
var unreadIn = ({ unread }) => unread ?? [];
function unreadText({ key, provider, error }) {
  const start = `Pit stop can't read ${provider}'s limits: ${whyOf(error, key === CLAUDE_ID)}. Your work won't stop before a limit`;
  if (key !== CLAUDE_ID)
    return start;
  if (error === "expired")
    return `${start}. To sign in again: claude auth login`;
  return error === "no_credentials" ? `${start}. To sign in: claude auth login` : start;
}
function whyOf(error, isClaude) {
  switch (error) {
    case "expired":
      return isClaude ? "the login has expired" : "it refused the login";
    case "no_credentials":
      return isClaude ? "nobody is signed in to Claude Code" : "nobody is signed in";
    case "format":
      return "it sent an unknown answer";
    case "network":
      return "there is no answer";
    case "rate_limited":
      return "it was asked too often";
    default:
      return /^http_\d+$/.test(error) ? `it answered HTTP ${error.slice("http_".length)}` : "something went wrong";
  }
}
var stopOn = ({ stops }, shown) => stops.find(({ sessions }) => sessions.some((id) => shown.includes(id)));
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
function warningOf({ provider, label, percent, resetsAtMs, next, settings }, nowMs) {
  const start = `${nameOfLimit({ provider, label })} is at ${percentOf(percent)}.`;
  if (next === "wait")
    return `${start} At ${settings.stopAt}% your work stops, and goes on by itself at ${clockOf(resetsAtMs, nowMs)}.`;
  if (next === "end")
    return `${start} At ${settings.stopAt}% your requests end, until it resets at ${clockOf(resetsAtMs, nowMs)}.`;
  if (settings.action === "warn")
    return `${start} You chose only to be warned about it.`;
  if (resetsAtMs === null)
    return `${start} Nobody knows when it resets, so your work won't stop for it.`;
  return `${start} It resets in ${spanOf(resetsAtMs - nowMs)}, longer than you want to wait, so your work won't stop for it. /pitstop-settings can change that.`;
}
function stopNewsOf({ limit, untilMs }, nowMs) {
  if (!limit || untilMs === null)
    return null;
  return `${nameOfLimit(limit)} is at ${percentOf(limit.percent)}. Your work goes on by itself at ${clockOf(untilMs, nowMs)}.`;
}
function endingOf({ provider, label, percent, resetsAtMs }, nowMs) {
  const start = `${nameOfLimit({ provider, label })} is at ${percentOf(percent)}, and you chose to end requests there.`;
  return `${start} It resets at ${clockOf(resetsAtMs, nowMs)}. /pitstop-settings can change that.`;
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
  const minutes = Math.max(1, Math.floor(ms / 60000));
  const hours = Math.floor(minutes / 60);
  const [big, small] = hours >= 24 ? [`${Math.floor(hours / 24)}d`, hours % 24 && `${hours % 24}h`] : [hours && `${hours}h`, minutes % 60 && `${minutes % 60}m`];
  return [big, small].filter(Boolean).join(" ");
}
var nameOfLimit = ({ provider, label }) => `${provider}'s ${labelOf(label)}`;
function titleOf({ label }) {
  const text = labelOf(label);
  return text[0].toUpperCase() + text.slice(1);
}
var choices = (standard, titles) => titles.map(([value, title]) => ({ value, title: value === standard ? `${title} (default)` : title }));
var ACTION_CHOICES = choices(DEFAULT_LIMIT.action, [
  ["wait", "Wait for the reset, then go on by itself"],
  ["end", "End the request"],
  ["warn", "Don't stop, only warn me"]
]);
var STOP_CHOICES = choices(DEFAULT_LIMIT.stopAt, [99, 97, 95, 90, 80, 70, 50].map((value) => [value, `At ${value}%`]));
var WAIT_CHOICES = choices(DEFAULT_LIMIT.maxWaitHours, [
  [5, "Up to 5 hours"],
  [24, "Up to 24 hours"],
  [72, "Up to 3 days"],
  [null, "As long as it takes"]
]);
var WARN_CHOICES = choices(DEFAULT_SETTINGS.warnBefore, [
  [15, "15 points before"],
  [7, "7 points before"],
  [3, "3 points before"],
  [0, "No early warning"]
]);
var titleIn = (list, value) => list.find((choice) => choice.value === value)?.title.replace(" (default)", "") ?? String(value);
var canBeFar = ({ kind }) => !/^\d-hour/.test(kind);
var usedOf = ({ used }) => used.length ? `${used.map(({ provider, percent }) => `${provider} ${percentOf(percent)}`).join(", ")} used` : "None of your plans has it now";

// src/news.ts
var BRIEF_MS = 15 * 60000;
function createTeller() {
  const told = new Map;
  let toldUnread = [];
  let wasWaiting = false;
  let toldStop = "";
  let wasLong = false;
  let toldEndingMs = null;
  function read(status, nowMs, shown) {
    const news = [];
    for (const warning of status.warnings) {
      const { name } = warning;
      if (told.has(name) && told.get(name) === warning.resetsAtMs)
        continue;
      told.set(name, warning.resetsAtMs);
      news.push({ title: "Pit stop ahead", message: warningOf(warning, nowMs), isForAway: false });
    }
    const { ended, stops } = status;
    const isShown = (sessionID) => !shown || shown.includes(sessionID);
    const unread = unreadIn(status);
    for (const item of unread.filter(({ key }) => !toldUnread.includes(key)))
      news.push({ title: "Limits can't be read", message: unreadText(item), isForAway: item.sessions.some(isShown) });
    toldUnread = unread.map(({ key }) => key);
    const endedMs = ended?.atMs ?? 0;
    if (ended && toldEndingMs !== null && endedMs > toldEndingMs && isShown(ended.sessionID))
      news.push({ title: "Request ended", message: endingOf(ended, nowMs), isForAway: true });
    toldEndingMs = endedMs;
    const stop = shown ? stopOn(status, shown) : stops.find(({ sessions }) => sessions.length > 0);
    const message = stop && stopNewsOf(stop, nowMs);
    const isLong = stop !== undefined && (stop.untilMs === null || stop.untilMs - stop.sinceMs > BRIEF_MS);
    const name = stop ? `${stop.key} ${stop.untilMs}` : "";
    if (message && name !== toldStop)
      news.push({ title: "Pit stop", message, isForAway: isLong });
    if (stop)
      [toldStop, wasLong] = [name, isLong];
    if (wasWaiting && stops.length === 0)
      news.push({ title: "Pit stop over", message: "The agents go on", isForAway: wasLong });
    wasWaiting = stop !== undefined;
    return news;
  }
  return { read };
}

// src/settings.ts
function parentOf(kind) {
  const end = kind.indexOf("/");
  return end > 0 ? kind.slice(0, end) : null;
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
  const change = (asked) => void ask("change", asked);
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
  function select(label, value, options, choose) {
    const known = options.some((option) => option.value === value) ? options : [...options, { value, title: titleIn(options, value) }];
    return ui.select({
      label,
      value: String(value),
      options: known.map((option) => ({ value: String(option.value), label: option.title })),
      onChange: (event) => {
        const chosen = known.find((option) => String(option.value) === event.value);
        if (chosen)
          choose(chosen.value);
      }
    });
  }
  function limitRow(limit) {
    const { kind, follows, settings } = limit;
    const { action, stopAt, maxWaitHours } = settings;
    const title = titleOf(limit);
    const set = (own) => change({ limits: { [kind]: own } });
    const parent = parentOf(kind);
    const actions = [
      ...parent ? [{ value: "follow", title: `The same as the ${parent} limit` }] : [],
      ...ACTION_CHOICES
    ];
    return ui.settingsRow({ id: kind, title, description: usedOf(limit) }, ui.col({ gap: 6, align: "end" }, [
      select(`${title}: what happens`, follows ? "follow" : action, actions, (value) => set(value === "follow" ? null : { action: value })),
      ...follows ? [] : [
        ui.row({ gap: 6 }, [
          select(`${title}: where`, stopAt, STOP_CHOICES, (value) => set({ stopAt: value })),
          ...action === "wait" && canBeFar(limit) ? [select(`${title}: how long to wait`, maxWaitHours, WAIT_CHOICES, (value) => set({ maxWaitHours: value }))] : []
        ])
      ]
    ]));
  }
  const ON_CHOICES = [
    { value: true, title: "On" },
    { value: false, title: "Off" }
  ];
  ctx.AddSettingsPage({
    id: "pitstop",
    title: GROUP,
    description: "What happens when a limit of your plan is almost used up. Nothing is asked when it comes to that.",
    icon: "clock",
    render: (view) => view.Memo("settings", String(changed.Version()), () => {
      if (!status)
        return ui.text("Pit stop isn't running: add opencode-pitstop to opencode.jsonc", { size: 13, color: "text-weak" });
      const { settings, limits } = status;
      return ui.col({ w: "full" }, [
        ui.settingsRow({ id: "on", title: "Pit stop", description: "When it's off, your work stops only if you do it yourself, from the command palette" }, select("Pit stop", settings.isOn, ON_CHOICES, (isOn) => change({ isOn }))),
        ...settings.isOn ? [
          ...limits.map(limitRow),
          ui.settingsRow({ id: "warn", title: "Warn me", description: "Before a limit gets there" }, select("Warn me", settings.warnBefore, WARN_CHOICES, (warnBefore) => change({ warnBefore })))
        ] : []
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
