import { expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { DEFAULT_LIMIT, DEFAULT_SETTINGS } from "./types.js";

const ROOT = join(import.meta.dir, "..");
const read = (file: string) => Bun.file(join(ROOT, file)).text();
/** Catalogs show the README away from the repository, so its links are whole. */
const OWN = /https:\/\/(?:github\.com\/Athanor-Lab\/opencode-pitstop\/blob|raw\.githubusercontent\.com\/Athanor-Lab\/opencode-pitstop)\/master\/([^)"#\s]+)/g;

test("the README's links and images are there", async () => {
  const links = [...(await read("README.md")).matchAll(OWN)];
  expect(links.length).toBeGreaterThan(4);
  for (const [link, file] of links) expect([link, existsSync(join(ROOT, file!))]).toEqual([link, true]);
});

test("the README tells the default settings", async () => {
  const text = await read("README.md");
  expect(text).toContain(`At ${DEFAULT_LIMIT.stopAt}% of a limit`);
  expect(text).toContain(`within ${DEFAULT_LIMIT.maxWaitHours} hours`);
  expect(text).toContain(`${DEFAULT_SETTINGS.warnBefore} points before`);
});

test("the changelog tells about the version in package.json", async () => {
  const { version } = JSON.parse(await read("package.json"));
  const notes = (of: string) => Bun.spawnSync([join(ROOT, ".github/scripts/release-notes.sh"), of]);
  expect(notes(version).exitCode).toBe(0);
  expect(notes(version).stdout.toString()).toMatch(/^\S/);
  expect(notes("9.9.9").exitCode).toBe(1);
});
