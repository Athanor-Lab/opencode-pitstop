/** The server part's RPC, also named by windows that can't load its definition. */
export const RPC_ID = "opencode-pitstop";

/** The event the server part sends when something changes. Its data is the `Status`. */
export const CHANGED_EVENT = `rpc.${RPC_ID}.changed`;

/**
 * What happens when a limit is almost used up: the agents stop if it resets soon, they always
 * stop, or they never do and there is only a warning.
 */
export type Rule = "soon" | "always" | "never";
export const RULES: readonly Rule[] = ["soon", "always", "never"];

/** Without a choice, nobody waits longer than this for a reset. */
export const SOON_HOURS = 24;

export interface Settings {
  /** Stops by itself before a limit. A stop asked for by hand works also when this is off. */
  isOn: boolean;
  /** The percentage of a limit where it stops. */
  stopAt: number;
  /** The rules that the user chose, by the limit's name. The others are "soon". */
  rules: Record<string, Rule>;
}

export const DEFAULT_SETTINGS: Settings = { isOn: true, stopAt: 97, rules: {} };

/** The warning comes this many points before the stop. */
export const WARN_BEFORE = 7;

/** The stop asked for by hand. The others are named after what signs in to their provider. */
export const BY_HAND = "by-hand";

/** Why requests wait, and until when. */
export interface Stop {
  key: string;
  /** The limit that is almost used up. Null when the stop was asked for by hand. */
  limit: { provider: string; label: string; percent: number } | null;
  sinceMs: number;
  /** When they go on by themselves. Null means never. */
  untilMs: number | null;
  /** The sessions that wait, subagents included. */
  sessions: string[];
  /** The ones where a question on screen already says so. */
  asked: string[];
}

/** A limit that one of the user's providers has. */
export interface KnownLimit {
  /** Also names its rule. */
  name: string;
  provider: string;
  label: string;
  percent: number;
  resetsAtMs: number | null;
  rule: Rule;
}

/** A limit that is running out. */
export interface Warning extends KnownLimit {
  /** Whether the plugin is going to stop at this limit. */
  isStopping: boolean;
}

export interface Status {
  settings: Settings;
  stops: Stop[];
  warnings: Warning[];
  /** Every limit seen so far, to choose its rule. */
  limits: KnownLimit[];
  /** opencode-gauges isn't there, so nobody tells the limits. */
  isBlind: boolean;
}
