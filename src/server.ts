import { Plugin } from "@opencode/plugin";
import { createAsk, type Answer } from "./ask.js";
import { createPit, type Request } from "./pit.js";
import { isRefusal, resetOf } from "./refusal.js";
import { createListener } from "./replies.js";
import { Gauges, GAUGES_ID, PitStop } from "./rpc.js";
import type { Change } from "./settings.js";
import { RPC_ID } from "./types.js";

const TICK_MS = 5_000;
/** In a variable, because this plugin works also where it isn't installed. */
const READER: string = "opencode-gauges/limits";
/** How deep subagents of subagents are followed up to their chat. */
const DEPTH = 10;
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
    const ask = createAsk({
      gauges: (id, maxAgeMs) => gauges.limits({ id, maxAgeMs }),
      hasGauges: async () => {
        const ids = (await context.plugin.list()).data.map(({ id }) => String(id));
        // OpenCode fills the list when every plugin has started, this one included.
        return ids.includes(RPC_ID) ? ids.includes(GAUGES_ID) : null;
      },
      loadReader: async () => {
        const { createLimitsReader } = (await import(READER)) as { createLimitsReader: (plugin: object) => Answer };
        const { connection } = context.integration;
        // Only what it needs to ask a provider, and not the sessions.
        return createLimitsReader({
          integration: {
            connection: {
              active: (id: string) => connection.active(id),
              resolve: (active: Parameters<typeof connection.resolve>[0]) => connection.resolve(active),
            },
          },
        });
      },
    });
    const status = () => ({ ...pit.status() });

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
        await pit.change(input as Change);
        return status();
      },
    });
    const stopTelling = pit.listen((changed) => void events.emit("changed", { ...changed }).catch(() => {}));

    interface Held {
      readonly sessionID: string;
      readonly model: { readonly providerID: string; readonly id: string };
    }
    async function requestOf({ sessionID, model }: Held): Promise<Request> {
      const { providerID, id } = model;
      const [providers, models] = await Promise.all([
        context.provider.list().catch(() => null),
        context.model.list().catch(() => null),
      ]);
      const provider = providers?.data.find((item) => item.id === providerID);
      const name = models?.data.find((item) => item.providerID === providerID && item.id === id)?.name ?? "";
      const key = provider?.integrationID ?? providerID;
      const end = () => context.session.interrupt({ sessionID, resume: false });
      const parents = async () => {
        const found: string[] = [];
        for (let next = sessionID; found.length < DEPTH; next = found.at(-1)!) {
          const { parentID } = await context.session.get({ sessionID: next });
          if (!parentID) break;
          found.push(parentID);
        }
        return found;
      };
      return { sessionID, key, model: `${name} ${id}`, ask, end, parents, ...(provider?.name ? { provider: provider.name } : {}) };
    }
    const hold = async (held: Held) => pit.gate(await requestOf(held));
    // A compaction asks the model too.
    await context.session.hook("context", hold);
    await context.session.hook("compaction", hold);
    // Too late to stop before the limit, but not to wait for its reset instead of failing.
    await context.session.hook("retry", async (event) => {
      const resetsAtMs = resetOf(event.error, Date.now());
      if (!isRefusal(event.error) || resetsAtMs === undefined) return;
      const next = await pit.refused(await requestOf(event), resetsAtMs);
      if (next) event.decision = next === "retry" ? { retry: true, delay: 0 } : { retry: false };
    });

    const listen = createListener();
    void (async () => {
      for await (const event of context.event.subscribe({ signal: listening.signal })) {
        const { type, data } = event;
        const heard = listen(event);
        if (heard) void ask.hear(heard.sessionID, heard.native).catch(() => {});
        const { sessionID } = (data ?? {}) as { sessionID?: string };
        if (ENDINGS.has(type) && sessionID) pit.forget(sessionID);
        else if (type === "session.execution.succeeded" && sessionID) pit.finish(sessionID);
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
