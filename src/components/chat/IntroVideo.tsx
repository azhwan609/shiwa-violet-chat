import { useCallback, useEffect, useRef, useState } from "react";
import { ArrowRight, Sparkles } from "lucide-react";

type Props = { onSkip: () => void };

const INTRO_SEEN_KEY = "shiwa.intro.seen.v2";

export function IntroVideo({ onSkip }: Props) {
  const [videoFailed, setVideoFailed] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const leavingRef = useRef(false);

  const finish = useCallback(() => {
    if (leavingRef.current) return;
    leavingRef.current = true;
    setLeaving(true);
    try {
      localStorage.setItem(INTRO_SEEN_KEY, "1");
    } catch {
      /* Private browsing may deny storage; navigation still works. */
    }
    window.setTimeout(onSkip, 180);
  }, [onSkip]);

  useEffect(() => {
    const timer = window.setTimeout(finish, 9_000);
    return () => window.clearTimeout(timer);
  }, [finish]);

  return (
    <main
      className={`relative flex h-[100svh] min-h-[520px] w-full items-center justify-center overflow-hidden bg-black text-white transition-[opacity,transform] duration-200 ease-out ${leaving ? "scale-[1.015] opacity-0" : "scale-100 opacity-100"}`}
    >
      {!videoFailed && (
        <video
          autoPlay
          muted
          playsInline
          preload="auto"
          onEnded={finish}
          onError={() => setVideoFailed(true)}
          className="absolute inset-0 h-full w-full object-cover"
          src="/shiwa-welcome.mp4"
        />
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
          className="rounded-full border border-white/20 bg-black/35 px-4 py-2 text-[10px] font-bold tracking-[.12em] text-white/85 shadow-lg backdrop-blur-xl transition hover:border-violet-300/60 hover:bg-violet-500/20 active:scale-95"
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
          className="group mt-8 flex items-center gap-3 rounded-2xl border border-violet-200/30 bg-violet-600/80 px-6 py-3 text-[10px] font-black tracking-[.2em] shadow-[0_0_28px_rgba(108,56,255,.4)] backdrop-blur-xl transition hover:bg-violet-500 active:scale-95"
        >
          ENTER SHIWA{" "}
          <ArrowRight size={15} className="transition-transform group-hover:translate-x-1" />
        </button>
      </div>
    </main>
  );
}

export { INTRO_SEEN_KEY };
