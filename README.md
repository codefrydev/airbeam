# AirBeam

**Your screen. On every TV. No TV app required.**

AirBeam is a minimal, Apple-inspired, cross-platform screen mirroring and media casting suite. Mirror your entire screen, any app window, live camera, videos, photos, web links, or quick text directly to **Google TV, Android TV, Chromecast, Fire TV, Samsung Smart TV, LG webOS**, or any TV browser — completely private over local Wi-Fi.

## Highlights & KPIs

| Metric | Detail |
| :--- | :--- |
| **0 TV Apps Required** | Built-in **Google Cast (`CastV2`)** works out of the box on Google TV & Chromecast |
| **1080p HD** | Adaptive `720p Fast · VP8`, `1080p HD · VP8`, and `1080p Sharp · VP9` with auto-recovery |
| **150 ms Pipeline** | Strictly isolated per-session streaming with sequential FIFO ordering |
| **100% Local Wi-Fi** | Zero cloud servers, zero accounts, hotspot-safe ARP-first discovery |

## Connection Modes

| Capability | Zero-APK Google Cast | AirBeam TV App (WebRTC) | Smart TV Browser |
| :--- | :--- | :--- | :--- |
| Install required on TV | **None** | AirBeam TV `.apk` | **None** |
| Auto-discovery | ARP + Cast + mDNS + SSDP | UDP Beacon + mDNS | QR code + 6-digit PIN |
| Screen / Window / Camera | `720p` / `1080p` VP8 & VP9 | `1080p 60 fps` WebRTC | `1080p` WebRTC |
| Target TVs | Google TV, Android TV, Chromecast | Android TV, Google TV, Fire TV | Samsung, LG, any TV browser |

## Monorepo Structure

```text
packages/
  brand/          # Single source of truth for name, GitHub repo, ports, release asset mapping
  protocol/       # Shared WebRTC & WebSocket signaling types, PIN/QR codec, state machine + tests
  ui/             # Apple-inspired minimal design tokens, glass surfaces, SVG QR code, icons
apps/
  desktop/        # Tauri 2 + React + Rust (CastV2 client, media server, ARP-first discovery)
  web-app/        # Unified Web Sender (#/send) & Universal TV Receiver (#/tv)
  android/        # Native Kotlin project: Android TV / Google TV (:tv) & Mobile (:mobile)
  ios/            # iOS ReplayKit guide + instant zero-install Safari PWA notes
  website/        # Product showcase website with KPIs, comparison & dynamic GitHub Releases
.github/workflows/
  ci.yml          # Typecheck, unit tests, web/site/desktop builds, Rust cargo check
  pages.yml       # Auto-deploy showcase website + hosted web app to GitHub Pages
  release.yml     # Auto-build Win, macOS, Linux, Android, Android TV & Web -> GitHub Releases
```

## Live URLs & Automated Releases

- **Website:** `https://abhijeetunreal.github.io/airbeam/`
- **Web Sender / TV Receiver:** `https://abhijeetunreal.github.io/airbeam/app/`
- **Releases & Downloads:** `https://github.com/abhijeetunreal/airbeam/releases`

Every push to `main` builds and publishes rolling release binaries (`latest` pre-release); pushing a version tag (`git tag v1.0.0 && git push origin v1.0.0`) publishes an official release. The showcase website dynamically queries GitHub Releases so every download link stays up to date automatically.

## License

MIT
