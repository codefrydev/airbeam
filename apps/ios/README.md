# AirBeam for iOS

## Option 1 — Instant Zero-Install (Works Today)
iPhone and iPad users can mirror camera feeds, photos, videos, links, and notes **immediately** using the hosted Web Sender PWA:

1. Open `https://<your-github-username>.github.io/<repo>/app/#/send` in **Safari**.
2. Tap **Share → Add to Home Screen**.
3. Scan the QR code shown on any **AirBeam TV** receiver to pair over Wi-Fi.

## Option 2 — Native iOS App (SwiftUI + ReplayKit)
Because Apple requires a paid **Apple Developer Program** membership, signing certificates, and provisioning profiles to distribute an `.ipa` file, native iOS builds are not auto-signed by the default GitHub Actions workflow.

To add native system-wide screen mirroring on iOS:
1. Create a SwiftUI app target in Xcode (`app.airbeam.ios`).
2. Add a **Broadcast Upload Extension** (`ReplayKit`) that encodes `CMSampleBuffer` frames into WebRTC via `WebRTC.framework`.
3. Connect to the receiver's `ws://<tv-ip>:8765/ws` signaling endpoint using the exact JSON contract defined in `packages/protocol/src/types.ts`.
4. Add your Apple certificates as GitHub Secrets (`IOS_CERT_P12`, `IOS_PROVISION_PROFILE`) and enable an `ios-release` job in `.github/workflows/release.yml`.
