import { BRAND, RELEASE_ASSET_RULES, type PlatformKey } from "@airbeam/brand";

export interface GitHubAsset {
  name: string;
  size: number;
  browser_download_url: string;
}

export interface ReleaseInfo {
  tagName: string;
  publishedAt: string | null;
  htmlUrl: string;
  isLive: boolean;
  assetsByKey: Partial<Record<PlatformKey, GitHubAsset>>;
}

export type VisitorOs =
  | "windows"
  | "macos"
  | "linux"
  | "android"
  | "ios"
  | "other";

export function detectVisitorOs(): VisitorOs {
  const ua = navigator.userAgent.toLowerCase();
  const platform = (navigator.platform || "").toLowerCase();
  if (/android/.test(ua)) return "android";
  if (/iphone|ipad|ipod/.test(ua)) return "ios";
  if (/win/.test(platform) || /windows/.test(ua)) return "windows";
  if (/mac/.test(platform) || /macintosh/.test(ua)) return "macos";
  if (/linux/.test(platform) || /linux/.test(ua)) return "linux";
  return "other";
}

export async function fetchLatestRelease(): Promise<ReleaseInfo> {
  const fallback: ReleaseInfo = {
    tagName: `v${BRAND.version}`,
    publishedAt: null,
    htmlUrl: BRAND.github.releasesUrl,
    isLive: false,
    assetsByKey: {},
  };

  try {
    const res = await fetch(BRAND.github.latestReleaseApiUrl, {
      headers: { Accept: "application/vnd.github+json" },
    });
    if (!res.ok) return fallback;
    const data = (await res.json()) as {
      tag_name?: string;
      published_at?: string;
      html_url?: string;
      assets?: GitHubAsset[];
    };

    const assetsByKey: Partial<Record<PlatformKey, GitHubAsset>> = {};
    for (const asset of data.assets ?? []) {
      for (const rule of RELEASE_ASSET_RULES) {
        if (!assetsByKey[rule.key] && rule.pattern.test(asset.name)) {
          assetsByKey[rule.key] = asset;
        }
      }
    }

    return {
      tagName: data.tag_name || fallback.tagName,
      publishedAt: data.published_at || null,
      htmlUrl: data.html_url || fallback.htmlUrl,
      isLive: true,
      assetsByKey,
    };
  } catch {
    return fallback;
  }
}

export function getPrimaryCta(os: VisitorOs, release: ReleaseInfo): {
  label: string;
  href: string;
  sublabel: string;
} {
  const map: Record<VisitorOs, { key?: PlatformKey; label: string; sublabel: string }> = {
    windows: { key: "windows-exe", label: "Download for Windows", sublabel: "Windows 10 / 11 · Installer (.exe)" },
    macos: { key: "macos-arm64", label: "Download for macOS", sublabel: "Apple Silicon & Intel (.dmg)" },
    linux: { key: "linux-appimage", label: "Download for Linux", sublabel: "AppImage & Debian (.deb)" },
    android: { key: "android-mobile", label: "Download for Android", sublabel: "Android 9+ (.apk)" },
    ios: { label: "Open Web Sender", sublabel: "Instant zero-install PWA for Safari" },
    other: { label: "Download AirBeam", sublabel: "Windows, macOS, Linux, Android & TV" },
  };

  const entry = map[os];
  if (os === "ios") {
    return {
      label: entry.label,
      href: "./app/#/send",
      sublabel: entry.sublabel,
    };
  }
  const asset = entry.key ? release.assetsByKey[entry.key] : undefined;
  return {
    label: entry.label,
    href: asset?.browser_download_url ?? "#downloads",
    sublabel: entry.sublabel,
  };
}
