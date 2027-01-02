/** The server part's RPC, also named by windows that can't load its definition. */
export const RPC_ID = "opencode-pitstop";

/** The event the server part sends when something changes. Its data is the `Status`. */
export const CHANGED_EVENT = `rpc.${RPC_ID}.changed`;

/**
 * What happens to a request when a limit is almost used up: it waits for the reset and goes on
 * by itself, it ends, or it goes ahead with only a warning.
 */
export type Action = "wait" | "end" | "warn";
export const ACTIONS: readonly Action[] = ["wait", "end", "warn"];

/** What the user decides about a limit, before it runs out. */
export interface LimitSettings {
  action: Action;
  /** The percentage where it happens. */
  stopAt: number;
  /** A reset further away than this isn't waited for. Null waits as long as it takes. */
  maxWaitHours: number | null;
}
export const DEFAULT_LIMIT: LimitSettings = { action: "wait", stopAt: 97, maxWaitHours: 24 };

export interface Settings {
  /** Looks at the limits. A stop asked for by hand works also when this is off. */
  isOn: boolean;
  /** The warning comes this many points before. 0 leaves out the one about a stop. */
  warnBefore: number;
  /** Only what the user changed, by the limit's kind: "5-hour", "weekly", "weekly/fable". */
  limits: Record<string, Partial<LimitSettings>>;
}
export const DEFAULT_SETTINGS: Settings = { isOn: true, warnBefore: 7, limits: {} };

/** The provider that signs in through Claude Code. */
export const CLAUDE_ID = "claude-agent";

/** The stop asked for by hand. The others are named after what signs in to their provider. */
export const BY_HAND = "by-hand";

/** A provider's limit, as the user knows it. */
export interface LimitName {
  provider: string;
  label: string;
}

/** Why requests wait, and until when. */
export interface Stop {
  key: string;
  /** The limit that is almost used up. Null when the stop was asked for by hand. */
  limit: (LimitName & { percent: number }) | null;
  sinceMs: number;
  /** When they go on by themselves. Null means never. */
  untilMs: number | null;
  /** The sessions that wait, subagents included. */
  sessions: string[];
}

/** A kind of limit, with its settings. */
export interface KnownLimit {
  kind: string;
  label: string;
  /** How much of it each provider says is used. Empty when no plan of the user has it now. */
  used: Array<{ provider: string; percent: number }>;
  settings: LimitSettings;
  /** It follows a wider limit, as "Weekly · Fable" follows the weekly one. Null when it has settings of its own. */
  follows: string | null;
}

/** A limit that is running out. */
export interface Warning extends LimitName {
  name: string;
  kind: string;
  percent: number;
  resetsAtMs: number | null;
  /** What is going to happen at `stopAt`. Null when nothing is. */
  next: "wait" | "end" | null;
  settings: LimitSettings;
}

/** A request that ended because of a limit. */
export interface Ending extends LimitName {
  sessionID: string;
  percent: number;
  resetsAtMs: number;
  atMs: number;
}

/** A provider with limits that can't be read, so its requests won't stop in time. */
export interface Unread {
  /** What signs in to the provider. */
  key: string;
  provider: string;
  /** In the words of opencode-gauges: "expired", "no_credentials", "format", "network", "rate_limited", "http_503". */
  error: string;
  /** The sessions that use it now, and the ones whose subagents do. */
  sessions: string[];
}

export interface Status {
  settings: Settings;
  stops: Stop[];
  warnings: Warning[];
  /** The 5-hour and the weekly limit, and every other one seen so far. */
  limits: KnownLimit[];
  /** The last request that ended. */
  ended: Ending | null;
  /** opencode-gauges isn't there, so nobody tells the limits. */
  isBlind: boolean;
  unread: Unread[];
}
