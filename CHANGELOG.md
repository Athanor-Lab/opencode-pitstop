# Changelog

What changed for the people who use the plugin. The rules for the numbers are in [AGENTS.md](AGENTS.md).

## Unreleased

## 0.1.0 (2026-12-31)

The first version.

### Added

- Every agent stops after its current step when a limit of the plan reaches 97%, and goes on by itself when the limit resets.
- A request that the provider refuses, because the limit was used up before, waits for the reset and is tried again. It works also with a provider that doesn't tell how much is left, or that says when to try again only in words.
- The agents go on earlier when the limit is back before its reset, and a click or `/pitstop` tries again at once. A restart of OpenCode doesn't lose the wait.
- Nothing is asked when it happens: the settings already say what to do. A stopped session says why, at what time it goes on and in how long, above the message box and, with opencode-gauges, in the Activity card. In the terminal the animation of a request that runs stands still.
- `/pitstop` stops the agents by hand and lets them go on.
- `/pitstop-settings`, or the page in the desktop app's settings, has settings of their own for the 5-hour limit, the weekly one and every other: wait for the reset and go on, end the request or only warn, at which percentage, and how long to wait at most.
