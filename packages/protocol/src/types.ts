export type DeviceRole = "sender" | "receiver";

export type DevicePlatform =
  | "windows"
  | "macos"
  | "linux"
  | "android"
  | "android-tv"
  | "ios"
  | "web"
  | "smart-tv";

export type SharingMode =
  | "screen"
  | "window"
  | "camera"
  | "media"
  | "photos"
  | "url"
  | "text";

export type QualityPresetId = "auto" | "720p30" | "1080p30" | "1080p60" | "4k30";

export interface QualityPreset {
  id: QualityPresetId;
  label: string;
  shortLabel: string;
  width?: number;
  height?: number;
  frameRate: number;
  maxBitrateKbps: number;
}

export interface DeviceInfo {
  id: string;
  name: string;
  role: DeviceRole;
  platform: DevicePlatform;
  host: string;
  port: number;
  version: string;
  lastSeen?: number;
}

export interface SessionStats {
  width: number;
  height: number;
  fps: number;
  rttMs: number;
  bitrateKbps: number;
  packetLossPct?: number;
}

export interface MediaCastPayload {
  url: string;
  title: string;
  mimeType: string;
  kind: "video" | "audio" | "image";
  autoplay?: boolean;
  startAtSec?: number;
}

export interface PhotoSlideItem {
  url: string;
  title?: string;
}

export type SignalMessage =
  | {
      type: "hello";
      device: DeviceInfo;
      pin?: string;
    }
  | {
      type: "pair_request";
      from: DeviceInfo;
      pin: string;
    }
  | {
      type: "pair_accept";
      sessionId: string;
      receiver: DeviceInfo;
    }
  | {
      type: "pair_reject";
      reason: string;
    }
  | {
      type: "rtc_offer";
      sessionId: string;
      sdp: RTCSessionDescriptionInit;
      mode: SharingMode;
    }
  | {
      type: "rtc_answer";
      sessionId: string;
      sdp: RTCSessionDescriptionInit;
    }
  | {
      type: "rtc_ice";
      sessionId: string;
      candidate: RTCIceCandidateInit;
    }
  | {
      type: "session_start";
      sessionId: string;
      mode: SharingMode;
      quality: QualityPresetId;
      senderName: string;
    }
  | {
      type: "session_pause";
      sessionId: string;
    }
  | {
      type: "session_resume";
      sessionId: string;
    }
  | {
      type: "session_stop";
      sessionId: string;
      reason?: string;
    }
  | {
      type: "quality_update";
      sessionId: string;
      quality: QualityPresetId;
    }
  | {
      type: "stats_report";
      sessionId: string;
      stats: SessionStats;
    }
  | {
      type: "cast_media";
      sessionId: string;
      media: MediaCastPayload;
    }
  | {
      type: "cast_photos";
      sessionId: string;
      items: PhotoSlideItem[];
      activeIndex: number;
      intervalSec?: number;
    }
  | {
      type: "media_control";
      sessionId: string;
      action: "play" | "pause" | "seek" | "volume" | "mute" | "next" | "prev";
      value?: number;
    }
  | {
      type: "cast_url";
      sessionId: string;
      url: string;
      title?: string;
    }
  | {
      type: "cast_text";
      sessionId: string;
      text: string;
      label?: string;
    }
  | {
      type: "ping";
      ts: number;
    }
  | {
      type: "pong";
      ts: number;
    }
  | {
      type: "error";
      code: string;
      message: string;
    };

export function isSignalMessage(value: unknown): value is SignalMessage {
  if (!value || typeof value !== "object") return false;
  const candidate = value as Record<string, unknown>;
  return typeof candidate.type === "string" && candidate.type.length > 0;
}
