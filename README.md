# AirBeam

**Your screen. On every TV.**

AirBeam is a minimal, Apple-inspired, cross-platform screen mirroring and media casting application. Mirror your screen, camera, videos, photos, web links, or quick text directly to **Android TV, Google TV, Fire TV, Samsung Smart TV, LG webOS**, or any TV browser — over local Wi-Fi with **zero cloud dependency**.

## Monorepo Structure

```text
packages/
  brand/          # Single source of truth for name, GitHub repo, ports, release asset mapping
  protocol/       # Shared WebRTC & WebSocket signaling types, PIN/QR codec, state machine + tests
  ui/             # Apple-inspired minimal design tokens, glass surfaces, SVG QR code, icons
apps/
  web-app/        # Unified Web Sender (#/send) & Universal TV Receiver (#/tv)
  desktop/        # Tauri 2 + React + Rust desktop app (Windows, macOS, Linux)
  android/        # Native Kotlin project: Android TV / Google TV (:tv) & Mobile (:mobile)
  ios/            # iOS ReplayKit guide + instant zero-install Safari PWA notes
  website/        # Product showcase website with dynamic GitHub Releases downloads
.github/workflows/
  ci.yml          # Typecheck, unit tests, builds, Rust cargo check
  pages.yml       # Auto-deploy showcase website + hosted web app to GitHub Pages
  release.yml     # Auto-build Win, macOS, Linux, Android, Android TV & Web -> GitHub Releases
```

## Quick Start (Local Development)

```bash
npm install
npm run build:packages
npm test
npm run dev:site    # Showcase website at http://localhost:5173
npm run dev:web     # Web Sender & TV Receiver at http://localhost:5174
```

## Automated End-to-End CI/CD Setup

1. Update `github.owner` and `github.repo` in [`packages/brand/src/index.ts`](packages/brand/src/index.ts) to match your GitHub repository.
2. Push this repo to GitHub (`main` branch).
3. In GitHub **Settings → Pages → Source**, select **GitHub Actions**.
   - Your showcase website deploys to `https://<owner>.github.io/<repo>/`
   - Your hosted Web Sender & TV Receiver deploy to `https://<owner>.github.io/<repo>/app/`
4. Push a version tag to build **all platforms** automatically:
   ```bash
   git tag v1.0.0
   git push origin v1.0.0
   ```
   GitHub Actions builds Windows (`.exe`/`.msi`), macOS ARM64 & Intel (`.dmg`), Linux (`.AppImage`/`.deb`), Android TV (`.apk`), Android Mobile (`.apk`), Web (`.zip`), and `SHA256SUMS.txt`, publishes the GitHub Release, and the website automatically updates every download link.

## License

MIT
