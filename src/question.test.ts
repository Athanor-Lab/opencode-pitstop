import { expect, test } from "bun:test";
import { createPit, createShared } from "./pit.js";
import { createAsker, type Sessions } from "./question.js";
import { BY_HAND } from "./types.js";
import { CANCEL, GO_ON } from "./words.js";

/** A pit with a stop by hand, and sessions whose questions are only written down. */
async function start(state: { status: string; message?: string } = { status: "cancelled" }) {
  const pit = createPit({ file: null, shared: createShared() });
  pit.open();
  const calls: string[] = [];
  const texts: unknown[] = [];
  let count = 0;
  const sessions: Sessions = {
    form: {
      create: async ({ sessionID, fields }) => {
        texts.push(String(fields[0]["description"]).split("\n")[0]);
        calls.push(`ask ${sessionID}`);
        await Bun.sleep(1);
        return { id: `frm_${++count}` };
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
  await pit.stop();
  const send = (sessionID: string) => {
    const request = { hasLeft: false };
    const announce = (stop: Parameters<typeof asker.ask>[1]) => asker.ask(sessionID, stop);
    void pit.gate({ sessionID, key: "x", model: "", ask: async () => null, announce }).then(() => (request.hasLeft = true));
    return request;
  };
  const settle = () => Bun.sleep(10);
  return { pit, asker, calls, texts, send, settle };
}

test("a stopped request asks in its session, and going on closes every question", async () => {
  const { pit, asker, calls, texts, send, settle } = await start();
  const requests = [send("one"), send("two")];
  await settle();
  expect(texts).toEqual(["Your request has been stopped.", "Your request has been stopped."]);
  expect(pit.status().stops).toMatchObject([{ key: BY_HAND, sessions: ["one", "two"], asked: ["one", "two"] }]);
  await asker.hearReply("frm_1", { "what-next": GO_ON });
  await settle();
  expect(requests.every(({ hasLeft }) => hasLeft)).toBe(true);
  expect(calls).toContain("close frm_2");
  expect(calls.join()).not.toContain("interrupt");
});

test("canceling, or Esc, interrupts only that session", async () => {
  for (const end of ["answer", "esc"]) {
    const { pit, asker, calls, send, settle } = await start();
    send("one");
    send("two");
    await settle();
    await (end === "esc" ? asker.hearCancel("frm_1") : asker.hearReply("frm_1", { "what-next": CANCEL }));
    await settle();
    expect(calls.filter((call) => call.startsWith("interrupt"))).toEqual(["interrupt one"]);
    expect(pit.status().stops).toMatchObject([{ sessions: ["two"], asked: ["two"] }]);
  }
});

test("a client that can't ask doesn't cancel the request", async () => {
  const { asker, calls, send, settle, pit } = await start({ status: "cancelled", message: "Nobody can answer here" });
  const request = send("one");
  await settle();
  await asker.hearCancel("frm_1");
  await settle();
  expect(calls).toEqual(["ask one"]);
  expect(request.hasLeft).toBe(false);
  expect(pit.status().stops).toMatchObject([{ sessions: ["one"], asked: [] }]);
});

test("a question that arrives late is closed at once, and others' questions are left alone", async () => {
  const { pit, asker, calls, send, settle } = await start();
  send("one");
  await pit.goOn();
  await settle();
  expect(calls).toEqual(["ask one", "close frm_1"]);
  await asker.hearReply("frm_other", { "what-next": CANCEL });
  await asker.hearCancel("frm_other");
  expect(calls).toHaveLength(2);
});
