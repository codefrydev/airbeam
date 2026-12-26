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
  isPrerelease: boolean;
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

interface RawGitHubRelease {
  tag_name?: string;
  published_at?: string;
  html_url?: string;
  draft?: boolean;
  prerelease?: boolean;
  assets?: GitHubAsset[];
}

function mapRelease(data: RawGitHubRelease): ReleaseInfo {
  const assetsByKey: Partial<Record<PlatformKey, GitHubAsset>> = {};
  for (const asset of data.assets ?? []) {
    for (const rule of RELEASE_ASSET_RULES) {
      if (!assetsByKey[rule.key] && rule.pattern.test(asset.name)) {
        assetsByKey[rule.key] = asset;
      }
    }
  }
  return {
    tagName: data.tag_name || `v${BRAND.version}`,
    publishedAt: data.published_at || null,
    htmlUrl: data.html_url || BRAND.github.releasesUrl,
    isLive: (data.assets?.length ?? 0) > 0,
    isPrerelease: Boolean(data.prerelease),
    assetsByKey,
  };
}

/**
 * Queries GitHub Releases list (includes pre-releases like the rolling `latest` tag
 * published on every push to main), falling back cleanly to the releases page.
 */
export async function fetchLatestRelease(): Promise<ReleaseInfo> {
  const fallback: ReleaseInfo = {
    tagName: `v${BRAND.version}`,
    publishedAt: null,
    htmlUrl: BRAND.github.releasesUrl,
    isLive: false,
    isPrerelease: false,
    assetsByKey: {},
  };

  try {
    const res = await fetch(
      `https://api.github.com/repos/${BRAND.github.owner}/${BRAND.github.repo}/releases?per_page=10`,
      { headers: { Accept: "application/vnd.github+json" } }
    );
    if (!res.ok) return fallback;
    const list = (await res.json()) as RawGitHubRelease[];
    const usable = list.filter((r) => !r.draft && (r.assets?.length ?? 0) > 0);
    const preferred = usable.find((r) => !r.prerelease) ?? usable[0] ?? list.find((r) => !r.draft);
    return preferred ? mapRelease(preferred) : fallback;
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
