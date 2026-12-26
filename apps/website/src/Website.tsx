import { useEffect, useMemo, useState } from "react";
import { BRAND, formatBytes, RELEASE_ASSET_RULES } from "@airbeam/brand";
import {
  BrandMark,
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
import { detectVisitorOs, fetchLatestRelease, getPrimaryCta, type ReleaseInfo } from "./releases";

type PreviewMode = "screen" | "video" | "photos" | "link";

const PREVIEW_SCENES: Record<
  PreviewMode,
  { label: string; badge: string; title: string; subtitle: string; gradient: string }
> = {
  screen: {
    label: "Screen",
    badge: "1080p · 60 fps · 6 ms",
    title: "Desktop mirrored live.",
    subtitle: "Crisp low-latency WebRTC over your home Wi-Fi.",
    gradient:
      "radial-gradient(circle at 22% 20%, rgba(41,151,255,0.45), transparent 52%), radial-gradient(circle at 82% 85%, rgba(94,92,230,0.35), transparent 48%), #070709",
  },
  video: {
    label: "Video",
    badge: "Direct LAN Stream",
    title: "Cinema-smooth playback.",
    subtitle: "Cast local videos or stream URLs without cloud uploads.",
    gradient:
      "radial-gradient(circle at 75% 25%, rgba(255,159,10,0.38), transparent 48%), radial-gradient(circle at 20% 80%, rgba(255,55,95,0.3), transparent 50%), #08070a",
  },
  photos: {
    label: "Photos",
    badge: "Slideshow · Crossfade",
    title: "Memories on the big screen.",
    subtitle: "Share albums straight from your phone or laptop.",
    gradient:
      "radial-gradient(circle at 30% 75%, rgba(52,199,89,0.38), transparent 50%), radial-gradient(circle at 75% 20%, rgba(48,209,88,0.22), transparent 45%), #060908",
  },
  link: {
    label: "Link & Note",
    badge: "Instant Push",
    title: "Send URLs & notes in a tap.",
    subtitle: "Hand off links, Wi-Fi passwords, or quick text overlays.",
    gradient:
      "radial-gradient(circle at 50% 18%, rgba(100,210,255,0.35), transparent 50%), radial-gradient(circle at 80% 80%, rgba(0,113,227,0.32), transparent 50%), #06080d",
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

const STEPS = [
  {
    num: "01",
    title: "Open on any TV",
    desc: "Launch the AirBeam TV app on Android TV / Google TV, or open the Web Receiver in any Smart TV browser. A clean QR code and 6-digit PIN appear instantly.",
  },
  {
    num: "02",
    title: "Auto-detected on Wi-Fi",
    desc: "Open AirBeam on your laptop or phone. Nearby TVs on the same Wi-Fi appear automatically — no router setup, cables, or accounts required.",
  },
  {
    num: "03",
    title: "Mirror everything in 1 tap",
    desc: "Stream your full screen, camera, local videos, photo slideshows, web links, or quick text overlays with crisp low-latency WebRTC.",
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
    q: "How do I install AirBeam on my Android TV or Google TV?",
    a: "Download AirBeam TV (.apk) from the Downloads section above. You can sideload it via the Downloader app on your TV, a USB drive, or run `adb install AirBeam-AndroidTV.apk`. Once opened, it shows a QR code and 6-digit PIN.",
  },
  {
    q: "Does AirBeam work on Samsung, LG, or other Smart TVs?",
    a: "Yes. Open the built-in web browser on your Smart TV and visit the hosted Web Receiver URL (`/app/#/tv`). It delivers the same minimal 10-foot pairing screen with zero installation required.",
  },
  {
    q: "Do my screen frames go through the internet or any cloud server?",
    a: "No. AirBeam is LAN-first and privacy-first. Discovery, pairing, and WebRTC video streams stay directly between your devices on your local Wi-Fi network.",
  },
  {
    q: "Why does the download button always point to the newest version?",
    a: "Every push to a release tag on GitHub automatically triggers GitHub Actions to build installers for Windows, macOS, Linux, Android Mobile, Android TV, and Web. This page queries the latest GitHub Release dynamically.",
  },
  {
    q: "Can I use AirBeam from an iPhone or iPad?",
    a: "Yes. Tap 'Open Web Sender' in Safari and choose Share → Add to Home Screen to install the lightweight PWA sender immediately with no App Store wait.",
  },
];

export function Website() {
  const [previewMode, setPreviewMode] = useState<PreviewMode>("screen");
  const [openFaq, setOpenFaq] = useState<number | null>(0);
  const visitorOs = useMemo(() => detectVisitorOs(), []);
  const [release, setRelease] = useState<ReleaseInfo>({
    tagName: `v${BRAND.version}`,
    publishedAt: null,
    htmlUrl: BRAND.github.releasesUrl,
    isLive: false,
    isPrerelease: false,
    assetsByKey: {},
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
            <BrandMark size={20} />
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
        <div className="site-eyebrow">
          <span className="ab-dot ab-dot-live" />
          <span>{release.tagName} · Open-source · Zero cloud</span>
        </div>

        <h1 className="site-h1">
          Your screen.
          <br />
          <span>On every TV.</span>
        </h1>

        <p className="site-lead">{BRAND.description}</p>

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
            <div className="hero-tv-screen-bg" style={{ background: scene.gradient }} />
            <div className="hero-tv-content">
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                <span className="ab-pill" style={{ background: "rgba(255,255,255,0.1)", color: "#fff", borderColor: "rgba(255,255,255,0.14)" }}>
                  <span className="ab-dot ab-dot-live" />
                  Living Room TV · AirBeam
                </span>
                <span style={{ fontSize: 12, color: "rgba(255,255,255,0.68)", fontFamily: "var(--ab-font-mono)" }}>
                  {scene.badge}
                </span>
              </div>
              <div style={{ maxWidth: 460 }}>
                <div style={{ fontSize: "clamp(24px, 3.6vw, 40px)", fontWeight: 600, letterSpacing: "-0.03em", lineHeight: 1.08 }}>
                  {scene.title}
                </div>
                <div style={{ fontSize: 15, color: "rgba(255,255,255,0.72)", marginTop: 8 }}>
                  {scene.subtitle}
                </div>
              </div>
            </div>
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
            <p className="site-sub">Native apps where it matters. Instant web receivers everywhere else.</p>
          </div>
          <div className="compat-chips">
            {COMPATIBILITY.map((label) => (
              <span key={label} className="compat-chip">
                {label}
              </span>
            ))}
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
                      {asset ? `Download · ${formatBytes(asset.size)}` : "Release"}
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
            <BrandMark size={18} />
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
