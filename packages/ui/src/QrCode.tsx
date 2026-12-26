import { useEffect, useState } from "react";
import QRCode from "qrcode";

export interface QrCodeProps {
  value: string;
  size?: number;
  className?: string;
}

/**
 * Crisp SVG QR code rendered locally with zero external API calls.
 */
export function QrCode({ value, size = 180, className }: QrCodeProps) {
  const [svg, setSvg] = useState<string>("");

  useEffect(() => {
    let active = true;
    QRCode.toString(value, {
      type: "svg",
      margin: 1,
      width: size,
      color: {
        dark: "#1d1d1f",
        light: "#ffffff",
      },
      errorCorrectionLevel: "M",
    })
      .then((markup) => {
        if (active) setSvg(markup);
      })
      .catch(() => {
        if (active) setSvg("");
      });
    return () => {
      active = false;
    };
  }, [value, size]);

  return (
    <div
      className={className}
      style={{
        width: size,
        height: size,
        padding: 10,
        background: "#ffffff",
        borderRadius: 18,
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        boxShadow: "0 10px 30px rgba(0, 0, 0, 0.18)",
      }}
      aria-label="Pairing QR code"
      dangerouslySetInnerHTML={{ __html: svg }}
    />
  );
}
