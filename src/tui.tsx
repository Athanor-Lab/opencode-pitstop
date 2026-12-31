/** @jsxImportSource @opentui/solid */
import { Plugin } from "@opencode/plugin/tui";
import { createSignal } from "solid-js";
import { Bar } from "./bar.js";
import { createTeller } from "./news.js";
import { PitStop } from "./rpc.js";
import { CHANGED_EVENT, RPC_ID, type Status } from "./types.js";
import { choiceOf, settingsFor, STOP_CHOICES, WAIT_CHOICES } from "./words.js";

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

    function isOnScreen(sessions: readonly string[]): boolean {
      const route = context.ui.router.current();
      if (route.type !== "session") return false;
      const family = context.data.session.family(route.sessionID);
      return sessions.some((id) => id === route.sessionID || family.includes(id));
    }

    function show(next: Status): void {
      setNow(Date.now());
      setStatus(next);
      for (const { title, message, isImportant, isForAway } of teller.read(next, Date.now(), isOnScreen)) {
        context.ui.toast.show({ title, message, variant: isImportant ? "warning" : "info", duration: TOAST_MS });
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
      const known = status()?.settings ?? (await ask(() => pit.status({})))?.settings;
      if (!known) return;
      const stopAt = await context.ui.dialog.select({
        title: "When should the agents stop?",
        current: choiceOf(known),
        options: STOP_CHOICES,
      });
      if (stopAt === undefined) return;
      const changed = await ask(() => pit.change(settingsFor(stopAt)));
      if (!changed?.settings.isOn) return;
      const maxWaitHours = await context.ui.dialog.select({
        title: "How long can they wait for a reset?",
        current: changed.settings.maxWaitHours,
        options: WAIT_CHOICES,
      });
      if (maxWaitHours !== undefined) await ask(() => pit.change({ maxWaitHours }));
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
      render: ({ sessionID }) => (
        <>{status() && <Bar status={status()!} now={now()} sessionID={sessionID} onGoOn={goOn} />}</>
      ),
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
