import { useEffect, useState } from "react";
import { BRAND } from "@airbeam/brand";
import { BrandMark, IconArrowRight, IconScreen, IconTv } from "@airbeam/ui";
import { WebSender } from "./views/WebSender";
import { TvReceiver } from "./views/TvReceiver";

type Route = "home" | "send" | "tv";

function parseHashRoute(): Route {
  const hash = window.location.hash.toLowerCase();
  if (hash.startsWith("#/send")) return "send";
  if (hash.startsWith("#/tv")) return "tv";
  return "home";
}

export function App() {
  const [route, setRoute] = useState<Route>(parseHashRoute);

  useEffect(() => {
    const onHash = () => setRoute(parseHashRoute());
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, []);

  if (route === "tv") {
    return <TvReceiver />;
  }

  if (route === "send") {
    return <WebSender />;
  }

  return (
    <div className="wa-shell">
      <header className="wa-nav">
        <a href="#/" className="wa-brand">
          <BrandMark size={22} />
          <span>{BRAND.name}</span>
        </a>
        <div style={{ display: "flex", gap: 10 }}>
          <a href="#/tv" className="ab-btn ab-btn-secondary ab-btn-sm">
            TV Receiver
          </a>
          <a href="#/send" className="ab-btn ab-btn-primary ab-btn-sm">
            Start Mirroring
          </a>
        </div>
      </header>

      <main className="wa-main" style={{ paddingTop: 72 }}>
        <div style={{ maxWidth: 640 }}>
          <span className="ab-pill">
            <span className="ab-dot ab-dot-live" />
            Zero-install Web App · LAN WebRTC
          </span>
          <h1
            style={{
              fontSize: "clamp(36px, 5vw, 56px)",
              fontWeight: 600,
              letterSpacing: "-0.035em",
              lineHeight: 1.06,
              margin: "20px 0 14px",
            }}
          >
            Choose how you want to use {BRAND.name}.
          </h1>
          <p style={{ color: "var(--ab-text-secondary)", fontSize: 17, lineHeight: 1.55, margin: 0 }}>
            Send your screen, camera, videos, photos, links, or text directly to any TV — or turn
            this browser into a clean 10-foot receiver.
          </p>
        </div>

        <div className="wa-choice-grid">
          <a href="#/send" className="ab-card wa-choice-card">
            <div
              style={{
                width: 44,
                height: 44,
                borderRadius: 14,
                background: "var(--ab-accent-soft)",
                color: "var(--ab-accent)",
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
              }}
            >
              <IconScreen size={22} />
            </div>
            <div>
              <div style={{ fontSize: 20, fontWeight: 600, letterSpacing: "-0.02em" }}>
                Send from this device
              </div>
              <p style={{ color: "var(--ab-text-secondary)", fontSize: 14, lineHeight: 1.5, margin: "6px 0 0" }}>
                Mirror your screen or window, share camera feed, cast local videos &amp; photos, or
                push URLs and notes straight to a TV.
              </p>
            </div>
            <span
              style={{
                display: "inline-flex",
                alignItems: "center",
                gap: 6,
                color: "var(--ab-accent)",
                fontSize: 14,
                fontWeight: 500,
                marginTop: "auto",
              }}
            >
              Open Sender <IconArrowRight size={16} />
            </span>
          </a>

          <a href="#/tv" className="ab-card wa-choice-card">
            <div
              style={{
                width: 44,
                height: 44,
                borderRadius: 14,
                background: "rgba(52, 199, 89, 0.14)",
                color: "var(--ab-success)",
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
              }}
            >
              <IconTv size={22} />
            </div>
            <div>
              <div style={{ fontSize: 20, fontWeight: 600, letterSpacing: "-0.02em" }}>
                Receive on this TV
              </div>
              <p style={{ color: "var(--ab-text-secondary)", fontSize: 14, lineHeight: 1.5, margin: "6px 0 0" }}>
                Display a crisp QR code and 6-digit PIN optimized for Android TV, Google TV,
                Samsung, LG, and any Smart TV browser.
              </p>
            </div>
            <span
              style={{
                display: "inline-flex",
                alignItems: "center",
                gap: 6,
                color: "var(--ab-success)",
                fontSize: 14,
                fontWeight: 500,
                marginTop: "auto",
              }}
            >
              Open TV Receiver <IconArrowRight size={16} />
            </span>
          </a>
        </div>
      </main>
    </div>
  );
}
