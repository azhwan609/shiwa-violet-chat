import { useEffect, useState, type SVGProps } from "react";

/**
 * Filled icon set matching the SHIWA reference (Material-style glyphs).
 * All glyphs inherit `currentColor`; cut-outs use the background token.
 */
type P = SVGProps<SVGSVGElement> & { size?: number };

const base = (size = 24, props: P) => ({
  width: size,
  height: size,
  viewBox: "0 0 24 24",
  fill: "currentColor",
  "aria-hidden": true,
  focusable: false,
  ...props,
});

export const BackIcon = ({ size, ...p }: P) => (
  <svg {...base(size, p)}>
    <path d="M20 11H7.83l5.59-5.59L12 4l-8 8 8 8 1.41-1.41L7.83 13H20v-2z" />
  </svg>
);

export const PhoneIcon = ({ size, ...p }: P) => (
  <svg {...base(size, p)}>
    <path d="M20.01 15.38c-1.23 0-2.42-.2-3.53-.56a.977.977 0 0 0-1.01.24l-1.57 1.97c-2.83-1.35-5.48-3.9-6.89-6.83l1.95-1.66c.27-.28.35-.67.24-1.02-.37-1.11-.56-2.3-.56-3.53 0-.54-.45-.99-.99-.99H4.19C3.65 3 3 3.24 3 3.99 3 13.28 10.73 21 20.01 21c.71 0 .99-.63.99-1.18v-3.45c0-.54-.45-.99-.99-.99z" />
  </svg>
);

export const VideoIcon = ({ size, ...p }: P) => (
  <svg {...base(size, p)}>
    <path d="M17 10.5V7c0-.55-.45-1-1-1H3c-.55 0-1 .45-1 1v10c0 .55.45 1 1 1h13c.55 0 1-.45 1-1v-3.5l5 4v-11l-5 4z" />
  </svg>
);

export const GearIcon = ({ size, ...p }: P) => (
  <svg {...base(size, p)}>
    <path d="M19.14 12.94c.04-.3.06-.61.06-.94 0-.32-.02-.64-.07-.94l2.03-1.58a.49.49 0 0 0 .12-.61l-1.92-3.32a.488.488 0 0 0-.59-.22l-2.39.96c-.5-.38-1.03-.7-1.62-.94l-.36-2.54a.484.484 0 0 0-.48-.41h-3.84c-.24 0-.43.17-.47.41l-.36 2.54c-.59.24-1.13.57-1.62.94l-2.39-.96c-.22-.08-.47 0-.59.22L2.74 8.87c-.12.21-.08.47.12.61l2.03 1.58c-.05.3-.09.63-.09.94s.02.64.07.94l-2.03 1.58a.49.49 0 0 0-.12.61l1.92 3.32c.12.22.37.29.59.22l2.39-.96c.5.38 1.03.7 1.62.94l.36 2.54c.05.24.24.41.48.41h3.84c.24 0 .44-.17.47-.41l.36-2.54c.59-.24 1.13-.56 1.62-.94l2.39.96c.22.08.47 0 .59-.22l1.92-3.32c.12-.22.07-.47-.12-.61l-2.01-1.58zM12 15.6c-1.98 0-3.6-1.62-3.6-3.6s1.62-3.6 3.6-3.6 3.6 1.62 3.6 3.6-1.62 3.6-3.6 3.6z" />
  </svg>
);

const iranTime = () =>
  new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Tehran",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  }).format(new Date());

export function IranLiveClock() {
  const [time, setTime] = useState("--:--:--");

  useEffect(() => {
    let timeout: ReturnType<typeof setTimeout>;
    const tick = () => {
      setTime(iranTime());
      timeout = setTimeout(tick, 1_000 - (Date.now() % 1_000) + 8);
    };
    tick();
    return () => clearTimeout(timeout);
  }, []);

  return (
    <time
      dateTime={time === "--:--:--" ? undefined : time}
      aria-label={`Iran time ${time}`}
      className="whitespace-nowrap text-xs font-medium tracking-wider text-white/80 tabular-nums"
    >
      {time}
    </time>
  );
}

export const SmileyIcon = ({ size, ...p }: P) => (
  <svg {...base(size, p)}>
    <circle cx="12" cy="12" r="11" />
    <circle cx="8.4" cy="9.4" r="1.55" className="fill-background" />
    <circle cx="15.6" cy="9.4" r="1.55" className="fill-background" />
    <path
      d="M7.2 13.6c1.1 2.1 2.8 3.2 4.8 3.2s3.7-1.1 4.8-3.2"
      fill="none"
      strokeWidth="1.9"
      strokeLinecap="round"
      className="stroke-background"
    />
  </svg>
);

export const SendIcon = ({ size, ...p }: P) => (
  <svg {...base(size, p)}>
    <path
      d="M21.4 2.6 2.9 9.9c-.6.25-.58 1.1.03 1.32l6.9 2.48 2.45 6.93c.21.6 1.05.64 1.31.06L21.4 2.6zM10.4 13.1l7.4-7.6-6 8.8-1.4-1.2z"
      stroke="currentColor"
      strokeWidth="1.4"
      strokeLinejoin="round"
    />
  </svg>
);

export const PlusCircleIcon = ({ size, ...p }: P) => (
  <svg {...base(size, p)}>
    <path d="M12 1C5.93 1 1 5.93 1 12s4.93 11 11 11 11-4.93 11-11S18.07 1 12 1zm5.5 12.2h-4.3v4.3h-2.4v-4.3H6.5v-2.4h4.3V6.5h2.4v4.3h4.3v2.4z" />
  </svg>
);

export const CameraIcon = ({ size, ...p }: P) => (
  <svg {...base(size, p)}>
    <path d="M9 2 7.17 4H4c-1.1 0-2 .9-2 2v12c0 1.1.9 2 2 2h16c1.1 0 2-.9 2-2V6c0-1.1-.9-2-2-2h-3.17L15 2H9zm3 15c-2.76 0-5-2.24-5-5s2.24-5 5-5 5 2.24 5 5-2.24 5-5 5zm0-8.2a3.2 3.2 0 1 0 0 6.4 3.2 3.2 0 0 0 0-6.4z" />
  </svg>
);

export const GalleryIcon = ({ size, ...p }: P) => (
  <svg {...base(size, p)}>
    <path d="M19 2H5C3.34 2 2 3.34 2 5v14c0 1.66 1.34 3 3 3h14c1.66 0 3-1.34 3-3V5c0-1.66-1.34-3-3-3zm.6 16.2v.4H4.4V4.4h15.2v13.8zM14.3 10.6l-3.4 4.4-2.4-2.9L5.2 16.6h13.6l-4.5-6z" />
    <circle cx="8.6" cy="8.4" r="1.7" />
  </svg>
);

export const MicIcon = ({ size, ...p }: P) => (
  <svg {...base(size, p)}>
    <path d="M12 14.5c1.93 0 3.5-1.57 3.5-3.5V5c0-1.93-1.57-3.5-3.5-3.5S8.5 3.07 8.5 5v6c0 1.93 1.57 3.5 3.5 3.5zm-1.4-9.6c0-.77.63-1.4 1.4-1.4s1.4.63 1.4 1.4v6.2c0 .77-.63 1.4-1.4 1.4s-1.4-.63-1.4-1.4V4.9zM17.4 11c0 2.98-2.42 5.4-5.4 5.4S6.6 13.98 6.6 11H4.6c0 3.74 2.79 6.83 6.4 7.33V22h2v-3.67c3.61-.5 6.4-3.59 6.4-7.33h-2z" />
  </svg>
);

export const VpnReferenceIcon = ({ size, ...p }: P) => (
  <svg {...base(size, p)} viewBox="0 0 100 100">
    <rect x="8" y="10" width="84" height="54" rx="7" />
    <rect x="39" y="64" width="22" height="8" />
    <rect x="27" y="72" width="46" height="8" rx="4" />
    <text x="50" y="45" textAnchor="middle" fontSize="18" fontWeight="700" fill="#141413">VPN</text>
  </svg>
);

export const AgentReferenceIcon = ({ size, ...p }: P) => (
  <svg {...base(size, p)} viewBox="0 0 120 120" className="agent-svg" {...p}>
    <circle className="halo" cx="60" cy="60" r="58" fill="#87CEEB" />
    <rect x="10" y="68" width="14" height="30" rx="7" fill="#87CEEB" stroke="#4FA8D6" strokeWidth="2" />
    <rect x="96" y="68" width="14" height="30" rx="7" fill="#87CEEB" stroke="#4FA8D6" strokeWidth="2" />
    <rect x="28" y="10" width="64" height="50" rx="16" fill="#87CEEB" stroke="#4FA8D6" strokeWidth="2" />
    <rect x="34" y="20" width="52" height="24" rx="10" fill="#1E3A5F" />
    <circle cx="49" cy="32" r="5" fill="#E8F8FF" /><circle cx="71" cy="32" r="5" fill="#E8F8FF" />
    <rect className="mouth" x="46" y="49" width="28" height="7" rx="3.5" fill="#1E3A5F" />
    <rect x="24" y="62" width="72" height="50" rx="12" fill="#87CEEB" stroke="#4FA8D6" strokeWidth="2" />
    <rect x="36" y="72" width="48" height="30" rx="4" fill="#fff" />
    <path d="M36 72 60 90 84 72" fill="none" stroke="#87CEEB" strokeWidth="2.5" strokeLinejoin="round" />
    <rect x="55" y="84" width="10" height="8" rx="1" fill="#4FA8D6" />
  </svg>
);
