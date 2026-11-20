import { memo } from "react";
import { cn } from "@/lib/utils";
import type { Contact } from "./contact";
import { BackIcon, GearIcon, PhoneIcon, VideoIcon } from "./icons";

type Props = {
  contact: Contact;
  proxyUnavailable: boolean;
  onBack: () => void;
  onCall: () => void;
  onVideo: () => void;
  onSettings: () => void;
  onProxyToggle: () => void;
};

const iconBtn =
  "grid h-9 w-9 shrink-0 place-items-center rounded-full text-primary transition-transform active:scale-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";

export const ChatHeader = memo(function ChatHeader({
  contact,
  proxyUnavailable,
  onBack,
  onCall,
  onVideo,
  onSettings,
  onProxyToggle,
}: Props) {
  return (
    <header className="pt-safe-header relative z-10 bg-background">
      <div className="flex h-12 items-center ps-[8px] pe-[11px]">
        <button type="button" aria-label="Back" onClick={onBack} className={cn(iconBtn, "w-9")}>
          <BackIcon size={27} className="rtl:-scale-x-100" />
        </button>
        <img
          src={contact.avatarUrl}
          alt={contact.spokenName}
          className="ms-[7px] h-10 w-10 shrink-0 rounded-full object-cover"
        />
        <div className="flex-1" />
        <div className="flex items-center gap-[6px]">
          <span
            role="status"
            aria-label="Direct connection; VPN or proxy relay is not configured"
            title="Direct connection · VPN/proxy relay is not configured"
            className="me-1 inline-flex items-center gap-1.5 rounded-full border border-white/10 px-2 py-1 text-[8px] font-bold tracking-[.12em] text-muted-foreground"
          >
            <span aria-hidden="true" className="h-1.5 w-1.5 rounded-full bg-muted-foreground" />
            DIRECT
          </span>
          <button type="button" aria-label="Voice call" onClick={onCall} className={iconBtn}>
            <PhoneIcon size={26} />
          </button>
          <button type="button" aria-label="Video call" onClick={onVideo} className={iconBtn}>
            <VideoIcon size={28} />
          </button>
          <button type="button" aria-label="Settings" onClick={onSettings} className={iconBtn}>
            <GearIcon size={27} />
          </button>
          <button
            type="button"
            aria-label={
              proxyUnavailable
                ? "VPN relay unavailable; traffic is using a direct connection"
                : "Direct connection; VPN relay is not configured"
            }
            aria-pressed={proxyUnavailable}
            title={
              proxyUnavailable
                ? "RELAY UNAVAILABLE · traffic remains direct"
                : "DIRECT · no VPN/proxy relay is configured"
            }
            onClick={onProxyToggle}
            className={cn(
              "grid h-9 w-9 shrink-0 place-items-center rounded-full border text-[9px] font-black tracking-[.08em] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring active:scale-90",
              proxyUnavailable
                ? "border-amber-400/40 bg-amber-400/10 text-amber-300"
                : "border-white/10 bg-white/[.03] text-muted-foreground",
            )}
          >
            VPN
          </button>
        </div>
      </div>
    </header>
  );
});
