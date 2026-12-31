import type { Pit } from "./pit.js";
import type { Stop } from "./types.js";
import { CANCEL, GO_ON, OPTIONS, questionOf, WAIT } from "./words.js";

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

const TITLE = "Pit stop";
const FIELD = "what-next";

/**
 * Says in a session that its request waits, with OpenCode's own question. So every client shows
 * that nothing runs, instead of an animation as if the request was running. It first says only
 * that there is nothing to do, and shows the options when the user asks for them.
 */
export function createAsker(pit: Pit, sessions: Sessions) {
  /** Shows a question, unless the request leaves in the meantime. */
  async function show(sessionID: string, stop: Stop, hasOptions: boolean): Promise<void> {
    const { text, options } = questionOf(stop, Date.now(), hasOptions);
    const { id } = await sessions.form.create({
      sessionID,
      title: TITLE,
      // A client that can't ask says so only for this kind, and then the request just waits.
      metadata: { kind: "question" },
      fields: [{ key: FIELD, type: "string", title: TITLE, description: text, required: true, custom: false, options }],
    });
    if (pit.stopOf(sessionID)?.key === stop.key) pit.addQuestion(id, { sessionID, hasOptions });
    else await close(sessionID, id);
  }

  // It's already closed when the user answered it.
  const close = (sessionID: string, id: string) => sessions.form.cancel({ sessionID, formID: id }).catch(() => {});

  function ask(sessionID: string, stop: Stop): () => void {
    // Without the question the line above the message box is still there.
    void show(sessionID, stop, false).catch(() => {});
    return () => pit.takeQuestionsOf(sessionID).forEach((id) => void close(sessionID, id));
  }

  async function showAgain(sessionID: string, hasOptions: boolean): Promise<void> {
    const stop = pit.stopOf(sessionID);
    if (stop) await show(sessionID, stop, hasOptions);
  }

  /** The user chose an option. */
  async function hearReply(id: string, answer: Record<string, unknown>): Promise<void> {
    const question = pit.takeQuestion(id);
    if (!question) return;
    const { sessionID } = question;
    switch (answer[FIELD]) {
      case OPTIONS:
        return showAgain(sessionID, true);
      case WAIT:
        return showAgain(sessionID, false);
      case GO_ON:
        return pit.goOn();
      case CANCEL:
        await sessions.interrupt({ sessionID });
    }
  }

  /**
   * The question was closed. By the user with Esc: the first time it shows the options, and the
   * second time it cancels the request, as Esc does with one that runs. Or by a client that can't ask.
   */
  async function hearCancel(id: string): Promise<void> {
    const question = pit.takeQuestion(id);
    if (!question) return;
    const { sessionID, hasOptions } = question;
    const { state } = await sessions.form.get({ sessionID, formID: id }).catch(() => ({ state: { message: "gone" } }));
    if (state.message !== undefined) return;
    // A stop by hand has only one step.
    if (hasOptions || !pit.stopOf(sessionID)?.limit) await sessions.interrupt({ sessionID });
    else await showAgain(sessionID, true);
  }

  return { ask, hearReply, hearCancel };
}
