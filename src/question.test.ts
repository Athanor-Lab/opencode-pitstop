import { expect, test } from "bun:test";
import { createPit, createShared } from "./pit.js";
import { createAsker, type Sessions } from "./question.js";
import { CANCEL, GO_ON, OPTIONS, WAIT } from "./words.js";

/** Sessions whose questions are only written down, stopped at a limit or by hand. */
async function start({ byHand = false, state = { status: "cancelled" } as { status: string; message?: string } } = {}) {
  const pit = createPit({ file: null, shared: createShared() });
  pit.open();
  const calls: string[] = [];
  /** The labels of each question's options, by ID. */
  const shown: Record<string, string[]> = {};
  let count = 0;
  const sessions: Sessions = {
    form: {
      create: async ({ sessionID, fields }) => {
        await Bun.sleep(1);
        const id = `frm_${++count}`;
        shown[id] = (fields[0]["options"] as Array<{ label: string }>).map(({ label }) => label);
        calls.push(`ask ${sessionID}`);
        return { id };
      },
      get: async () => ({ state }),
      cancel: async ({ formID }) => void calls.push(`close ${formID}`),
    },
    interrupt: async ({ sessionID }) => {
      calls.push(`interrupt ${sessionID}`);
      pit.forget(sessionID);
    },
  };
  const asker = createAsker(pit, sessions);
  if (byHand) await pit.stop();
  const limits = [{ id: "five", label: "5-hour limit", percent: 98, resetsAtMs: Date.now() + 3_600_000, isSingleModel: false }];
  const send = (sessionID: string) => {
    const request = { hasLeft: false };
    const announce = (stop: Parameters<typeof asker.ask>[1]) => asker.ask(sessionID, stop);
    const ask = async () => ({ provider: "Claude", limits });
    void pit.gate({ sessionID, key: "claude-agent", model: "", ask, announce }).then(() => (request.hasLeft = true));
    return request;
  };
  const settle = () => Bun.sleep(20);
  const answer = async (id: string, value: string) => {
    await asker.hearReply(id, { "what-next": value });
    await settle();
  };
  const escape = async (id: string) => {
    await asker.hearCancel(id);
    await settle();
  };
  return { pit, calls, shown, send, settle, answer, escape };
}

const ALL = ["Keep waiting", "Go on now", "Cancel the request"];

test("at first there is nothing to do, and the options come only when asked for", async () => {
  const { pit, shown, send, settle, answer } = await start();
  const request = send("one");
  await settle();
  expect(shown).toEqual({ frm_1: ["Show the options"] });
  await answer("frm_1", OPTIONS);
  expect(shown["frm_2"]).toEqual(ALL);
  await answer("frm_2", WAIT);
  expect(shown["frm_3"]).toEqual(["Show the options"]);
  expect(request.hasLeft).toBe(false);
  expect(pit.status().stops).toMatchObject([{ sessions: ["one"], asked: ["one"] }]);
});

test("going on closes every question", async () => {
  const { calls, send, settle, answer } = await start();
  const requests = [send("one"), send("two")];
  await settle();
  await answer("frm_1", OPTIONS);
  await answer("frm_3", GO_ON);
  expect(requests.every(({ hasLeft }) => hasLeft)).toBe(true);
  expect(calls).toContain("close frm_2");
  expect(calls.join()).not.toContain("interrupt");
});

test("Esc shows the options first, and only then cancels that request", async () => {
  const { pit, calls, shown, send, settle, escape } = await start();
  send("one");
  send("two");
  await settle();
  await escape("frm_1");
  expect(shown["frm_3"]).toEqual(ALL);
  expect(calls.join()).not.toContain("interrupt");
  await escape("frm_3");
  expect(calls.filter((call) => call.startsWith("interrupt"))).toEqual(["interrupt one"]);
  expect(pit.status().stops).toMatchObject([{ sessions: ["two"], asked: ["two"] }]);
});

test("a stop by hand has its options at once, because it waits for the user", async () => {
  for (const cancel of ["answer", "esc"]) {
    const { calls, shown, send, settle, answer, escape } = await start({ byHand: true });
    send("one");
    await settle();
    expect(shown).toEqual({ frm_1: ["Go on now", "Cancel the request"] });
    await (cancel === "esc" ? escape("frm_1") : answer("frm_1", CANCEL));
    expect(calls).toContain("interrupt one");
  }
});

test("a client that can't ask doesn't cancel the request", async () => {
  const { calls, send, settle, escape, pit } = await start({ state: { status: "cancelled", message: "Nobody can answer here" } });
  const request = send("one");
  await settle();
  await escape("frm_1");
  expect(calls).toEqual(["ask one"]);
  expect(request.hasLeft).toBe(false);
  expect(pit.status().stops).toMatchObject([{ sessions: ["one"], asked: [] }]);
});

test("a question that arrives late is closed at once, and others' questions are left alone", async () => {
  const { pit, calls, send, settle, answer, escape } = await start({ byHand: true });
  await pit.change({ isOn: false });
  send("one");
  await pit.goOn();
  await settle();
  expect(calls).toEqual(["ask one", "close frm_1"]);
  await answer("frm_other", CANCEL);
  await escape("frm_other");
  expect(calls).toHaveLength(2);
});
