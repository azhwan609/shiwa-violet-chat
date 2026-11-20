import { useEffect, useState } from "react";
import { PhoneOff } from "lucide-react";
import type { Contact } from "./contact";
import { formatDuration } from "./AudioPlayer";

export type CallKind = "voice" | "video";

export function CallOverlay({
  contact,
  kind,
  onEnd,
}: {
  contact: Contact;
  kind: CallKind;
  onEnd: () => void;
}) {
  const [start] = useState(() => Date.now());
  const [now, setNow] = useState(start);
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);

  return (
    <div
      role="dialog"
      aria-label={`${kind === "video" ? "Video" : "Voice"} call with ${contact.spokenName}`}
      className="pt-safe-header pb-safe-toolbar fixed inset-0 z-50 flex flex-col items-center bg-background"
    >
      <div className="mt-24 flex flex-col items-center">
        <div className="rounded-full p-1 animate-vpn-pulse">
          <img src={contact.avatarUrl} alt="" className="h-36 w-36 rounded-full object-cover" />
        </div>
        <h2 className="mt-6 text-3xl font-extrabold">{contact.name}</h2>
        <p className="mt-2 text-muted-foreground">
          {kind === "video" ? "Video calling" : "Calling"}… {formatDuration(now - start)}
        </p>
      </div>
      <button
        type="button"
        onClick={onEnd}
        aria-label="End call"
        className="mt-auto mb-10 grid h-16 w-16 place-items-center rounded-full bg-destructive text-destructive-foreground active:scale-90"
      >
        <PhoneOff size={28} />
      </button>
    </div>
  );
}
