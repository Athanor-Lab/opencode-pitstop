# Contributing

Bugs and ideas are welcome in the [issues](https://github.com/Athanor-Lab/opencode-pitstop/issues). For a security problem, see [SECURITY.md](SECURITY.md) instead.

To change the code:

1. Clone the repository, run `bun install`, and list its folder under `plugins` in `~/.config/opencode/opencode.jsonc`. OpenCode loads the TypeScript source. Run the tests with `bun run test`, not `bun test`.
2. Make one change at a time, with a test that fails without it.
3. Add a line to the `Unreleased` section of [CHANGELOG.md](CHANGELOG.md) when people who use the plugin will notice.
4. Open a pull request against `master`. The tests run on Linux and macOS, and they have to pass.

For a big change, open an issue first, so that nobody works for nothing. The rules for versions and releases are in [AGENTS.md](AGENTS.md).
