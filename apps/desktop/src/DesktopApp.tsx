import { useEffect, useMemo, useRef, useState } from "react";
import { BRAND } from "@airbeam/brand";
import {
  buildRtcConfiguration,
  buildSignalingWsUrl,
  buildVideoConstraints,
  createId,
  encodeWebSenderQrUrl,
  formatPin,
  generatePin,
  isSignalMessage,
  isValidPin,
  normalizePin,
  QUALITY_PRESETS,
  type DeviceInfo,
  type QualityPresetId,
  type SharingMode,
  type SignalMessage,
} from "@airbeam/protocol";
import {
  BrandMark,
  IconCamera,
  IconLink,
  IconScreen,
  IconStop,
  IconText,
  IconTv,
  QrCode,
} from "@airbeam/ui";

type Tab = "send" | "receive";

interface DiscoveredTv {
  id: string;
  name: string;
  platform: string;
  role: string;
  host: string;
  port: number;
  version: string;
  model?: string | null;
  has_airbeam: boolean;
  has_cast: boolean;
  source: string;
}

const TV_APK_RELEASE_URL = `${BRAND.github.releasesUrl}`;
const HOSTED_TV_RECEIVER_URL = `${BRAND.github.webAppUrl}#/tv`;

async function tryInvoke<T>(cmd: string, args?: Record<string, unknown>): Promise<T | null> {
  try {
    const mod = await import("@tauri-apps/api/core");
    return await mod.invoke<T>(cmd, args);
  } catch {
    return null;
  }
}

export function DesktopApp() {
  const [tab, setTab] = useState<Tab>("send");
  const [localIp, setLocalIp] = useState("192.168.1.10");
  const [serverRunning, setServerRunning] = useState(false);
  const [pin] = useState(() => generatePin());

  // Sender state
  const [host, setHost] = useState("");
  const [targetPin, setTargetPin] = useState("");
  const [nearbyTvs, setNearbyTvs] = useState<DiscoveredTv[]>([]);
  const [selectedTv, setSelectedTv] = useState<DiscoveredTv | null>(null);
  const [scanning, setScanning] = useState(false);
  const [scanError, setScanError] = useState<string | null>(null);
  const [copiedHint, setCopiedHint] = useState<string | null>(null);
  const [mode, setMode] = useState<SharingMode>("screen");
  const [quality, setQuality] = useState<QualityPresetId>("1080p60");
  const [status, setStatus] = useState("Ready to mirror to any TV on your Wi-Fi.");
  const [connected, setConnected] = useState(false);
  const [streaming, setStreaming] = useState(false);
  const [urlInput, setUrlInput] = useState("https://");
  const [textInput, setTextInput] = useState("");

  const wsRef = useRef<WebSocket | null>(null);
  const pcRef = useRef<RTCPeerConnection | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const pacerTimerRef = useRef<number | null>(null);
  const sessionIdRef = useRef<string | null>(null);
  const previewRef = useRef<HTMLVideoElement | null>(null);
  const castTargetRef = useRef<DiscoveredTv | null>(null);
  const castSourceRef = useRef<"screen" | "camera">("screen");
  const castRetriedRef = useRef(false);
  const [castingDirect, setCastingDirect] = useState(false);

  const deviceInfo: DeviceInfo = useMemo(
    () => ({
      id: createId("desk"),
      name: "AirBeam Desktop",
      role: "sender",
      platform: "windows",
      host: localIp,
      port: BRAND.network.signalingPort,
      version: BRAND.version,
    }),
    [localIp]
  );

  useEffect(() => {
    tryInvoke<string>("get_primary_ip").then((ip) => {
      if (ip) setLocalIp(ip);
    });
    // Pre-warm the embedded media server on app open so the first cast starts immediately
    tryInvoke<number>("ensure_media_server");
  }, []);

  async function scanForTvs() {
    setScanning(true);
    try {
      const mod = await import("@tauri-apps/api/core");
      const found = await mod.invoke<DiscoveredTv[]>("discover_devices", {
        timeoutMs: 1400,
      });
      setScanError(null);
      if (Array.isArray(found) && found.length > 0) {
        setNearbyTvs(found);
      }
    } catch (err) {
      const isBrowserPreview = typeof window !== "undefined" && !("__TAURI_INTERNALS__" in window);
      if (isBrowserPreview) {
        setScanError("Auto-discovery requires the AirBeam Desktop app (browsers block raw LAN scanning).");
      } else {
        setScanError(err instanceof Error ? err.message : String(err));
      }
    } finally {
      setScanning(false);
    }
  }

  function copyText(value: string, label: string) {
    navigator.clipboard?.writeText(value).then(() => {
      setCopiedHint(label);
      window.setTimeout(() => setCopiedHint(null), 2200);
    }).catch(() => {});
  }

  // Scan ONCE gently on tab open — NEVER spam the Wi-Fi hotspot every few seconds!
  useEffect(() => {
    if (tab !== "send") return;
    scanForTvs();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab]);

  async function toggleReceiverServer() {
    if (serverRunning) {
      await tryInvoke("stop_signaling_server");
      setServerRunning(false);
      return;
    }
    const ok = await tryInvoke<boolean>("start_signaling_server", {
      port: BRAND.network.signalingPort,
    });
    if (ok !== null) {
      setServerRunning(true);
    }
  }

  function sendSignal(msg: SignalMessage) {
    if (wsRef.current?.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify(msg));
    }
  }

  function stopDirectCast() {
    if (pacerTimerRef.current !== null) {
      window.clearInterval(pacerTimerRef.current);
      pacerTimerRef.current = null;
    }
    if (recorderRef.current) {
      // Immediately detach ondataavailable so final flushed bytes NEVER enter a future session!
      recorderRef.current.ondataavailable = null;
      if (recorderRef.current.state !== "inactive") {
        try {
          recorderRef.current.stop();
        } catch {
          // ignore
        }
      }
      recorderRef.current = null;
    }
    castTargetRef.current = null;
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
    if (previewRef.current) previewRef.current.srcObject = null;
    tryInvoke("stop_google_tv_cast");
    setCastingDirect(false);
    setStreaming(false);
    setStatus("Stopped casting.");
  }

  // Automatically recover with compatible VP8 stream if Google TV ever emits Cast error 102 (decode error)
  useEffect(() => {
    let unlisten: (() => void) | null = null;
    import("@tauri-apps/api/event")
      .then(({ listen }) =>
        listen<string>("cast-media-error", () => {
          const target = castTargetRef.current;
          const activeStream = streamRef.current;
          if (!target || !activeStream || castRetriedRef.current) return;
          castRetriedRef.current = true;
          setStatus("TV decoder reset (error 102) — switching to ultra-compatible VP8 stream...");
          restartCastRecorder(target, activeStream, castSourceRef.current, true);
        })
      )
      .then((fn) => {
        unlisten = fn;
      })
      .catch(() => {});
    return () => {
      unlisten?.();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [quality]);

  async function restartCastRecorder(
    target: DiscoveredTv,
    rawStream: MediaStream,
    sourceMode: "screen" | "camera",
    forceVp8: boolean
  ) {
    try {
      if (recorderRef.current) {
        recorderRef.current.ondataavailable = null;
        if (recorderRef.current.state !== "inactive") {
          try {
            recorderRef.current.stop();
          } catch {
            // ignore
          }
        }
        recorderRef.current = null;
      }
      const mod = await import("@tauri-apps/api/core");
      const mediaPort = await mod.invoke<number>("ensure_media_server");
      const pcIp = await mod.invoke<string>("get_primary_ip");

      const targetBps = forceVp8
        ? 2_200_000
        : quality === "4k30"
          ? 4_200_000
          : quality === "720p30"
            ? 2_500_000
            : 3_400_000;

      // ONLY valid WebM codecs for Google Cast CC1AD845 (NEVER video/webm;codecs=h264 — Cast hangs on it!)
      const hasAudio = rawStream.getAudioTracks().length > 0;
      const preferredTypes =
        !forceVp8 && quality === "4k30"
          ? hasAudio
            ? ["video/webm;codecs=vp9,opus", "video/webm;codecs=vp8,opus", "video/webm"]
            : ["video/webm;codecs=vp9", "video/webm;codecs=vp8", "video/webm"]
          : hasAudio
            ? ["video/webm;codecs=vp8,opus", "video/webm;codecs=vp8", "video/webm"]
            : ["video/webm;codecs=vp8", "video/webm"];

      const mimeType = preferredTypes.find((t) => MediaRecorder.isTypeSupported(t)) || "video/webm";
      const contentType = mimeType.split(";")[0];

      // Unique isolated session ID prevents stale flushed bytes from ever poisoning this stream
      const streamId = `s${Date.now()}${Math.floor(Math.random() * 1000)}`;
      await mod.invoke("create_live_stream", { streamId, mime: contentType });

      const recorder = new MediaRecorder(rawStream, {
        mimeType,
        videoBitsPerSecond: targetBps,
      });
      recorderRef.current = recorder;

      // Strict FIFO sequential upload queue scoped exclusively to `streamId`
      let sentInit = false;
      let pendingInit = true;
      let totalBytesSent = 0;
      let ingestChain = Promise.resolve();
      let resolveInit: (() => void) | null = null;
      const initReady = new Promise<void>((resolve) => {
        resolveInit = resolve;
      });

      recorder.ondataavailable = (ev) => {
        if (!ev.data || ev.data.size === 0) return;
        const blob = ev.data;
        const markInit = !sentInit;
        sentInit = true;
        ingestChain = ingestChain.then(async () => {
          try {
            await fetch(`http://127.0.0.1:${mediaPort}/ingest/${streamId}?init=${markInit ? 1 : 0}`, {
              method: "POST",
              body: blob,
            });
            totalBytesSent += blob.size;
          } catch {
            // ignore if stopped
          } finally {
            // Wait for a complete EBML header + opening keyframe (>= 4 KB) before launching the TV
            if (pendingInit && totalBytesSent >= 4096) {
              pendingInit = false;
              if (resolveInit) {
                resolveInit();
                resolveInit = null;
              }
            }
          }
        });
      };

      // Give Windows Graphics Capture a brief settle tick so the first frame is ready on cold start
      await new Promise<void>((resolve) => window.setTimeout(resolve, 120));

      // Fast 150ms timeslice for crisp low-latency playback
      recorder.start(150);
      setStreaming(true);
      setCastingDirect(true);

      const codecLabel = mimeType.includes("vp9") ? "VP9" : "VP8";
      const resLabel = forceVp8 ? "720p" : quality === "720p30" ? "720p" : "1080p";

      setStatus(`Buffering ${sourceMode} stream (${resLabel} ${codecLabel})...`);

      // Allow up to 5s on cold first-time screen capture initialization
      await Promise.race([
        initReady,
        new Promise<void>((resolve) => window.setTimeout(resolve, 5000)),
      ]);

      const streamUrl = `http://${pcIp}:${mediaPort}/live/${streamId}.webm`;
      setStatus(`Launching ${target.name} (${resLabel} ${codecLabel})...`);

      await mod.invoke("cast_to_google_tv", {
        host: target.host,
        port: 8009,
        contentUrl: streamUrl,
        contentType,
        title: `AirBeam · ${sourceMode === "screen" ? "Screen Mirror" : "Camera"}`,
        isLive: true,
      });

      setStatus(`Mirroring live to ${target.name} · ${resLabel} ${codecLabel}`);
    } catch (err) {
      stopDirectCast();
      setStatus(err instanceof Error ? err.message : String(err));
    }
  }

  async function startDirectCastStream(target: DiscoveredTv, sourceMode: "screen" | "camera") {
    try {
      stopDirectCast();
      setStatus(`Starting ${sourceMode} capture for ${target.name}...`);

      const targetW = quality === "720p30" ? 1280 : 1920;
      const targetH = quality === "720p30" ? 720 : 1080;
      const targetFps = quality === "4k30" ? 30 : 24;

      const rawStream =
        sourceMode === "screen"
          ? await navigator.mediaDevices.getDisplayMedia({
              video: {
                width: { ideal: targetW, max: targetW },
                height: { ideal: targetH, max: targetH },
                frameRate: { ideal: targetFps, max: 30 },
              },
              audio: false,
            })
          : await navigator.mediaDevices.getUserMedia({
              video: {
                width: { ideal: targetW, max: targetW },
                height: { ideal: targetH, max: targetH },
                frameRate: { ideal: 24, max: 30 },
              },
              audio: true,
            });

      const videoTrack = rawStream.getVideoTracks()[0];
      if (videoTrack && "contentHint" in videoTrack) {
        try {
          videoTrack.contentHint = sourceMode === "screen" ? "detail" : "motion";
        } catch {
          // ignore if unsupported
        }
      }

      castTargetRef.current = target;
      castSourceRef.current = sourceMode;
      castRetriedRef.current = false;
      streamRef.current = rawStream;
      if (previewRef.current) {
        previewRef.current.srcObject = rawStream;
        await previewRef.current.play().catch(() => {});
      }

      videoTrack?.addEventListener("ended", () => {
        stopDirectCast();
      });

      await restartCastRecorder(target, rawStream, sourceMode, false);
    } catch (err) {
      stopDirectCast();
      setStatus(err instanceof Error ? err.message : String(err));
    }
  }

  async function castMediaUrlToGoogleTv(target: DiscoveredTv, mediaUrl: string) {
    const clean = mediaUrl.trim();
    if (!/^https?:\/\//i.test(clean)) {
      setStatus("Enter a valid http:// or https:// media URL.");
      return;
    }
    try {
      setStatus(`Casting media to ${target.name}...`);
      const mod = await import("@tauri-apps/api/core");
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
      await mod.invoke("cast_to_google_tv", {
        host: target.host,
        port: 8009,
        contentUrl: clean,
        contentType,
        title: "AirBeam Media Cast",
        isLive: false,
      });
      setCastingDirect(true);
      setStatus(`Playing on ${target.name} (no TV app needed!)`);
    } catch (err) {
      setStatus(err instanceof Error ? err.message : String(err));
    }
  }

  function disconnect() {
    pcRef.current?.close();
    pcRef.current = null;
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
    if (previewRef.current) previewRef.current.srcObject = null;
    if (wsRef.current) {
      if (sessionIdRef.current && wsRef.current.readyState === WebSocket.OPEN) {
        sendSignal({ type: "session_stop", sessionId: sessionIdRef.current });
      }
      wsRef.current.close();
      wsRef.current = null;
    }
    sessionIdRef.current = null;
    setConnected(false);
    setStreaming(false);
    setStatus("Disconnected.");
  }

  function connectToTv() {
    const cleanHost = host.trim();
    const cleanPin = normalizePin(targetPin);
    if (!cleanHost || !isValidPin(cleanPin)) {
      setStatus("Enter a valid TV IP address and 6-digit PIN.");
      return;
    }
    disconnect();
    setStatus(`Connecting to ${cleanHost}...`);
    const ws = new WebSocket(buildSignalingWsUrl(cleanHost, BRAND.network.signalingPort));
    wsRef.current = ws;

    ws.onopen = () => {
      sendSignal({ type: "pair_request", from: deviceInfo, pin: cleanPin });
    };
    ws.onmessage = async (event) => {
      let msg: unknown;
      try {
        msg = JSON.parse(String(event.data));
      } catch {
        return;
      }
      if (!isSignalMessage(msg)) return;
      if (msg.type === "pair_accept") {
        sessionIdRef.current = msg.sessionId;
        setConnected(true);
        setStatus(`Paired with ${msg.receiver.name}.`);
      } else if (msg.type === "pair_reject") {
        setStatus(msg.reason);
        ws.close();
      } else if (msg.type === "rtc_answer" && pcRef.current) {
        await pcRef.current.setRemoteDescription(new RTCSessionDescription(msg.sdp));
      } else if (msg.type === "rtc_ice" && pcRef.current) {
        await pcRef.current.addIceCandidate(new RTCIceCandidate(msg.candidate)).catch(() => {});
      }
    };
    ws.onerror = () => setStatus("Unable to reach TV. Check Wi-Fi and firewall settings.");
    ws.onclose = () => {
      setConnected(false);
      setStreaming(false);
    };
  }

  async function startCapture(targetMode: "screen" | "camera") {
    if (!sessionIdRef.current) {
      setStatus("Pair with a TV first.");
      return;
    }
    try {
      const stream =
        targetMode === "screen"
          ? await navigator.mediaDevices.getDisplayMedia({
              video: buildVideoConstraints(quality),
              audio: true,
            })
          : await navigator.mediaDevices.getUserMedia({
              video: buildVideoConstraints(quality),
              audio: true,
            });
      streamRef.current = stream;
      if (previewRef.current) {
        previewRef.current.srcObject = stream;
        await previewRef.current.play().catch(() => {});
      }
      const pc = new RTCPeerConnection(buildRtcConfiguration());
      pcRef.current = pc;
      stream.getTracks().forEach((t) => pc.addTrack(t, stream));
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
      setStreaming(true);
      setStatus(targetMode === "screen" ? "Mirroring live." : "Camera stream live.");
    } catch {
      setStatus("Capture cancelled.");
    }
  }

  const receiverQr = useMemo(
    () =>
      encodeWebSenderQrUrl(
        { host: localIp, port: BRAND.network.signalingPort, pin, name: "AirBeam Desktop" },
        BRAND.github.webAppUrl
      ),
    [localIp, pin]
  );

  return (
    <div className="dk-shell">
      <header className="dk-header">
        <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
          <BrandMark size={22} />
          <span style={{ fontWeight: 600, fontSize: 16, letterSpacing: "-0.02em" }}>
            {BRAND.name}
          </span>
        </div>

        <div className="ab-segmented" role="tablist">
          <button data-active={tab === "send"} onClick={() => setTab("send")}>
            Mirror (Send)
          </button>
          <button data-active={tab === "receive"} onClick={() => setTab("receive")}>
            Host / Receive
          </button>
        </div>

        <span className="ab-pill">
          <span className={connected || serverRunning ? "ab-dot ab-dot-live" : "ab-dot"} />
          {localIp}
        </span>
      </header>

      <main className="dk-main">
        {tab === "send" ? (
          <div className="dk-grid">
            <div style={{ display: "flex", flexDirection: "column", gap: 18 }}>
              <section className="ab-card dk-card">
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 6 }}>
                  <h2 style={{ margin: 0, fontSize: 16, fontWeight: 600 }}>Nearby TVs on Wi-Fi</h2>
                  <button className="ab-btn ab-btn-secondary ab-btn-sm" onClick={scanForTvs} disabled={scanning}>
                    {scanning ? "Scanning..." : "Refresh"}
                  </button>
                </div>
                <div style={{ fontSize: 11, color: "var(--ab-text-tertiary)", marginBottom: 12 }}>
                  Scanning {localIp.split(".").slice(0, 3).join(".")}.x via AirBeam · Google Cast · mDNS · SSDP
                </div>

                {scanError && (
                  <div style={{ fontSize: 12, color: "var(--ab-danger)", marginBottom: 10 }}>
                    {scanError}
                  </div>
                )}

                {nearbyTvs.length === 0 ? (
                  <div style={{ fontSize: 13, color: "var(--ab-text-tertiary)", padding: "8px 0", lineHeight: 1.55 }}>
                    {scanning
                      ? `Looking for Google TV, Android TV, Chromecast, and Smart TVs on ${localIp.split(".").slice(0, 3).join(".")}.x...`
                      : `No TVs found on ${localIp.split(".").slice(0, 3).join(".")}.x yet. Confirm both devices are on the same Wi-Fi (not a Guest network / AP isolation), or enter the TV IP below.`}
                  </div>
                ) : (
                  <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                    {nearbyTvs.map((tv) => {
                      const badge = tv.has_airbeam
                        ? "AirBeam Ready"
                        : tv.has_cast
                          ? "Google TV · Cast"
                          : "Smart TV";
                      return (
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
                            setSelectedTv(tv);
                            setHost(tv.host);
                            if (tv.has_airbeam) {
                              setStatus(`Selected ${tv.name} (${tv.host}). Enter the 6-digit PIN shown on the TV.`);
                            } else {
                              setStatus(`Found ${tv.name} (${tv.host}). Open AirBeam TV on it to pair and mirror at 60 fps.`);
                            }
                          }}
                        >
                          <span style={{ display: "flex", alignItems: "center", gap: 10 }}>
                            <IconTv size={18} />
                            <span style={{ textAlign: "left" }}>
                              <div style={{ fontSize: 14, fontWeight: 600, color: "var(--ab-text)" }}>{tv.name}</div>
                              <div style={{ fontSize: 11, color: "var(--ab-text-secondary)" }}>
                                {tv.host}
                                {tv.model ? ` · ${tv.model}` : ""}
                              </div>
                            </span>
                          </span>
                          <span className="ab-pill" style={{ fontSize: 11 }}>
                            <span className={tv.has_airbeam ? "ab-dot ab-dot-live" : "ab-dot"} />
                            {badge}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                )}

                {selectedTv && !selectedTv.has_airbeam && (
                  <div
                    style={{
                      marginTop: 14,
                      padding: 16,
                      borderRadius: 16,
                      background: "var(--ab-accent-soft)",
                      border: "1px solid rgba(41, 151, 255, 0.28)",
                      fontSize: 12,
                      lineHeight: 1.55,
                    }}
                  >
                    <div style={{ fontWeight: 600, fontSize: 14, color: "var(--ab-text)", marginBottom: 4 }}>
                      {selectedTv.has_cast
                        ? `Cast directly to ${selectedTv.name} — no TV app needed`
                        : `Connect to ${selectedTv.name}`}
                    </div>
                    {selectedTv.has_cast ? (
                      <>
                        <div style={{ color: "var(--ab-text-secondary)", marginBottom: 12 }}>
                          Uses Google Cast built right into your {selectedTv.model || "Google TV"}. Mirror your screen, camera, or stream media immediately with zero APK installation.
                        </div>
                        <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 8, marginBottom: 10 }}>
                          {!castingDirect ? (
                            <>
                              <button
                                className="ab-btn ab-btn-primary ab-btn-sm"
                                onClick={() => startDirectCastStream(selectedTv, "screen")}
                              >
                                <IconScreen size={14} />
                                Mirror Screen (No TV App)
                              </button>
                              <button
                                className="ab-btn ab-btn-secondary ab-btn-sm"
                                onClick={() => startDirectCastStream(selectedTv, "camera")}
                              >
                                <IconCamera size={14} />
                                Mirror Camera
                              </button>
                              <select
                                className="ab-input"
                                style={{ width: "auto", padding: "6px 10px", fontSize: 12 }}
                                value={quality}
                                onChange={(e) => setQuality(e.target.value as QualityPresetId)}
                                aria-label="Cast quality"
                              >
                                <option value="720p30">720p Fast · VP8 (2.5 Mbps)</option>
                                <option value="1080p30">1080p HD · VP8 (3.4 Mbps)</option>
                                <option value="4k30">1080p Sharp · VP9 (4.2 Mbps)</option>
                              </select>
                            </>
                          ) : (
                            <button
                              className="ab-btn ab-btn-danger ab-btn-sm"
                              onClick={stopDirectCast}
                            >
                              <IconStop size={14} />
                              Stop Casting
                            </button>
                          )}
                        </div>
                        <div style={{ fontSize: 11, color: "var(--ab-text-secondary)", marginBottom: 10 }}>
                          {status}
                        </div>
                        <div style={{ display: "flex", gap: 8, marginBottom: 10 }}>
                          <input
                            className="ab-input"
                            style={{ padding: "8px 10px", fontSize: 12 }}
                            placeholder="Direct MP4 / WebM / MP3 / JPG URL to cast..."
                            value={urlInput}
                            onChange={(e) => setUrlInput(e.target.value)}
                          />
                          <button
                            className="ab-btn ab-btn-secondary ab-btn-sm"
                            onClick={() => castMediaUrlToGoogleTv(selectedTv, urlInput)}
                          >
                            Cast URL
                          </button>
                        </div>
                        <div style={{ fontSize: 11, color: "var(--ab-text-tertiary)" }}>
                          Optional:{" "}
                          <a href={TV_APK_RELEASE_URL} target="_blank" rel="noreferrer" style={{ color: "var(--ab-accent)" }}>
                            AirBeam TV APK
                          </a>{" "}
                          or{" "}
                          <button
                            onClick={() => copyText(HOSTED_TV_RECEIVER_URL, "Copied TV Receiver URL")}
                            style={{ background: "none", border: "none", padding: 0, color: "var(--ab-accent)", cursor: "pointer", fontSize: 11 }}
                          >
                            {copiedHint ?? "Copy TV Browser URL"}
                          </button>{" "}
                          for ultra-low-latency 60 fps WebRTC.
                        </div>
                      </>
                    ) : (
                      <>
                        <div style={{ color: "var(--ab-text-secondary)", marginBottom: 10 }}>
                          Open the AirBeam Web Receiver in this Smart TV&apos;s browser, or install the TV APK on Android TV / Google TV.
                        </div>
                        <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
                          <a
                            href={TV_APK_RELEASE_URL}
                            target="_blank"
                            rel="noreferrer"
                            className="ab-btn ab-btn-primary ab-btn-sm"
                          >
                            Get AirBeam TV APK
                          </a>
                          <button
                            className="ab-btn ab-btn-secondary ab-btn-sm"
                            onClick={() => copyText(HOSTED_TV_RECEIVER_URL, "Copied TV Receiver URL")}
                          >
                            {copiedHint ?? "Copy TV Browser URL"}
                          </button>
                        </div>
                      </>
                    )}
                  </div>
                )}
              </section>

              <section className="ab-card dk-card">
                <h2 style={{ margin: "0 0 14px", fontSize: 16, fontWeight: 600 }}>Target TV</h2>
                <div style={{ display: "grid", gridTemplateColumns: "1.3fr 0.8fr auto", gap: 10 }}>
                  <input
                    className="ab-input"
                    placeholder="192.168.1.42"
                    value={host}
                    onChange={(e) => setHost(e.target.value)}
                  />
                  <input
                    className="ab-input"
                    placeholder="6-digit PIN"
                    maxLength={6}
                    value={targetPin}
                    onChange={(e) => setTargetPin(normalizePin(e.target.value))}
                  />
                  {!connected ? (
                    <button className="ab-btn ab-btn-primary" onClick={connectToTv}>
                      Pair
                    </button>
                  ) : (
                    <button className="ab-btn ab-btn-danger" onClick={disconnect}>
                      Disconnect
                    </button>
                  )}
                </div>
                <div style={{ fontSize: 13, color: "var(--ab-text-secondary)", marginTop: 12 }}>
                  {status}
                </div>
              </section>

              <section className="ab-card dk-card">
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 14 }}>
                  <h2 style={{ margin: 0, fontSize: 16, fontWeight: 600 }}>Share Content</h2>
                  <select
                    className="ab-input"
                    style={{ width: "auto", padding: "6px 12px", fontSize: 12 }}
                    value={quality}
                    onChange={(e) => setQuality(e.target.value as QualityPresetId)}
                  >
                    {Object.values(QUALITY_PRESETS).map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.label}
                      </option>
                    ))}
                  </select>
                </div>

                <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginBottom: 18 }}>
                  {(
                    [
                      ["screen", "Screen", IconScreen],
                      ["camera", "Camera", IconCamera],
                      ["url", "Web Link", IconLink],
                      ["text", "Quick Text", IconText],
                    ] as const
                  ).map(([id, label, Icon]) => (
                    <button
                      key={id}
                      className={mode === id ? "ab-btn ab-btn-primary ab-btn-sm" : "ab-btn ab-btn-secondary ab-btn-sm"}
                      onClick={() => setMode(id)}
                    >
                      <Icon size={14} />
                      {label}
                    </button>
                  ))}
                </div>

                {(mode === "screen" || mode === "camera") && (
                  <div style={{ display: "flex", gap: 10 }}>
                    {!streaming ? (
                      <button className="ab-btn ab-btn-primary ab-btn-lg" onClick={() => startCapture(mode)}>
                        {mode === "screen" ? "Start Screen Mirror" : "Start Camera Feed"}
                      </button>
                    ) : (
                      <button className="ab-btn ab-btn-danger" onClick={disconnect}>
                        <IconStop size={15} /> Stop Mirroring
                      </button>
                    )}
                  </div>
                )}

                {mode === "url" && (
                  <div style={{ display: "flex", gap: 10 }}>
                    <input
                      className="ab-input"
                      value={urlInput}
                      onChange={(e) => setUrlInput(e.target.value)}
                      placeholder="https://..."
                    />
                    <button
                      className="ab-btn ab-btn-primary"
                      onClick={() => {
                        if (!sessionIdRef.current) return;
                        sendSignal({
                          type: "cast_url",
                          sessionId: sessionIdRef.current,
                          url: urlInput.trim(),
                        });
                        setStatus("URL pushed to TV.");
                      }}
                    >
                      Open
                    </button>
                  </div>
                )}

                {mode === "text" && (
                  <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
                    <textarea
                      className="ab-input"
                      rows={3}
                      value={textInput}
                      onChange={(e) => setTextInput(e.target.value)}
                      placeholder="Send a note or clipboard text to the TV..."
                    />
                    <button
                      className="ab-btn ab-btn-primary"
                      style={{ alignSelf: "flex-start" }}
                      onClick={() => {
                        if (!sessionIdRef.current || !textInput.trim()) return;
                        sendSignal({
                          type: "cast_text",
                          sessionId: sessionIdRef.current,
                          text: textInput.trim(),
                          label: deviceInfo.name,
                        });
                        setStatus("Text shown on TV.");
                      }}
                    >
                      Send Note
                    </button>
                  </div>
                )}
              </section>
            </div>

            <aside className="ab-card dk-card">
              <h2 style={{ margin: "0 0 12px", fontSize: 16, fontWeight: 600 }}>Preview</h2>
              <div
                style={{
                  aspectRatio: "16 / 9",
                  borderRadius: 16,
                  background: "#0a0a0c",
                  border: "1px solid var(--ab-border)",
                  overflow: "hidden",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                }}
              >
                <video
                  ref={previewRef}
                  muted
                  playsInline
                  style={{ width: "100%", height: "100%", objectFit: "contain", display: streaming ? "block" : "none" }}
                />
                {!streaming && (
                  <div style={{ textAlign: "center", color: "var(--ab-text-tertiary)", fontSize: 13 }}>
                    <IconTv size={28} style={{ opacity: 0.45, marginBottom: 8 }} />
                    <div>Live preview appears when mirroring starts.</div>
                  </div>
                )}
              </div>
            </aside>
          </div>
        ) : (
          <section className="ab-card dk-card" style={{ display: "grid", gridTemplateColumns: "1.2fr auto", gap: 36, alignItems: "center" }}>
            <div>
              <span className="ab-pill">
                <span className={serverRunning ? "ab-dot ab-dot-live" : "ab-dot"} />
                {serverRunning ? `Listening on ws://${localIp}:${BRAND.network.signalingPort}/ws` : "LAN signaling server stopped"}
              </span>
              <h2 style={{ margin: "18px 0 8px", fontSize: 28, letterSpacing: "-0.02em" }}>
                Turn this computer into a receiver &amp; bridge
              </h2>
              <p style={{ color: "var(--ab-text-secondary)", fontSize: 14, lineHeight: 1.55, maxWidth: 460 }}>
                Start the built-in Rust signaling server so phones, tablets, or Smart TV browsers on your Wi-Fi can pair directly over LAN with zero cloud dependency.
              </p>
              <div className="dk-pin" style={{ margin: "16px 0" }}>
                {formatPin(pin)}
              </div>
              <button
                className={serverRunning ? "ab-btn ab-btn-danger" : "ab-btn ab-btn-primary ab-btn-lg"}
                onClick={toggleReceiverServer}
              >
                {serverRunning ? "Stop Receiver Server" : "Start Receiver Server"}
              </button>
            </div>
            <div style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 10 }}>
              <QrCode value={receiverQr} size={196} />
              <span style={{ fontSize: 12, color: "var(--ab-text-secondary)" }}>Scan to pair</span>
            </div>
          </section>
        )}
      </main>
    </div>
  );
}
