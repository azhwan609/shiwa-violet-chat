import { memo } from "react";
import { ShieldCheck } from "lucide-react";
import { cn } from "@/lib/utils";
import type { Contact } from "./contact";
import { BackIcon, GearIcon, PhoneIcon, VideoIcon } from "./icons";

type Props = {
  contact: Contact;
  relayMode: boolean;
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
            aria-label={relayMode ? "HTTP relay mode active" : "Direct connection"}
            title={relayMode ? "HTTP relay mode · adaptive sync" : "Direct connection"}
            className="me-1 inline-flex items-center gap-1.5 rounded-full border border-white/10 px-2 py-1 text-[8px] font-bold tracking-[.12em] text-muted-foreground"
          >
            <span aria-hidden="true" className="h-1.5 w-1.5 rounded-full bg-muted-foreground" />
            {relayMode ? "RELAY" : "DIRECT"}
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
            aria-label={relayMode ? "HTTP relay mode active" : "Enable HTTP relay fallback"}
            aria-pressed={relayMode}
            title={relayMode ? "RELAY · adaptive HTTP sync" : "DIRECT · tap for relay mode"}
            onClick={onProxyToggle}
            className={cn(
              "grid h-8 w-8 shrink-0 place-items-center rounded-full border text-[9px] font-black tracking-[.08em] transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring active:scale-90",
              relayMode
                ? "border-emerald-400/50 bg-emerald-400/10 text-emerald-300 shadow-[0_0_14px_rgba(16,185,129,.28)]"
                : "border-white/10 bg-white/[.03] text-muted-foreground",
            )}
          >
            <ShieldCheck size={17} strokeWidth={2.1} aria-hidden="true" />
          </button>
        </div>
      </div>
    </header>
  );
});
