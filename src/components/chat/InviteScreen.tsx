import { Check, Copy, RotateCcw, Share2, Sparkles } from "lucide-react";
import { QRCodeSVG } from "qrcode.react";

type PartnerConnection = { roomId: string; backendRoom: boolean } | null;

type Props = {
  inviteUrl: string;
  myInviteCode: string;
  friendCode: string;
  copied: boolean;
  connecting: boolean;
  resettingInvite: boolean;
  partnerConnected: PartnerConnection;
  onFriendCodeChange: (value: string) => void;
  onCopy: () => void;
  onShare: () => void;
  onReset: () => void;
  onConnect: () => void;
  onEnterPartnerChat: () => void;
};

export function InviteScreen({
  inviteUrl,
  myInviteCode,
  friendCode,
  copied,
  connecting,
  resettingInvite,
  partnerConnected,
  onFriendCodeChange,
  onCopy,
  onShare,
  onReset,
  onConnect,
  onEnterPartnerChat,
}: Props) {
  return (
    <main className="invite-screen relative flex h-[100svh] min-h-[580px] flex-col overflow-y-auto bg-black px-5 py-6 text-white sm:px-7">
      <div
        aria-hidden
        className="pointer-events-none absolute inset-0 overflow-hidden bg-[linear-gradient(160deg,#12152a_0%,#080914_42%,#000_82%)]"
      >
        <div className="absolute -left-1/3 top-[-8%] h-[65%] w-[160%] rotate-[-16deg] border-y border-white/10 bg-gradient-to-b from-white/[.10] via-slate-300/[.025] to-transparent blur-[1px]" />
        <div className="absolute -left-1/3 top-[18%] h-[55%] w-[160%] rotate-[-16deg] border-y border-slate-200/[.10] bg-gradient-to-b from-transparent via-white/[.045] to-transparent" />
        <div className="absolute inset-0 bg-[radial-gradient(ellipse_at_50%_25%,rgba(108,56,255,.18),transparent_38%)]" />
      </div>
      <div className="invite-content relative z-10 mx-auto flex w-full max-w-6xl flex-1 flex-col justify-center gap-5 py-2 lg:items-end">
        <header className="flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <span className="grid h-9 w-9 place-items-center rounded-xl border border-violet-300/25 bg-violet-500/10">
              <Sparkles size={16} className="text-violet-200" />
            </span>
            <span className="text-[11px] font-black tracking-[.28em]">SHIWA</span>
          </div>
          <span className="inline-flex items-center gap-2 rounded-full border border-emerald-400/20 bg-emerald-300/[.05] px-3 py-1.5 text-[8px] font-bold tracking-[.15em] text-emerald-200/80">
            <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-emerald-300" /> READY
          </span>
        </header>
        <section className="rounded-[28px] border border-violet-200/15 bg-white/[.045] p-5 shadow-[0_0_35px_rgba(108,56,255,.2)] backdrop-blur-2xl sm:p-6">
          <div className="mb-4 flex items-center justify-between">
            <p className="text-[9px] font-extrabold tracking-[.22em] text-white/70">
              PRIVATE INVITE
            </p>
            <span className="rounded-full border border-white/10 px-2 py-1 text-[7px] font-bold tracking-[.15em] text-white/40">
              DEVICE KEY
            </span>
          </div>
          <div className="mx-auto grid w-fit place-items-center rounded-[22px] border border-violet-200/20 bg-white p-3 shadow-[0_0_32px_rgba(108,56,255,.2)]">
            <QRCodeSVG
              value={inviteUrl}
              size={174}
              level="H"
              fgColor="#100a1d"
              bgColor="#ffffff"
              includeMargin
            />
          </div>
          <p className="mt-3 text-center text-[8px] font-bold tracking-[.3em] text-violet-200/70">
            SCAN TO CONNECT
          </p>
          <div className="mt-4 rounded-2xl border border-white/[.08] bg-black/55 px-4 py-3 text-center">
            <p className="mb-1 text-[7px] font-bold tracking-[.27em] text-white/35">YOUR CODE</p>
            <p className="font-mono text-lg font-black tracking-[.18em] text-violet-200">
              {myInviteCode}
            </p>
          </div>
          <div className="mt-4 grid grid-cols-3 gap-2">
            <button
              type="button"
              onClick={onCopy}
              className="flex min-h-11 items-center justify-center gap-2 rounded-xl border border-white/10 bg-white/[.045] px-2 text-[8px] font-extrabold tracking-[.12em] text-white/80 transition hover:border-violet-300/40"
            >
              {copied ? (
                <Check size={14} className="text-emerald-300" />
              ) : (
                <Copy size={14} className="text-violet-300" />
              )}
              {copied ? "COPIED" : "COPY"}
            </button>
            <button
              type="button"
              onClick={onShare}
              className="flex min-h-11 items-center justify-center gap-2 rounded-xl border border-violet-300/20 bg-violet-500/10 px-2 text-[8px] font-extrabold tracking-[.12em] text-violet-100 transition hover:bg-violet-500/20"
            >
              <Share2 size={14} /> SHARE
            </button>
            <button
              type="button"
              onClick={onReset}
              aria-label="Reset code"
              className="flex min-h-11 items-center justify-center gap-1.5 rounded-xl border border-white/10 bg-white/[.045] px-1.5 text-[8px] font-extrabold tracking-[.08em] text-white/65 transition hover:border-violet-300/35 hover:text-white"
            >
              <RotateCcw size={15} className={resettingInvite ? "animate-spin" : ""} /> RESET
            </button>
          </div>
        </section>
        <section className="rounded-[22px] border border-white/[.09] bg-white/[.03] p-4 backdrop-blur-2xl sm:p-5">
          <label
            htmlFor="friend-invite"
            className="mb-3 block text-[9px] font-extrabold tracking-[.22em] text-white/70"
          >
            PARTNER CODE
          </label>
          <div className="flex gap-2">
            <input
              id="friend-invite"
              autoComplete="off"
              value={friendCode}
              onChange={(event) => onFriendCodeChange(event.target.value.toUpperCase())}
              onKeyDown={(event) => event.key === "Enter" && onConnect()}
              placeholder="SHIWA-XXXXXXXX"
              className="min-w-0 flex-1 rounded-xl border border-white/10 bg-black/70 px-3 py-3 font-mono text-xs font-bold tracking-[.12em] text-white outline-none placeholder:text-white/20 focus:border-violet-400/50"
            />
            <button
              type="button"
              disabled={connecting}
              onClick={onConnect}
              className="min-w-[98px] rounded-xl bg-[#6C38FF] px-4 text-[9px] font-black tracking-[.2em] text-white shadow-[0_0_24px_rgba(108,56,255,.32)] transition hover:bg-[#805cff] active:scale-95 disabled:opacity-60"
            >
              {connecting ? "CONNECTING" : "CONNECT"}
            </button>
          </div>
        </section>
      </div>
      {partnerConnected && (
        <div className="fixed inset-0 z-30 grid place-items-center bg-black/70 p-5 backdrop-blur-md">
          <section className="w-full max-w-sm rounded-3xl border border-violet-300/25 bg-[#090711]/95 p-6 text-center shadow-[0_0_45px_rgba(108,56,255,.3)]">
            <span className="mx-auto grid h-12 w-12 place-items-center rounded-2xl border border-violet-300/20 bg-violet-500/15 text-violet-200">
              <Sparkles size={20} />
            </span>
            <h2 className="mt-4 text-sm font-black tracking-[.2em]">PARTNER CONNECTED</h2>
            <button
              type="button"
              onClick={onEnterPartnerChat}
              className="mt-5 w-full rounded-xl bg-[#6C38FF] py-3 text-[9px] font-black tracking-[.22em] text-white shadow-[0_0_25px_rgba(108,56,255,.32)] transition hover:bg-[#805cff]"
            >
              ENTER CHAT
            </button>
          </section>
        </div>
      )}
    </main>
  );
}
