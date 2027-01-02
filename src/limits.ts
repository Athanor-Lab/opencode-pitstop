import { CLAUDE_ID, type LimitSettings } from "./types.js";

/** One limit of a provider, as opencode-gauges tells it. */
export interface Limit {
  id: string;
  label: string;
  percent: number;
  resetsAtMs: number | null;
  /** It counts only the model in its label. */
  isSingleModel: boolean;
  /** It doesn't count messages, but images or completions for example. An older opencode-gauges doesn't say. */
  isOtherUse?: true;
}

export interface Limits {
  provider: string;
  limits: Limit[];
  /** When someone managed to read them. */
  readAtMs?: number;
  /** Why nobody managed the last time. Only for a provider that can stop a request: without the others nothing is missing. */
  failure?: string;
}

/** Reads the answer of opencode-gauges about a provider, which can be of another version. Null when there are no limits in it. */
export function readLimits(answer: unknown, key = ""): Limits | null {
  const state = fieldOf(answer, "state");
  const rows = fieldOf(state, "rows");
  if (!Array.isArray(rows)) return null;
  const name = fieldOf(state, "name");
  const readAtMs = fieldOf(state, "fetchedAtMs");
  const error = fieldOf(state, "error");
  const limits = limitsIn(rows);
  const wasRead = typeof readAtMs === "number";
  // An older opencode-gauges doesn't say who has a plan.
  const hasPlan = (fieldOf(state, "hasLimits") ?? key === CLAUDE_ID) === true;
  return {
    provider: typeof name === "string" ? name : "The provider",
    limits,
    ...(wasRead && { readAtMs }),
    ...(typeof error === "string" && canStop(limits, hasPlan, wasRead) && { failure: error }),
  };
}

/** Once the limits were read, they say it better than the kind of provider: a plan can turn out to be only a balance. */
function canStop(limits: readonly Limit[], hasPlan: boolean, wasRead: boolean): boolean {
  const own = limits.filter(({ isOtherUse }) => !isOtherUse);
  // A window that hasn't started yet has no reset.
  return own.some(({ resetsAtMs }) => resetsAtMs !== null) || (hasPlan && (own.length > 0 || !wasRead));
}

function limitsIn(rows: readonly unknown[]): Limit[] {
  return rows.flatMap((row): Limit[] => {
    const percent = fieldOf(row, "percent");
    const label = fieldOf(row, "label");
    // A balance has no percentage, so nobody knows when it's almost over.
    if (typeof percent !== "number" || !Number.isFinite(percent) || typeof label !== "string") return [];
    const id = fieldOf(row, "id");
    const resetsAtMs = Date.parse(String(fieldOf(row, "resetsAt")));
    return [
      {
        id: typeof id === "string" ? id : label,
        label,
        percent,
        resetsAtMs: Number.isFinite(resetsAtMs) ? resetsAtMs : null,
        isSingleModel: fieldOf(row, "isSingleModel") === true,
        ...(fieldOf(row, "isOtherUse") === true && { isOtherUse: true }),
      },
    ];
  });
}

function fieldOf(value: unknown, name: string): unknown {
  return typeof value === "object" && value !== null ? (value as Record<string, unknown>)[name] : undefined;
}

/** The limits that a request to a model uses up. */
export function limitsFor(limits: readonly Limit[], model: string): Limit[] {
  const name = plain(model);
  // "Weekly · Fable" counts only Fable.
  return limits.filter((limit) => !limit.isOtherUse && (!limit.isSingleModel || name.includes(plain(limit.label.split("\u00b7").at(-1)!))));
}

const plain = (text: string) => text.toLowerCase().replace(/[^a-z0-9]/g, "");

/** What happens to a request because of a limit. Null lets it go. */
export function actionAt(
  { percent, resetsAtMs }: Pick<Limit, "percent" | "resetsAtMs">,
  { action, stopAt, maxWaitHours }: LimitSettings,
  nowMs: number,
): "wait" | "end" | null {
  // After its reset a percentage is old news.
  if (action === "warn" || percent < stopAt || resetsAtMs === null || resetsAtMs <= nowMs) return null;
  if (action === "end") return "end";
  return maxWaitHours === null || resetsAtMs - nowMs <= maxWaitHours * 3_600_000 ? "wait" : null;
}
