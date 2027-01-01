/** @jsxImportSource @opentui/solid */
import { Plugin } from "@opencode/plugin/tui";
import { createEffect, createMemo, createSignal, onCleanup } from "solid-js";
import { Bar, Still } from "./bar.js";
import { createMenu } from "./menu.js";
import { createTeller } from "./news.js";
import { PitStop } from "./rpc.js";
import { CHANGED_EVENT, RPC_ID, type Status } from "./types.js";
import { stopOn } from "./words.js";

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
      return route.type === "session" ? familyOf(route.sessionID) : [];
    }
    const familyOf = (sessionID: string) => [sessionID, ...context.data.session.family(sessionID)];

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

    const openMenu = createMenu({
      select: (dialog) => context.ui.dialog.select(dialog),
      read: () => ask(() => pit.status({})),
      change: (change) => ask(() => pit.change(change)),
    });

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
    const isHeld = createMemo(() => status() !== null && stopOn(status()!, shown()) !== undefined);
    createEffect(() => {
      if (!isHeld()) return;
      const giveBack = context.ui.slot({
        replace: "prompt.footer.status",
        render: ({ sessionID }) => <Still stop={sessionID ? stopOn(status()!, familyOf(sessionID)) : undefined} now={now()} />,
      });
      // With the stop, so that OpenCode's own is there again.
      onCleanup(giveBack);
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
          title: "Pit stop: settings",
          group: "Pit stop",
          palette: true,
          slash: { name: "pitstop-settings" },
          run: openMenu,
        },
      ],
    }));

    return () => {
      clearInterval(timer);
      unsubscribe();
    };
  },
});
