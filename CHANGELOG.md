# Changelog

What changed for the people who use the plugin. The rules for the numbers are in [AGENTS.md](AGENTS.md).

## Unreleased

### Added

- When your plan's limits can't be read, it says so above the message box and with a notification: which provider, why, and that your work won't stop before a limit. For Claude it also says how to sign in again. It tries everything by itself first: it renews the login, asks again and takes Claude's limits from its replies. Only when nothing of that works for half a minute it tells you, and for a problem that can pass, like no network, when the last numbers are older than ten minutes. It goes away when the limits are read again. Only the chats that use that provider show it, and your requests leave as before. Providers that only have a balance are left out.

### Fixed

- A limit that has nothing to do with a request no longer stops it: ChatGPT's limits of a single model for who uses another one, NanoGPT's images, Copilot's completions and the tools of the GLM Coding Plan. They don't warn either, and the last three are no longer in the settings. If you have opencode-gauges, it needs its next version.

## 0.1.0 (2027-01-01)

The first version.

### Added

- Every agent stops after its current step when a limit of the plan reaches 97%, and goes on by itself when the limit resets.
- A request that the provider refuses, because the limit was used up before, waits for the reset and is tried again. It works also with a provider that doesn't tell how much is left, or that says when to try again only in words.
- The agents go on earlier when the limit is back before its reset, and a click or `/pitstop` tries again at once. A restart of OpenCode doesn't lose the wait.
- Nothing is asked when it happens: the settings already say what to do. A stopped session says why, at what time it goes on and in how long, above the message box and, with opencode-gauges, in the Activity card. In the terminal the animation of a request that runs stands still.
- `/pitstop` stops the agents by hand and lets them go on.
- `/pitstop-settings`, or the page in the desktop app's settings, has settings of their own for the 5-hour limit, the weekly one and every other: wait for the reset and go on, end the request or only warn, at which percentage, and how long to wait at most.
