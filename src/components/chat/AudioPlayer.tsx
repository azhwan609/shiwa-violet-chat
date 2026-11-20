import { useEffect, useRef, useState } from "react";
import { Pause, Play } from "lucide-react";
import { cn } from "@/lib/utils";

export function formatDuration(ms: number) {
  const s = Math.max(0, Math.round(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

export function AudioPlayer({
  src,
  durationMs,
  mine,
}: {
  src: string;
  durationMs?: number | undefined;
  mine: boolean;
}) {
  const ref = useRef<HTMLAudioElement>(null);
  const [playing, setPlaying] = useState(false);
  const [progress, setProgress] = useState(0);

  useEffect(() => {
    const a = ref.current;
    if (!a) return;
    const onTime = () =>
      setProgress(a.duration && isFinite(a.duration) ? a.currentTime / a.duration : 0);
    const onEnd = () => {
      setPlaying(false);
      setProgress(0);
    };
    a.addEventListener("timeupdate", onTime);
    a.addEventListener("ended", onEnd);
    return () => {
      a.removeEventListener("timeupdate", onTime);
      a.removeEventListener("ended", onEnd);
    };
  }, []);

  const toggle = () => {
    const a = ref.current;
    if (!a) return;
    if (a.paused) {
      void a.play();
      setPlaying(true);
    } else {
      a.pause();
      setPlaying(false);
    }
  };

  return (
    <div className="flex w-56 max-w-full items-center gap-3 py-1">
      <audio ref={ref} src={src} preload="metadata" />
      <button
        type="button"
        onClick={toggle}
        aria-label={playing ? "Pause voice message" : "Play voice message"}
        className={cn(
          "grid h-10 w-10 shrink-0 place-items-center rounded-full",
          mine ? "bg-primary-foreground text-primary" : "bg-primary text-primary-foreground",
        )}
      >
        {playing ? (
          <Pause size={18} fill="currentColor" />
        ) : (
          <Play size={18} fill="currentColor" className="ms-0.5" />
        )}
      </button>
      <div className="flex min-w-0 flex-1 flex-col gap-1.5">
        <div
          className={cn(
            "h-1 overflow-hidden rounded-full",
            mine ? "bg-primary-foreground/30" : "bg-foreground/15",
          )}
        >
          <div
            className={cn("h-full rounded-full", mine ? "bg-primary-foreground" : "bg-primary")}
            style={{ width: `${progress * 100}%` }}
          />
        </div>
        <span className="text-[11px] opacity-75">{formatDuration(durationMs ?? 0)}</span>
      </div>
    </div>
  );
}
