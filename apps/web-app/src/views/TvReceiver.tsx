import { useEffect, useMemo, useRef, useState } from "react";
import { BRAND } from "@airbeam/brand";
import {
  buildRtcConfiguration,
  buildSignalingWsUrl,
  createInitialSessionState,
  encodeWebSenderQrUrl,
  formatPin,
  generatePin,
  isSignalMessage,
  reduceReceiverSignal,
  type DeviceInfo,
  type MediaCastPayload,
  type PhotoSlideItem,
  type SignalMessage,
} from "@airbeam/protocol";
import { BrandMark, IconMaximize, IconStop, QrCode } from "@airbeam/ui";

declare global {
  interface Window {
    AirBeamNative?: {
      getLocalIp?: () => string;
      getDeviceName?: () => string;
      getSignalingPort?: () => number;
    };
  }
}

interface ToastMessage {
  text: string;
  label?: string;
}

export function TvReceiver() {
  const [pin] = useState(() => generatePin());
  const [hostIp, setHostIp] = useState(() => {
    try {
      const nativeIp = window.AirBeamNative?.getLocalIp?.();
      if (nativeIp) return nativeIp;
    } catch {
      // ignore
    }
    return window.location.hostname || "192.168.1.10";
  });
  const [tvName, setTvName] = useState(() => {
    try {
      const nativeName = window.AirBeamNative?.getDeviceName?.();
      if (nativeName) return nativeName;
    } catch {
      // ignore
    }
    return "AirBeam TV";
  });
  const [port] = useState(() => {
    try {
      const p = window.AirBeamNative?.getSignalingPort?.();
      if (p && p > 0) return p;
    } catch {
      // ignore
    }
    return BRAND.network.signalingPort;
  });

  const [status, setStatus] = useState<"waiting" | "connecting" | "live">("waiting");
  const [senderName, setSenderName] = useState<string>("");
  const [remoteStream, setRemoteStream] = useState<MediaStream | null>(null);
  const [mediaCast, setMediaCast] = useState<MediaCastPayload | null>(null);
  const [photos, setPhotos] = useState<PhotoSlideItem[]>([]);
  const [photoIdx, setPhotoIdx] = useState(0);
  const [castUrl, setCastUrl] = useState<{ url: string; title?: string } | null>(null);
  const [toast, setToast] = useState<ToastMessage | null>(null);
  const [hudVisible, setHudVisible] = useState(true);

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const pcRef = useRef<RTCPeerConnection | null>(null);
  const wsRef = useRef<WebSocket | null>(null);
  const sessionIdRef = useRef<string | null>(null);
  const sessionStateRef = useRef(createInitialSessionState(pin));

  const receiverInfo: DeviceInfo = useMemo(
    () => ({
      id: "tv_receiver",
      name: tvName,
      role: "receiver",
      platform: "android-tv",
      host: hostIp,
      port,
      version: BRAND.version,
    }),
    [tvName, hostIp, port]
  );

  const qrUrl = useMemo(
    () =>
      encodeWebSenderQrUrl(
        { host: hostIp, port, pin, name: tvName },
        BRAND.github.webAppUrl
      ),
    [hostIp, port, pin, tvName]
  );

  // Keep TV display awake where supported
  useEffect(() => {
    let lock: { release?: () => Promise<void> } | null = null;
    const wakeLock = (navigator as Navigator & { wakeLock?: { request: (t: string) => Promise<typeof lock> } }).wakeLock;
    if (wakeLock?.request) {
      wakeLock.request("screen").then((l) => {
        lock = l;
      }).catch(() => {});
    }
    return () => {
      lock?.release?.().catch(() => {});
    };
  }, []);

  // Connect to embedded local WebSocket server when running inside Android TV / Desktop host
  useEffect(() => {
    if (!window.AirBeamNative && !window.location.search.includes("host=")) {
      return;
    }
    const queryHost = new URLSearchParams(window.location.search).get("host");
    if (queryHost && queryHost !== hostIp) setHostIp(queryHost);
    // Inside Android TV WebView, connect to loopback so local signaling works even if Wi-Fi IP changes
    const wsConnectHost = window.AirBeamNative ? "127.0.0.1" : queryHost || hostIp;

    const ws = new WebSocket(buildSignalingWsUrl(wsConnectHost, port));
    wsRef.current = ws;

    ws.onopen = () => {
      ws.send(
        JSON.stringify({
          type: "hello",
          device: receiverInfo,
          pin,
        } satisfies SignalMessage)
      );
    };

    ws.onmessage = async (event) => {
      let msg: unknown;
      try {
        msg = JSON.parse(String(event.data));
      } catch {
        return;
      }
      if (!isSignalMessage(msg)) return;

      switch (msg.type) {
        case "pair_request": {
          const reduced = reduceReceiverSignal(sessionStateRef.current, receiverInfo, msg);
          sessionStateRef.current = reduced.nextState;
          if (reduced.reply && ws.readyState === WebSocket.OPEN) {
            ws.send(JSON.stringify(reduced.reply));
          }
          if (reduced.reply?.type === "pair_accept") {
            sessionIdRef.current = reduced.reply.sessionId;
            setSenderName(msg.from.name);
            setStatus("connecting");
          }
          break;
        }
        case "session_start": {
          const reduced = reduceReceiverSignal(sessionStateRef.current, receiverInfo, msg);
          sessionStateRef.current = reduced.nextState;
          sessionIdRef.current = msg.sessionId;
          setSenderName(msg.senderName);
          setStatus("live");
          break;
        }
        case "rtc_offer": {
          const pc = new RTCPeerConnection(buildRtcConfiguration());
          pcRef.current = pc;
          pc.ontrack = (e) => {
            if (e.streams[0]) {
              setRemoteStream(e.streams[0]);
              setStatus("live");
            }
          };
          pc.onicecandidate = (e) => {
            if (e.candidate && ws.readyState === WebSocket.OPEN) {
              ws.send(
                JSON.stringify({
                  type: "rtc_ice",
                  sessionId: msg.sessionId,
                  candidate: e.candidate.toJSON(),
                } satisfies SignalMessage)
              );
            }
          };
          await pc.setRemoteDescription(new RTCSessionDescription(msg.sdp));
          const answer = await pc.createAnswer();
          await pc.setLocalDescription(answer);
          ws.send(
            JSON.stringify({
              type: "rtc_answer",
              sessionId: msg.sessionId,
              sdp: answer,
            } satisfies SignalMessage)
          );
          break;
        }
        case "rtc_ice":
          if (pcRef.current && msg.candidate) {
            await pcRef.current.addIceCandidate(new RTCIceCandidate(msg.candidate)).catch(() => {});
          }
          break;
        case "cast_media":
          setMediaCast(msg.media);
          setPhotos([]);
          setCastUrl(null);
          setStatus("live");
          break;
        case "cast_photos":
          setPhotos(msg.items);
          setPhotoIdx(msg.activeIndex ?? 0);
          setMediaCast(null);
          setCastUrl(null);
          setStatus("live");
          break;
        case "cast_url":
          setCastUrl({ url: msg.url, title: msg.title });
          setMediaCast(null);
          setPhotos([]);
          setStatus("live");
          break;
        case "cast_text":
          setToast({ text: msg.text, label: msg.label });
          window.setTimeout(() => setToast(null), 9000);
          break;
        case "session_stop":
          sessionStateRef.current = createInitialSessionState(pin);
          stopActiveView();
          break;
      }
    };

    return () => {
      pcRef.current?.close();
      ws.close();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Bind live WebRTC stream to fullscreen video
  useEffect(() => {
    if (videoRef.current && remoteStream) {
      videoRef.current.srcObject = remoteStream;
      videoRef.current.play().catch(() => {});
    }
  }, [remoteStream]);

  // Auto slideshow timer
  useEffect(() => {
    if (photos.length <= 1) return;
    const timer = window.setInterval(() => {
      setPhotoIdx((i) => (i + 1) % photos.length);
    }, 5000);
    return () => window.clearInterval(timer);
  }, [photos.length]);

  // Auto-hide HUD while streaming
  useEffect(() => {
    if (status !== "live") {
      setHudVisible(true);
      return;
    }
    const timer = window.setTimeout(() => setHudVisible(false), 3200);
    const wake = () => setHudVisible(true);
    window.addEventListener("mousemove", wake);
    window.addEventListener("keydown", wake);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("mousemove", wake);
      window.removeEventListener("keydown", wake);
    };
  }, [status, hudVisible]);

  function stopActiveView() {
    pcRef.current?.close();
    pcRef.current = null;
    setRemoteStream(null);
    setMediaCast(null);
    setPhotos([]);
    setCastUrl(null);
    setStatus("waiting");
    setSenderName("");
  }

  function toggleFullscreen() {
    if (!document.fullscreenElement) {
      document.documentElement.requestFullscreen?.().catch(() => {});
    } else {
      document.exitFullscreen?.().catch(() => {});
    }
  }

  return (
    <div className="tv-root">
      <header style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
        <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
          <BrandMark size={26} />
          <span style={{ fontSize: 20, fontWeight: 600, letterSpacing: "-0.02em" }}>{tvName}</span>
        </div>
        <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
          <span className="ab-pill">
            <span className="ab-dot ab-dot-live" />
            Ready to pair
          </span>
          <button className="ab-btn ab-btn-secondary ab-btn-sm" onClick={toggleFullscreen}>
            <IconMaximize size={15} />
            Fullscreen
          </button>
        </div>
      </header>

      <main className="tv-center">
        <div>
          <div style={{ fontSize: 13, textTransform: "uppercase", letterSpacing: "0.12em", color: "var(--ab-text-secondary)", marginBottom: 12 }}>
            Pairing Code
          </div>
          <div className="tv-pin">{formatPin(pin)}</div>
          <p style={{ fontSize: 18, color: "var(--ab-text-secondary)", lineHeight: 1.5, margin: "20px 0 28px", maxWidth: 460 }}>
            Open <strong style={{ color: "#fff" }}>{BRAND.name}</strong> on your phone, tablet, or laptop — or scan the QR code to mirror instantly with zero setup.
          </p>
          <div style={{ display: "flex", flexWrap: "wrap", gap: 10 }}>
            <span className="ab-pill" style={{ fontSize: 14, padding: "8px 16px" }}>
              Address: {hostIp}:{port}
            </span>
            <span className="ab-pill" style={{ fontSize: 14, padding: "8px 16px" }}>
              Local Wi-Fi · Direct P2P
            </span>
          </div>
        </div>

        <div style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 12 }}>
          <QrCode value={qrUrl} size={220} />
          <span style={{ fontSize: 13, color: "var(--ab-text-secondary)" }}>Scan with camera to cast</span>
        </div>
      </main>

      <footer style={{ display: "flex", justifyContent: "space-between", alignItems: "center", color: "var(--ab-text-tertiary)", fontSize: 13 }}>
        <span>{BRAND.name} Receiver · v{BRAND.version}</span>
        <span>Press Back or Escape to exit active stream</span>
      </footer>

      {status === "live" && (
        <div className="tv-stage">
          <div className="tv-hud" style={{ opacity: hudVisible ? 1 : 0 }}>
            <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
              <span className="ab-dot ab-dot-live" />
              <span style={{ fontSize: 14, fontWeight: 500 }}>
                {senderName || "Connected device"}
              </span>
            </div>
            <button className="ab-btn ab-btn-danger ab-btn-sm" onClick={stopActiveView}>
              <IconStop size={14} />
              Stop
            </button>
          </div>

          {remoteStream && <video ref={videoRef} autoPlay playsInline />}

          {!remoteStream && mediaCast?.kind === "video" && (
            <video src={mediaCast.url} controls autoPlay={mediaCast.autoplay ?? true} />
          )}

          {!remoteStream && mediaCast?.kind === "image" && (
            <img src={mediaCast.url} alt={mediaCast.title} />
          )}

          {!remoteStream && photos.length > 0 && (
            <img src={photos[photoIdx]?.url} alt={photos[photoIdx]?.title ?? "Photo"} />
          )}

          {!remoteStream && castUrl && (
            <div className="ab-card" style={{ padding: 36, maxWidth: 640, textAlign: "center" }}>
              <div style={{ fontSize: 12, color: "var(--ab-text-secondary)", marginBottom: 8 }}>Shared Web Link</div>
              <div style={{ fontSize: 22, fontWeight: 600, wordBreak: "break-all", marginBottom: 20 }}>{castUrl.url}</div>
              <a href={castUrl.url} target="_blank" rel="noreferrer" className="ab-btn ab-btn-primary">
                Open Link
              </a>
            </div>
          )}
        </div>
      )}

      {toast && (
        <div className="tv-toast">
          {toast.label && (
            <div style={{ fontSize: 12, color: "var(--ab-text-secondary)", marginBottom: 6 }}>
              {toast.label}
            </div>
          )}
          <div style={{ fontSize: 20, fontWeight: 500, lineHeight: 1.4 }}>{toast.text}</div>
        </div>
      )}
    </div>
  );
}
