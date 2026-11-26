import { memo, useEffect, useRef, useState, type PointerEvent } from "react";
import { AlertCircle, Check, CheckCheck, Clock3, FileText, Reply, Timer } from "lucide-react";
import { toast } from "sonner";
import { cn } from "@/lib/utils";
import type { ChatMessage } from "@/lib/chat-state";
import { AI_NAME } from "@/lib/ai-friend";
import { AudioPlayer } from "./AudioPlayer";
import { MessageText } from "./MessageText";

const SWIPE_TRIGGER = 56;
const SWIPE_MAX = 80;

type Props = {
  message: ChatMessage;
  contactName: string;
  onReply: (m: ChatMessage) => void;
  onAiDoubleTap: (m: ChatMessage) => void;
};

const timeFmt = new Intl.DateTimeFormat(undefined, { hour: "2-digit", minute: "2-digit" });

export const MessageBubble = memo(function MessageBubble({ message, contactName, onReply, onAiDoubleTap }: Props) {
  const mine = message.from === "me";
  const fromAi = message.from === "ai";
  const [dx, setDx] = useState(0);
  const start = useRef<{ x: number; y: number; axis: "h" | "v" | null } | null>(null);
  const longPressTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const longPressTriggered = useRef(false);

  const clearLongPress = () => {
    if (longPressTimer.current) clearTimeout(longPressTimer.current);
    longPressTimer.current = null;
  };

  const copyMessageText = async () => {
    if (!message.text) return;
    try {
      if (!navigator.clipboard?.writeText) throw new Error("Clipboard API unavailable");
      await navigator.clipboard.writeText(message.text);
      toast.success("پیام کپی شد");
    } catch {
      try {
        const textarea = document.createElement("textarea");
        textarea.value = message.text;
        textarea.style.position = "fixed";
        textarea.style.opacity = "0";
        document.body.append(textarea);
        textarea.select();
        const copied = document.execCommand("copy");
        textarea.remove();
        if (!copied) throw new Error("Copy command failed");
        toast.success("پیام کپی شد");
      } catch {
        toast.error("کپی پیام انجام نشد");
      }
    }
  };

  useEffect(() => () => clearLongPress(), []);

  const onDown = (e: PointerEvent) => {
    if (e.pointerType === "mouse" && e.button !== 0) return;
    clearLongPress();
    longPressTriggered.current = false;
    start.current = { x: e.clientX, y: e.clientY, axis: null };
    if (message.text) {
      longPressTimer.current = setTimeout(() => {
        longPressTriggered.current = true;
        void copyMessageText();
      }, 550);
    }
  };
  const onMove = (e: PointerEvent) => {
    const s = start.current;
    if (!s) return;
    const ddx = e.clientX - s.x;
    const ddy = e.clientY - s.y;
    if (!s.axis && Math.hypot(ddx, ddy) > 8) {
      s.axis = Math.abs(ddx) > Math.abs(ddy) ? "h" : "v";
      clearLongPress();
    }
    if (s.axis === "h") setDx(Math.max(0, Math.min(SWIPE_MAX, ddx)));
  };
  const onEnd = () => {
    clearLongPress();
    if (longPressTriggered.current) {
      longPressTriggered.current = false;
      start.current = null;
      setDx(0);
      return;
    }
    if (dx >= SWIPE_TRIGGER) {
      onReply(message);
      if (navigator.vibrate) navigator.vibrate(12);
    }
    start.current = null;
    setDx(0);
  };

  return (
    <div
      className={cn("relative flex touch-pan-y select-none px-[11px] py-[3px]", mine ? "justify-end" : "justify-start")}
      onPointerDown={onDown}
      onPointerMove={onMove}
      onPointerUp={onEnd}
      onPointerCancel={onEnd}
      onPointerLeave={() => start.current && onEnd()}
      onDoubleClick={() => fromAi ? onAiDoubleTap(message) : onReply(message)}
    >
      <span
        aria-hidden
        className="absolute start-3 top-1/2 grid h-8 w-8 -translate-y-1/2 place-items-center rounded-full bg-bubble-in text-primary transition-opacity"
        style={{ opacity: Math.min(1, dx / SWIPE_TRIGGER) }}
      >
        <Reply size={16} />
      </span>
      <div
        className={cn(
          "chat-bubble relative max-w-[80%] rounded-[24px] px-3.5 py-2 transition-transform",
          dx ? "duration-0" : "duration-200",
          mine
            ? "chat-bubble-out text-white"
            : fromAi
              ? "chat-bubble-ai pt-7 text-white"
              : "chat-bubble-in text-[#18181B]",
          message.kind === "image" && "p-1.5",
        )}
        style={{ transform: `translateX(${dx}px)` }}
      >
        {fromAi && (
          <>
            <span
              aria-hidden="true"
              className="ai-agent-badge absolute -left-1 -top-2 grid h-9 w-9 place-items-center"
            >
              <img src="/ai-agent-icon.svg" alt="" aria-hidden="true" className="ai-agent-icon h-full w-full object-contain" />
            </span>
            <span dir="ltr" className="absolute left-9 top-1 text-[15px] font-bold tracking-wide text-white/85">{AI_NAME}</span>
          </>
        )}
        {message.replyTo && (
          <div
            className={cn(
              "mb-1.5 rounded-[12px] border-s-[3px] px-2.5 py-1.5 text-[13px] leading-snug",
              mine || fromAi ? "border-white/70 bg-black/10 text-white" : "border-[#476C55] bg-black/[0.07] text-[#18181B]",
              message.kind === "image" && "mx-1 mt-1",
            )}
          >
            <div className={cn("font-bold", mine || fromAi ? "text-white" : "text-[#476C55]")}>
              {message.replyTo.from === "ai" ? "🤖" : message.replyTo.from === "me" ? "You" : contactName}
            </div>
            <div dir="auto" className="line-clamp-2 opacity-85">{message.replyTo.preview}</div>
          </div>
        )}

        {message.kind === "image" && message.mediaUrl && (
          <img
            src={message.mediaUrl}
            alt={message.text || "Photo"}
            draggable={false}
            className="max-h-80 w-full rounded-[18px] object-cover"
          />
        )}
        {message.kind === "audio" && message.mediaUrl && (
          <AudioPlayer src={message.mediaUrl} durationMs={message.durationMs} mine={mine} />
        )}
        {message.kind === "file" && (
          <a
            href={message.mediaUrl}
            download={message.fileName}
            className="flex items-center gap-2.5 py-0.5 underline-offset-2 hover:underline"
          >
            <FileText size={22} className="shrink-0" />
            <span dir="auto" className="truncate text-[length:var(--chat-size)]">{message.fileName}</span>
          </a>
        )}
        {message.text && (
          <p
            dir="auto"
            className={cn(
              "whitespace-pre-wrap break-words",
              fromAi ? "font-medium text-[18px] leading-[1.7]" : "text-[length:var(--chat-size)] leading-[1.45]",
              message.kind === "image" && "px-2 pt-1.5",
            )}
            style={fromAi ? { fontFamily: '"Vazirmatn", sans-serif' } : undefined}
          >
            <MessageText text={message.text} />
          </p>
        )}

        <div
          className={cn(
            "mt-0.5 flex items-center justify-end gap-1 text-[11px]",
            mine || fromAi ? "text-white/70" : "text-[#52525B]",
            message.kind === "image" && "px-2 pb-0.5",
          )}
        >
          {message.expiresAt && <Timer size={11} aria-label="Self-destructs" />}
          <span>{timeFmt.format(message.createdAt)}</span>
          {mine &&
            (message.status === "queued" ? (
              <Clock3 size={11} aria-label="Sending" />
            ) : message.status === "failed" ? (
              <AlertCircle size={12} aria-label="Failed" />
            ) : message.status === "seen" ? (
              <span className="inline-flex items-center gap-0.5 font-semibold text-[#34D399] drop-shadow-[0_0_5px_rgba(52,211,153,.55)]">
                <CheckCheck size={13} aria-label="Seen" />
                <span className="text-[9px]">Seen</span>
              </span>
            ) : (
              <Check size={13} aria-label="Sent" />
            ))}
        </div>
      </div>
    </div>
  );
});
