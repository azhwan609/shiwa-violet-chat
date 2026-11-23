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
    const audio = ref.current;
    if (!audio) return;
    const onTime = () =>
      setProgress(audio.duration && isFinite(audio.duration) ? audio.currentTime / audio.duration : 0);
    const onEnd = () => {
      setPlaying(false);
      setProgress(0);
    };
    audio.addEventListener("timeupdate", onTime);
    audio.addEventListener("ended", onEnd);
    return () => {
      audio.removeEventListener("timeupdate", onTime);
      audio.removeEventListener("ended", onEnd);
    };
  }, []);

  const toggle = () => {
    const audio = ref.current;
    if (!audio) return;
    if (audio.paused) {
      void audio.play();
      setPlaying(true);
    } else {
      audio.pause();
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
          mine ? "bg-white text-[#4A6E58]" : "bg-[#476C55] text-white",
        )}
      >
        {playing ? <Pause size={18} fill="currentColor" /> : <Play size={18} fill="currentColor" className="ms-0.5" />}
      </button>
      <div className="flex min-w-0 flex-1 flex-col gap-1.5">
        <div className={cn("h-1 overflow-hidden rounded-full", mine ? "bg-white/30" : "bg-[#18181B]/15")}>
          <div
            className={cn("h-full rounded-full", mine ? "bg-white" : "bg-[#476C55]")}
            style={{ width: `${progress * 100}%` }}
          />
        </div>
        <span className="text-[11px] opacity-75">{formatDuration(durationMs ?? 0)}</span>
      </div>
    </div>
  );
}
