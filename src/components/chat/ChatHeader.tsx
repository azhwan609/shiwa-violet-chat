import { memo } from "react";
import { Bot } from "lucide-react";
import { cn } from "@/lib/utils";
import type { Contact } from "./contact";
import { BackIcon, GearIcon, PhoneIcon, VideoIcon } from "./icons";

type Props = {
  contact: Contact;
  onBack: () => void;
  onCall: () => void;
  onVideo: () => void;
  onSettings: () => void;
  onToggleAi: () => void;
  aiActive: boolean;
  aiBusy: boolean;
};

const iconBtn =
  "grid h-10 w-10 shrink-0 place-items-center rounded-full text-[#8B5CF6] transition-transform active:scale-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";

export const ChatHeader = memo(function ChatHeader({
  contact,
  onBack,
  onCall,
  onVideo,
  onSettings,
  onToggleAi,
  aiActive,
  aiBusy,
}: Props) {
  return (
    <header className="pt-safe-header relative z-10 bg-black">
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
          <button
            type="button"
            aria-label={aiActive ? "Turn off SHIWA AI Friend" : "Turn on SHIWA AI Friend"}
            aria-pressed={aiActive}
            title={aiActive ? "رفیق هوشمند فعاله" : "رفیق هوشمند"}
            onClick={onToggleAi}
            disabled={aiBusy}
            className={cn(
              iconBtn,
              "disabled:opacity-50",
              aiActive && "bg-[#8B5CF6]/20 text-violet-300 shadow-[0_0_18px_rgba(139,92,246,.45)]",
            )}
          >
            <Bot size={23} />
          </button>
          <button type="button" aria-label="Voice call" onClick={onCall} className={iconBtn}>
            <PhoneIcon size={26} />
          </button>
          <button type="button" aria-label="Video call" onClick={onVideo} className={iconBtn}>
            <VideoIcon size={28} />
          </button>
          <button type="button" aria-label="Settings" onClick={onSettings} className={iconBtn}>
            <GearIcon size={27} />
          </button>
        </div>
      </div>
    </header>
  );
});
