<div align="center">

# Pit stop for OpenCode

**Your agents stop just before the plan's limit runs out, and go on by themselves when it resets.**<br>
No task cut in half, no "continue" to type at three in the morning.

[![OpenCode V2](https://img.shields.io/badge/OpenCode-V2-0D9373)](https://opencode.ai)
[![Terminal and desktop](https://img.shields.io/badge/works_in-terminal_%2B_desktop-3b5bfd)](#install)
[![npm](https://img.shields.io/npm/v/opencode-pitstop?color=cb3837)](https://www.npmjs.com/package/opencode-pitstop)
[![MIT license](https://img.shields.io/badge/license-MIT-7fd88f)](https://github.com/Athanor-Lab/opencode-pitstop/blob/master/LICENSE)

<img src="https://raw.githubusercontent.com/Athanor-Lab/opencode-pitstop/master/assets/desktop.png" alt="A stopped request in the chat: Your request has been stopped until 22:51. Claude's 5-hour limit is almost used up. You don't have to do anything: it goes on by itself. Below, Show the options, only if you don't want to wait" width="740">

</div>

## What it does

- **Stops in time.** At 97% of a limit, each agent finishes its current step and waits. Subagents too. The files stay as the last step left them, and nothing fails.
- **Goes on by itself.** When the limit resets, every agent starts again from where it was. You don't have to be there.
- **Warns you first,** 7 points before the stop.
- **Asks nothing of you.** The chat says "Your request has been stopped until 14:00", and that it goes on by itself. Nothing spins as if it was working. If you don't want to wait, **Show the options** lets it go on at once or cancels it.
- **Stops when you say so.** `/pitstop` holds everything while you close the laptop or change network, and `/pitstop` again lets it go.

## Install

It needs [opencode-gauges](https://github.com/Athanor-Lab/opencode-gauges), which reads how much is left with 40 providers, Claude, ChatGPT and Copilot among them. Add both:

```sh
opencode plugin add opencode-gauges
opencode plugin add opencode-pitstop
```

That's all. In the desktop app, choose **Enable** when it asks. Requires OpenCode 2.5.1 or later, and 2.6.7 or later for the desktop app.

## Commands

| Command | What it does |
| --- | --- |
| `/pitstop` | Stops the agents after their current step, or lets them go on |
| `/pitstop-settings` | Chooses when they stop by themselves, and what each limit does |

In the desktop app they are in the command palette, and the choices are in **Settings > Pit stop**. A choice holds in every window.

## When it stops, and when it doesn't

- It stops at a limit that has a percentage and a reset time. A balance in dollars has neither, so it never stops for one.
- It stops for a limit that resets within 24 hours. A weekly limit that resets in four days only warns you, because nobody wants an agent that sleeps until Tuesday.
- **Each limit can have its own rule:** the 5-hour one, the weekly one, or the one of a single model. In `/pitstop-settings` choose whether it stops within 24 hours of its reset, always, or never and only warns.
- A limit that counts one model only stops the agents that use that model.
- Enter never spends what is left by mistake: the first option is always to keep waiting. Esc shows the options, and a second Esc cancels the request.
- After you let them go on, they aren't stopped again for the same limit until it resets.
- When the numbers can't be read, the agents go on.
- With `opencode run`, where nobody can answer, it waits for the reset and then finishes.

## Good to know

- **After a long stop the first step costs more.** Providers forget a conversation after a while, from minutes to an hour, and then it has to be sent again in full. It's the same when you come back to an old session.
- OpenCode has to stay open, and the computer awake. If it slept through the reset, the agents go on when it wakes up.
- A stop by hand survives a restart of OpenCode.
- It never sees your sign-ins, and makes no network requests. It asks opencode-gauges for percentages and reset times, and saves its settings in `~/.local/state/opencode-pitstop`.

## Contributing

Bugs and ideas are welcome in the [issues](https://github.com/Athanor-Lab/opencode-pitstop/issues). See [CONTRIBUTING.md](https://github.com/Athanor-Lab/opencode-pitstop/blob/master/CONTRIBUTING.md) to change the code, and [CHANGELOG.md](https://github.com/Athanor-Lab/opencode-pitstop/blob/master/CHANGELOG.md) for what's new.

[MIT](https://github.com/Athanor-Lab/opencode-pitstop/blob/master/LICENSE)
