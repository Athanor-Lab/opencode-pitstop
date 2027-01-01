/** `/pitstop-settings`: one list with every setting and its value. It stays open until Esc. */
import { parentOf, type Change } from "./settings.js";
import type { KnownLimit, LimitSettings, Status } from "./types.js";
import { ACTION_CHOICES, canBeFar, SHORT_ACTIONS, STOP_CHOICES, summaryOf, titleIn, titleOf, WAIT_CHOICES, WARN_CHOICES, type Choice } from "./words.js";

interface Dialog<T> {
  title: string;
  /** Where the cursor starts. */
  current?: T;
  options: Array<{ value: T; title: string; description?: string }>;
}

interface Host {
  /** Undefined when the user leaves with Esc. */
  select<T>(dialog: Dialog<T>): Promise<T | undefined>;
  /** Null when the server part doesn't answer. */
  read(): Promise<Status | null>;
  change(change: Change): Promise<Status | null>;
}

const ON = "on";
const WARN = "warn";

export function createMenu({ select, read, change }: Host): () => Promise<void> {
  async function choose<T>(title: string, options: Array<Choice<T>>, current: T, toChange: (value: T) => Change): Promise<Status | null | undefined> {
    // Null is a choice too, but not for the dialog.
    const index = await select({ title, current: options.findIndex(({ value }) => value === current), options: options.map((option, value) => ({ value, title: option.title })) });
    return index === undefined ? undefined : change(toChange(options[index]!.value));
  }

  /** The settings of one limit, until Esc goes back to the list. */
  async function openLimit(kind: string, status: Status): Promise<Status | null> {
    let known: Status | null = status;
    let last: string | undefined;
    while (known) {
      const limit: KnownLimit | undefined = known.limits.find((item) => item.kind === kind);
      if (!limit) return known;
      const { action, stopAt, maxWaitHours }: LimitSettings = limit.settings;
      const set = (own: Partial<LimitSettings> | null): Change => ({ limits: { [kind]: own } });
      const title = titleOf(limit);
      const picked: string | undefined = await select({
        title,
        current: last,
        options: [
          { value: "action", title: "When it's almost used up", description: SHORT_ACTIONS[action] },
          { value: "stopAt", title: action === "warn" ? "Counts as almost used up" : "Stop", description: titleIn(STOP_CHOICES, stopAt).toLowerCase() },
          ...(action === "wait" && canBeFar(limit)
            ? [{ value: "wait", title: "Wait for a reset", description: titleIn(WAIT_CHOICES, maxWaitHours).toLowerCase() }]
            : []),
          ...(parentOf(kind) && !limit.follows ? [{ value: "follow", title: `Do the same as the ${parentOf(kind)} limit` }] : []),
        ],
      });
      if (picked === undefined) return known;
      last = picked;
      const next: Status | null | undefined =
        picked === "action"
          ? await choose(`${title}: when it's almost used up`, ACTION_CHOICES, action, (value) => set({ action: value }))
          : picked === "stopAt"
            ? await choose(`${title}: where`, STOP_CHOICES, stopAt, (value) => set({ stopAt: value }))
            : picked === "wait"
              ? await choose(`${title}: how long to wait for its reset`, WAIT_CHOICES, maxWaitHours, (value) => set({ maxWaitHours: value }))
              : await change(set(null));
      if (next !== undefined) known = next;
    }
    return null;
  }

  return async function open(): Promise<void> {
    let known = await read();
    let last: string | undefined;
    while (known) {
      const { settings, limits }: Status = known;
      const picked: string | undefined = await select({
        title: "Pit stop settings",
        current: last,
        options: [
          ...(settings.isOn
            ? [
                ...limits.map((limit) => ({
                  value: `limit ${limit.kind}`,
                  title: titleOf(limit),
                  description: limit.follows ? `same as the ${limit.follows} limit` : summaryOf(limit),
                })),
                { value: WARN, title: "Warn me", description: titleIn(WARN_CHOICES, settings.warnBefore).toLowerCase() },
              ]
            : []),
          // The last one, so that one Enter too many doesn't turn it off.
          { value: ON, title: "Pit stop", description: settings.isOn ? "on" : "off, stops only with /pitstop" },
        ],
      });
      if (picked === undefined) return;
      last = picked;
      const next: Status | null | undefined =
        picked === ON
          ? await change({ isOn: !settings.isOn })
          : picked === WARN
            ? await choose("Warn me before a limit gets there", WARN_CHOICES, settings.warnBefore, (warnBefore) => ({ warnBefore }))
            : await openLimit(picked.slice("limit ".length), known);
      if (next !== undefined) known = next;
    }
  };
}
