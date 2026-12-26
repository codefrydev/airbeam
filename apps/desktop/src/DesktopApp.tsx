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
}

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
  const [scanning, setScanning] = useState(false);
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
  const sessionIdRef = useRef<string | null>(null);
  const previewRef = useRef<HTMLVideoElement | null>(null);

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
  }, []);

  async function scanForTvs() {
    setScanning(true);
    const found = await tryInvoke<DiscoveredTv[]>("discover_devices", {
      timeoutMs: 900,
    });
    if (Array.isArray(found) && found.length > 0) {
      setNearbyTvs(found);
    }
    setScanning(false);
  }

  // Automatically discover Android TV / Google TV receivers on Wi-Fi every 5s
  useEffect(() => {
    if (tab !== "send") return;
    scanForTvs();
    const id = window.setInterval(scanForTvs, 6000);
    return () => window.clearInterval(id);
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
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 12 }}>
                  <h2 style={{ margin: 0, fontSize: 16, fontWeight: 600 }}>Nearby TVs on Wi-Fi</h2>
                  <button className="ab-btn ab-btn-secondary ab-btn-sm" onClick={scanForTvs} disabled={scanning}>
                    {scanning ? "Scanning..." : "Refresh"}
                  </button>
                </div>
                {nearbyTvs.length === 0 ? (
                  <div style={{ fontSize: 13, color: "var(--ab-text-tertiary)", padding: "8px 0", lineHeight: 1.55 }}>
                    {scanning
                      ? `Scanning your Wi-Fi subnet (${localIp.split(".").slice(0, 3).join(".")}.x) for AirBeam TV...`
                      : `No TVs found on ${localIp.split(".").slice(0, 3).join(".")}.x yet. Open AirBeam TV on your Android TV / Google TV (same Wi-Fi), or type the TV IP address shown on screen below.`}
                  </div>
                ) : (
                  <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                    {nearbyTvs.map((tv) => (
                      <button
                        key={`${tv.host}:${tv.port}`}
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
                          setStatus(`Selected ${tv.name} (${tv.host}). Enter the 6-digit PIN shown on the TV.`);
                        }}
                      >
                        <span style={{ display: "flex", alignItems: "center", gap: 10 }}>
                          <IconTv size={18} />
                          <span style={{ textAlign: "left" }}>
                            <div style={{ fontSize: 14, fontWeight: 600, color: "var(--ab-text)" }}>{tv.name}</div>
                            <div style={{ fontSize: 11, color: "var(--ab-text-secondary)" }}>
                              {tv.host}:{tv.port} · {tv.platform}
                            </div>
                          </span>
                        </span>
                        <span className="ab-pill" style={{ fontSize: 11 }}>
                          {host === tv.host ? "Selected" : "Select"}
                        </span>
                      </button>
                    ))}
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
