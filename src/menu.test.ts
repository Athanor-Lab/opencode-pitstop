import { expect, test } from "bun:test";
import { createMenu } from "./menu.js";
import { createPit, createShared } from "./pit.js";
import type { Change } from "./settings.js";

interface Shown {
  title: string;
  current?: unknown;
  options: Array<{ value: unknown; title: string; description?: string }>;
}

/** Opens the menu over a real pit. Each step picks an option by its title, and null is Esc. */
async function play(steps: Array<string | null>, isDead = false) {
  const pit = createPit({ file: null, shared: createShared() });
  const week = (label: string, percent: number) => ({ id: label, label, percent, resetsAtMs: Date.now() + 1e8, isSingleModel: false });
  await pit.look("claude-agent", async () => ({ provider: "Claude", limits: [week("Weekly \u00b7 all models", 24), week("Weekly \u00b7 Fable", 0)] }));
  const dialogs: Shown[] = [];
  const changes: Change[] = [];
  const open = createMenu({
    select: async <T>(dialog: { title: string; current?: T; options: Array<{ value: T; title: string; description?: string }> }) => {
      dialogs.push(dialog);
      const step = steps.shift() ?? null;
      const option = dialog.options.find(({ title }) => title === step);
      if (step !== null && !option) throw new Error(`"${step}" isn't in ${dialog.options.map(({ title }) => title).join(", ")}`);
      return option?.value;
    },
    read: async () => (isDead ? null : pit.status()),
    change: async (change) => (changes.push(change), await pit.change(change), pit.status()),
  });
  await open();
  const list = (index: number) => dialogs.at(index)!.options.map(({ title, description }) => `${title}: ${description}`);
  return { dialogs, changes, list, pit };
}

test("one list with every setting and its value", async () => {
  const { list, changes } = await play([null]);
  expect(list(0)).toEqual([
    "5-hour limit: stops at 97%, then goes on",
    "Weekly limit: stops at 97%, waits up to 24h",
    "Weekly limit for Fable: same as the weekly limit",
    "Warn me: 7 points before",
    // Never the first one: an Enter too many would turn it off.
    "Pit stop: on",
  ]);
  expect(changes).toEqual([]);
});

test("the 5-hour and the weekly limit are changed each on its own, until Esc", async () => {
  const { list, dialogs, pit } = await play([
    "5-hour limit", "Stop", "At 90%", null,
    "Weekly limit", "When it's almost used up", "End the request", null,
    null,
  ]);
  expect(list(-1).slice(0, 3)).toEqual([
    "5-hour limit: stops at 90%, then goes on",
    "Weekly limit: ends requests at 97%",
    "Weekly limit for Fable: same as the weekly limit",
  ]);
  // The list comes back where it was.
  expect(dialogs.at(-1)!.current).toBe("limit weekly");
  expect(pit.status().settings.limits).toEqual({ "5-hour": { stopAt: 90 }, weekly: { action: "end" } });
});

test("a limit shows only what counts for it", async () => {
  const titles = async (...steps: string[]) => (await play([...steps, null, null])).dialogs.at(-2)!.options.map(({ title }) => title);
  expect(await titles("5-hour limit")).toEqual(["When it's almost used up", "Stop"]);
  expect(await titles("Weekly limit")).toEqual(["When it's almost used up", "Stop", "Wait for a reset"]);
  expect(await titles("Weekly limit for Fable", "When it's almost used up", "Don't stop, only warn me")).toEqual([
    "When it's almost used up",
    "Counts as almost used up",
    "Do the same as the weekly limit",
  ]);
});

test("waits as long as it takes, and a limit goes back to following the weekly one", async () => {
  const { pit, list } = await play([
    "Weekly limit for Fable", "Wait for a reset", "As long as it takes", null,
    "Weekly limit for Fable", "Do the same as the weekly limit", null,
    null,
  ]);
  expect(list(4)[2]).toBe("Weekly limit for Fable: stops at 97%, then goes on");
  expect(pit.status().settings.limits).toEqual({});
});

test("when it's off there is only the way to turn it on, and Esc in a choice changes nothing", async () => {
  const { list, changes } = await play(["Warn me", null, "Pit stop", null]);
  expect(list(-1)).toEqual(["Pit stop: off, stops only with /pitstop"]);
  expect(changes).toEqual([{ isOn: false }]);
});

test("without the server part nothing opens", async () => {
  expect((await play([], true)).dialogs).toEqual([]);
});
