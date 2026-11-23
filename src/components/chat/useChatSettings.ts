import { useCallback, useEffect, useState, type CSSProperties } from "react";

export const CHAT_FONTS = [
  { key: "Estedad", label: "Estedad" },
  { key: "Vazirmatn", label: "Vazirmatn" },
  { key: "Lalezar", label: "Lalezar — لاله‌زار" },
  { key: "Markazi Text", label: "Markazi Text — مرکزی" },
  { key: "IBM Plex Sans Arabic", label: "IBM Plex Sans Arabic" },
  { key: "Tanha", label: "Tanha — تنها" },
  { key: "Gandom", label: "Gandom — گندم" },
  { key: "Sahel", label: "Sahel" },
  { key: "Shabnam", label: "Shabnam" },
  { key: "Samim", label: "Samim" },
  { key: "Parastoo", label: "Parastoo" },
  { key: "system", label: "Device default" },
] as const;

export type ChatFont = (typeof CHAT_FONTS)[number]["key"];

export type ChatSettings = {
  font: ChatFont;
  size: number;
  enterToSend: boolean;
};

const KEY = "shiwa.settings.v1";
const DEFAULTS: ChatSettings = { font: "Vazirmatn", size: 16, enterToSend: true };

export function fontStack(font: ChatFont) {
  return font === "system"
    ? "system-ui, sans-serif"
    : `"${font}", "Vazirmatn", system-ui, sans-serif`;
}

export function useChatSettings() {
  const [settings, setSettings] = useState<ChatSettings>(DEFAULTS);

  useEffect(() => {
    try {
      const raw = localStorage.getItem(KEY);
      if (raw) setSettings({ ...DEFAULTS, ...JSON.parse(raw) });
    } catch {
      /* ignore corrupt settings */
    }
  }, []);

  const update = useCallback((patch: Partial<ChatSettings>) => {
    setSettings((prev) => {
      const next = { ...prev, ...patch };
      try {
        localStorage.setItem(KEY, JSON.stringify(next));
      } catch {
        /* storage full / private mode */
      }
      return next;
    });
  }, []);

  const style = {
    "--chat-font": fontStack(settings.font),
    "--chat-size": `${settings.size}px`,
  } as CSSProperties;

  return { settings, update, style };
}
