/**
 * The parts of OpenCode Desktop's plugin API (contract 1.22) that the window half uses. The
 * app ships the full types, but the `@opencode/plugin` this repo builds against doesn't.
 */

export type UiNode = unknown;
export type UiProps = Record<string, unknown>;

export interface Ui {
  col(props: UiProps, children?: UiNode[]): UiNode;
  row(props: UiProps, children?: UiNode[]): UiNode;
  text(content: string, props?: UiProps): UiNode;
  icon(name: string, props?: UiProps): UiNode;
  button(props: UiProps): UiNode;
  select(props: UiProps): UiNode;
  settingsRow(props: UiProps, control?: UiNode): UiNode;
}

export interface Signal<T extends unknown[] = []> {
  Connect(callback: (...args: T) => void): unknown;
}

export interface ScriptSignal extends Signal {
  Fire(): void;
  Version(): number;
}

export interface View {
  Memo(key: string, version: string, build: () => UiNode): UiNode;
}

export interface ServerResponse {
  ok: boolean;
  json?: unknown;
}

export interface Services {
  Server: {
    RpcAsync(id: string, method: string, input: object): Promise<ServerResponse>;
    OnEvent(prefix: string): Signal<[{ type: string; data: unknown }]>;
    Connected: Signal<[boolean]>;
  };
  Toast: { Show(spec: { title: string; description?: string; variant?: string; duration?: number }): unknown };
  Notifications: { Notify(spec: { id?: string; title: string; body?: string; sessionId?: string }): unknown };
}

export interface WindowContext {
  CreateSignal(): ScriptSignal;
  GetService<Name extends keyof Services>(name: Name): Services[Name];
  AddCommand(spec: { id: string; title: string; group?: string; run: () => void }): unknown;
  AddSlot(spec: { id: string; at: "composer.before"; render: (view: View, props: { sessionId?: string }) => UiNode }): unknown;
  AddSettingsPage(spec: { id: string; title: string; description?: string; icon?: string; render: (view: View) => UiNode }): unknown;
  Disposing: Signal<[]>;
}

/** The host's cooperative scheduler. Waiting costs nothing. */
export interface Task {
  delay(seconds: number, run: () => void): unknown;
  cancel(handle: unknown): void;
}
