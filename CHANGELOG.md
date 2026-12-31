# Changelog

What changed for the people who use the plugin. The rules for the numbers are in [AGENTS.md](AGENTS.md).

## Unreleased

## 0.1.0 (2026-12-31)

The first version.

### Added

- Every agent stops after its current step when a limit of the plan reaches 97%, and goes on by itself when the limit resets.
- A stopped request says so in its chat: "Your request has been stopped until 14:00", and that there is nothing to do. The options to go on now or cancel it are one step further. OpenCode shows it as waiting, not as working, in the terminal, in the desktop app and in every other client.
- `/pitstop` stops the agents by hand and lets them go on.
- `/pitstop-settings`, or the page in the desktop app's settings, chooses when they stop, and a rule for each limit: stop if it resets within 24 hours, always stop, or only warn.
