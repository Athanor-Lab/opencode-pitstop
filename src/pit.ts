import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { isOver, limitsFor, type Limit, type Limits } from "./limits.js";
import {
  BY_HAND,
  DEFAULT_SETTINGS,
  RULES,
  WARN_BEFORE,
  type KnownLimit,
  type Rule,
  type Settings,
  type Status,
  type Stop,
  type Warning,
} from "./types.js";

const STATE_FILE = join(process.env["XDG_STATE_HOME"] || join(homedir(), ".local", "state"), "opencode-pitstop", "state.json");

/** How old the known limits can be before a request. Far from the end there is no hurry. */
const FAR_AGE_MS = 5 * 60_000;
const NEAR_AGE_MS = 60_000;
/** The end is near from this many points before the stop. */
const NEAR = 22;
/** A request never waits longer than this only to know the limits. */
const ASK_TIMEOUT_MS = 5_000;
/** Services take a moment to reset a limit. */
const GRACE_MS = 30_000;
/** Failed questions in a row before saying that opencode-gauges is missing. */
const PATIENCE = 3;
/** OpenCode reloads a plugin by closing it first. */
const CLOSING_MS = 10_000;

/**
 * Asks opencode-gauges for a provider's limits, not older than `maxAgeMs`. Null only asks what
 * it already knows. Null is also the answer of a provider that has none.
 */
export type Ask = (key: string, maxAgeMs: number | null) => Promise<Limits | null>;

export interface Request {
  sessionID: string;
  /** What signs in to the provider. */
  key: string;
  /** The model's name and ID, to know which limits it uses up. */
  model: string;
  ask: Ask;
  /** Says in the session that it waits. The returned function takes it back. */
  announce?: (stop: Stop) => () => void;
}

interface Waiter {
  /** True lets the request go on, false drops it. */
  leave: (goesOn: boolean) => void;
  /** Says again why it waits, because that changed. */
  renew: () => void;
}

interface Entry {
  stop: Omit<Stop, "sessions" | "asked">;
  /** Absent in a stop asked for by hand. */
  source?: { key: string; limitID: string; ask: Ask; /** Every limit that was used up, this one included. */ names: string[] };
  /** By session. */
  waiting: Map<string, Waiter>;
  isChecking: boolean;
}

export interface Question {
  sessionID: string;
  /** It shows what the user can do, and not only that there is nothing to do. */
  hasOptions: boolean;
}

interface Saved {
  settings: Settings;
  byHandSinceMs: number | null;
  /** Limits that the user chose to go past, until their reset. */
  passes: Record<string, number>;
}

/** What every copy of the plugin has in common. Only data, so that a copy with newer code can go on with it. */
export interface Shared {
  /** How many folders have the plugin open. */
  open: number;
  stops: Map<string, Entry>;
  warnings: Map<string, Omit<Warning, "rule">>;
  /** The limits of each provider, by what signs in to it. */
  seen: Map<string, Array<Omit<KnownLimit, "rule">>>;
  listeners: Array<(status: Status) => void>;
  saved: Saved;
  failures: number;
  told: string;
  loading: Promise<void> | null;
  saving: Promise<void>;
  /** The questions on screen, by their ID. */
  questions: Map<string, Question>;
}

export const createShared = (): Shared => ({
  open: 0,
  stops: new Map(),
  warnings: new Map(),
  seen: new Map(),
  listeners: [],
  saved: { settings: DEFAULT_SETTINGS, byHandSinceMs: null, passes: {} },
  failures: 0,
  told: "",
  loading: null,
  saving: Promise.resolve(),
  questions: new Map(),
});

/** OpenCode loads the plugin again for each folder, so the only common place is the process. Count up when `Shared` changes. */
const SHARED_KEY = Symbol.for("opencode-pitstop/5");
const processWide = globalThis as { [SHARED_KEY]?: Shared };

interface Options {
  /** Where the settings and a stop by hand survive a restart, or null to keep them in memory only. */
  file?: string | null;
  shared?: Shared;
  now?: () => number;
  closingMs?: number;
}

/** Holds the requests of every session while a limit is almost used up, or while the user says so. */
export function createPit({
  file = STATE_FILE,
  shared = (processWide[SHARED_KEY] ??= createShared()),
  now = Date.now,
  closingMs = CLOSING_MS,
}: Options = {}) {
  const { stops, warnings, seen, listeners, questions } = shared;
  const loading = (shared.loading ??= load());

  /** Keeps the pit open until the returned function is called. When everyone has closed it, nobody is left waiting. */
  function open(): () => void {
    shared.open++;
    return () => {
      shared.open--;
      setTimeout(() => {
        if (shared.open === 0) for (const name of [...stops.keys()]) release(name);
      }, closingMs);
    };
  }

  /** Returns when a request can leave. It never throws: with a doubt, the request goes. */
  async function gate(request: Request): Promise<void> {
    await loading;
    while (shared.open > 0) {
      const entry = stops.get(BY_HAND) ?? (await findStop(request));
      if (!entry || !(await waitAt(entry, request))) return;
    }
  }

  function waitAt(entry: Entry, { sessionID, announce }: Request): Promise<boolean> {
    return new Promise((resolve) => {
      // A session has one request at a time, so an older one was interrupted.
      entry.waiting.get(sessionID)?.leave(false);
      let takeBack: (() => void) | undefined;
      const waiter: Waiter = {
        leave(goesOn) {
          if (entry.waiting.get(sessionID) === waiter) entry.waiting.delete(sessionID);
          takeBack?.();
          resolve(goesOn);
        },
        renew() {
          takeBack?.();
          takeBack = announce?.(viewOf(entry));
        },
      };
      entry.waiting.set(sessionID, waiter);
      waiter.renew();
      tell();
    });
  }

  function viewOf({ stop, waiting }: Entry): Stop {
    const sessions = [...waiting.keys()];
    const asked = new Set([...questions.values()].map((question) => question.sessionID));
    return { ...stop, sessions, asked: sessions.filter((id) => asked.has(id)) };
  }

  /** Remembers a question, also for a copy of the plugin that didn't ask it. */
  function addQuestion(id: string, question: Question): void {
    questions.set(id, question);
    tell();
  }

  /** A question that was answered or closed, once. */
  function takeQuestion(id: string): Question | undefined {
    const question = questions.get(id);
    questions.delete(id);
    tell();
    return question;
  }

  /** The questions a session still has, which then belong to the caller. */
  function takeQuestionsOf(sessionID: string): string[] {
    const ids = [...questions].filter(([, question]) => question.sessionID === sessionID).map(([id]) => id);
    ids.forEach(takeQuestion);
    return ids;
  }

  /** Why a session waits, if it does. */
  function stopOf(sessionID: string): Stop | undefined {
    const entry = [...stops.values()].find(({ waiting }) => waiting.has(sessionID));
    return entry && viewOf(entry);
  }

  /** The stop where a request has to wait. Limits that reset later come first. */
  async function findStop({ key, model, ask }: Request): Promise<Entry | undefined> {
    const { settings } = shared.saved;
    if (!settings.isOn) return undefined;
    let known = await askSafely(ask, key, null);
    const highest = Math.max(0, ...(known ? limitsFor(known.limits, model) : []).map((limit) => limit.percent));
    if (!known || highest >= settings.stopAt - NEAR) known = await askSafely(ask, key, NEAR_AGE_MS);
    else void askSafely(ask, key, FAR_AGE_MS);
    if (!known) return undefined;

    const limits = limitsFor(known.limits, model);
    for (const limit of limits) warn(key, known.provider, limit);
    const over = limits
      .filter((limit) => mustWait(nameOf(key, limit), limit) && !hasPass(nameOf(key, limit)))
      .sort((left, right) => right.resetsAtMs! - left.resetsAtMs!);
    const [last] = over;
    if (!last) return void tell();
    const name = nameOf(key, last);
    let entry = stops.get(name);
    if (!entry) {
      const { label, percent, resetsAtMs } = last;
      const limit = { provider: known.provider, label, percent };
      entry = {
        stop: { key: name, limit, sinceMs: now(), untilMs: resetsAtMs },
        source: { key, limitID: last.id, ask, names: over.map((limit) => nameOf(key, limit)) },
        waiting: new Map(),
        isChecking: false,
      };
      stops.set(name, entry);
    }
    return entry;
  }

  async function askSafely(ask: Ask, key: string, maxAgeMs: number | null): Promise<Limits | null> {
    let timer: Timer | undefined;
    const late = new Promise<null>((resolve) => {
      timer = setTimeout(() => resolve(null), ASK_TIMEOUT_MS);
    });
    try {
      const answer = await Promise.race([ask(key, maxAgeMs), late]);
      shared.failures = 0;
      if (answer) {
        const { provider, limits } = answer;
        const known = limits.map((limit) => {
          const { label, percent, resetsAtMs } = limit;
          return { name: nameOf(key, limit), provider, label, percent, resetsAtMs };
        });
        seen.set(key, known);
      }
      return answer;
    } catch {
      shared.failures++;
      return null;
    } finally {
      clearTimeout(timer);
    }
  }

  function warn(key: string, provider: string, limit: Limit): void {
    const name = nameOf(key, limit);
    const { label, percent, resetsAtMs } = limit;
    const isOld = resetsAtMs !== null && resetsAtMs <= now();
    if (percent < shared.saved.settings.stopAt - WARN_BEFORE || isOld || hasPass(name)) return void warnings.delete(name);
    warnings.set(name, { name, provider, label, percent, resetsAtMs, isStopping: mustWait(name, { ...limit, percent: 100 }) });
  }

  const nameOf = (key: string, limit: Limit) => `${key}/${limit.id}`;
  const ruleOf = (name: string): Rule => shared.saved.settings.rules[name] ?? "soon";
  const mustWait = (name: string, limit: Pick<Limit, "percent" | "resetsAtMs">) =>
    isOver(limit, ruleOf(name), shared.saved.settings.stopAt, now());

  /** Learns a provider's limits from what opencode-gauges already knows, to choose their rules. */
  async function look(key: string, ask: Ask): Promise<void> {
    await askSafely(ask, key, null);
  }
  const hasPass = (name: string) => (shared.saved.passes[name] ?? 0) > now();

  /** Lets everyone go whose limit has reset. Call it now and then: a computer that slept would miss a timer. */
  async function tick(): Promise<void> {
    await loading;
    for (const [name, { resetsAtMs }] of warnings) {
      if (resetsAtMs !== null && resetsAtMs <= now()) warnings.delete(name);
    }
    await Promise.all([...stops].map(([name, entry]) => checkReset(name, entry)));
    tell();
  }

  async function checkReset(name: string, entry: Entry): Promise<void> {
    const { stop, source } = entry;
    if (!source || !stop.limit || stop.untilMs === null || entry.isChecking) return;
    // Nobody waits here any more, and the next request makes its own stop.
    if (entry.waiting.size === 0) return release(name);
    if (now() < stop.untilMs + GRACE_MS) return;
    entry.isChecking = true;
    const known = await askSafely(source.ask, source.key, 0);
    entry.isChecking = false;
    if (stops.get(name) !== entry) return;
    const limit = known?.limits.find(({ id }) => id === source.limitID);
    // Used up again already, from another computer for example.
    if (limit && mustWait(name, limit)) {
      stop.untilMs = limit.resetsAtMs;
      stop.limit.percent = limit.percent;
      for (const waiter of entry.waiting.values()) waiter.renew();
    } else release(name);
  }

  function release(name: string): void {
    const entry = stops.get(name);
    stops.delete(name);
    for (const waiter of [...(entry?.waiting.values() ?? [])]) waiter.leave(true);
  }

  /** Stops everything at the next request, until the user says to go on. */
  async function stop(): Promise<void> {
    await loading;
    if (stops.has(BY_HAND)) return;
    addStopByHand(now());
    tell();
    await save({ ...shared.saved, byHandSinceMs: now() });
  }

  function addStopByHand(sinceMs: number): void {
    stops.set(BY_HAND, {
      stop: { key: BY_HAND, limit: null, sinceMs, untilMs: null },
      waiting: new Map(),
      isChecking: false,
    });
  }

  /** Lets everyone go, also past the limits they were waiting for. */
  async function goOn(): Promise<void> {
    await loading;
    const passes = Object.fromEntries(Object.entries(shared.saved.passes).filter(([, untilMs]) => untilMs > now()));
    for (const { stop, source } of stops.values()) for (const name of source?.names ?? []) passes[name] = stop.untilMs!;
    // Before letting them go, because they look for a stop again.
    const saving = save({ ...shared.saved, byHandSinceMs: null, passes });
    for (const name of [...stops.keys()]) release(name);
    for (const name of Object.keys(passes)) warnings.delete(name);
    tell();
    await saving;
  }

  /** The given rules are added to the others. */
  async function change({ rules, ...changes }: Partial<Settings>): Promise<void> {
    await loading;
    const known = shared.saved.settings;
    const settings = readSettings({ ...known, ...changes, rules: { ...known.rules, ...rules } });
    const saving = save({ ...shared.saved, settings });
    for (const [name, { stop }] of stops) {
      if (!stop.limit || stop.untilMs === null) continue;
      // One that is just resetting is up to `tick`.
      const limit = { percent: stop.limit.percent, resetsAtMs: Math.max(stop.untilMs, now() + 1) };
      if (!settings.isOn || !mustWait(name, limit)) release(name);
    }
    for (const [name, warning] of warnings) {
      if (!settings.isOn || warning.percent < settings.stopAt - WARN_BEFORE) warnings.delete(name);
      else warning.isStopping = mustWait(name, { ...warning, percent: 100 });
    }
    tell();
    await saving;
  }

  /** A session was interrupted or deleted, so its request is gone. */
  function forget(sessionID: string): void {
    for (const { waiting } of stops.values()) waiting.get(sessionID)?.leave(false);
    tell();
  }

  function status(): Status {
    return {
      settings: shared.saved.settings,
      stops: [...stops.values()].map(viewOf),
      warnings: [...warnings.values()].filter(({ name }) => !stops.has(name)).map((warning) => ({ ...warning, rule: ruleOf(warning.name) })),
      limits: [...seen.values()].flat().map((limit) => ({ ...limit, rule: ruleOf(limit.name) })),
      isBlind: shared.saved.settings.isOn && shared.failures >= PATIENCE,
    };
  }

  /** Tells the last listener: each one reaches every window. */
  function tell(): void {
    const current = status();
    const text = JSON.stringify(current);
    if (text === shared.told) return;
    shared.told = text;
    listeners.at(-1)?.(current);
  }

  function listen(listener: (status: Status) => void): () => void {
    listeners.push(listener);
    return () => void listeners.splice(listeners.indexOf(listener), 1);
  }

  async function load(): Promise<void> {
    if (!file) return;
    try {
      const { settings, byHandSinceMs, passes } = JSON.parse(await readFile(file, "utf-8")) as Partial<Saved>;
      shared.saved = {
        settings: readSettings(settings),
        byHandSinceMs: typeof byHandSinceMs === "number" ? byHandSinceMs : null,
        passes: typeof passes === "object" && passes ? passes : {},
      };
      if (shared.saved.byHandSinceMs !== null) addStopByHand(shared.saved.byHandSinceMs);
    } catch {
      // Nothing saved yet.
    }
  }

  /** What was chosen holds at once. Throws when it can't be saved, because a restart would lose it. */
  async function save(changed: Saved): Promise<void> {
    shared.saved = changed;
    if (!file) return;
    // One after the other, and each writes the latest: two at once would share the partial file.
    const saving = shared.saving.catch(() => {}).then(() => write(file));
    shared.saving = saving;
    await saving;
  }

  async function write(path: string): Promise<void> {
    const partial = `${path}.${process.pid}.partial`;
    await mkdir(dirname(path), { recursive: true });
    await writeFile(partial, JSON.stringify(shared.saved));
    await rename(partial, path);
  }

  return { open, gate, look, stop, goOn, change, forget, tick, status, listen, addQuestion, takeQuestion, takeQuestionsOf, stopOf, ready: loading };
}

export type Pit = ReturnType<typeof createPit>;

/** Fills in what is missing or makes no sense. */
export function readSettings(value: Partial<Settings> | undefined): Settings {
  const within = (number: unknown, least: number, most: number, fallback: number) =>
    typeof number === "number" && number >= least && number <= most ? number : fallback;
  return {
    isOn: value?.isOn !== false,
    stopAt: within(value?.stopAt, 1, 100, DEFAULT_SETTINGS.stopAt),
    // "soon" is what a limit does without a rule.
    rules: Object.fromEntries(Object.entries(value?.rules ?? {}).filter(([, rule]) => rule !== "soon" && RULES.includes(rule))),
  };
}
