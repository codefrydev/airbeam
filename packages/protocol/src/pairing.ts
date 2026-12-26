import { BRAND } from "@airbeam/brand";

export interface PairingInfo {
  host: string;
  port: number;
  pin: string;
  name?: string;
}

/** Generate a 6-digit numeric pairing PIN (e.g. "482910"). */
export function generatePin(): string {
  const num = Math.floor(100000 + Math.random() * 900000);
  return String(num);
}

/** Format a 6-digit PIN as "482 910" for TV readability. */
export function formatPin(pin: string): string {
  const digits = normalizePin(pin);
  if (digits.length !== 6) return digits;
  return `${digits.slice(0, 3)} ${digits.slice(3)}`;
}

/** Strip non-digits and limit to 6 characters. */
export function normalizePin(pin: string): string {
  return pin.replace(/\D/g, "").slice(0, 6);
}

/** Validate a 6-digit PIN string. */
export function isValidPin(pin: string): boolean {
  return /^\d{6}$/.test(normalizePin(pin));
}

/** Encode pairing details into an `airbeam://pair?...` URI. */
export function encodePairingUri(info: PairingInfo): string {
  const params = new URLSearchParams();
  params.set("host", info.host.trim());
  params.set("port", String(info.port || BRAND.network.signalingPort));
  params.set("pin", normalizePin(info.pin));
  if (info.name) {
    params.set("name", info.name.trim());
  }
  return `${BRAND.network.uriScheme}://pair?${params.toString()}`;
}

/**
 * Encode pairing details as a clickable Web Sender URL so any phone camera
 * can scan the TV QR code and immediately start mirroring without installing anything.
 */
export function encodeWebSenderQrUrl(
  info: PairingInfo,
  webAppBaseUrl: string = BRAND.github.webAppUrl
): string {
  const cleanBase = webAppBaseUrl.replace(/\/+$/, "");
  const params = new URLSearchParams();
  params.set("host", info.host.trim());
  params.set("port", String(info.port || BRAND.network.signalingPort));
  params.set("pin", normalizePin(info.pin));
  if (info.name) {
    params.set("name", info.name.trim());
  }
  return `${cleanBase}/#/send?${params.toString()}`;
}

/** Decode either an `airbeam://pair?...` URI or a Web Sender URL into PairingInfo. */
export function decodePairingInput(input: string): PairingInfo | null {
  const trimmed = input.trim();
  if (!trimmed) return null;

  try {
    let queryString = "";
    if (trimmed.includes("#/send?")) {
      queryString = trimmed.split("#/send?")[1] ?? "";
    } else if (trimmed.startsWith(`${BRAND.network.uriScheme}://`)) {
      const idx = trimmed.indexOf("?");
      queryString = idx >= 0 ? trimmed.slice(idx + 1) : "";
    } else if (trimmed.includes("host=") && trimmed.includes("pin=")) {
      const idx = trimmed.indexOf("?");
      queryString = idx >= 0 ? trimmed.slice(idx + 1) : trimmed;
    } else {
      return null;
    }

    const params = new URLSearchParams(queryString);
    const host = params.get("host")?.trim();
    const rawPort = params.get("port");
    const rawPin = params.get("pin");
    const name = params.get("name")?.trim() || undefined;

    if (!host || !rawPin) return null;
    const pin = normalizePin(rawPin);
    if (!isValidPin(pin)) return null;

    const port = rawPort ? Number.parseInt(rawPort, 10) : BRAND.network.signalingPort;
    if (!Number.isFinite(port) || port < 1 || port > 65535) return null;

    return { host, port, pin, name };
  } catch {
    return null;
  }
}

/** Build the WebSocket signaling URL for a receiver host. */
export function buildSignalingWsUrl(host: string, port: number = BRAND.network.signalingPort): string {
  const cleanHost = host.trim().replace(/^wss?:\/\//i, "").replace(/\/.*$/, "");
  const isLocalTls = cleanHost.startsWith("https://");
  const protocol = isLocalTls ? "wss" : "ws";
  if (cleanHost.includes(":")) {
    return `${protocol}://${cleanHost}/ws`;
  }
  return `${protocol}://${cleanHost}:${port}/ws`;
}

/** Generate a short random session/device ID. */
export function createId(prefix = "ab"): string {
  const rand = Math.random().toString(36).slice(2, 10);
  const ts = Date.now().toString(36).slice(-4);
  return `${prefix}_${ts}${rand}`;
}
