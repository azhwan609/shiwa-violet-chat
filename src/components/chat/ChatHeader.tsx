import { memo, useEffect, useState } from "react";
import { cn } from "@/lib/utils";
import type { Contact } from "./contact";
import { BackIcon, GearIcon, PhoneIcon, VideoIcon } from "./icons";

type Props = {
  contact: Contact;
  onBack: () => void;
  onCall: () => void;
  onVideo: () => void;
  onSettings: () => void;
};

const iconBtn =
  "grid h-10 w-10 shrink-0 place-items-center rounded-full text-[#0084FF] transition-transform active:scale-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";

function IranClock() {
  const [time, setTime] = useState("");

  useEffect(() => {
    const formatter = new Intl.DateTimeFormat("en-GB", {
      timeZone: "Asia/Tehran",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hourCycle: "h23",
    });
    let timeout = 0;
    const tick = () => {
      setTime(formatter.format(new Date()));
      timeout = window.setTimeout(tick, 1000 - (Date.now() % 1000));
    };
    tick();
    return () => window.clearTimeout(timeout);
  }, []);

  return (
    <div aria-label="ساعت زنده ایران" title="ساعت رسمی منطقه زمانی تهران" className="ms-2 flex shrink-0 flex-col items-center justify-center leading-none">
      <span className="text-[10px] font-semibold tracking-[.08em] text-cyan-200/70">IRAN</span>
      <span aria-live="off" className="mt-1 font-mono text-[12px] font-bold tabular-nums tracking-[.12em] text-cyan-200">{time || "--:--:--"}</span>
    </div>
  );
}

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
        <img
          src={contact.avatarUrl}
          alt={contact.spokenName}
          className="ms-[7px] h-10 w-10 shrink-0 rounded-full object-cover"
        />
        <IranClock />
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
        </div>
      </div>
    </header>
  );
});
