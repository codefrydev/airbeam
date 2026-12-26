import { createId, normalizePin } from "./pairing.js";
import type { DeviceInfo, SharingMode, SignalMessage } from "./types.js";

export type SessionPhase =
  | "idle"
  | "pairing"
  | "connecting"
  | "streaming"
  | "paused"
  | "ended"
  | "error";

export interface SessionState {
  phase: SessionPhase;
  sessionId: string | null;
  expectedPin: string;
  peer: DeviceInfo | null;
  mode: SharingMode | null;
  lastError: string | null;
}

export function createInitialSessionState(expectedPin: string): SessionState {
  return {
    phase: "idle",
    sessionId: null,
    expectedPin: normalizePin(expectedPin),
    peer: null,
    mode: null,
    lastError: null,
  };
}

/**
 * Pure receiver-side state reducer for validating pairing PINs and
 * driving clean session lifecycle transitions.
 */
export function reduceReceiverSignal(
  state: SessionState,
  receiver: DeviceInfo,
  message: SignalMessage
): { nextState: SessionState; reply?: SignalMessage } {
  switch (message.type) {
    case "pair_request": {
      if (normalizePin(message.pin) !== state.expectedPin) {
        return {
          nextState: {
            ...state,
            phase: "idle",
            lastError: "Incorrect PIN code",
          },
          reply: {
            type: "pair_reject",
            reason: "Incorrect PIN code. Check the 6-digit code shown on the TV.",
          },
        };
      }
      const sessionId = createId("sess");
      return {
        nextState: {
          ...state,
          phase: "connecting",
          sessionId,
          peer: message.from,
          lastError: null,
        },
        reply: {
          type: "pair_accept",
          sessionId,
          receiver,
        },
      };
    }

    case "session_start": {
      if (state.sessionId && message.sessionId !== state.sessionId) {
        return { nextState: state };
      }
      return {
        nextState: {
          ...state,
          phase: "streaming",
          mode: message.mode,
          lastError: null,
        },
      };
    }

    case "session_pause": {
      if (state.phase !== "streaming") return { nextState: state };
      return { nextState: { ...state, phase: "paused" } };
    }

    case "session_resume": {
      if (state.phase !== "paused") return { nextState: state };
      return { nextState: { ...state, phase: "streaming" } };
    }

    case "session_stop": {
      return {
        nextState: {
          ...state,
          phase: "idle",
          sessionId: null,
          peer: null,
          mode: null,
          lastError: null,
        },
      };
    }

    case "ping": {
      return {
        nextState: state,
        reply: { type: "pong", ts: message.ts },
      };
    }

    default:
      return { nextState: state };
  }
}
