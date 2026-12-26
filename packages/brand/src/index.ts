/**
 * Single source of truth for AirBeam branding, networking defaults,
 * and GitHub release asset mapping.
 * Rename your product here and every app + website updates automatically.
 */
export const BRAND = {
  name: "AirBeam",
  tagline: "Your screen. On every TV.",
  description:
    "Minimal, zero-cloud screen mirroring and media casting for Android TV, Google TV, and every Smart TV — from Windows, macOS, Linux, Android, iOS, and the web.",
  version: "1.0.0",
  license: "MIT",
  github: {
    /** Update these two values when you push to your own GitHub repository. */
    owner: "abhijeetunreal",
    repo: "airbeam",
    get repoUrl() {
      return `https://github.com/${this.owner}/${this.repo}`;
    },
    get releasesUrl() {
      return `https://github.com/${this.owner}/${this.repo}/releases`;
    },
    get latestReleaseApiUrl() {
      return `https://api.github.com/repos/${this.owner}/${this.repo}/releases/latest`;
    },
    get pagesUrl() {
      return `https://${this.owner}.github.io/${this.repo}`;
    },
    get webAppUrl() {
      return `https://${this.owner}.github.io/${this.repo}/app/`;
    },
  },
  network: {
    signalingPort: 8765,
    discoveryPort: 8766,
    mdnsService: "_airbeam._tcp.local.",
    protocolVersion: 1,
    uriScheme: "airbeam",
  },
} as const;

export type PlatformKey =
  | "windows-exe"
  | "windows-msi"
  | "macos-arm64"
  | "macos-x64"
  | "linux-appimage"
  | "linux-deb"
  | "linux-rpm"
  | "android-tv"
  | "android-mobile"
  | "web-bundle"
  | "checksums";

export interface PlatformAssetRule {
  key: PlatformKey;
  label: string;
  shortLabel: string;
  group: "desktop" | "tv" | "mobile" | "web";
  osHint: string;
  /** Regex matching the filename uploaded to GitHub Releases. */
  pattern: RegExp;
  recommended?: boolean;
}

export const RELEASE_ASSET_RULES: PlatformAssetRule[] = [
  {
    key: "windows-exe",
    label: "Windows Installer",
    shortLabel: "Windows (.exe)",
    group: "desktop",
    osHint: "Windows 10 / 11 (x64)",
    pattern: /setup\.exe$|\.exe$/i,
    recommended: true,
  },
  {
    key: "windows-msi",
    label: "Windows MSI",
    shortLabel: "Windows (.msi)",
    group: "desktop",
    osHint: "Enterprise / silent install",
    pattern: /\.msi$/i,
  },
  {
    key: "macos-arm64",
    label: "macOS (Apple Silicon)",
    shortLabel: "macOS ARM64 (.dmg)",
    group: "desktop",
    osHint: "M1 / M2 / M3 / M4 Macs",
    pattern: /(aarch64|arm64).*\.dmg$/i,
    recommended: true,
  },
  {
    key: "macos-x64",
    label: "macOS (Intel)",
    shortLabel: "macOS Intel (.dmg)",
    group: "desktop",
    osHint: "Intel-based Macs",
    pattern: /(x64|x86_64|intel).*\.dmg$/i,
  },
  {
    key: "linux-appimage",
    label: "Linux AppImage",
    shortLabel: "Linux (.AppImage)",
    group: "desktop",
    osHint: "Ubuntu, Fedora, Arch & more",
    pattern: /\.AppImage$/i,
    recommended: true,
  },
  {
    key: "linux-deb",
    label: "Linux Debian Package",
    shortLabel: "Linux (.deb)",
    group: "desktop",
    osHint: "Debian / Ubuntu / Mint",
    pattern: /\.deb$/i,
  },
  {
    key: "linux-rpm",
    label: "Linux RPM Package",
    shortLabel: "Linux (.rpm)",
    group: "desktop",
    osHint: "Fedora / RHEL / openSUSE",
    pattern: /\.rpm$/i,
  },
  {
    key: "android-tv",
    label: "Android TV / Google TV",
    shortLabel: "TV Receiver (.apk)",
    group: "tv",
    osHint: "Android TV 8+, Google TV, Fire TV",
    pattern: /android[-_]?tv.*\.apk$|[-_]tv\.apk$/i,
    recommended: true,
  },
  {
    key: "android-mobile",
    label: "Android Mobile",
    shortLabel: "Android (.apk)",
    group: "mobile",
    osHint: "Android 9+ phones & tablets",
    pattern: /airbeam[-_]?android\.apk$|android(?![-_]?tv).*\.apk$|mobile.*\.apk$/i,
    recommended: true,
  },
  {
    key: "web-bundle",
    label: "Self-Hosted Web Bundle",
    shortLabel: "Web App (.zip)",
    group: "web",
    osHint: "Sender & TV Receiver static files",
    pattern: /web.*\.zip$/i,
  },
  {
    key: "checksums",
    label: "SHA-256 Checksums",
    shortLabel: "SHA256SUMS.txt",
    group: "web",
    osHint: "Verify download integrity",
    pattern: /SHA256SUMS/i,
  },
];

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "—";
  const units = ["B", "KB", "MB", "GB"];
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  return `${value.toFixed(unit === 0 ? 0 : 1)} ${units[unit]}`;
}
