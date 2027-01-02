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
    ended: { type: ["object", "null"] },
    isBlind: { type: "boolean" },
    unread: { type: "array" },
  },
  required: ["settings", "stops", "warnings", "limits", "ended", "isBlind", "unread"],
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
          warnBefore: { type: "number" },
          /** By the limit's kind. Null takes it back to what it does by itself. */
          limits: {
            type: "object",
            additionalProperties: {
              type: ["object", "null"],
              properties: {
                action: { enum: ["wait", "end", "warn"] },
                stopAt: { type: "number" },
                maxWaitHours: { type: ["number", "null"] },
              },
              additionalProperties: false,
            },
          },
        },
        additionalProperties: false,
      },
      output: STATUS,
    },
  },
  events: { changed: { schema: STATUS } },
});

export const GAUGES_ID = "opencode-gauges";
/** The part of opencode-gauges that is used here. */
export const Gauges = Rpc.define({
  id: GAUGES_ID,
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
