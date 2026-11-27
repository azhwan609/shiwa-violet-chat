import { memo } from "react";
import { cn } from "@/lib/utils";
import type { Contact } from "./contact";
import { BackIcon, GearIcon, IranLiveClock, PhoneIcon, VideoIcon } from "./icons";

type Props = {
  contact: Contact;
  onBack: () => void;
  onCall: () => void;
  onVideo: () => void;
  onSettings: () => void;
};

const iconBtn =
  "grid h-10 w-10 shrink-0 place-items-center rounded-full text-[#0084FF] transition-transform active:scale-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";

export const ChatHeader = memo(function ChatHeader({
  contact,
  onBack,
  onCall,
  onVideo,
  onSettings,
}: Props) {
  return (
    <header className="pt-safe-header relative z-10 bg-black">
      <div className="flex h-12 items-center ps-[8px] pe-[11px]">
        <button type="button" aria-label="Back" onClick={onBack} className={cn(iconBtn, "w-9")}>
          <BackIcon size={27} className="rtl:-scale-x-100" />
        </button>
        <div className="ms-[7px] flex items-center">
          <img
            src={contact.avatarUrl}
            alt={contact.spokenName}
            className="h-10 w-10 shrink-0 rounded-full object-cover"
          />
        </div>
        <div className="flex-1" />
        <div className="flex items-center gap-[6px]">
          <div className="me-1 flex h-10 items-center px-1" dir="ltr">
            <IranLiveClock />
          </div>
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
