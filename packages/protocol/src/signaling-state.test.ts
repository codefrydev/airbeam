import { describe, expect, it } from "vitest";
import { RELEASE_ASSET_RULES } from "@airbeam/brand";
import {
  buildSignalingWsUrl,
  createInitialSessionState,
  decodePairingInput,
  encodePairingUri,
  encodeWebSenderQrUrl,
  formatPin,
  generatePin,
  inferMediaKind,
  isValidPin,
  reduceReceiverSignal,
  type DeviceInfo,
} from "./index.js";

const mockReceiver: DeviceInfo = {
  id: "tv_1",
  name: "Living Room TV",
  role: "receiver",
  platform: "android-tv",
  host: "192.168.1.42",
  port: 8765,
  version: "1.0.0",
};

const mockSender: DeviceInfo = {
  id: "mac_1",
  name: "MacBook Pro",
  role: "sender",
  platform: "macos",
  host: "192.168.1.18",
  port: 0,
  version: "1.0.0",
};

describe("pairing helpers", () => {
  it("generates and validates 6-digit PINs", () => {
    const pin = generatePin();
    expect(isValidPin(pin)).toBe(true);
    expect(formatPin(pin)).toMatch(/^\d{3} \d{3}$/);
    expect(isValidPin("12345")).toBe(false);
    expect(isValidPin("abcdef")).toBe(false);
  });

  it("round-trips airbeam:// pairing URIs", () => {
    const uri = encodePairingUri({
      host: "192.168.1.42",
      port: 8765,
      pin: "482910",
      name: "Living Room TV",
    });
    expect(uri).toContain("airbeam://pair?");
    expect(decodePairingInput(uri)).toEqual({
      host: "192.168.1.42",
      port: 8765,
      pin: "482910",
      name: "Living Room TV",
    });
  });

  it("round-trips Web Sender QR URLs", () => {
    const url = encodeWebSenderQrUrl(
      { host: "10.0.0.5", port: 8765, pin: "112233", name: "Studio TV" },
      "https://example.github.io/airbeam/app/"
    );
    expect(url).toContain("https://example.github.io/airbeam/app/#/send?");
    expect(decodePairingInput(url)).toEqual({
      host: "10.0.0.5",
      port: 8765,
      pin: "112233",
      name: "Studio TV",
    });
  });

  it("builds WebSocket signaling URLs cleanly", () => {
    expect(buildSignalingWsUrl("192.168.1.10")).toBe("ws://192.168.1.10:8765/ws");
    expect(buildSignalingWsUrl("192.168.1.10:9000")).toBe("ws://192.168.1.10:9000/ws");
  });
});

describe("media kind detection", () => {
  it("classifies video, audio, and image files accurately", () => {
    expect(inferMediaKind("holiday.mp4")).toBe("video");
    expect(inferMediaKind("video/webm")).toBe("video");
    expect(inferMediaKind("podcast.mp3")).toBe("audio");
    expect(inferMediaKind("photo.heic")).toBe("image");
    expect(inferMediaKind("notes.pdf")).toBeNull();
  });
});

describe("receiver signaling state machine", () => {
  it("rejects wrong PIN and keeps idle phase", () => {
    const state = createInitialSessionState("654321");
    const result = reduceReceiverSignal(state, mockReceiver, {
      type: "pair_request",
      from: mockSender,
      pin: "000000",
    });
    expect(result.nextState.phase).toBe("idle");
    expect(result.reply?.type).toBe("pair_reject");
  });

  it("accepts matching PIN and transitions through streaming, paused, and stopped", () => {
    const initial = createInitialSessionState("654321");

    const paired = reduceReceiverSignal(initial, mockReceiver, {
      type: "pair_request",
      from: mockSender,
      pin: "654321",
    });
    expect(paired.nextState.phase).toBe("connecting");
    expect(paired.reply?.type).toBe("pair_accept");
    const sessionId = paired.nextState.sessionId!;

    const started = reduceReceiverSignal(paired.nextState, mockReceiver, {
      type: "session_start",
      sessionId,
      mode: "screen",
      quality: "1080p60",
      senderName: mockSender.name,
    });
    expect(started.nextState.phase).toBe("streaming");
    expect(started.nextState.mode).toBe("screen");

    const paused = reduceReceiverSignal(started.nextState, mockReceiver, {
      type: "session_pause",
      sessionId,
    });
    expect(paused.nextState.phase).toBe("paused");

    const resumed = reduceReceiverSignal(paused.nextState, mockReceiver, {
      type: "session_resume",
      sessionId,
    });
    expect(resumed.nextState.phase).toBe("streaming");

    const stopped = reduceReceiverSignal(resumed.nextState, mockReceiver, {
      type: "session_stop",
      sessionId,
    });
    expect(stopped.nextState.phase).toBe("idle");
    expect(stopped.nextState.sessionId).toBeNull();
  });
});

describe("release asset matching rules", () => {
  it("maps Android TV and Android Mobile APKs distinctly without collision", () => {
    const tvRule = RELEASE_ASSET_RULES.find((r) => r.key === "android-tv")!;
    const mobileRule = RELEASE_ASSET_RULES.find((r) => r.key === "android-mobile")!;
    expect(tvRule.pattern.test("AirBeam-AndroidTV.apk")).toBe(true);
    expect(mobileRule.pattern.test("AirBeam-AndroidTV.apk")).toBe(false);
    expect(mobileRule.pattern.test("AirBeam-Android.apk")).toBe(true);
    expect(tvRule.pattern.test("AirBeam-Android.apk")).toBe(false);
  });
});
