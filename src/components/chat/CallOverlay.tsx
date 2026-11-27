import { useEffect, useState } from "react";
import { Phone, PhoneOff } from "lucide-react";
import type { Contact } from "./contact";
import { formatDuration } from "./AudioPlayer";

export type CallKind = "voice" | "video";
export type CallPhase = "incoming" | "outgoing" | "active";

type Props = {
  contact: Contact;
  kind: CallKind;
  phase: CallPhase;
  startedAt?: number;
  onAccept?: () => void;
  onDecline?: () => void;
  onEnd: () => void;
};

function playRingtone(context: AudioContext) {
  const notes = [659.25, 783.99, 987.77, 783.99];
  const start = context.currentTime;
  notes.forEach((frequency, index) => {
    const oscillator = context.createOscillator();
    const gain = context.createGain();
    const at = start + index * 0.18;
    oscillator.type = "sine";
    oscillator.frequency.setValueAtTime(frequency, at);
    gain.gain.setValueAtTime(0.0001, at);
    gain.gain.exponentialRampToValueAtTime(0.07, at + 0.025);
    gain.gain.exponentialRampToValueAtTime(0.0001, at + 0.16);
    oscillator.connect(gain).connect(context.destination);
    oscillator.start(at);
    oscillator.stop(at + 0.18);
  });
}

export function CallOverlay({
  contact,
  kind,
  phase,
  startedAt,
  onAccept,
  onDecline,
  onEnd,
}: Props) {
  const durationStart = startedAt ?? Date.now();
  const [now, setNow] = useState(durationStart);

  useEffect(() => {
    if (phase !== "active") return;
    setNow(durationStart);
    const timer = setInterval(() => setNow(Date.now()), 1_000);
    return () => clearInterval(timer);
  }, [durationStart, phase]);

  useEffect(() => {
    if (phase !== "incoming") return;
    let context: AudioContext | undefined;
    let ringtoneTimer: ReturnType<typeof setInterval> | undefined;
    try {
      context = new AudioContext();
      void context.resume();
      playRingtone(context);
      ringtoneTimer = setInterval(() => {
        if (context?.state === "running") playRingtone(context);
      }, 2_500);
    } catch {
      // A browser may block audio until the user taps Accept or Decline.
    }
    return () => {
      if (ringtoneTimer) clearInterval(ringtoneTimer);
      void context?.close();
    };
  }, [phase]);

  const title = kind === "video" ? "Video call" : "Voice call";
  const status =
    phase === "incoming"
      ? `${title} incoming`
      : phase === "outgoing"
        ? `${title} calling…`
        : `${title} active · ${formatDuration(now - durationStart)}`;

  return (
    <div
      role="dialog"
      aria-label={`${title} with ${contact.spokenName}`}
      className="pt-safe-header pb-safe-toolbar fixed inset-0 z-50 flex flex-col items-center bg-background"
    >
      <div className="mt-24 flex flex-col items-center">
        <div className="rounded-full p-1 animate-vpn-pulse">
          <img src={contact.avatarUrl} alt="" className="h-36 w-36 rounded-full object-cover" />
        </div>
        <h2 className="mt-6 text-3xl font-extrabold">{contact.name}</h2>
        <p className="mt-2 text-muted-foreground">{status}</p>
      </div>

      {phase === "incoming" ? (
        <div className="mt-auto mb-10 flex items-center gap-12">
          <button
            type="button"
            onClick={onDecline ?? onEnd}
            aria-label="Decline call"
            className="grid h-16 w-16 place-items-center rounded-full bg-destructive text-destructive-foreground active:scale-90"
          >
            <PhoneOff size={28} />
          </button>
          <button
            type="button"
            onClick={onAccept}
            aria-label="Accept call"
            className="grid h-16 w-16 place-items-center rounded-full bg-emerald-500 text-white active:scale-90"
          >
            <Phone size={28} />
          </button>
        </div>
      ) : (
        <button
          type="button"
          onClick={onEnd}
          aria-label="End call"
          className="mt-auto mb-10 grid h-16 w-16 place-items-center rounded-full bg-destructive text-destructive-foreground active:scale-90"
        >
          <PhoneOff size={28} />
        </button>
      )}
    </div>
  );
}
