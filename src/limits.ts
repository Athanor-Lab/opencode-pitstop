import type { LimitSettings } from "./types.js";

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
}

/** Reads the answer of opencode-gauges, which can be of another version. Null when there are no limits in it. */
export function readLimits(answer: unknown): Limits | null {
  const state = fieldOf(answer, "state");
  const rows = fieldOf(state, "rows");
  if (!Array.isArray(rows)) return null;
  const name = fieldOf(state, "name");
  return {
    provider: typeof name === "string" ? name : "The provider",
    limits: rows.flatMap((row): Limit[] => {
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
    }),
  };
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
