# Changelog

What changed for the people who use the plugin. The rules for the numbers are in [AGENTS.md](AGENTS.md).

## Unreleased

## 0.1.0 (2026-12-31)

The first version.

### Added

- Every agent stops after its current step when a limit of the plan reaches 97%, and goes on by itself when the limit resets.
- A line above the message box tells why they wait, until when and how many they are, with a button to go on at once. It's in the terminal and in the desktop app.
- `/pitstop` stops the agents by hand and lets them go on.
- `/pitstop-settings`, or the page in the desktop app's settings, chooses when they stop and how long they can wait.
