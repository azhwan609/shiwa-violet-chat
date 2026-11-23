import { memo, useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import type { ChatMessage } from "@/lib/chat-state";
import type { Contact } from "./contact";
import { MessageBubble } from "./MessageBubble";

const PAGE = 40;
const APP_TITLE = "SHIWA";

function playAwayChime() {
  try {
    const AudioContextConstructor = window.AudioContext;
    if (!AudioContextConstructor) return;
    const context = new AudioContextConstructor();
    void context.resume().then(() => {
      const startAt = context.currentTime + 0.02;
      [587, 784, 1046].forEach((frequency, index) => {
        const start = startAt + index * 0.14;
        const oscillator = context.createOscillator();
        const gain = context.createGain();
        oscillator.type = "sine";
        oscillator.frequency.value = frequency;
        gain.gain.setValueAtTime(0.0001, start);
        gain.gain.exponentialRampToValueAtTime(0.12, start + 0.018);
        gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.24);
        oscillator.connect(gain);
        gain.connect(context.destination);
        oscillator.start(start);
        oscillator.stop(start + 0.25);
      });
      window.setTimeout(() => void context.close(), 750);
    }).catch(() => undefined);
  } catch {
    // Web Audio may be unavailable or suspended by the browser while this page is backgrounded.
  }
}

type Props = {
  contact: Contact;
  messages: ChatMessage[];
  onReply: (m: ChatMessage) => void;
};

/** Transcript, with notification alerts only for newly received messages while away. */
export const MessageList = memo(function MessageList({ contact, messages, onReply }: Props) {
  const scroller = useRef<HTMLDivElement>(null);
  const [visible, setVisible] = useState(PAGE);
  const prevHeight = useRef<number | null>(null);
  const lastCount = useRef(0);
  const knownMessageIds = useRef<Set<string> | null>(null);
  const awayNotificationCount = useRef(0);
  const originalTitle = useRef<string | null>(null);

  const start = Math.max(0, messages.length - visible);
  const shown = messages.slice(start);

  useLayoutEffect(() => {
    const element = scroller.current;
    if (!element) return;
    if (prevHeight.current !== null) {
      element.scrollTop += element.scrollHeight - prevHeight.current;
      prevHeight.current = null;
    } else if (messages.length !== lastCount.current) {
      element.scrollTo({ top: element.scrollHeight, behavior: lastCount.current ? "smooth" : "auto" });
    }
    lastCount.current = messages.length;
  }, [messages.length, visible]);

  useEffect(() => {
    const requestPermissionFromGesture = () => {
      if ("Notification" in window && Notification.permission === "default") {
        void Notification.requestPermission().catch(() => undefined);
      }
    };
    document.addEventListener("pointerdown", requestPermissionFromGesture, { once: true });
    document.addEventListener("keydown", requestPermissionFromGesture, { once: true });
    return () => {
      document.removeEventListener("pointerdown", requestPermissionFromGesture);
      document.removeEventListener("keydown", requestPermissionFromGesture);
    };
  }, []);

  useEffect(() => {
    if (knownMessageIds.current === null) {
      knownMessageIds.current = new Set(messages.map((message) => message.id));
      originalTitle.current = document.title;
      return;
    }

    const known = knownMessageIds.current;
    const incoming = messages.filter((message) => !known.has(message.id) && message.from === "them");
    messages.forEach((message) => known.add(message.id));
    if (!incoming.length) return;

    const isAway = document.hidden || !document.hasFocus();
    if (!isAway) return;

    originalTitle.current ??= document.title;
    awayNotificationCount.current += incoming.length;
    document.title = `(${awayNotificationCount.current}) ${APP_TITLE}`;

    for (const message of incoming) {
      const body = message.text?.trim() || (message.kind === "image" ? "Photo" : message.kind === "audio" ? "Voice message" : message.kind === "file" ? message.fileName || "File" : "New message");
      if ("Notification" in window && Notification.permission === "granted") {
        try {
          new Notification(APP_TITLE, { body: body.slice(0, 180), icon: "/favicon.ico" });
        } catch {
          // Notifications can be disabled by the browser or unavailable in some installed-app modes.
        }
      }
      playAwayChime();
    }
  }, [messages]);

  useEffect(() => {
    const restoreTitle = () => {
      if (document.hidden || !document.hasFocus()) return;
      if (originalTitle.current) document.title = originalTitle.current;
      awayNotificationCount.current = 0;
    };
    document.addEventListener("visibilitychange", restoreTitle);
    window.addEventListener("focus", restoreTitle);
    return () => {
      document.removeEventListener("visibilitychange", restoreTitle);
      window.removeEventListener("focus", restoreTitle);
      if (originalTitle.current && document.title.startsWith("(")) document.title = originalTitle.current;
    };
  }, []);

  const onScroll = useCallback(() => {
    const element = scroller.current;
    if (!element || start === 0 || prevHeight.current !== null) return;
    if (element.scrollTop < 120) {
      prevHeight.current = element.scrollHeight;
      setVisible((current) => current + PAGE);
    }
  }, [start]);

  return (
    <div
      ref={scroller}
      onScroll={onScroll}
      className="scrollbar-none min-h-0 flex-1 overflow-y-auto overscroll-contain"
    >
      {start > 0 && (
        <p className="py-2 text-center text-xs text-muted-foreground">Loading earlier messages…</p>
      )}
      <div className="flex flex-col pb-3">
        {shown.map((message) => (
          <MessageBubble key={message.id} message={message} contactName={contact.name} onReply={onReply} />
        ))}
      </div>
    </div>
  );
});
