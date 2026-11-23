import { memo, useCallback, useEffect, useRef, useState, type KeyboardEvent } from "react";
import { Check, Mic, MicOff, Paperclip, Timer, Trash2, X } from "lucide-react";
import { toast } from "sonner";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { cn } from "@/lib/utils";
import { SELF_DESTRUCT_OPTIONS, type ReplyRef } from "@/lib/chat-state";
import { formatDuration } from "./AudioPlayer";
import { EmojiPicker } from "./EmojiPicker";
import { PhotoEditor } from "./PhotoEditor";
import { CameraIcon, GalleryIcon, MicIcon, PlusCircleIcon, SendIcon, SmileyIcon } from "./icons";

type Props = {
  replyTo: ReplyRef | null;
  replyName: string;
  onCancelReply: () => void;
  timerSeconds: number;
  onTimerChange: (s: number) => void;
  enterToSend: boolean;
  onSendText: (text: string) => void;
  onSendImage: (dataUrl: string, caption: string) => void;
  onSendAudio: (url: string, durationMs: number) => void;
  onSendFile: (url: string, name: string) => void;
  onTyping?: (draft: string) => void;
  dictationText?: string;
  dictationTick?: number;
  voiceTyping?: boolean;
  onToggleVoiceTyping?: () => void;
  onDictationConsumed?: () => void;
  relayOn?: boolean;
  autoRelay?: boolean;
  onRelayToggle?: () => void;
};

const toolBtn =
  "grid h-8 w-8 shrink-0 place-items-center rounded-full text-primary transition-transform active:scale-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";

/** Owns its own draft state so typing never re-renders the transcript. */
export const Composer = memo(function Composer(p: Props) {
  const [text, setText] = useState("");
  const [emojiOpen, setEmojiOpen] = useState(false);
  const [plusOpen, setPlusOpen] = useState(false);
  const [editing, setEditing] = useState<File | null>(null);
  const [recStart, setRecStart] = useState<number | null>(null);
  const [now, setNow] = useState(0);
  const input = useRef<HTMLTextAreaElement>(null);
  const lastDictationTick = useRef(0);
  const dictationBase = useRef<string | null>(null);
  const cameraInput = useRef<HTMLInputElement>(null);
  const galleryInput = useRef<HTMLInputElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const recorder = useRef<MediaRecorder | null>(null);
  const chunks = useRef<Blob[]>([]);
  const cancelled = useRef(false);

  // Starts at ~3 lines and auto-grows up to ~10 lines while keeping the draft isolated from the transcript.
  useEffect(() => {
    const el = input.current;
    if (!el) return;
    el.style.height = "0px";
    el.style.height = `${Math.min(Math.max(el.scrollHeight, 84), 288)}px`;
  }, [text]);

  // Keep the draft owned here; replace only the current speech segment as interim results evolve.
  useEffect(() => {
    if (p.dictationTick === undefined || p.dictationTick === lastDictationTick.current) return;
    lastDictationTick.current = p.dictationTick;
    const spoken = p.dictationText?.trim() ?? "";
    if (!spoken) {
      dictationBase.current = null;
      return;
    }
    const base = dictationBase.current ?? text;
    dictationBase.current = base;
    const next = `${base}${base ? " " : ""}${spoken}`;
    setText(next);
    p.onTyping?.(next);
  }, [p, text]);

  useEffect(() => {
    if (p.replyTo) input.current?.focus();
  }, [p.replyTo]);

  useEffect(() => {
    if (recStart === null) return;
    const t = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(t);
  }, [recStart]);

  const send = useCallback(() => {
    const value = text.trim();
    if (!value) {
      input.current?.focus();
      return;
    }
    p.onSendText(value);
    setText("");
    dictationBase.current = null;
    p.onDictationConsumed?.();
    p.onTyping?.("");
    input.current?.focus();
  }, [text, p]);

  const onKey = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Enter" && !e.shiftKey && p.enterToSend && !e.nativeEvent.isComposing) {
      e.preventDefault();
      send();
    }
  };

  const insertEmoji = (emoji: string) => {
    const el = input.current;
    const s = el?.selectionStart ?? text.length;
    const end = el?.selectionEnd ?? text.length;
    const next = text.slice(0, s) + emoji + text.slice(end);
    setText(next);
    requestAnimationFrame(() => {
      el?.focus();
      el?.setSelectionRange(s + emoji.length, s + emoji.length);
    });
  };

  const pickImage = (f: File | undefined) => {
    if (!f) return;
    if (!f.type.startsWith("image/")) {
      toast.error("Please choose a photo");
      return;
    }
    setEditing(f);
  };

  const startRecording = async () => {
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") {
      toast.error("Voice messages aren't supported on this device");
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const rec = new MediaRecorder(stream);
      chunks.current = [];
      cancelled.current = false;
      const startedAt = Date.now();
      rec.ondataavailable = (e) => e.data.size && chunks.current.push(e.data);
      rec.onstop = () => {
        stream.getTracks().forEach((t) => t.stop());
        const duration = Date.now() - startedAt;
        setRecStart(null);
        if (cancelled.current || duration < 400) return;
        const blob = new Blob(chunks.current, { type: rec.mimeType || "audio/webm" });
        p.onSendAudio(URL.createObjectURL(blob), duration);
      };
      rec.start();
      recorder.current = rec;
      setRecStart(startedAt);
      setNow(startedAt);
    } catch {
      toast.error("Microphone access was blocked");
    }
  };

  const stopRecording = (cancel: boolean) => {
    cancelled.current = cancel;
    recorder.current?.stop();
    recorder.current = null;
  };

  const timerLabel = SELF_DESTRUCT_OPTIONS.find((o) => o.seconds === p.timerSeconds)?.label;

  return (
    <div className="pb-safe-toolbar relative z-10 bg-background px-[11px] pt-2">
      {p.replyTo && (
        <div className="mb-2 flex items-center gap-2.5 rounded-[16px] bg-composer py-2 ps-3 pe-1.5">
          <div className="min-w-0 flex-1 border-s-[3px] border-primary ps-2.5">
            <div className="text-[13px] font-bold text-primary">
              Reply to {p.replyTo.from === "me" ? "yourself" : p.replyName}
            </div>
            <div dir="auto" className="truncate text-[13px] text-muted-foreground">
              {p.replyTo.preview}
            </div>
          </div>
          <button
            type="button"
            aria-label="Cancel reply"
            onClick={p.onCancelReply}
            className="grid h-8 w-8 shrink-0 place-items-center rounded-full text-muted-foreground"
          >
            <X size={18} />
          </button>
        </div>
      )}

      {recStart !== null ? (
        <div className="flex h-[42px] items-center gap-3 rounded-full bg-composer ps-4 pe-[7px]">
          <span className="h-2.5 w-2.5 shrink-0 animate-rec-blink rounded-full bg-recording" />
          <span className="text-[17px] tabular-nums">{formatDuration(now - recStart)}</span>
          <span className="flex-1 truncate text-[15px] text-muted-foreground">Recording…</span>
          <button
            type="button"
            aria-label="Discard recording"
            onClick={() => stopRecording(true)}
            className={toolBtn}
          >
            <Trash2 size={20} />
          </button>
          <button
            type="button"
            aria-label="Send voice message"
            onClick={() => stopRecording(false)}
            className="grid h-8 w-8 shrink-0 place-items-center text-primary active:scale-90"
          >
            <SendIcon size={26} />
          </button>
        </div>
      ) : (
        <div className="flex min-h-[92px] items-end rounded-[26px] bg-composer ps-4 pe-[7px] shadow-[inset_0_1px_0_rgba(255,255,255,.03)]">
          <textarea
            ref={input}
            rows={1}
            dir="auto"
            value={text}
            enterKeyHint={p.enterToSend ? "send" : "enter"}
            autoCapitalize="sentences"
            spellCheck
            onChange={(e) => {
              setText(e.target.value);
              p.onTyping?.(e.target.value);
            }}
            onKeyDown={onKey}
            placeholder="Message"
            aria-label="Message"
            className="scrollbar-none min-h-[84px] max-h-[288px] min-w-0 flex-1 resize-none touch-pan-y transform-gpu bg-transparent py-3 text-[17px] leading-7 text-foreground outline-none placeholder:text-muted-foreground"
          />
          <div className="flex h-[56px] shrink-0 items-center ps-2">
            <Popover open={emojiOpen} onOpenChange={setEmojiOpen}>
              <PopoverTrigger asChild>
                <button
                  type="button"
                  aria-label="Emoji"
                  className="grid h-8 w-8 place-items-center text-primary active:scale-90"
                >
                  <SmileyIcon size={28} />
                </button>
              </PopoverTrigger>
              <PopoverContent
                side="top"
                align="end"
                sideOffset={12}
                onOpenAutoFocus={(e) => e.preventDefault()}
                className="w-[320px] rounded-2xl border-border bg-popover p-1"
              >
                <EmojiPicker onPick={insertEmoji} />
              </PopoverContent>
            </Popover>
          </div>
        </div>
      )}

      <div className="mt-[15px] flex items-center gap-3">
        <Popover open={plusOpen} onOpenChange={setPlusOpen}>
          <PopoverTrigger asChild>
            <button type="button" aria-label="Attach" className={cn(toolBtn, "relative")}>
              <PlusCircleIcon size={27} />
              {p.timerSeconds > 0 && (
                <span className="absolute -end-1 -top-1 grid h-4 w-4 place-items-center rounded-full bg-foreground text-background">
                  <Timer size={10} />
                </span>
              )}
            </button>
          </PopoverTrigger>
          <PopoverContent
            side="top"
            align="start"
            sideOffset={10}
            className="w-60 rounded-2xl border-border bg-popover p-1.5"
          >
            <button
              type="button"
              onClick={() => {
                setPlusOpen(false);
                fileInput.current?.click();
              }}
              className="flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-start text-[15px] hover:bg-accent"
            >
              <Paperclip size={18} className="text-primary" /> File
            </button>
            <div className="my-1 h-px bg-border" />
            <div className="flex items-center gap-2 px-3 pt-1.5 pb-1 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
              <Timer size={14} /> Self-destruct timer
            </div>
            {SELF_DESTRUCT_OPTIONS.map((o) => (
              <button
                key={o.seconds}
                type="button"
                onClick={() => {
                  p.onTimerChange(o.seconds);
                  setPlusOpen(false);
                  toast(
                    o.seconds
                      ? `New messages self-destruct after ${o.label}`
                      : "Self-destruct timer off",
                  );
                }}
                className="flex w-full items-center justify-between rounded-xl px-3 py-2 text-start text-[15px] hover:bg-accent"
              >
                {o.label}
                {p.timerSeconds === o.seconds && <Check size={16} className="text-primary" />}
              </button>
            ))}
          </PopoverContent>
        </Popover>
        <button
          type="button"
          aria-label="Camera"
          onClick={() => cameraInput.current?.click()}
          className={toolBtn}
        >
          <CameraIcon size={29} />
        </button>
        <button
          type="button"
          aria-label="Gallery"
          onClick={() => galleryInput.current?.click()}
          className={toolBtn}
        >
          <GalleryIcon size={27} />
        </button>
        <button
          type="button"
          aria-label="Voice message"
          onClick={startRecording}
          disabled={recStart !== null}
          className={toolBtn}
        >
          <MicIcon size={28} />
        </button>
        {timerLabel && p.timerSeconds > 0 && (
          <span className="text-xs text-muted-foreground">Timer · {timerLabel}</span>
        )}
        <button
          type="button"
          aria-label={p.relayOn ? "Turn off secure VPN relay" : "Turn on secure VPN relay"}
          aria-pressed={!!p.relayOn}
          title={p.autoRelay ? "VPN relay on automatically" : p.relayOn ? "VPN relay on" : "VPN relay off"}
          onClick={p.onRelayToggle}
          onMouseDown={(event) => event.preventDefault()}
          className={cn(
            "ms-auto grid h-9 w-9 shrink-0 place-items-center rounded-full border bg-background text-[10px] font-black tracking-[.04em] transition active:scale-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
            p.relayOn
              ? "border-emerald-400/80 text-emerald-300 shadow-[0_0_14px_rgba(16,185,129,.55)] ring-2 ring-emerald-400/25"
              : "border-primary/50 text-primary hover:bg-primary/10",
          )}
        >
          VPN
        </button>
        <button
          type="button"
          aria-label={p.voiceTyping ? "Stop Persian voice dictation" : "Start Persian voice dictation"}
          aria-pressed={!!p.voiceTyping}
          title={p.voiceTyping ? "Stop dictation" : "Persian voice dictation"}
          onClick={p.onToggleVoiceTyping}
          onMouseDown={(event) => event.preventDefault()}
          className={cn(
            "grid h-9 w-9 shrink-0 place-items-center rounded-full border transition active:scale-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
            p.voiceTyping
              ? "border-primary/70 bg-primary/20 text-primary shadow-[0_0_16px_rgba(108,56,255,.5)]"
              : "border-primary/50 bg-background text-primary hover:bg-primary/10",
          )}
        >
          {p.voiceTyping ? <MicOff size={17} /> : <Mic size={17} />}
        </button>
        <button
          type="button"
          aria-label="Send message"
          title="Send message"
          onClick={send}
          onMouseDown={(event) => event.preventDefault()}
          disabled={!text.trim()}
          className="grid h-10 w-10 shrink-0 place-items-center rounded-full border border-primary/40 bg-primary text-primary-foreground shadow-[0_0_22px_rgba(108,56,255,.42)] transition hover:bg-primary/90 active:scale-90 disabled:cursor-not-allowed disabled:opacity-45 disabled:shadow-none"
        >
          <SendIcon size={21} />
        </button>
      </div>

      <input
        ref={cameraInput}
        type="file"
        accept="image/*"
        capture="environment"
        hidden
        onChange={(e) => {
          pickImage(e.target.files?.[0]);
          e.target.value = "";
        }}
      />
      <input
        ref={galleryInput}
        type="file"
        accept="image/*"
        hidden
        onChange={(e) => {
          pickImage(e.target.files?.[0]);
          e.target.value = "";
        }}
      />
      <input
        ref={fileInput}
        type="file"
        hidden
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) {
            if (f.type.startsWith("image/")) setEditing(f);
            else p.onSendFile(URL.createObjectURL(f), f.name);
          }
          e.target.value = "";
        }}
      />

      <PhotoEditor
        file={editing}
        onClose={() => setEditing(null)}
        onSend={(url, caption) => {
          p.onSendImage(url, caption);
          setEditing(null);
        }}
      />
    </div>
  );
});
