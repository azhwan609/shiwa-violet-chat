import { memo } from "react";
import { Network, ShieldCheck } from "lucide-react";
import { cn } from "@/lib/utils";
import type { Contact } from "./contact";
import { BackIcon, GearIcon, PhoneIcon, VideoIcon } from "./icons";

type Props = {
  contact: Contact;
  relayMode: boolean;
  autoRelay?: boolean;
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
  relayMode,
  autoRelay = false,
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
            aria-label={relayMode ? "Turn off secure VPN relay" : "Turn on secure VPN relay"}
            aria-pressed={relayMode}
            title={autoRelay ? "VPN relay on automatically" : relayMode ? "VPN relay on" : "VPN relay off"}
            onClick={onProxyToggle}
            className={cn(
              "relative grid h-8 w-8 shrink-0 place-items-center rounded-full border transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring active:scale-90",
              relayMode
                ? "border-emerald-400/70 bg-emerald-400/10 text-emerald-300 shadow-[0_0_12px_rgba(16,185,129,.45)] ring-2 ring-emerald-400/25"
                : "border-white/10 bg-white/[.03] text-muted-foreground hover:text-primary",
            )}
          >
            {relayMode ? (
              <Network size={14} strokeWidth={2.2} aria-hidden="true" />
            ) : (
              <ShieldCheck size={14} strokeWidth={2.2} aria-hidden="true" />
            )}
            <span className="absolute -bottom-1.5 text-[6px] font-black tracking-[.08em]">VPN</span>
          </button>
        </div>
      </div>
    </header>
  );
});
