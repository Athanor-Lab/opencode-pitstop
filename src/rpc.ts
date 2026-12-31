import { Rpc } from "@opencode/plugin/rpc";
import { RPC_ID } from "./types.js";

const NOTHING = { type: "object", properties: {}, additionalProperties: false } as const;
const STATUS = {
  type: "object",
  properties: {
    settings: { type: "object" },
    stops: { type: "array" },
    warnings: { type: "array" },
    limits: { type: "array" },
    isBlind: { type: "boolean" },
  },
  required: ["settings", "stops", "warnings", "limits", "isBlind"],
} as const;

/** What the windows ask the server. Every method answers with the `Status` that follows. */
export const PitStop = Rpc.define({
  id: RPC_ID,
  methods: {
    status: { input: NOTHING, output: STATUS },
    /** Stops every session at its next request. */
    stop: { input: NOTHING, output: STATUS },
    /** Lets everyone go, also past the limits they were waiting for. */
    goOn: { input: NOTHING, output: STATUS },
    /** Changes the given settings, for every window. */
    change: {
      input: {
        type: "object",
        properties: {
          isOn: { type: "boolean" },
          stopAt: { type: "number" },
          /** By the limit's name. */
          rules: { type: "object", additionalProperties: { enum: ["soon", "always", "never"] } },
        },
        additionalProperties: false,
      },
      output: STATUS,
    },
  },
  events: { changed: { schema: STATUS } },
});

/** The part of opencode-gauges that is used here. */
export const Gauges = Rpc.define({
  id: "opencode-gauges",
  methods: {
    limits: {
      input: {
        type: "object",
        properties: { id: { type: "string" }, maxAgeMs: { type: ["number", "null"] } },
        required: ["id", "maxAgeMs"],
        additionalProperties: false,
      },
      output: { type: "object" },
    },
  },
  events: {},
});
