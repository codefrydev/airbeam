import { useEffect, useMemo, useRef, useState } from "react";
import { BRAND } from "@airbeam/brand";
import {
  buildRtcConfiguration,
  buildSignalingWsUrl,
  buildVideoConstraints,
  createId,
  decodePairingInput,
  inferMediaKind,
  isSignalMessage,
  isValidPin,
  normalizePin,
  QUALITY_PRESETS,
  type DeviceInfo,
  type QualityPresetId,
  type SessionStats,
  type SharingMode,
  type SignalMessage,
} from "@airbeam/protocol";
import {
  BrandMark,
  IconCamera,
  IconFilm,
  IconImage,
  IconLink,
  IconPause,
  IconPlay,
  IconScreen,
  IconStop,
  IconText,
} from "@airbeam/ui";

type ConnectionState = "disconnected" | "connecting" | "connected" | "streaming" | "error";

interface MobileDiscoveredTv {
  host: string;
  name: string;
  model?: string | null;
  port: number;
  hasAirBeam: boolean;
  hasCast: boolean;
  platform: string;
}

declare global {
  interface Window {
    AirBeamMobile?: {
      getLocalIp?: () => string;
      startDiscovery?: () => void;
      castUrl?: (host: string, url: string, contentType: string, title: string) => void;
      stopCast?: () => void;
    };
    onAirBeamTvsFound?: (tvs: MobileDiscoveredTv[]) => void;
    onAirBeamCastResult?: (res: { ok: boolean; error?: string | null }) => void;
  }
}

const MODES: { id: SharingMode; title: string; subtitle: string; icon: typeof IconScreen }[] = [
  { id: "screen", title: "Screen", subtitle: "Full display & audio", icon: IconScreen },
  { id: "camera", title: "Camera", subtitle: "Live camera & mic", icon: IconCamera },
  { id: "media", title: "Video / Audio", subtitle: "Cast local or URL", icon: IconFilm },
  { id: "photos", title: "Photos", subtitle: "Slideshow viewer", icon: IconImage },
  { id: "url", title: "Web Link", subtitle: "Open URL on TV", icon: IconLink },
  { id: "text", title: "Quick Text", subtitle: "Show note / clipboard", icon: IconText },
];

export function WebSender() {
  const [host, setHost] = useState("");
  const [port, setPort] = useState(String(BRAND.network.signalingPort));
  const [pin, setPin] = useState("");
  const [targetName, setTargetName] = useState<string | null>(null);

  const [mode, setMode] = useState<SharingMode>("screen");
  const [quality, setQuality] = useState<QualityPresetId>("1080p60");
  const [connState, setConnState] = useState<ConnectionState>("disconnected");
  const [statusMessage, setStatusMessage] = useState("Enter the TV address and 6-digit PIN.");
  const [paused, setPaused] = useState(false);

  const [urlInput, setUrlInput] = useState("https://");
  const [mediaUrlInput, setMediaUrlInput] = useState("");
  const [mediaTitle, setMediaTitle] = useState("");
  const [textInput, setTextInput] = useState("");
  const [stats, setStats] = useState<SessionStats | null>(null);
  const [isMobileApp, setIsMobileApp] = useState(false);
  const [nearbyTvs, setNearbyTvs] = useState<MobileDiscoveredTv[]>([]);
  const [scanningTvs, setScanningTvs] = useState(false);
  const [selectedCastTv, setSelectedCastTv] = useState<MobileDiscoveredTv | null>(null);
  const [directCasting, setDirectCasting] = useState(false);

  const previewRef = useRef<HTMLVideoElement | null>(null);
  const wsRef = useRef<WebSocket | null>(null);
  const pcRef = useRef<RTCPeerConnection | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const sessionIdRef = useRef<string | null>(null);
  const statsTimerRef = useRef<number | null>(null);

  const deviceInfo: DeviceInfo = useMemo(
    () => ({
      id: createId("sender"),
      name: navigator.platform ? `${navigator.platform} Browser` : "Web Sender",
      role: "sender",
      platform: "web",
      host: "local",
      port: 0,
      version: BRAND.version,
    }),
    []
  );

  // Pre-fill connection fields from QR scan URL params
  useEffect(() => {
    const parsed = decodePairingInput(window.location.href);
    if (parsed) {
      setHost(parsed.host);
      setPort(String(parsed.port));
      setPin(parsed.pin);
      setTargetName(parsed.name ?? null);
      setStatusMessage(`Ready to pair with ${parsed.name ?? parsed.host}.`);
    }
  }, []);

  // Wire Android Mobile native Wi-Fi TV auto-discovery & zero-APK Google Cast bridge
  useEffect(() => {
    if (!window.AirBeamMobile?.startDiscovery) return;
    setIsMobileApp(true);

    window.onAirBeamTvsFound = (tvs) => {
      if (Array.isArray(tvs)) {
        setNearbyTvs(tvs);
      }
      setScanningTvs(false);
    };

    window.onAirBeamCastResult = (res) => {
      if (res.ok) {
        setDirectCasting(true);
        setStatusMessage("Playing directly on your Google TV (no TV app needed!)");
      } else {
        setDirectCasting(false);
        setStatusMessage(res.error || "Could not cast to TV.");
      }
    };

    setScanningTvs(true);
    window.AirBeamMobile.startDiscovery();

    return () => {
      window.onAirBeamTvsFound = undefined;
      window.onAirBeamCastResult = undefined;
    };
  }, []);

  function scanMobileTvs() {
    if (!window.AirBeamMobile?.startDiscovery) return;
    setScanningTvs(true);
    window.AirBeamMobile.startDiscovery();
  }

  function handleMobileDirectCast(target: MobileDiscoveredTv, rawUrl: string) {
    const clean = rawUrl.trim();
    if (!/^https?:\/\//i.test(clean)) {
      setStatusMessage("Paste a direct http:// or https:// video, audio, or image URL.");
      return;
    }
    const lower = clean.toLowerCase();
    const contentType = lower.endsWith(".mp3")
      ? "audio/mpeg"
      : lower.endsWith(".png")
        ? "image/png"
        : lower.endsWith(".jpg") || lower.endsWith(".jpeg")
          ? "image/jpeg"
          : lower.endsWith(".webm")
            ? "video/webm"
            : "video/mp4";
    setStatusMessage(`Casting directly to ${target.name}...`);
    window.AirBeamMobile?.castUrl?.(target.host, clean, contentType, "AirBeam Mobile Cast");
  }

  useEffect(() => {
    return () => {
      cleanupAll();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function cleanupStream() {
    if (statsTimerRef.current) {
      window.clearInterval(statsTimerRef.current);
      statsTimerRef.current = null;
    }
    if (pcRef.current) {
      pcRef.current.close();
      pcRef.current = null;
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    if (previewRef.current) {
      previewRef.current.srcObject = null;
    }
    setPaused(false);
    setStats(null);
  }

  function cleanupAll() {
    cleanupStream();
    if (wsRef.current) {
      if (sessionIdRef.current && wsRef.current.readyState === WebSocket.OPEN) {
        sendSignal({ type: "session_stop", sessionId: sessionIdRef.current });
      }
      wsRef.current.close();
      wsRef.current = null;
    }
    sessionIdRef.current = null;
    setConnState("disconnected");
  }

  function sendSignal(msg: SignalMessage) {
    if (wsRef.current?.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify(msg));
    }
  }

  async function handleConnect() {
    const cleanHost = host.trim();
    const cleanPin = normalizePin(pin);
    if (!cleanHost) {
      setConnState("error");
      setStatusMessage("Please enter the TV IP address or hostname.");
      return;
    }
    if (!isValidPin(cleanPin)) {
      setConnState("error");
      setStatusMessage("Please enter the 6-digit pairing PIN shown on the TV.");
      return;
    }

    cleanupAll();
    setConnState("connecting");
    setStatusMessage(`Connecting to ${cleanHost}...`);

    try {
      const wsUrl = buildSignalingWsUrl(cleanHost, Number.parseInt(port, 10) || BRAND.network.signalingPort);
      const ws = new WebSocket(wsUrl);
      wsRef.current = ws;

      ws.onopen = () => {
        sendSignal({ type: "pair_request", from: deviceInfo, pin: cleanPin });
      };

      ws.onmessage = async (event) => {
        let parsed: unknown;
        try {
          parsed = JSON.parse(String(event.data));
        } catch {
          return;
        }
        if (!isSignalMessage(parsed)) return;

        switch (parsed.type) {
          case "pair_accept":
            sessionIdRef.current = parsed.sessionId;
            setTargetName(parsed.receiver.name);
            setConnState("connected");
            setStatusMessage(`Paired with ${parsed.receiver.name}. Choose a mode to share.`);
            break;
          case "pair_reject":
            setConnState("error");
            setStatusMessage(parsed.reason);
            ws.close();
            break;
          case "rtc_answer":
            if (pcRef.current) {
              await pcRef.current.setRemoteDescription(new RTCSessionDescription(parsed.sdp));
            }
            break;
          case "rtc_ice":
            if (pcRef.current && parsed.candidate) {
              await pcRef.current.addIceCandidate(new RTCIceCandidate(parsed.candidate)).catch(() => {});
            }
            break;
          case "session_stop":
            cleanupStream();
            setConnState("connected");
            setStatusMessage("Sharing stopped.");
            break;
        }
      };

      ws.onerror = () => {
        setConnState("error");
        setStatusMessage("Could not reach the TV. Verify both devices are on the same Wi-Fi.");
      };

      ws.onclose = () => {
        cleanupStream();
        setConnState((prev) => (prev === "error" ? prev : "disconnected"));
      };
    } catch {
      setConnState("error");
      setStatusMessage("Invalid connection address.");
    }
  }

  async function startLiveShare(targetMode: "screen" | "camera") {
    if (!sessionIdRef.current) {
      setStatusMessage("Connect to a TV first using the IP address and 6-digit PIN.");
      return;
    }

    cleanupStream();
    try {
      const videoConstraints = buildVideoConstraints(quality);
      const stream =
        targetMode === "screen"
          ? await navigator.mediaDevices.getDisplayMedia({
              video: videoConstraints,
              audio: true,
            })
          : await navigator.mediaDevices.getUserMedia({
              video: videoConstraints,
              audio: true,
            });

      streamRef.current = stream;
      if (previewRef.current) {
        previewRef.current.srcObject = stream;
        await previewRef.current.play().catch(() => {});
      }

      stream.getVideoTracks()[0]?.addEventListener("ended", () => {
        stopSharing();
      });

      const pc = new RTCPeerConnection(buildRtcConfiguration());
      pcRef.current = pc;

      stream.getTracks().forEach((track) => pc.addTrack(track, stream));

      pc.onicecandidate = (e) => {
        if (e.candidate && sessionIdRef.current) {
          sendSignal({
            type: "rtc_ice",
            sessionId: sessionIdRef.current,
            candidate: e.candidate.toJSON(),
          });
        }
      };

      const offer = await pc.createOffer();
      await pc.setLocalDescription(offer);

      sendSignal({
        type: "session_start",
        sessionId: sessionIdRef.current,
        mode: targetMode,
        quality,
        senderName: deviceInfo.name,
      });

      sendSignal({
        type: "rtc_offer",
        sessionId: sessionIdRef.current,
        sdp: offer,
        mode: targetMode,
      });

      setConnState("streaming");
      setStatusMessage(
        targetMode === "screen" ? `Mirroring screen to ${targetName ?? "TV"}` : `Streaming camera to ${targetName ?? "TV"}`
      );

      statsTimerRef.current = window.setInterval(async () => {
        if (!pcRef.current) return;
        const report = await pcRef.current.getStats();
        let width = 0;
        let height = 0;
        let fps = 0;
        let rttMs = 0;
        report.forEach((stat) => {
          if (stat.type === "outbound-rtp" && stat.kind === "video") {
            width = stat.frameWidth ?? width;
            height = stat.frameHeight ?? height;
            fps = Math.round(stat.framesPerSecond ?? fps);
          }
          if (stat.type === "candidate-pair" && stat.state === "succeeded" && stat.currentRoundTripTime) {
            rttMs = Math.round(stat.currentRoundTripTime * 1000);
          }
        });
        setStats({ width, height, fps, rttMs, bitrateKbps: 0 });
      }, 1500);
    } catch (err) {
      cleanupStream();
      setStatusMessage(err instanceof Error ? err.message : "Screen capture was cancelled.");
    }
  }

  function handleCastUrl() {
    if (!sessionIdRef.current) {
      setStatusMessage("Connect to a TV first.");
      return;
    }
    const trimmed = urlInput.trim();
    if (!/^https?:\/\//i.test(trimmed)) {
      setStatusMessage("Enter a valid URL starting with https:// or http://");
      return;
    }
    sendSignal({
      type: "cast_url",
      sessionId: sessionIdRef.current,
      url: trimmed,
      title: trimmed,
    });
    setStatusMessage(`Sent link to ${targetName ?? "TV"}.`);
  }

  function handleCastMediaUrl() {
    if (!sessionIdRef.current) {
      setStatusMessage("Connect to a TV first.");
      return;
    }
    const trimmed = mediaUrlInput.trim();
    if (!trimmed) {
      setStatusMessage("Paste a direct video, audio, or image URL.");
      return;
    }
    const kind = inferMediaKind(trimmed) ?? "video";
    sendSignal({
      type: "cast_media",
      sessionId: sessionIdRef.current,
      media: {
        url: trimmed,
        title: mediaTitle.trim() || "Shared Media",
        mimeType: kind === "audio" ? "audio/mpeg" : kind === "image" ? "image/jpeg" : "video/mp4",
        kind,
        autoplay: true,
      },
    });
    setStatusMessage(`Casting ${kind} to ${targetName ?? "TV"}.`);
  }

  function handleCastText() {
    if (!sessionIdRef.current) {
      setStatusMessage("Connect to a TV first.");
      return;
    }
    const trimmed = textInput.trim();
    if (!trimmed) return;
    sendSignal({
      type: "cast_text",
      sessionId: sessionIdRef.current,
      text: trimmed,
      label: deviceInfo.name,
    });
    setStatusMessage(`Displayed message on ${targetName ?? "TV"}.`);
  }

  function handleLocalPhotoUpload(files: FileList | null) {
    if (!files || !files.length || !sessionIdRef.current) return;
    const readers = Array.from(files)
      .slice(0, 8)
      .map(
        (file) =>
          new Promise<{ url: string; title: string }>((resolve, reject) => {
            const reader = new FileReader();
            reader.onload = () => resolve({ url: String(reader.result), title: file.name });
            reader.onerror = reject;
            reader.readAsDataURL(file);
          })
      );
    Promise.all(readers).then((items) => {
      if (!sessionIdRef.current) return;
      sendSignal({
        type: "cast_photos",
        sessionId: sessionIdRef.current,
        items,
        activeIndex: 0,
        intervalSec: 5,
      });
      setStatusMessage(`Started photo slideshow (${items.length} photo${items.length === 1 ? "" : "s"}).`);
    });
  }

  function togglePause() {
    if (!streamRef.current || !sessionIdRef.current) return;
    const nextPaused = !paused;
    streamRef.current.getVideoTracks().forEach((t) => {
      t.enabled = !nextPaused;
    });
    setPaused(nextPaused);
    sendSignal({
      type: nextPaused ? "session_pause" : "session_resume",
      sessionId: sessionIdRef.current,
    });
  }

  function stopSharing() {
    if (sessionIdRef.current) {
      sendSignal({ type: "session_stop", sessionId: sessionIdRef.current });
    }
    cleanupStream();
    if (connState === "streaming") {
      setConnState("connected");
      setStatusMessage(`Connected to ${targetName ?? "TV"}. Ready to share.`);
    }
  }

  const isConnected = connState === "connected" || connState === "streaming";
  const dotClass =
    connState === "streaming" || connState === "connected"
      ? "ab-dot ab-dot-live"
      : connState === "connecting"
        ? "ab-dot ab-dot-busy"
        : connState === "error"
          ? "ab-dot ab-dot-error"
          : "ab-dot";

  return (
    <div className="wa-shell">
      <header className="wa-nav">
        <a href="#/" className="wa-brand">
          <BrandMark size={22} />
          <span>{BRAND.name}</span>
          <span className="wa-sender-tag" style={{ color: "var(--ab-text-tertiary)", fontWeight: 400 }}>Sender</span>
        </a>
        <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
          <span className="ab-pill">
            <span className={dotClass} />
            {connState === "streaming"
              ? `Live · ${targetName ?? "TV"}`
              : connState === "connected"
                ? `Connected · ${targetName ?? "TV"}`
                : connState === "connecting"
                  ? "Pairing..."
                  : "Not connected"}
          </span>
          <a href="#/tv" className="ab-btn ab-btn-secondary ab-btn-sm">
            TV Mode
          </a>
        </div>
      </header>

      <main className="wa-main">
        <div className="wa-grid-2">
          <div style={{ display: "flex", flexDirection: "column", gap: 18 }}>
            {isMobileApp && (
              <section className="ab-card wa-panel">
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 12 }}>
                  <h2 style={{ margin: 0, fontSize: 16, fontWeight: 600 }}>Nearby TVs on Wi-Fi</h2>
                  <button className="ab-btn ab-btn-secondary ab-btn-sm" onClick={scanMobileTvs} disabled={scanningTvs}>
                    {scanningTvs ? "Scanning..." : "Refresh"}
                  </button>
                </div>

                {nearbyTvs.length === 0 ? (
                  <div style={{ fontSize: 13, color: "var(--ab-text-tertiary)", lineHeight: 1.5 }}>
                    {scanningTvs
                      ? "Looking for Google TV, Android TV, and AirBeam receivers on your Wi-Fi..."
                      : "No TVs detected yet. Tap Refresh to scan again, or enter the TV IP address below."}
                  </div>
                ) : (
                  <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                    {nearbyTvs.map((tv) => (
                      <button
                        key={tv.host}
                        className="ab-btn ab-btn-secondary"
                        style={{
                          justifyContent: "space-between",
                          borderRadius: 14,
                          padding: "12px 14px",
                          width: "100%",
                          borderColor: host === tv.host ? "var(--ab-accent)" : undefined,
                        }}
                        onClick={() => {
                          setHost(tv.host);
                          setPort(String(tv.hasAirBeam ? tv.port : BRAND.network.signalingPort));
                          setTargetName(tv.name);
                          setSelectedCastTv(tv.hasCast && !tv.hasAirBeam ? tv : null);
                          setStatusMessage(
                            tv.hasAirBeam
                              ? `Selected ${tv.name}. Enter the 6-digit PIN shown on the TV.`
                              : `Found ${tv.name} (${tv.host}) — ready for direct Google Cast.`
                          );
                        }}
                      >
                        <span style={{ textAlign: "left" }}>
                          <div style={{ fontSize: 14, fontWeight: 600, color: "var(--ab-text)" }}>{tv.name}</div>
                          <div style={{ fontSize: 11, color: "var(--ab-text-secondary)" }}>
                            {tv.host}
                            {tv.model ? ` · ${tv.model}` : ""}
                          </div>
                        </span>
                        <span className="ab-pill" style={{ fontSize: 11 }}>
                          <span className={tv.hasAirBeam ? "ab-dot ab-dot-live" : "ab-dot"} />
                          {tv.hasAirBeam ? "AirBeam Ready" : "Google TV · Cast"}
                        </span>
                      </button>
                    ))}
                  </div>
                )}

                {selectedCastTv && (
                  <div
                    style={{
                      marginTop: 12,
                      padding: 12,
                      borderRadius: 14,
                      background: "var(--ab-accent-soft)",
                      border: "1px solid rgba(41, 151, 255, 0.25)",
                      display: "flex",
                      flexDirection: "column",
                      gap: 8,
                    }}
                  >
                    <div style={{ fontSize: 12, fontWeight: 600 }}>
                      Direct Cast to {selectedCastTv.name} (No TV App Needed)
                    </div>
                    <input
                      className="ab-input"
                      placeholder="https://example.com/video.mp4 or photo URL"
                      value={mediaUrlInput}
                      onChange={(e) => setMediaUrlInput(e.target.value)}
                    />
                    <div style={{ display: "flex", gap: 8 }}>
                      <button
                        className="ab-btn ab-btn-primary ab-btn-sm"
                        onClick={() => handleMobileDirectCast(selectedCastTv, mediaUrlInput)}
                      >
                        Cast URL to TV
                      </button>
                      {directCasting && (
                        <button
                          className="ab-btn ab-btn-danger ab-btn-sm"
                          onClick={() => {
                            window.AirBeamMobile?.stopCast?.();
                            setDirectCasting(false);
                            setStatusMessage("Stopped casting.");
                          }}
                        >
                          Stop
                        </button>
                      )}
                    </div>
                  </div>
                )}
              </section>
            )}

            <section className="ab-card wa-panel">
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 14 }}>
                <h2 style={{ margin: 0, fontSize: 16, fontWeight: 600 }}>Connect to TV</h2>
                {isConnected && (
                  <button className="ab-btn ab-btn-danger ab-btn-sm" onClick={cleanupAll}>
                    Disconnect
                  </button>
                )}
              </div>

              <div className="wa-field-row">
                <div>
                  <label className="wa-label" htmlFor="tv-host">
                    TV IP Address
                  </label>
                  <input
                    id="tv-host"
                    className="ab-input"
                    placeholder="192.168.1.42"
                    value={host}
                    onChange={(e) => setHost(e.target.value)}
                  />
                </div>
                <div>
                  <label className="wa-label" htmlFor="tv-port">
                    Port
                  </label>
                  <input
                    id="tv-port"
                    className="ab-input"
                    placeholder="8765"
                    value={port}
                    onChange={(e) => setPort(e.target.value)}
                  />
                </div>
                <div>
                  <label className="wa-label" htmlFor="tv-pin">
                    6-Digit PIN
                  </label>
                  <input
                    id="tv-pin"
                    className="ab-input"
                    placeholder="482910"
                    maxLength={6}
                    value={pin}
                    onChange={(e) => setPin(normalizePin(e.target.value))}
                  />
                </div>
              </div>

              <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, marginTop: 14, flexWrap: "wrap" }}>
                <span style={{ fontSize: 13, color: connState === "error" ? "var(--ab-danger)" : "var(--ab-text-secondary)" }}>
                  {statusMessage}
                </span>
                {!isConnected && (
                  <button className="ab-btn ab-btn-primary" onClick={handleConnect} disabled={connState === "connecting"}>
                    {connState === "connecting" ? "Pairing..." : "Pair TV"}
                  </button>
                )}
              </div>
            </section>

            <section className="ab-card wa-panel">
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 14, flexWrap: "wrap", gap: 10 }}>
                <h2 style={{ margin: 0, fontSize: 16, fontWeight: 600 }}>Sharing Mode</h2>
                <select
                  className="ab-input"
                  style={{ width: "auto", padding: "7px 12px", fontSize: 12 }}
                  value={quality}
                  onChange={(e) => setQuality(e.target.value as QualityPresetId)}
                  aria-label="Streaming quality"
                >
                  {Object.values(QUALITY_PRESETS).map((preset) => (
                    <option key={preset.id} value={preset.id}>
                      {preset.label}
                    </option>
                  ))}
                </select>
              </div>

              <div className="wa-mode-grid">
                {MODES.map((item) => {
                  const Icon = item.icon;
                  return (
                    <button
                      key={item.id}
                      className="wa-mode-btn"
                      data-active={mode === item.id}
                      onClick={() => setMode(item.id)}
                    >
                      <Icon size={18} />
                      <span className="wa-mode-title">{item.title}</span>
                      <span className="wa-mode-sub">{item.subtitle}</span>
                    </button>
                  );
                })}
              </div>

              <div style={{ marginTop: 18 }}>
                {(mode === "screen" || mode === "camera") && (
                  <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
                    {connState !== "streaming" ? (
                      <button
                        className="ab-btn ab-btn-primary ab-btn-lg"
                        onClick={() => startLiveShare(mode)}
                      >
                        {mode === "screen" ? "Start Screen Mirroring" : "Start Camera Stream"}
                      </button>
                    ) : (
                      <>
                        <button className="ab-btn ab-btn-secondary" onClick={togglePause}>
                          {paused ? <IconPlay size={15} /> : <IconPause size={15} />}
                          {paused ? "Resume" : "Pause"}
                        </button>
                        <button className="ab-btn ab-btn-danger" onClick={stopSharing}>
                          <IconStop size={15} />
                          Stop Sharing
                        </button>
                      </>
                    )}
                  </div>
                )}

                {mode === "media" && (
                  <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
                    <input
                      className="ab-input"
                      placeholder="https://example.com/video.mp4 or audio stream URL"
                      value={mediaUrlInput}
                      onChange={(e) => setMediaUrlInput(e.target.value)}
                    />
                    <div style={{ display: "flex", gap: 10 }}>
                      <input
                        className="ab-input"
                        placeholder="Optional title"
                        value={mediaTitle}
                        onChange={(e) => setMediaTitle(e.target.value)}
                      />
                      <button className="ab-btn ab-btn-primary" onClick={handleCastMediaUrl}>
                        Cast Media
                      </button>
                    </div>
                  </div>
                )}

                {mode === "photos" && (
                  <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
                    <label className="ab-btn ab-btn-primary" style={{ alignSelf: "flex-start" }}>
                      Select Photos for Slideshow
                      <input
                        type="file"
                        accept="image/*"
                        multiple
                        hidden
                        onChange={(e) => handleLocalPhotoUpload(e.target.files)}
                      />
                    </label>
                    <span style={{ fontSize: 12, color: "var(--ab-text-secondary)" }}>
                      Pick up to 8 images to crossfade cleanly on the TV every 5 seconds.
                    </span>
                  </div>
                )}

                {mode === "url" && (
                  <div style={{ display: "flex", gap: 10 }}>
                    <input
                      className="ab-input"
                      placeholder="https://example.com"
                      value={urlInput}
                      onChange={(e) => setUrlInput(e.target.value)}
                    />
                    <button className="ab-btn ab-btn-primary" onClick={handleCastUrl}>
                      Open on TV
                    </button>
                  </div>
                )}

                {mode === "text" && (
                  <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
                    <textarea
                      className="ab-input"
                      rows={3}
                      placeholder="Type a message, Wi-Fi password, or note to display on the TV..."
                      value={textInput}
                      onChange={(e) => setTextInput(e.target.value)}
                    />
                    <button className="ab-btn ab-btn-primary" style={{ alignSelf: "flex-start" }} onClick={handleCastText}>
                      Send to TV Screen
                    </button>
                  </div>
                )}
              </div>
            </section>
          </div>

          <aside className="ab-card wa-panel" style={{ display: "flex", flexDirection: "column" }}>
            <h2 style={{ margin: "0 0 14px", fontSize: 16, fontWeight: 600 }}>Live Preview</h2>
            <div className="wa-preview-box">
              <video ref={previewRef} muted playsInline style={{ display: streamRef.current ? "block" : "none" }} />
              {!streamRef.current && (
                <div style={{ textAlign: "center", padding: 24, color: "var(--ab-text-tertiary)", fontSize: 13 }}>
                  <IconScreen size={28} style={{ opacity: 0.45, marginBottom: 10 }} />
                  <div>Your mirrored screen or camera preview will appear here.</div>
                </div>
              )}
            </div>

            <div className="wa-stats-row">
              <span className="ab-pill">
                Resolution: {stats && stats.width > 0 ? `${stats.width}×${stats.height}` : "—"}
              </span>
              <span className="ab-pill">FPS: {stats && stats.fps > 0 ? stats.fps : "—"}</span>
              <span className="ab-pill">Latency: {stats && stats.rttMs > 0 ? `${stats.rttMs} ms` : "—"}</span>
            </div>

            <p style={{ fontSize: 12, color: "var(--ab-text-tertiary)", lineHeight: 1.55, marginTop: "auto", paddingTop: 18 }}>
              Tip: On iPhone or iPad, open this page in Safari and tap <strong>Share → Add to Home Screen</strong> for a full-screen zero-install app experience.
            </p>
          </aside>
        </div>
      </main>
    </div>
  );
}
