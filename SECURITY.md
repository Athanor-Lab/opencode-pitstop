# Security

This plugin decides when your agents work, so a problem here matters.

## Report a problem

Please don't open a public issue. [Report it privately](https://github.com/Athanor-Lab/opencode-pitstop/security/advisories/new) and say what happens, how to repeat it and which version you have.

You get an answer on the same page. When the problem is confirmed, the fix comes out in a new version and the report is published with your name, if you want it there.

## Versions

Only the [latest version on npm](https://www.npmjs.com/package/opencode-pitstop) gets fixes.

## What the plugin promises

- It never sees a sign-in. It asks [opencode-gauges](https://github.com/Athanor-Lab/opencode-gauges) for percentages and reset times, and nothing else.
- It makes no network requests of its own, and never reads what you write or what the agents answer.
- It saves only its settings and times, in `~/.local/state/opencode-pitstop`.
- When something is unclear, the agents go on: a broken answer never leaves them waiting.

Anything that breaks one of these is a security problem.
