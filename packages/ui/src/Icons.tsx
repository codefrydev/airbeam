import type { SVGProps } from "react";

type IconProps = SVGProps<SVGSVGElement> & { size?: number };

function BaseIcon({ size = 20, children, ...props }: IconProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.65}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      {...props}
    >
      {children}
    </svg>
  );
}

export function BrandMark({ size = 22, ...props }: IconProps) {
  return (
    <BaseIcon size={size} {...props}>
      <path d="M8.5 16H5a2.5 2.5 0 0 1-2.5-2.5v-7A2.5 2.5 0 0 1 5 4h14a2.5 2.5 0 0 1 2.5 2.5v7A2.5 2.5 0 0 1 19 16h-3.5" />
      <path d="m8 19 4-6 4 6" stroke="currentColor" strokeWidth={2} />
      <path d="M12 13v-4" opacity={0.45} />
    </BaseIcon>
  );
}

export function IconScreen(props: IconProps) {
  return (
    <BaseIcon {...props}>
      <rect x="2" y="4" width="20" height="13" rx="2" />
      <path d="M8 21h8M12 17v4" />
    </BaseIcon>
  );
}

export function IconCamera(props: IconProps) {
  return (
    <BaseIcon {...props}>
      <path d="M14.5 7H5a2 2 0 0 0-2 2v6a2 2 0 0 0 2 2h9.5a2 2 0 0 0 2-2V9a2 2 0 0 0-2-2Z" />
      <path d="m16.5 10.5 4.5-2.5v8l-4.5-2.5" />
    </BaseIcon>
  );
}

export function IconFilm(props: IconProps) {
  return (
    <BaseIcon {...props}>
      <rect x="3" y="5" width="18" height="14" rx="2" />
      <path d="m10 9.5 5 2.5-5 2.5v-5Z" />
    </BaseIcon>
  );
}

export function IconImage(props: IconProps) {
  return (
    <BaseIcon {...props}>
      <rect x="3" y="4" width="18" height="16" rx="2" />
      <circle cx="8.5" cy="9" r="1.5" />
      <path d="m21 15-4.5-4.5L7 20" />
    </BaseIcon>
  );
}

export function IconLink(props: IconProps) {
  return (
    <BaseIcon {...props}>
      <path d="M10 13a5 5 0 0 0 7.1.2l2-2a5 5 0 0 0-7.1-7.1L10.8 5.3" />
      <path d="M14 11a5 5 0 0 0-7.1-.2l-2 2a5 5 0 0 0 7.1 7.1l1.2-1.2" />
    </BaseIcon>
  );
}

export function IconText(props: IconProps) {
  return (
    <BaseIcon {...props}>
      <path d="M4 6h16M4 12h16M4 18h10" />
    </BaseIcon>
  );
}

export function IconTv(props: IconProps) {
  return (
    <BaseIcon {...props}>
      <rect x="2" y="5" width="20" height="13" rx="2.5" />
      <path d="M8 21h8" />
    </BaseIcon>
  );
}

export function IconDownload(props: IconProps) {
  return (
    <BaseIcon {...props}>
      <path d="M12 3v12m0 0 4.5-4.5M12 15l-4.5-4.5" />
      <path d="M4 17v1.5A2.5 2.5 0 0 0 6.5 21h11a2.5 2.5 0 0 0 2.5-2.5V17" />
    </BaseIcon>
  );
}

export function IconCheck(props: IconProps) {
  return (
    <BaseIcon {...props}>
      <path d="m5 12 4.5 4.5L19 7" />
    </BaseIcon>
  );
}

export function IconWifi(props: IconProps) {
  return (
    <BaseIcon {...props}>
      <path d="M5 12.5a10 10 0 0 1 14 0" />
      <path d="M8.5 16a5 5 0 0 1 7 0" />
      <path d="M2 9a15 15 0 0 1 20 0" />
      <circle cx="12" cy="19" r="1" fill="currentColor" stroke="none" />
    </BaseIcon>
  );
}

export function IconShield(props: IconProps) {
  return (
    <BaseIcon {...props}>
      <path d="M12 3 4.5 6v5.5c0 4.8 3.2 8.2 7.5 9.5 4.3-1.3 7.5-4.7 7.5-9.5V6L12 3Z" />
      <path d="m9.2 12 2 2 3.8-4" />
    </BaseIcon>
  );
}

export function IconArrowRight(props: IconProps) {
  return (
    <BaseIcon {...props}>
      <path d="M5 12h14m0 0-5-5m5 5-5 5" />
    </BaseIcon>
  );
}

export function IconStop(props: IconProps) {
  return (
    <BaseIcon {...props}>
      <rect x="6" y="6" width="12" height="12" rx="2" fill="currentColor" stroke="none" />
    </BaseIcon>
  );
}

export function IconPause(props: IconProps) {
  return (
    <BaseIcon {...props}>
      <rect x="7" y="5" width="3.5" height="14" rx="1" fill="currentColor" stroke="none" />
      <rect x="13.5" y="5" width="3.5" height="14" rx="1" fill="currentColor" stroke="none" />
    </BaseIcon>
  );
}

export function IconPlay(props: IconProps) {
  return (
    <BaseIcon {...props}>
      <path d="M7 5.5 18.5 12 7 18.5V5.5Z" fill="currentColor" stroke="none" />
    </BaseIcon>
  );
}

export function IconMaximize(props: IconProps) {
  return (
    <BaseIcon {...props}>
      <path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5" />
    </BaseIcon>
  );
}

export function IconChevronDown(props: IconProps) {
  return (
    <BaseIcon {...props}>
      <path d="m6 9 6 6 6-6" />
    </BaseIcon>
  );
}

export function IconSmartphone(props: IconProps) {
  return (
    <BaseIcon {...props}>
      <rect x="7" y="2.5" width="10" height="19" rx="2.5" />
      <path d="M11 18h2" />
    </BaseIcon>
  );
}

export function IconZap(props: IconProps) {
  return (
    <BaseIcon {...props}>
      <path d="M13 2 4 14h7l-1 8 9-12h-7l1-8Z" />
    </BaseIcon>
  );
}
