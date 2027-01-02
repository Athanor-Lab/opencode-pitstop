import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { actionAt, limitsFor, type Limit, type Limits } from "./limits.js";
import { changed, kindOf, MAIN_LIMITS, parentOf, readSettings, settingsOf, type Change } from "./settings.js";
import {
  BY_HAND,
  DEFAULT_SETTINGS,
  type Ending,
  type KnownLimit,
  type LimitSettings,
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
/** A limit that refuses requests is at least this full, when its reset is the one that the provider says. */
const ALMOST_FULL = 95;
/** What a provider says about a reset and what opencode-gauges knows can differ by this much. */
const SAME_RESET_MS = 10 * 60_000;
const FIVE_HOURS_MS = 5 * 3_600_000;
/** A wait that OpenCode would do too. It isn't about a limit of the plan, so no setting is about it. */
const BRIEF_MS = 15 * 60_000;
const BRIEF = "brief";
/** How often to look whether a limit is back before its reset. */
const LOOK_MS = 5 * 60_000;
/** It is, when it's this many points lower: the same number can differ a little from one place to another. */
const BACK = 10;
/** In place of the ID of a limit that only the provider knows. */
const REFUSED = "refused";
/** How long a request that has to end is held, if OpenCode doesn't end it. */
const ENDING_MS = 10_000;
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
  /** The provider's name, where nobody tells its limits. */
  provider?: string;
  /** Interrupts the session. */
  end?: () => Promise<unknown>;
}

/** True lets the request look for a stop again, false drops it. */
type Leave = (goesOn: boolean) => void;

interface Entry {
  stop: Omit<Stop, "sessions">;
  /** Absent in a stop asked for by hand. */
  source?: { key: string; limitID: string; kind: string; ask: Ask; /** Every limit that was used up, this one included. */ names: string[] };
  /** By session. */
  waiting: Map<string, Leave>;
  isChecking: boolean;
  lookedMs: number;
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
  warnings: Map<string, Omit<Warning, "next" | "settings">>;
  /** The limits of each provider, by what signs in to it. */
  seen: Map<string, Array<{ provider: string; label: string; percent: number }>>;
  listeners: Array<(status: Status) => void>;
  saved: Saved;
  failures: number;
  told: string;
  loading: Promise<void> | null;
  saving: Promise<void>;
  ended: Ending | null;
  /** The sessions being interrupted, with what lets go of their request. */
  ending: Map<string, () => void>;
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
  ended: null,
  ending: new Map(),
});

/** OpenCode loads the plugin again for each folder, so the only common place is the process. Count up when `Shared` changes. */
const SHARED_KEY = Symbol.for("opencode-pitstop/7");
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
  const { stops, warnings, seen, listeners, ending } = shared;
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
      const found = stops.get(BY_HAND) ?? (await findStop(request));
      if (found === "end") return end(request);
      if (!found || !(await waitAt(found, request))) return;
    }
  }

  /**
   * The provider refused a request, because a limit was used up before anyone could stop: from
   * another computer, or where nobody tells how much is left. Returns what to do with it when it's
   * known, which can take hours, and null to leave it to OpenCode. `resetsAtMs` is what the provider says, or null.
   */
  async function refused(request: Request, resetsAtMs: number | null): Promise<"retry" | "end" | null> {
    await loading;
    const { key, model, ask, provider = "The provider" } = request;
    if (!shared.saved.settings.isOn || shared.open === 0) return null;
    const known = await askSafely(ask, key, 0);
    const full = (known ? limitsFor(known.limits, model) : [])
      .filter((limit) => limit.percent >= (resetsAtMs === null ? 100 : ALMOST_FULL) && limit.resetsAtMs !== null && limit.resetsAtMs > now())
      .sort((left, right) => right.resetsAtMs! - left.resetsAtMs!);
    const isSame = (limit: Limit) => resetsAtMs === null || Math.abs(limit.resetsAtMs! - resetsAtMs) < SAME_RESET_MS;
    const limit = full.find(isSame) ?? (resetsAtMs === null ? undefined : { id: REFUSED, label: "Usage limit", resetsAtMs });
    if (!limit) return null;

    // A limit that only the provider knows does as the 5-hour or the weekly one, whichever is as long.
    const isNamed = limit.id !== REFUSED;
    const leftMs = limit.resetsAtMs! - now();
    const kind = isNamed ? kindOf(limit.label) : leftMs <= BRIEF_MS ? BRIEF : MAIN_LIMITS[leftMs <= FIVE_HOURS_MS ? 0 : 1]!.kind;
    const action = actionOf(kind, { percent: 100, resetsAtMs: limit.resetsAtMs });
    if (action !== "wait") return action;
    const name = `${key}/${limit.id}`;
    // Going past it didn't work.
    delete shared.saved.passes[name];
    warnings.delete(name);
    const entry: Entry = stops.get(name) ?? {
      stop: { key: name, limit: { provider: known?.provider ?? provider, label: limit.label, percent: 100 }, sinceMs: now(), untilMs: limit.resetsAtMs },
      source: { key, limitID: limit.id, kind, ask, names: [name] },
      waiting: new Map(),
      isChecking: false,
      lookedMs: now(),
    };
    Object.assign(entry.stop, { untilMs: limit.resetsAtMs, limit: { ...entry.stop.limit!, percent: 100 } });
    stops.set(name, entry);
    if (!(await waitAt(entry, request))) return null;
    // A new try doesn't pass from `gate`, so a stop asked for in the meantime is up to this one.
    for (let byHand = stops.get(BY_HAND); byHand; byHand = stops.get(BY_HAND)) if (!(await waitAt(byHand, request))) return null;
    return "retry";
  }

  function waitAt(entry: Entry, { sessionID }: Request): Promise<boolean> {
    return new Promise((resolve) => {
      // A session has one request at a time, so an older one was interrupted.
      entry.waiting.get(sessionID)?.(false);
      const leave: Leave = (goesOn) => {
        if (entry.waiting.get(sessionID) === leave) entry.waiting.delete(sessionID);
        resolve(goesOn);
      };
      entry.waiting.set(sessionID, leave);
      tell();
    });
  }

  /** Holds the request while OpenCode interrupts its session, so that it never leaves. */
  async function end({ sessionID, end }: Request): Promise<void> {
    tell();
    let timer: Timer | undefined;
    await new Promise<void>((resolve) => {
      ending.set(sessionID, resolve);
      timer = setTimeout(resolve, ENDING_MS);
      if (end) end().catch(() => resolve());
      else resolve();
    });
    clearTimeout(timer);
    ending.delete(sessionID);
  }

  const viewOf = ({ stop, waiting }: Entry): Stop => ({ ...stop, sessions: [...waiting.keys()] });

  /** The stop where a request has to wait, or "end". Limits that reset later come first. */
  async function findStop({ sessionID, key, model, ask }: Request): Promise<Entry | "end" | undefined> {
    const { settings } = shared.saved;
    if (!settings.isOn) return undefined;
    let known = await askSafely(ask, key, null);
    const isNear = ({ label, percent }: Limit) => percent >= settingsOf(settings, kindOf(label)).stopAt - NEAR;
    if (!known || limitsFor(known.limits, model).some(isNear)) known = await askSafely(ask, key, NEAR_AGE_MS);
    else void askSafely(ask, key, FAR_AGE_MS);
    // Where nobody tells the limits, a refusal of another session is all there is.
    if (!known) return stops.get(`${key}/${REFUSED}`);

    const { provider } = known;
    const limits = limitsFor(known.limits, model);
    for (const limit of limits) noteWarning(key, provider, limit);
    const over = limits
      .map((limit) => ({ ...limit, name: nameOf(key, limit), kind: kindOf(limit.label) }))
      .map((limit) => ({ ...limit, action: hasPass(limit.name) ? null : actionOf(limit.kind, limit) }))
      .filter(({ action }) => action !== null)
      .sort((left, right) => right.resetsAtMs! - left.resetsAtMs!);
    const last = over.find(({ action }) => action === "end") ?? over[0];
    if (!last) return void tell();
    const { name, kind, label, percent, resetsAtMs } = last;
    if (last.action === "end") {
      shared.ended = { sessionID, provider, label, percent, resetsAtMs: resetsAtMs!, atMs: now() };
      return "end";
    }
    let entry = stops.get(name);
    if (!entry) {
      entry = {
        stop: { key: name, limit: { provider, label, percent }, sinceMs: now(), untilMs: resetsAtMs },
        source: { key, limitID: last.id, kind, ask, names: over.map((limit) => limit.name) },
        waiting: new Map(),
        isChecking: false,
        lookedMs: now(),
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
      // The others never stop anyone, so there is nothing to choose about them.
      const limits = answer?.limits.filter(({ isOtherUse }) => !isOtherUse);
      if (limits) seen.set(key, limits.map(({ label, percent }) => ({ provider: answer!.provider, label, percent })));
      return answer;
    } catch {
      shared.failures++;
      return null;
    } finally {
      clearTimeout(timer);
    }
  }

  function noteWarning(key: string, provider: string, limit: Limit): void {
    const name = nameOf(key, limit);
    const { label, percent, resetsAtMs } = limit;
    warnings.set(name, { name, kind: kindOf(label), provider, label, percent, resetsAtMs });
    if (!isWorthy(name)) warnings.delete(name);
  }

  /** Whether a limit is close enough to its end to warn about it. */
  function isWorthy(name: string): boolean {
    const { isOn, warnBefore } = shared.saved.settings;
    const { kind, percent, resetsAtMs } = warnings.get(name)!;
    const isOld = resetsAtMs !== null && resetsAtMs <= now();
    if (!isOn || isOld || hasPass(name) || percent < limitSettings(kind).stopAt - warnBefore) return false;
    // Without an early warning, a stop speaks for itself.
    return warnBefore > 0 || nextOf(kind, resetsAtMs) === null;
  }

  const nameOf = (key: string, limit: Limit) => `${key}/${limit.id}`;
  const limitSettings = (kind: string): LimitSettings => settingsOf(shared.saved.settings, kind);
  const actionOf = (kind: string, limit: Pick<Limit, "percent" | "resetsAtMs">) => actionAt(limit, limitSettings(kind), now());
  /** What will happen when the limit gets there. */
  const nextOf = (kind: string, resetsAtMs: number | null) => actionOf(kind, { percent: 100, resetsAtMs });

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
    const isKnown = source.limitID !== REFUSED;
    if (now() < stop.untilMs + (isKnown ? GRACE_MS : 0)) {
      if (isKnown && now() - entry.lookedMs >= LOOK_MS) await lookEarly(name, entry);
      return;
    }
    if (!isKnown) return release(name);
    entry.isChecking = true;
    const known = await askSafely(source.ask, source.key, 0);
    entry.isChecking = false;
    if (stops.get(name) !== entry) return;
    const limit = known?.limits.find(({ id }) => id === source.limitID);
    // Used up again already, from another computer for example.
    if (limit && actionOf(source.kind, limit) === "wait") {
      stop.untilMs = limit.resetsAtMs;
      stop.limit.percent = limit.percent;
    } else release(name);
  }

  /** A limit can be back before its time: a provider can reset it on request, or give more of it. */
  async function lookEarly(name: string, entry: Entry): Promise<void> {
    const { stop, source } = entry;
    entry.lookedMs = now();
    entry.isChecking = true;
    const known = await askSafely(source!.ask, source!.key, NEAR_AGE_MS);
    entry.isChecking = false;
    const limit = known?.limits.find(({ id }) => id === source!.limitID);
    if (stops.get(name) !== entry || !limit || limit.percent > stop.limit!.percent - BACK) return;
    if (actionOf(source!.kind, limit) !== "wait") release(name);
  }

  function release(name: string): void {
    const entry = stops.get(name);
    stops.delete(name);
    for (const leave of [...(entry?.waiting.values() ?? [])]) leave(true);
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
      lookedMs: 0,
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

  async function change(asked: Change): Promise<void> {
    await loading;
    const saving = save({ ...shared.saved, settings: changed(shared.saved.settings, asked) });
    for (const [name, { stop, source }] of stops) {
      if (!source || !stop.limit || stop.untilMs === null) continue;
      // One that is just resetting is up to `tick`.
      const limit = { percent: stop.limit.percent, resetsAtMs: Math.max(stop.untilMs, now() + 1) };
      if (!shared.saved.settings.isOn || actionOf(source.kind, limit) !== "wait") release(name);
    }
    for (const name of [...warnings.keys()]) if (!isWorthy(name)) warnings.delete(name);
    tell();
    await saving;
  }

  /** A session was interrupted or deleted, so its request is gone. */
  function forget(sessionID: string): void {
    ending.get(sessionID)?.();
    for (const { waiting } of stops.values()) waiting.get(sessionID)?.(false);
    tell();
    // Nobody waits here any more. A stop by hand stays, for the next requests.
    for (const [name, { source, waiting }] of stops) if (source && waiting.size === 0) stops.delete(name);
    tell();
  }

  function status(): Status {
    return {
      settings: shared.saved.settings,
      stops: [...stops.values()].map(viewOf),
      warnings: [...warnings.values()]
        .filter(({ name }) => !stops.has(name))
        .map((warning) => ({ ...warning, next: nextOf(warning.kind, warning.resetsAtMs), settings: limitSettings(warning.kind) })),
      limits: knownLimits(),
      ended: shared.ended,
      isBlind: shared.saved.settings.isOn && shared.failures >= PATIENCE,
    };
  }

  function knownLimits(): KnownLimit[] {
    const kinds = new Map<string, Pick<KnownLimit, "label" | "used">>(MAIN_LIMITS.map(({ kind, label }) => [kind, { label, used: [] }]));
    for (const { provider, label, percent } of [...seen.values()].flat()) {
      const kind = kindOf(label);
      if (!kinds.has(kind)) kinds.set(kind, { label, used: [] });
      kinds.get(kind)!.used.push({ provider, percent });
    }
    const { limits } = shared.saved.settings;
    return [...kinds].map(([kind, known]) => ({
      kind,
      ...known,
      settings: limitSettings(kind),
      follows: limits[kind] ? null : parentOf(kind),
    }));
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

  return { open, gate, refused, look, stop, goOn, change, forget, tick, status, listen, ready: loading };
}

export type Pit = ReturnType<typeof createPit>;
