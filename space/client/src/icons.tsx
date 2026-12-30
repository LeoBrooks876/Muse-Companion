// v1.8.0-P1 零依赖轻量 SVG 图标集：统一 24 网格、1.75 描边、圆头线帽。
// 不引 lucide 等第三方包（全局硬红线）；阶段一先替换顶栏/导航/抽屉关闭/
// 播放器/Lightbox/ConfirmButton 的 Unicode 符号，阶段二替完各页签。
import type { ReactNode } from "react";

export type IconProps = { size?: 16 | 18 | 20; className?: string };

function base({ size = 18, className = "" }: IconProps, children: ReactNode) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none"
      stroke="currentColor" strokeWidth="1.75" strokeLinecap="round"
      strokeLinejoin="round" aria-hidden="true" focusable="false"
      className={`inline-block shrink-0 align-middle ${className}`}>
      {children}
    </svg>
  );
}

// 导航
export const IconUsers = (p: IconProps) => base(p, <>
  <circle cx="9" cy="8" r="3.5" /><path d="M3 20c0-3.3 2.7-5.5 6-5.5s6 2.2 6 5.5" />
  <path d="M16 5.2a3.5 3.5 0 0 1 0 5.9M17.5 14.9c2.1.7 3.5 2.5 3.5 5.1" /></>);
export const IconUser = (p: IconProps) => base(p, <>
  <circle cx="12" cy="8" r="3.8" /><path d="M5 20.5c.8-3.6 3.6-5.5 7-5.5s6.2 1.9 7 5.5" /></>);
export const IconShirt = (p: IconProps) => base(p, <>
  <path d="M8.5 4 3.5 7l2 3.5L7.5 9v11h9V9l2 1.5 2-3.5-5-3a3.5 3.5 0 0 1-7 0Z" /></>);
export const IconImage = (p: IconProps) => base(p, <>
  <rect x="3.5" y="5" width="17" height="14" rx="2" /><circle cx="9" cy="10" r="1.6" />
  <path d="m5 17.5 4.5-4.5 3 3L16 12.5l3 3.5" /></>);
export const IconMapPin = (p: IconProps) => base(p, <>
  <path d="M12 21s-6.5-5.4-6.5-10.5a6.5 6.5 0 0 1 13 0C18.5 15.6 12 21 12 21Z" />
  <circle cx="12" cy="10.5" r="2.4" /></>);
export const IconBookOpen = (p: IconProps) => base(p, <>
  <path d="M12 6.5C10.5 5 8.3 4.3 4.5 4.3v14c3.8 0 6 .7 7.5 2.2 1.5-1.5 3.7-2.2 7.5-2.2v-14c-3.8 0-6 .7-7.5 2.2Z" />
  <path d="M12 6.5v14" /></>);
export const IconVolume = (p: IconProps) => base(p, <>
  <path d="M4 9.5v5h3.5L12 18.5v-13L7.5 9.5H4Z" />
  <path d="M15.5 9.5a3.8 3.8 0 0 1 0 5M18 7a7.5 7.5 0 0 1 0 10" /></>);
export const IconCompass = (p: IconProps) => base(p, <>
  <circle cx="12" cy="12" r="9" /><path d="m15.5 8.5-2 5-5 2 2-5Z" /></>);
export const IconSettings = (p: IconProps) => base(p, <>
  <circle cx="12" cy="12" r="3.2" />
  <path d="M12 3.5v2.6M12 17.9v2.6M3.5 12h2.6M17.9 12h2.6M6 6l1.8 1.8M16.2 16.2 18 18M18 6l-1.8 1.8M7.8 16.2 6 18" /></>);

// 操作
export const IconPlus = (p: IconProps) => base(p, <path d="M12 5v14M5 12h14" />);
export const IconClose = (p: IconProps) => base(p, <path d="m6 6 12 12M18 6 6 18" />);
export const IconEdit = (p: IconProps) => base(p, <>
  <path d="M16.8 4.2a2.1 2.1 0 0 1 3 3L8.5 18.5 4 20l1.5-4.5L16.8 4.2Z" /></>);
export const IconTrash = (p: IconProps) => base(p, <>
  <path d="M4.5 6.5h15M9.5 6V4.5h5V6M6.5 6.5l1 13h9l1-13M10 10.5v6M14 10.5v6" /></>);
export const IconCheck = (p: IconProps) => base(p, <path d="m4.5 12.5 5 5L19.5 7" />);
export const IconChevronDown = (p: IconProps) => base(p, <path d="m6 9.5 6 6 6-6" />);
export const IconChevronLeft = (p: IconProps) => base(p, <path d="m14.5 6-6 6 6 6" />);
export const IconChevronRight = (p: IconProps) => base(p, <path d="m9.5 6 6 6-6 6" />);
export const IconSearch = (p: IconProps) => base(p, <>
  <circle cx="11" cy="11" r="6.5" /><path d="m16 16 4.5 4.5" /></>);
export const IconSliders = (p: IconProps) => base(p, <>
  <path d="M5 7h9M18 7h1M5 12h3M12 12h7M5 17h11M20 17h-1" />
  <circle cx="16" cy="7" r="2" /><circle cx="10" cy="12" r="2" /><circle cx="18" cy="17" r="2" /></>);
export const IconSparkles = (p: IconProps) => base(p, <>
  <path d="M11 4.5 12.4 9l4.5 1.4-4.5 1.4L11 16.3l-1.4-4.5L5.1 10.4 9.6 9 11 4.5Z" />
  <path d="M18.5 15.5l.8 2.2 2.2.8-2.2.8-.8 2.2-.8-2.2-2.2-.8 2.2-.8.8-2.2Z" /></>);
export const IconPalette = (p: IconProps) => base(p, <>
  <path d="M12 4a8 8 0 1 0 0 16c1.2 0 1.8-.9 1.8-1.8 0-.8-.5-1.3-.5-2 0-.9.7-1.5 1.7-1.5H17a4.5 4.5 0 0 0 4.5-4.5C21.3 6.4 17.1 4 12 4Z" />
  <circle cx="7.8" cy="10.2" r="1" fill="currentColor" stroke="none" />
  <circle cx="12" cy="7.6" r="1" fill="currentColor" stroke="none" />
  <circle cx="16.2" cy="10.2" r="1" fill="currentColor" stroke="none" /></>);
export function IconHeart({ filled = false, ...p }: IconProps & { filled?: boolean }) {
  return base(p,
    <path d="M12 20.3S4 15.2 4 9.6A4.4 4.4 0 0 1 12 6.7a4.4 4.4 0 0 1 8 2.9c0 5.6-8 10.7-8 10.7Z"
      fill={filled ? "currentColor" : "none"} />);
}
export const IconPlay = (p: IconProps) => base(p,
  <path d="M8 5.5v13l11-6.5-11-6.5Z" fill="currentColor" stroke="none" />);
export const IconPause = (p: IconProps) => base(p, <>
  <rect x="7" y="5.5" width="3.4" height="13" rx="1" fill="currentColor" stroke="none" />
  <rect x="13.6" y="5.5" width="3.4" height="13" rx="1" fill="currentColor" stroke="none" /></>);
export const IconUpload = (p: IconProps) => base(p, <>
  <path d="M12 16V5m0 0-4 4m4-4 4 4" /><path d="M4.5 16.5v2A1.5 1.5 0 0 0 6 20h12a1.5 1.5 0 0 0 1.5-1.5v-2" /></>);
export const IconRefresh = (p: IconProps) => base(p, <>
  <path d="M19.5 12a7.5 7.5 0 1 1-2.2-5.3M19.8 4v4h-4" /></>);
