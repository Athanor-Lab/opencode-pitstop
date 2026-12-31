/** @jsxImportSource @opentui/solid */
import { Plugin } from "@opencode/plugin/tui";
import { createSignal } from "solid-js";
import { Bar } from "./bar.js";
import { createTeller } from "./news.js";
import { PitStop } from "./rpc.js";
import { CHANGED_EVENT, RPC_ID, type Status } from "./types.js";
import { choiceOf, nameOfLimit, RULE_CHOICES, ruleText, settingsFor, STOP_CHOICES } from "./words.js";

const TICK_MS = 5_000;
const TOAST_MS = 10_000;

export default Plugin.define({
  id: RPC_ID,
  setup(context) {
    // Null until the server part tells it.
    const [status, setStatus] = createSignal<Status | null>(null);
    const [now, setNow] = createSignal(Date.now());
    const pit = context.client.rpc(PitStop);
    const teller = createTeller();

    /** The session on screen and its subagents. */
    function shown(): string[] {
      const route = context.ui.router.current();
      return route.type === "session" ? [route.sessionID, ...context.data.session.family(route.sessionID)] : [];
    }

    function show(next: Status): void {
      setNow(Date.now());
      setStatus(next);
      for (const { title, message, isForAway } of teller.read(next, Date.now(), shown())) {
        context.ui.toast.show({ title, message, variant: "info", duration: TOAST_MS });
        if (isForAway) void context.attention.notify({ title, message, notification: { when: "blurred" } }).catch(() => {});
      }
    }

    /** Asks the server part, and tells when it doesn't answer. */
    async function ask(run: () => Promise<unknown>): Promise<Status | null> {
      try {
        const next = (await run()) as Status;
        show(next);
        return next;
      } catch {
        context.ui.toast.show({ message: "opencode-pitstop isn't running: add it to opencode.jsonc", variant: "warning" });
        return null;
      }
    }
    const goOn = () => void ask(() => pit.goOn({}));

    async function load(): Promise<void> {
      // The server part starts a little after the terminal.
      const next = await pit.status({}).catch(() => null);
      if (next && !status()) show(next as unknown as Status);
    }

    async function choose(): Promise<void> {
      const known = await ask(() => pit.status({}));
      if (!known) return;
      const stopAt = await context.ui.dialog.select({
        title: "When should your work stop?",
        current: choiceOf(known.settings),
        options: STOP_CHOICES,
      });
      if (stopAt === undefined) return;
      let changed = await ask(() => pit.change(settingsFor(stopAt)));
      // One limit at a time, until Esc.
      while (changed?.settings.isOn && changed.limits.length > 0) {
        const { limits } = changed;
        const name = await context.ui.dialog.select({
          title: "Choose a limit, or Esc when done",
          options: limits.map((limit) => ({ value: limit.name, title: nameOfLimit(limit), description: ruleText(limit.rule) })),
        });
        const limit = limits.find((item) => item.name === name);
        if (!limit) return;
        const rule = await context.ui.dialog.select({
          title: `When ${nameOfLimit(limit)} is almost used up`,
          current: limit.rule,
          options: RULE_CHOICES.map(({ value, title }) => ({ value, title })),
        });
        if (rule !== undefined) changed = await ask(() => pit.change({ rules: { [limit.name]: rule } }));
      }
    }

    void load();
    const timer = setInterval(() => {
      if (!status()) void load();
      setNow(Date.now());
    }, TICK_MS);
    const unsubscribe = context.data.listen(({ details }) => {
      if (details.type === CHANGED_EVENT) show(details.data as unknown as Status);
    });

    context.ui.slot({
      append: "session.composer.top",
      render: () => <>{status() && <Bar status={status()!} now={now()} shown={shown()} onGoOn={goOn} />}</>,
    });
    context.keymap.layer(() => ({
      mode: "global",
      commands: [
        {
          id: "pitstop.toggle",
          title: "Pit stop: stop the agents, or let them go on",
          group: "Pit stop",
          palette: true,
          slash: { name: "pitstop" },
          run: () => void ask(() => (status()?.stops.length ? pit.goOn({}) : pit.stop({}))),
        },
        {
          id: "pitstop.settings",
          title: "Pit stop: when to stop by itself",
          group: "Pit stop",
          palette: true,
          slash: { name: "pitstop-settings" },
          run: choose,
        },
      ],
    }));

    return () => {
      clearInterval(timer);
      unsubscribe();
    };
  },
});
