import { useEffect, useMemo, useState } from "react";
import { BRAND, formatBytes, RELEASE_ASSET_RULES } from "@airbeam/brand";
import {
  IconArrowRight,
  IconCamera,
  IconChevronDown,
  IconDownload,
  IconFilm,
  IconImage,
  IconLink,
  IconScreen,
  IconShield,
  IconSmartphone,
  IconText,
  IconTv,
  IconWifi,
  IconZap,
} from "@airbeam/ui";
import {
  detectVisitorOs,
  FALLBACK_ASSETS,
  fetchLatestRelease,
  getPrimaryCta,
  type ReleaseInfo,
} from "./releases";

type PreviewMode = "screen" | "video" | "photos" | "link";

const PREVIEW_SCENES: Record<
  PreviewMode,
  {
    label: string;
    pill: string;
    badge: string;
    image: string;
    title: string;
    mobileTitle?: string;
    meta: string;
  }
> = {
  screen: {
    label: "Screen",
    pill: "Living Room TV",
    badge: "● LIVE",
    image: "./hero-screen.jpg",
    title: "Desktop → TV",
    mobileTitle: "Phone → TV",
    meta: "1080p · 60 fps · Zero APK",
  },
  video: {
    label: "Video",
    pill: "Cinema Stream",
    badge: "4K HDR",
    image: "./hero-video.jpg",
    title: "Alpine Twilight",
    meta: "1:42 / 3:18 · Direct Wi-Fi",
  },
  photos: {
    label: "Photos",
    pill: "Gallery",
    badge: "1 / 12",
    image: "./hero-photos.jpg",
    title: "Golden Cove",
    meta: "Original HD · Slideshow",
  },
  link: {
    label: "Link & Note",
    pill: "Instant Beam",
    badge: "● PUSHED",
    image: "./hero-link.jpg",
    title: "airbeam.app",
    meta: "Opened on Living Room TV",
  },
};

const FEATURES = [
  {
    icon: IconScreen,
    title: "Full Screen & Window",
    desc: "Mirror your entire desktop or a single app window with system audio where your OS supports it.",
  },
  {
    icon: IconCamera,
    title: "Live Camera & Mic",
    desc: "Turn any phone or laptop into a wireless camera feed for presentations, workouts, or calls.",
  },
  {
    icon: IconFilm,
    title: "Video & Audio Casting",
    desc: "Stream local media files or direct URLs cleanly onto your TV with simple playback controls.",
  },
  {
    icon: IconImage,
    title: "Photo Slideshows",
    desc: "Select photos from any device and crossfade them seamlessly on your living room display.",
  },
  {
    icon: IconLink,
    title: "Web Link Handoff",
    desc: "Push any article, dashboard, or video link straight from your phone share sheet to the TV.",
  },
  {
    icon: IconText,
    title: "Quick Text Overlays",
    desc: "Beam a Wi-Fi password, reminder, or note onto the TV screen as a sleek frosted banner.",
  },
];

const KPIS = [
  {
    value: "0",
    label: "TV Apps Required",
    sub: "Built-in Google Cast works out of the box on Google TV & Chromecast.",
  },
  {
    value: "1080p",
    label: "Crisp HD Mirroring",
    sub: "Adaptive VP8 & VP9 streaming with automatic decoder recovery.",
  },
  {
    value: "150 ms",
    label: "Fast Pipeline",
    sub: "Isolated per-session chunked streaming for smooth switching.",
  },
  {
    value: "100%",
    label: "Private Local Wi-Fi",
    sub: "Zero cloud servers, no accounts, hotspot-safe ARP discovery.",
  },
];

const STEPS = [
  {
    num: "01",
    title: "Detected instantly on Wi-Fi",
    desc: "Open AirBeam on your computer. Nearby Google TV, Android TV, Chromecast, and Smart TVs appear automatically using hotspot-safe ARP, mDNS, and SSDP discovery.",
  },
  {
    num: "02",
    title: "No app required on your TV",
    desc: "Click your Google TV and start mirroring right away via built-in Google Cast — zero APK sideloading, zero accounts, zero dongles.",
  },
  {
    num: "03",
    title: "Mirror everything seamlessly",
    desc: "Share your full screen, any app window, live camera, videos, photos, web links, or quick text overlays — with optional WebRTC TV app for 60 fps.",
  },
];

const TV_COMPAT_TIERS = [
  {
    badge: "No TV App Needed",
    badgeGreen: true,
    title: "Google TV & Android TV (Cast Built-In)",
    desc: "Works out of the box with zero APK install on Google TV, Chromecast, Sony Bravia, TCL, Hisense, Skyworth, Mi TV, OnePlus TV, and Nvidia Shield via built-in Google Cast.",
  },
  {
    badge: "Optional APK · 60 fps",
    badgeGreen: false,
    title: "Fire TV & Android TV Boxes",
    desc: "For Amazon Fire TV, AOSP or older Android TV boxes without Google Cast — or for ultra-low-latency 60 fps WebRTC — install AirBeam-AndroidTV.apk once and pair with a 6-digit PIN or QR code.",
  },
  {
    badge: "No TV App Needed",
    badgeGreen: true,
    title: "Samsung, LG & Other Smart TVs",
    desc: "On Samsung Tizen, LG webOS, Roku, and non-Android Smart TVs, simply open the hosted Web Receiver URL (/app/#/tv) in the TV's built-in browser — zero installation required.",
  },
];

const COMPARISON_ROWS: { feature: string; cast: string; webrtc: string; browser: string }[] = [
  {
    feature: "Install required on TV",
    cast: "None (Zero-APK)",
    webrtc: "AirBeam TV APK",
    browser: "None (TV Browser)",
  },
  {
    feature: "Auto-discovery on Wi-Fi & Hotspot",
    cast: "Instant (ARP + Cast + mDNS)",
    webrtc: "Instant (Beacon + mDNS)",
    browser: "QR code + 6-digit PIN",
  },
  {
    feature: "Entire screen & app windows",
    cast: "720p / 1080p VP8 & VP9",
    webrtc: "1080p 60 fps WebRTC",
    browser: "1080p WebRTC",
  },
  {
    feature: "Live camera & URL / media casting",
    cast: "Built-in",
    webrtc: "Built-in",
    browser: "Built-in",
  },
  {
    feature: "Smart TV compatibility",
    cast: "Google TV · Android TV · Chromecast",
    webrtc: "Android TV · Google TV · Fire TV",
    browser: "Samsung · LG · Any TV browser",
  },
];

const COMPATIBILITY = [
  "Android TV",
  "Google TV",
  "Amazon Fire TV",
  "Nvidia Shield",
  "Samsung Smart TV",
  "LG webOS",
  "Windows 10 / 11",
  "macOS (Apple Silicon & Intel)",
  "Linux",
  "Android Phones & Tablets",
  "iPhone & iPad (Web PWA)",
  "Chrome · Safari · Edge",
];

const FAQS = [
  {
    q: "Do I need to install an app on my Google TV or Android TV?",
    a: "No. AirBeam uses built-in Google Cast (CastV2) directly over Wi-Fi, so you can mirror your screen, camera, and media right out of the box with zero APK installation. An optional AirBeam TV APK is available if you want 60 fps WebRTC pairing with a 6-digit PIN.",
  },
  {
    q: "Will AirBeam slow down or disconnect other devices on my Wi-Fi hotspot?",
    a: "No. Discovery uses a gentle ARP-first approach with single-shot queries on open and pauses during streaming — designed specifically to keep both home routers and phone hotspots rock-solid.",
  },
  {
    q: "Does AirBeam work on Samsung, LG, or other Smart TVs?",
    a: "Yes. Open the built-in web browser on your Smart TV and visit the hosted Web Receiver URL (`/app/#/tv`). It delivers a clean 10-foot QR/PIN receiver with zero installation required.",
  },
  {
    q: "Do my screen frames go through the internet or any cloud server?",
    a: "No. AirBeam is local-first and private by architecture. Discovery, pairing, and live video streams stay directly between your devices on your Wi-Fi network.",
  },
  {
    q: "Why do download links always point to the newest version?",
    a: "Every push to GitHub automatically triggers GitHub Actions to build Windows, macOS, Linux, Android Mobile, Android TV, and Web binaries. This page dynamically loads assets and SHA-256 checksums directly from GitHub Releases.",
  },
  {
    q: "Can I use AirBeam from an iPhone or iPad?",
    a: "Yes. Tap 'Open Web Sender' in Safari and choose Share → Add to Home Screen to install the lightweight PWA sender immediately with zero App Store wait.",
  },
];

export function Website() {
  const [previewMode, setPreviewMode] = useState<PreviewMode>("screen");
  const [openFaq, setOpenFaq] = useState<number | null>(0);
  const [isMobileView, setIsMobileView] = useState(() =>
    typeof window !== "undefined" ? window.matchMedia("(max-width: 640px)").matches : false
  );
  const visitorOs = useMemo(() => detectVisitorOs(), []);

  useEffect(() => {
    const mq = window.matchMedia("(max-width: 640px)");
    const onChange = (e: MediaQueryListEvent) => setIsMobileView(e.matches);
    setIsMobileView(mq.matches);
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, []);
  const [release, setRelease] = useState<ReleaseInfo>({
    tagName: `v${BRAND.version}`,
    publishedAt: null,
    htmlUrl: `${BRAND.github.releasesUrl}/latest`,
    isLive: true,
    isPrerelease: false,
    assetsByKey: { ...FALLBACK_ASSETS },
  });

  useEffect(() => {
    fetchLatestRelease().then(setRelease);
  }, []);

  const primaryCta = getPrimaryCta(visitorOs, release);
  const scene = PREVIEW_SCENES[previewMode];

  const desktopRules = RELEASE_ASSET_RULES.filter((r) => r.group === "desktop");
  const tvRules = RELEASE_ASSET_RULES.filter((r) => r.group === "tv");
  const mobileRules = RELEASE_ASSET_RULES.filter((r) => r.group === "mobile");
  const webRules = RELEASE_ASSET_RULES.filter((r) => r.group === "web");

  return (
    <div>
      <nav className="site-nav">
        <div className="site-nav-inner">
          <a href="#" className="site-brand">
            <img
              src="./brand-icon.png"
              alt="AirBeam logo"
              width={24}
              height={24}
              style={{ borderRadius: 6, display: "block" }}
            />
            <span>{BRAND.name}</span>
          </a>
          <div className="site-links">
            <a href="#features">Features</a>
            <a href="#compatibility">Compatibility</a>
            <a href="#downloads">Downloads</a>
            <a href="#faq">FAQ</a>
            <a href={BRAND.github.repoUrl} target="_blank" rel="noreferrer">
              GitHub
            </a>
          </div>
          <a href="#downloads" className="ab-btn ab-btn-primary ab-btn-sm">
            Download
          </a>
        </div>
      </nav>

      <header className="site-hero">
        <div className="hero-ambient" aria-hidden="true" />
        <img src="./brand-icon.png" alt="" aria-hidden="true" className="hero-ambient-icon" />

        <div className="site-eyebrow">
          <span className="ab-dot ab-dot-live" />
          <span>{release.tagName} · No TV App Required</span>
        </div>

        <h1 className="site-h1">
          Your screen.
          <br />
          <span>On every TV.</span>
        </h1>

        <p className="site-lead" style={{ maxWidth: 440, margin: "18px auto 28px" }}>
          Mirror to any TV over Wi-Fi. No cables. No cloud.
        </p>

        <div className="site-cta-row">
          <a href={primaryCta.href} className="ab-btn ab-btn-primary ab-btn-lg">
            <IconDownload size={18} />
            {primaryCta.label}
          </a>
          <a href="./app/#/send" className="ab-btn ab-btn-secondary ab-btn-lg">
            Open Web Sender
            <IconArrowRight size={17} />
          </a>
        </div>
        <div className="site-cta-note">{primaryCta.sublabel}</div>

        <div className="hero-stage">
          <div className="hero-tv-bezel">
            <img
              key={scene.image}
              src={scene.image}
              alt={`${scene.label} preview`}
              className="hero-tv-bg-img"
            />
            <div className="hero-tv-vignette" aria-hidden="true" />
            <div className="hero-tv-content">
              <div className="hero-tv-top">
                <span className="ab-pill hero-tv-status">
                  <span className="ab-dot ab-dot-live" />
                  {scene.pill}
                </span>
                <span className="hero-tv-badge">{scene.badge}</span>
              </div>

              {previewMode === "link" ? (
                <div className="hero-link-card">
                  <img src="./hero-mark.png" alt="" aria-hidden="true" className="hero-mini-mark" />
                  <div>
                    <div className="hero-link-title">{scene.title}</div>
                    <div className="hero-link-sub">{scene.meta}</div>
                  </div>
                </div>
              ) : (
                <div className="hero-bottom-overlay">
                  {previewMode === "video" && (
                    <div className="hero-scrubber" aria-hidden="true">
                      <span>1:42</span>
                      <div className="hero-scrubber-track">
                        <div className="hero-scrubber-fill" />
                      </div>
                      <span>3:18</span>
                    </div>
                  )}
                  <div className="hero-tv-bottom-row">
                    <div className="hero-caption-left">
                      <div className="hero-tv-title">
                        {isMobileView && scene.mobileTitle ? scene.mobileTitle : scene.title}
                      </div>
                      <div className="hero-tv-sub">{scene.meta}</div>
                    </div>
                    {previewMode === "screen" && (
                      <img
                        src="./hero-mark.png"
                        alt="AirBeam beam icon"
                        className="hero-corner-mark"
                      />
                    )}
                  </div>
                </div>
              )}
            </div>
            <div className="hero-home-bar" aria-hidden="true" />
            <img
              src="./iphone-frame.png"
              alt=""
              aria-hidden="true"
              className="hero-iphone-frame"
            />
          </div>
          <div className="hero-tv-stand" />
          <div className="hero-mode-bar" role="tablist" aria-label="Preview sharing mode">
            {(Object.keys(PREVIEW_SCENES) as PreviewMode[]).map((key) => (
              <button
                key={key}
                data-active={previewMode === key}
                onClick={() => setPreviewMode(key)}
              >
                {PREVIEW_SCENES[key].label}
              </button>
            ))}
          </div>
        </div>

        <div className="kpi-band" aria-label="Product highlights">
          {KPIS.map((kpi) => (
            <div key={kpi.label} className="kpi-card">
              <div className="kpi-value">{kpi.value}</div>
              <div className="kpi-label">{kpi.label}</div>
              <div className="kpi-sub">{kpi.sub}</div>
            </div>
          ))}
        </div>
      </header>

      <section id="how-it-works" className="site-section" style={{ paddingBottom: 40 }}>
        <div className="site-section-head">
          <h2 className="site-h2">Up and mirroring in seconds.</h2>
          <p className="site-sub">No accounts. No dongles. No cloud latency. Just your screen and your TV.</p>
        </div>
        <div className="steps-grid">
          {STEPS.map((step) => (
            <div key={step.num} className="step-card">
              <span className="step-num">STEP {step.num}</span>
              <h3 style={{ margin: "0 0 8px", fontSize: 19, fontWeight: 600, letterSpacing: "-0.02em" }}>
                {step.title}
              </h3>
              <p style={{ margin: 0, fontSize: 14, lineHeight: 1.6, color: "var(--ab-text-secondary)" }}>
                {step.desc}
              </p>
            </div>
          ))}
        </div>
      </section>

      <section id="features" className="site-section">
        <div className="site-section-head">
          <h2 className="site-h2">Share everything. Effortlessly.</h2>
          <p className="site-sub">
            Designed to feel native, quiet, and fast — whether you are presenting slides, sharing photos, or mirroring your desktop.
          </p>
        </div>

        <div className="bento-grid">
          {FEATURES.map((feat) => {
            const Icon = feat.icon;
            return (
              <div key={feat.title} className="bento-card">
                <div className="bento-icon">
                  <Icon size={20} />
                </div>
                <h3 style={{ margin: "0 0 8px", fontSize: 18, fontWeight: 600, letterSpacing: "-0.02em" }}>
                  {feat.title}
                </h3>
                <p style={{ margin: 0, fontSize: 14, lineHeight: 1.55, color: "var(--ab-text-secondary)" }}>
                  {feat.desc}
                </p>
              </div>
            );
          })}
        </div>
      </section>

      <section id="compatibility" className="compat-band">
        <div className="site-section" style={{ paddingTop: 72, paddingBottom: 72 }}>
          <div className="site-section-head" style={{ marginBottom: 32 }}>
            <h2 className="site-h2">Built for every screen in the room.</h2>
            <p className="site-sub">Zero-APK Google Cast out of the box. Optional native TV app and web receivers everywhere else.</p>
          </div>
          <div className="compat-chips" style={{ marginBottom: 32 }}>
            {COMPATIBILITY.map((label) => (
              <span key={label} className="compat-chip">
                {label}
              </span>
            ))}
          </div>
          <div className="compat-tiers">
            {TV_COMPAT_TIERS.map((tier) => (
              <div key={tier.title} className="compat-tier-card">
                <span className={tier.badgeGreen ? "compare-badge compare-badge-green" : "compare-badge"}>
                  {tier.badge}
                </span>
                <h3>{tier.title}</h3>
                <p>{tier.desc}</p>
              </div>
            ))}
          </div>
          <div className="compare-wrap">
            <table className="compare-table">
              <thead>
                <tr>
                  <th>Capability</th>
                  <th>
                    <span className="compare-badge compare-badge-green">Zero-APK Google Cast</span>
                  </th>
                  <th>
                    <span className="compare-badge">AirBeam TV App</span>
                  </th>
                  <th>Smart TV Browser</th>
                </tr>
              </thead>
              <tbody>
                {COMPARISON_ROWS.map((row) => (
                  <tr key={row.feature}>
                    <td>{row.feature}</td>
                    <td>{row.cast}</td>
                    <td>{row.webrtc}</td>
                    <td>{row.browser}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </section>

      <section className="site-section" style={{ paddingBottom: 40 }}>
        <div className="pillars">
          <div>
            <IconZap size={22} style={{ color: "var(--ab-accent)", marginBottom: 12 }} />
            <h3 style={{ margin: "0 0 8px", fontSize: 19, fontWeight: 600 }}>Ultra-low latency</h3>
            <p style={{ margin: 0, fontSize: 14, lineHeight: 1.6, color: "var(--ab-text-secondary)" }}>
              Direct peer-to-peer WebRTC transport delivers crisp 1080p 60 fps mirroring with minimal delay across local Wi-Fi.
            </p>
          </div>
          <div>
            <IconShield size={22} style={{ color: "var(--ab-accent)", marginBottom: 12 }} />
            <h3 style={{ margin: "0 0 8px", fontSize: 19, fontWeight: 600 }}>Private by architecture</h3>
            <p style={{ margin: 0, fontSize: 14, lineHeight: 1.6, color: "var(--ab-text-secondary)" }}>
              No accounts, no trackers, no cloud relays required. Every frame travels directly from your device to your TV.
            </p>
          </div>
          <div>
            <IconWifi size={22} style={{ color: "var(--ab-accent)", marginBottom: 12 }} />
            <h3 style={{ margin: "0 0 8px", fontSize: 19, fontWeight: 600 }}>Simple QR &amp; PIN pairing</h3>
            <p style={{ margin: 0, fontSize: 14, lineHeight: 1.6, color: "var(--ab-text-secondary)" }}>
              Auto-discovery over mDNS paired with a clean 6-digit PIN and scannable QR code makes connecting effortless.
            </p>
          </div>
        </div>
      </section>

      <section id="downloads" className="site-section">
        <div className="site-section-head">
          <h2 className="site-h2">Download {BRAND.name}.</h2>
          <p className="site-sub">
            One unified codebase built automatically for every platform — always up to date from GitHub Releases.
          </p>
          <div className="dl-status-bar">
            <span className={release.isLive ? "ab-dot ab-dot-live" : "ab-dot ab-dot-busy"} />
            <span>
              {release.isLive
                ? `Live release ${release.tagName}${release.isPrerelease ? " (rolling build)" : ""}`
                : "Checking GitHub Releases for latest binaries..."}
            </span>
            <a
              href={release.htmlUrl}
              target="_blank"
              rel="noreferrer"
              style={{ color: "var(--ab-accent)", textDecoration: "none", fontWeight: 500 }}
            >
              View all →
            </a>
          </div>
        </div>

        <div className="dl-grid">
          <div className="dl-card">
            <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
              <IconScreen size={20} />
              <h3 style={{ margin: 0, fontSize: 19, fontWeight: 600 }}>Desktop Apps</h3>
            </div>
            <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
              {desktopRules.map((rule) => {
                const asset = release.assetsByKey[rule.key];
                return (
                  <a
                    key={rule.key}
                    className="dl-row"
                    href={asset?.browser_download_url ?? release.htmlUrl}
                    target={asset ? undefined : "_blank"}
                    rel={asset ? undefined : "noreferrer"}
                  >
                    <div>
                      <div className="dl-row-meta">
                        <span style={{ fontSize: 14, fontWeight: 600 }}>{rule.label}</span>
                        {rule.recommended && <span className="dl-rec">Recommended</span>}
                      </div>
                      <div style={{ fontSize: 12, color: "var(--ab-text-secondary)" }}>{rule.osHint}</div>
                    </div>
                    <span className="ab-pill" style={{ fontSize: 12 }}>
                      {asset && asset.size > 0
                        ? `Download · ${formatBytes(asset.size)}`
                        : "Download"}
                    </span>
                  </a>
                );
              })}
            </div>
          </div>

          <div className="dl-card">
            <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
              <IconTv size={20} />
              <h3 style={{ margin: 0, fontSize: 19, fontWeight: 600 }}>TV Receivers</h3>
            </div>
            <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
              {tvRules.map((rule) => {
                const asset = release.assetsByKey[rule.key];
                return (
                  <a
                    key={rule.key}
                    className="dl-row"
                    href={asset?.browser_download_url ?? release.htmlUrl}
                    target={asset ? undefined : "_blank"}
                    rel={asset ? undefined : "noreferrer"}
                  >
                    <div>
                      <div style={{ fontSize: 14, fontWeight: 600 }}>{rule.label}</div>
                      <div style={{ fontSize: 12, color: "var(--ab-text-secondary)" }}>{rule.osHint}</div>
                    </div>
                    <span className="ab-pill" style={{ fontSize: 12 }}>
                      {asset ? formatBytes(asset.size) : "APK"}
                    </span>
                  </a>
                );
              })}
              <a className="dl-row" href="./app/#/tv">
                <div>
                  <div style={{ fontSize: 14, fontWeight: 600 }}>Universal Smart TV Web Receiver</div>
                  <div style={{ fontSize: 12, color: "var(--ab-text-secondary)" }}>Samsung Tizen, LG webOS &amp; any TV browser</div>
                </div>
                <span className="ab-pill" style={{ fontSize: 12 }}>Launch</span>
              </a>
            </div>
          </div>

          <div className="dl-card">
            <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
              <IconSmartphone size={20} />
              <h3 style={{ margin: 0, fontSize: 19, fontWeight: 600 }}>Mobile</h3>
            </div>
            <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
              {mobileRules.map((rule) => {
                const asset = release.assetsByKey[rule.key];
                return (
                  <a
                    key={rule.key}
                    className="dl-row"
                    href={asset?.browser_download_url ?? release.htmlUrl}
                    target={asset ? undefined : "_blank"}
                    rel={asset ? undefined : "noreferrer"}
                  >
                    <div>
                      <div style={{ fontSize: 14, fontWeight: 600 }}>{rule.label}</div>
                      <div style={{ fontSize: 12, color: "var(--ab-text-secondary)" }}>{rule.osHint}</div>
                    </div>
                    <span className="ab-pill" style={{ fontSize: 12 }}>
                      {asset ? formatBytes(asset.size) : "APK"}
                    </span>
                  </a>
                );
              })}
              <a className="dl-row" href="./app/#/send">
                <div>
                  <div style={{ fontSize: 14, fontWeight: 600 }}>iPhone &amp; iPad (Web PWA)</div>
                  <div style={{ fontSize: 12, color: "var(--ab-text-secondary)" }}>Open in Safari → Add to Home Screen</div>
                </div>
                <span className="ab-pill" style={{ fontSize: 12 }}>Open</span>
              </a>
            </div>
          </div>

          <div className="dl-card">
            <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
              <IconDownload size={20} />
              <h3 style={{ margin: 0, fontSize: 19, fontWeight: 600 }}>Web &amp; Verification</h3>
            </div>
            <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
              {webRules.map((rule) => {
                const asset = release.assetsByKey[rule.key];
                return (
                  <a
                    key={rule.key}
                    className="dl-row"
                    href={asset?.browser_download_url ?? release.htmlUrl}
                    target={asset ? undefined : "_blank"}
                    rel={asset ? undefined : "noreferrer"}
                  >
                    <div>
                      <div style={{ fontSize: 14, fontWeight: 600 }}>{rule.label}</div>
                      <div style={{ fontSize: 12, color: "var(--ab-text-secondary)" }}>{rule.osHint}</div>
                    </div>
                    <span className="ab-pill" style={{ fontSize: 12 }}>
                      {asset ? formatBytes(asset.size) : "GitHub"}
                    </span>
                  </a>
                );
              })}
            </div>
          </div>
        </div>
      </section>

      <section id="faq" className="site-section" style={{ paddingTop: 32 }}>
        <div className="site-section-head">
          <h2 className="site-h2">Frequently asked.</h2>
        </div>
        <div className="faq-list">
          {FAQS.map((item, idx) => (
            <div key={item.q} className="faq-item">
              <button
                className="faq-q"
                onClick={() => setOpenFaq(openFaq === idx ? null : idx)}
                aria-expanded={openFaq === idx}
              >
                <span>{item.q}</span>
                <IconChevronDown
                  size={18}
                  style={{
                    transform: openFaq === idx ? "rotate(180deg)" : "rotate(0deg)",
                    transition: "transform 200ms var(--ab-ease)",
                    flexShrink: 0,
                  }}
                />
              </button>
              {openFaq === idx && <div className="faq-a">{item.a}</div>}
            </div>
          ))}
        </div>
      </section>

      <footer className="site-footer">
        <div className="site-footer-inner">
          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <img
              src="./brand-icon.png"
              alt="AirBeam logo"
              width={22}
              height={22}
              style={{ borderRadius: 5, display: "block" }}
            />
            <strong style={{ color: "var(--ab-text)" }}>{BRAND.name}</strong>
            <span>· {release.tagName} · {BRAND.license} License</span>
          </div>
          <div style={{ display: "flex", gap: 20, flexWrap: "wrap" }}>
            <a href="./app/#/send" style={{ color: "inherit", textDecoration: "none" }}>Web Sender</a>
            <a href="./app/#/tv" style={{ color: "inherit", textDecoration: "none" }}>TV Receiver</a>
            <a href={BRAND.github.releasesUrl} target="_blank" rel="noreferrer" style={{ color: "inherit", textDecoration: "none" }}>Releases</a>
            <a href={BRAND.github.repoUrl} target="_blank" rel="noreferrer" style={{ color: "inherit", textDecoration: "none" }}>GitHub</a>
          </div>
        </div>
      </footer>
    </div>
  );
}
