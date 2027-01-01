/** @jsxImportSource @opentui/solid */
import { usePlugin } from "@opencode/plugin/tui";
import { createSignal, Show } from "solid-js";
import type { Status, Stop } from "./types.js";
import { lineOf, shortOf } from "./words.js";

const BADGE = " PIT STOP ";
const GO_ON = "go on now";

/** The line above the message box while requests wait. A click lets them go. */
export function Bar(props: { status: Status; now: number; shown: readonly string[]; onGoOn: () => void }) {
  const context = usePlugin();
  const [isHovered, setHovered] = createSignal(false);
  const line = () => lineOf(props.status, props.now, props.shown);
  const colors = () => context.theme.text;
  return (
    <Show when={line()}>
      {(current) => (
        <box
          flexDirection="row"
          gap={1}
          paddingLeft={2}
          paddingRight={2}
          paddingBottom={1}
          onMouseOver={() => setHovered(true)}
          onMouseOut={() => setHovered(false)}
          onMouseUp={() => current().isStop && props.onGoOn()}
        >
          <Show when={current().isStop}>
            <text flexShrink={0} fg={context.theme.background.base} bg={colors().feedback.warning.base}>
              <b>{BADGE}</b>
            </text>
          </Show>
          <text flexGrow={1} flexShrink={1} wrapMode="word" fg={current().isStop ? colors().base : colors().muted}>
            {current().text}
          </text>
          <Show when={current().isStop}>
            <text flexShrink={0} fg={isHovered() ? colors().base : colors().feedback.warning.base}>
              <u>{GO_ON}</u>
            </text>
          </Show>
        </box>
      )}
    </Show>
  );
}

/** In the place where OpenCode moves something as long as a request runs. This one stands still. */
export function Still(props: { stop: Stop | undefined; now: number }) {
  const context = usePlugin();
  const colors = () => context.theme.text;
  return (
    <box flexDirection="row" gap={1} flexGrow={1} flexShrink={1} minWidth={0} marginLeft={1}>
      <Show when={props.stop}>
        {(stop) => (
          <text flexShrink={1} wrapMode="none" truncate fg={colors().feedback.warning.base}>
            {`\u2016 ${shortOf(stop(), props.now)}`}
          </text>
        )}
      </Show>
      <text flexShrink={0} fg={colors().base}>
        esc <span style={{ fg: colors().muted }}>interrupt</span>
      </text>
    </box>
  );
}
