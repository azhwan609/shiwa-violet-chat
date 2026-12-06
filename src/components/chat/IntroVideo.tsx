import { useCallback, useEffect, useRef, useState } from "react";
import { ArrowRight, Sparkles } from "lucide-react";

type Props = { onSkip: () => void };

const INTRO_VIDEO_URL = "/shiwa-welcome.mp4";

export function IntroVideo({ onSkip }: Props) {
  const [videoFailed, setVideoFailed] = useState(false);
  const [reducedMotion, setReducedMotion] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const leavingRef = useRef(false);

  const finish = useCallback(() => {
    if (leavingRef.current) return;
    leavingRef.current = true;
    setLeaving(true);
    window.setTimeout(onSkip, 180);
  }, [onSkip]);

  useEffect(() => {
    const timer = window.setTimeout(finish, 12_000);
    return () => window.clearTimeout(timer);
  }, [finish]);

  useEffect(() => {
    const preference = window.matchMedia("(prefers-reduced-motion: reduce)");
    const syncPreference = () => setReducedMotion(preference.matches);
    syncPreference();
    preference.addEventListener("change", syncPreference);
    return () => preference.removeEventListener("change", syncPreference);
  }, []);

  return (
    <main
      className={`relative flex h-[100svh] min-h-[520px] w-full items-center justify-center overflow-hidden bg-black text-white transition-[opacity,transform] duration-200 ease-out ${leaving ? "scale-[1.02] opacity-0" : "opacity-100"}`}
    >
      {!videoFailed && !reducedMotion && (
        <video
          autoPlay
          loop
          muted
          playsInline
          preload="auto"
          onError={() => setVideoFailed(true)}
          className="absolute inset-0 h-full w-full object-cover"
          src={INTRO_VIDEO_URL}
        />
      )}
      {(videoFailed || reducedMotion) && (
        <div aria-hidden="true" className="absolute inset-0 overflow-hidden bg-[#080611]">
          <div className="absolute inset-0 bg-[radial-gradient(ellipse_at_50%_42%,rgba(108,56,255,.30),transparent_56%)]" />
          <svg
            className="absolute left-1/2 top-[42%] h-[min(72vw,420px)] w-[min(72vw,420px)] -translate-x-1/2 -translate-y-1/2 text-violet-200/70"
            viewBox="0 0 320 320"
            fill="none"
          >
            <circle cx="160" cy="160" r="112" stroke="currentColor" strokeOpacity=".16" />
            <circle
              cx="160"
              cy="160"
              r="82"
              stroke="currentColor"
              strokeOpacity=".28"
              strokeDasharray="2 8"
            />
            <circle cx="160" cy="160" r="54" stroke="currentColor" strokeOpacity=".45" />
            <path
              d="M160 82v156M82 160h156M105 105l110 110m0-110L105 215"
              stroke="currentColor"
              strokeOpacity=".18"
            />
            <path
              d="M160 122 198 160 160 198 122 160 160 122Z"
              fill="rgba(108,56,255,.25)"
              stroke="currentColor"
              strokeWidth="1.5"
            />
            <circle cx="160" cy="160" r="8" fill="currentColor" />
          </svg>
          {!reducedMotion && (
            <div className="absolute inset-0 animate-pulse bg-[radial-gradient(ellipse_at_50%_42%,transparent_20%,rgba(8,6,17,.38)_100%)] motion-reduce:animate-none" />
          )}
        </div>
      )}
      <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_at_center,transparent_8%,rgba(0,0,0,.42)_60%,#000_100%)]" />
      <div className="pointer-events-none absolute inset-0 bg-gradient-to-b from-black/30 via-transparent to-black/80" />
      <header className="absolute inset-x-0 top-0 z-10 flex items-center justify-between px-6 pt-[max(env(safe-area-inset-top),1.5rem)]">
        <div className="flex items-center gap-3">
          <span className="grid h-9 w-9 place-items-center rounded-xl border border-violet-300/30 bg-violet-500/10 shadow-[0_0_25px_rgba(108,56,255,.2)]">
            <Sparkles size={17} className="text-violet-200" />
          </span>
          <span className="text-[11px] font-bold tracking-[.28em] text-white/85">SHIWA</span>
        </div>
        <button
          type="button"
          aria-label="Skip introduction / رد کردن"
          onClick={finish}
          className="rounded-full border border-white/20 bg-black/35 px-4 py-2 text-[10px] font-bold tracking-[.12em] text-white/85 shadow-lg backdrop-blur-xl transition hover:border-violet-300/60"
        >
          Skip / رد کردن
        </button>
      </header>
      <div className="relative z-10 mt-auto flex w-full flex-col items-center px-6 pb-[max(env(safe-area-inset-bottom),2rem)] text-center">
        <p className="mb-4 text-[9px] font-bold tracking-[.42em] text-violet-200/80">
          PRIVATE END-TO-END LINE
        </p>
        <h1 className="text-4xl font-black tracking-[.16em] text-white drop-shadow-[0_0_24px_rgba(108,56,255,.7)] sm:text-5xl">
          WELCOME TO SHIWA
        </h1>
        <button
          type="button"
          onClick={finish}
          className="group mt-8 flex items-center gap-3 rounded-2xl border border-violet-200/30 bg-violet-600/80 px-6 py-3 text-[10px] font-black tracking-[.2em] shadow-[0_0_28px_rgba(108,56,255,.35)] transition hover:bg-violet-500"
        >
          ENTER SHIWA{" "}
          <ArrowRight size={15} className="transition-transform group-hover:translate-x-1" />
        </button>
      </div>
    </main>
  );
}
