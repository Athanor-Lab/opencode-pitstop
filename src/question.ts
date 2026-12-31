import type { Pit } from "./pit.js";
import type { Stop } from "./types.js";
import { CANCEL, GO_ON, questionOf } from "./words.js";

/** The parts of OpenCode's session API that a question needs. */
export interface Sessions {
  form: {
    create(input: {
      sessionID: string;
      title: string;
      metadata: Record<string, string>;
      fields: readonly [Record<string, unknown>];
    }): Promise<{ id: string }>;
    get(input: { sessionID: string; formID: string }): Promise<{ state: { status: string; message?: string } }>;
    cancel(input: { sessionID: string; formID: string }): Promise<unknown>;
  };
  interrupt(input: { sessionID: string }): Promise<unknown>;
}

const FIELD = "what-next";

/**
 * Says in a session that its request waits, with OpenCode's own question. So every client shows
 * that it's waiting for the user, instead of an animation as if the request was running.
 */
export function createAsker(pit: Pit, sessions: Sessions) {
  function ask(sessionID: string, stop: Stop): () => void {
    let isOver = false;
    const asking = (async () => {
      const { title, text, options } = questionOf(stop, Date.now());
      const { id } = await sessions.form.create({
        sessionID,
        title,
        // A client that can't ask says so only for this kind, and then the request just waits.
        metadata: { kind: "question" },
        fields: [{ key: FIELD, type: "string", title, description: text, required: true, custom: false, options }],
      });
      if (!isOver) pit.addQuestion(id, sessionID);
      return id;
      // Without the question the line above the message box is still there.
    })().catch(() => null);
    return () => {
      isOver = true;
      void asking.then(async (id) => {
        if (id === null) return;
        pit.takeQuestion(id);
        // It's already closed when the user answered it.
        await sessions.form.cancel({ sessionID, formID: id }).catch(() => {});
      });
    };
  }

  /** The user chose an option. */
  async function hearReply(id: string, answer: Record<string, unknown>): Promise<void> {
    const sessionID = pit.takeQuestion(id);
    if (!sessionID) return;
    if (answer[FIELD] === GO_ON) await pit.goOn();
    else if (answer[FIELD] === CANCEL) await sessions.interrupt({ sessionID });
  }

  /** The question was closed: by the user with Esc, or by a client that can't ask. */
  async function hearCancel(id: string): Promise<void> {
    const sessionID = pit.takeQuestion(id);
    if (!sessionID) return;
    const { state } = await sessions.form.get({ sessionID, formID: id }).catch(() => ({ state: { message: "gone" } }));
    if (state.message === undefined) await sessions.interrupt({ sessionID });
  }

  return { ask, hearReply, hearCancel };
}
