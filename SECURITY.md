# Security

This plugin decides when your agents work, so a problem here matters.

## Report a problem

Please don't open a public issue. [Report it privately](https://github.com/Athanor-Lab/opencode-pitstop/security/advisories/new) and say what happens, how to repeat it and which version you have.

You get an answer on the same page. When the problem is confirmed, the fix comes out in a new version and the report is published with your name, if you want it there.

## Versions

Only the [latest version on npm](https://www.npmjs.com/package/opencode-pitstop) gets fixes.

## What the plugin promises

- From [opencode-gauges](https://github.com/Athanor-Lab/opencode-gauges) it takes percentages, reset times and why they couldn't be read, and nothing else. Where you have that plugin, this one never reads a sign-in, also when that one doesn't answer.
- Where you don't, the reader of opencode-gauges runs inside this plugin. It reads the sign-in that is saved for a provider and sends it only to that provider, to ask how much is left. It can't reach your sessions: of Claude's replies it only gets the limits that come along with them. Its version is fixed, so a new one comes only with a new version of this plugin.
- It makes no other network requests, and never reads what you write or what the agents answer.
- It saves only its settings and times, in `~/.local/state/opencode-pitstop`.
- When something is unclear, the agents go on: a broken answer never leaves them waiting.

Anything that breaks one of these is a security problem.
