import { Plugin } from "@opencode/plugin";
import { readLimits } from "./limits.js";
import { createPit, type Ask } from "./pit.js";
import { createAsker, type Sessions } from "./question.js";
import { Gauges, PitStop } from "./rpc.js";
import { RPC_ID, type Settings, type Stop } from "./types.js";

const TICK_MS = 5_000;
/** After these a session has no request any more. */
const ENDINGS = new Set(["session.execution.interrupted", "session.execution.failed", "session.deleted"]);

const pit = createPit();

/** Runs in the server, where every request of every session passes, also without a window. */
export default Plugin.define({
  id: RPC_ID,
  async setup(context) {
    const close = pit.open();
    const listening = new AbortController();
    const gauges = context.rpc(Gauges);
    const ask: Ask = async (id, maxAgeMs) => readLimits(await gauges.limits({ id, maxAgeMs }));
    const status = () => ({ ...pit.status() });
    const asker = createAsker(pit, context.session as unknown as Sessions);

    const { events } = await context.rpc.register(PitStop, {
      status: async () => {
        await pit.ready;
        // Only what opencode-gauges already knows, so this makes no requests.
        const providers = (await context.provider.list().catch(() => null))?.data ?? [];
        const keys = new Set(providers.map(({ id, integrationID }) => integrationID ?? id));
        await Promise.all([...keys].map((key) => pit.look(key, ask)));
        return status();
      },
      stop: async () => {
        await pit.stop();
        return status();
      },
      goOn: async () => {
        await pit.goOn();
        return status();
      },
      change: async (input) => {
        await pit.change(input as Partial<Settings>);
        return status();
      },
    });
    const stopTelling = pit.listen((changed) => void events.emit("changed", { ...changed }).catch(() => {}));

    interface Held {
      readonly sessionID: string;
      readonly model: { readonly providerID: string; readonly id: string };
    }
    async function hold({ sessionID, model }: Held): Promise<void> {
      const { providerID, id } = model;
      const [providers, models] = await Promise.all([
        context.provider.list().catch(() => null),
        context.model.list().catch(() => null),
      ]);
      const provider = providers?.data.find((item) => item.id === providerID);
      const name = models?.data.find((item) => item.providerID === providerID && item.id === id)?.name ?? "";
      const key = provider?.integrationID ?? providerID;
      const announce = (stop: Stop) => asker.ask(sessionID, stop);
      await pit.gate({ sessionID, key, model: `${name} ${id}`, ask, announce });
    }
    // A compaction asks the model too.
    await context.session.hook("context", hold);
    await context.session.hook("compaction", hold);

    void (async () => {
      for await (const { type, data } of context.event.subscribe({ signal: listening.signal })) {
        const { id, sessionID, answer } = (data ?? {}) as { id?: string; sessionID?: string; answer?: Record<string, unknown> };
        if (ENDINGS.has(type) && sessionID) pit.forget(sessionID);
        else if (type === "form.replied" && id) void asker.hearReply(id, answer ?? {}).catch(() => {});
        else if (type === "form.cancelled" && id) void asker.hearCancel(id).catch(() => {});
      }
    })().catch(() => {});
    const timer = setInterval(() => void pit.tick(), TICK_MS);

    return () => {
      clearInterval(timer);
      stopTelling();
      listening.abort();
      close();
    };
  },
});
