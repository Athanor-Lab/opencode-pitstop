/** The settings of each kind of limit. No UI and no files here. */
import { ACTIONS, DEFAULT_LIMIT, DEFAULT_SETTINGS, type LimitSettings, type Settings } from "./types.js";

/** Always in the settings, also when no plan has them now. */
export const MAIN_LIMITS: ReadonlyArray<{ kind: string; label: string }> = [
  { kind: "5-hour", label: "5-hour limit" },
  { kind: "weekly", label: "Weekly \u00b7 all models" },
];

/** The same for every provider: "5-hour limit" is "5-hour", and "Weekly · Fable" is "weekly/fable". */
export function kindOf(label: string): string {
  const [first = "", ...others] = label.toLowerCase().split("\u00b7").map((part) => part.trim());
  const which = others.filter((part) => part !== "all models").join(" ");
  const name = first.replace(/ ?limit\b/, "").trim();
  return which ? `${name}/${which}` : name;
}

/** The wider limit that a kind follows until it has settings of its own. */
export function parentOf(kind: string): string | null {
  const end = kind.indexOf("/");
  return end > 0 ? kind.slice(0, end) : null;
}

export function settingsOf(settings: Settings, kind: string): LimitSettings {
  const parent = parentOf(kind);
  return { ...(parent === null ? DEFAULT_LIMIT : settingsOf(settings, parent)), ...settings.limits[kind] };
}

/** What a window asks to change. Null takes a limit back to what it does by itself. */
export interface Change {
  isOn?: boolean;
  warnBefore?: number;
  limits?: Record<string, Partial<LimitSettings> | null>;
}

export function changed(known: Settings, { limits = {}, ...others }: Change): Settings {
  const merged = Object.entries(limits).map(([kind, change]) => [kind, change && { ...known.limits[kind], ...change }]);
  return readSettings({ ...known, ...others, limits: { ...known.limits, ...Object.fromEntries(merged) } });
}

/** Leaves out what is missing or makes no sense. */
export function readSettings(value: unknown): Settings {
  const { isOn, warnBefore, limits } = objectOf(value);
  const read = Object.entries(objectOf(limits)).map(([kind, own]) => [kind, readLimit(own)] as const);
  return {
    isOn: isOn !== false,
    warnBefore: isWithin(warnBefore, 0, 50) ? warnBefore : DEFAULT_SETTINGS.warnBefore,
    limits: Object.fromEntries(read.filter(([, own]) => Object.keys(own).length > 0)),
  };
}

function readLimit(value: unknown): Partial<LimitSettings> {
  const { action, stopAt, maxWaitHours } = objectOf(value);
  return {
    ...(ACTIONS.includes(action as never) && { action: action as LimitSettings["action"] }),
    ...(isWithin(stopAt, 1, 100) && { stopAt }),
    ...((maxWaitHours === null || isWithin(maxWaitHours, 1, 10_000)) && { maxWaitHours }),
  };
}

const objectOf = (value: unknown) => (typeof value === "object" && value !== null ? value : {}) as Record<string, unknown>;
const isWithin = (value: unknown, least: number, most: number): value is number =>
  typeof value === "number" && value >= least && value <= most;
