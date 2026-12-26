import type { QualityPreset, QualityPresetId } from "./types.js";

export const QUALITY_PRESETS: Record<QualityPresetId, QualityPreset> = {
  auto: {
    id: "auto",
    label: "Auto (Adaptive)",
    shortLabel: "Auto",
    frameRate: 60,
    maxBitrateKbps: 12000,
  },
  "720p30": {
    id: "720p30",
    label: "720p · 30 fps",
    shortLabel: "720p",
    width: 1280,
    height: 720,
    frameRate: 30,
    maxBitrateKbps: 3500,
  },
  "1080p30": {
    id: "1080p30",
    label: "1080p · 30 fps",
    shortLabel: "1080p",
    width: 1920,
    height: 1080,
    frameRate: 30,
    maxBitrateKbps: 6500,
  },
  "1080p60": {
    id: "1080p60",
    label: "1080p · 60 fps",
    shortLabel: "1080p 60",
    width: 1920,
    height: 1080,
    frameRate: 60,
    maxBitrateKbps: 10000,
  },
  "4k30": {
    id: "4k30",
    label: "4K · 30 fps",
    shortLabel: "4K",
    width: 3840,
    height: 2160,
    frameRate: 30,
    maxBitrateKbps: 20000,
  },
};

export interface RtcConfigOptions {
  /** Optional custom STUN/TURN servers for cross-subnet or remote relay. */
  iceServers?: RTCIceServer[];
}

/**
 * LAN-first RTCConfiguration.
 * Leaving iceServers empty allows instant offline host-candidate connections on Wi-Fi.
 */
export function buildRtcConfiguration(options: RtcConfigOptions = {}): RTCConfiguration {
  return {
    iceServers: options.iceServers ?? [],
    bundlePolicy: "max-bundle",
    rtcpMuxPolicy: "require",
  };
}

/** Convert a quality preset into getDisplayMedia / getUserMedia video constraints. */
export function buildVideoConstraints(presetId: QualityPresetId): MediaTrackConstraints {
  const preset = QUALITY_PRESETS[presetId];
  const constraints: MediaTrackConstraints = {
    frameRate: { ideal: preset.frameRate, max: preset.frameRate },
  };
  if (preset.width && preset.height) {
    constraints.width = { ideal: preset.width, max: preset.width };
    constraints.height = { ideal: preset.height, max: preset.height };
  }
  return constraints;
}

/** Infer MIME kind for local media casting. */
export function inferMediaKind(filenameOrMime: string): "video" | "audio" | "image" | null {
  const value = filenameOrMime.toLowerCase();
  if (
    value.startsWith("video/") ||
    /\.(mp4|webm|mkv|mov|m4v|avi)$/i.test(value)
  ) {
    return "video";
  }
  if (
    value.startsWith("audio/") ||
    /\.(mp3|m4a|wav|aac|flac|ogg|opus)$/i.test(value)
  ) {
    return "audio";
  }
  if (
    value.startsWith("image/") ||
    /\.(jpg|jpeg|png|webp|gif|heic|svg)$/i.test(value)
  ) {
    return "image";
  }
  return null;
}
