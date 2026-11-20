import { memo } from "react";
import { cn } from "@/lib/utils";
import { PROXY_LABEL, type ProxyState } from "@/lib/chat-state";
import type { Contact } from "./contact";
import { BackIcon, GearIcon, PhoneIcon, VideoIcon } from "./icons";

type Props = {
  contact: Contact;
  proxy: ProxyState;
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
  proxy,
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
            onClick={onProxyToggle}
            aria-label={`BLUE PROXY: ${PROXY_LABEL[proxy]}`}
            aria-pressed={proxy !== "direct"}
            title={`BLUE PROXY · ${PROXY_LABEL[proxy]}`}
            className={cn(
              "relative grid h-[30px] w-[30px] shrink-0 place-items-center rounded-full bg-primary text-[12.5px] font-bold leading-none text-primary-foreground transition-transform active:scale-90",
              proxy === "connecting" && "animate-vpn-pulse",
            )}
          >
            <span className="-mt-px">vpn</span>
            {proxy === "connected" && (
              <span className="absolute -end-px -top-px h-2 w-2 rounded-full border border-background bg-online" />
            )}
          </button>
        </div>
      </div>
    </header>
  );
});
