import { memo, useCallback, useLayoutEffect, useRef, useState } from "react";
import type { ChatMessage } from "@/lib/chat-state";
import type { Contact } from "./contact";
import { MessageBubble } from "./MessageBubble";

const PAGE = 40;

type Props = {
  contact: Contact;
  messages: ChatMessage[];
  onReply: (m: ChatMessage) => void;
};

/** Transcript: contact hero on top, windowed history that pages in older messages on scroll-up. */
export const MessageList = memo(function MessageList({ contact, messages, onReply }: Props) {
  const scroller = useRef<HTMLDivElement>(null);
  const [visible, setVisible] = useState(PAGE);
  const prevHeight = useRef<number | null>(null);
  const lastCount = useRef(0);

  const start = Math.max(0, messages.length - visible);
  const shown = messages.slice(start);

  // Keep position stable when older pages are prepended; stick to bottom on new messages.
  useLayoutEffect(() => {
    const el = scroller.current;
    if (!el) return;
    if (prevHeight.current !== null) {
      el.scrollTop += el.scrollHeight - prevHeight.current;
      prevHeight.current = null;
    } else if (messages.length !== lastCount.current) {
      el.scrollTo({ top: el.scrollHeight, behavior: lastCount.current ? "smooth" : "auto" });
    }
    lastCount.current = messages.length;
  }, [messages.length, visible]);

  const onScroll = useCallback(() => {
    const el = scroller.current;
    if (!el || start === 0 || prevHeight.current !== null) return;
    if (el.scrollTop < 120) {
      prevHeight.current = el.scrollHeight;
      setVisible((v) => v + PAGE);
    }
  }, [start]);

  return (
    <div
      ref={scroller}
      onScroll={onScroll}
      className="scrollbar-none min-h-0 flex-1 overflow-y-auto overscroll-contain"
    >
      <section aria-label="Contact" className="flex flex-col items-center pt-[50px] pb-8">
        <img
          src={contact.avatarUrl}
          alt={contact.spokenName}
          className="h-32 w-32 rounded-full object-cover"
        />
        <h1
          aria-label={contact.spokenName}
          className="mt-[18px] text-[27px] font-extrabold leading-none tracking-[0.01em] text-foreground"
        >
          {contact.name}
        </h1>
      </section>

      {start > 0 && (
        <p className="py-2 text-center text-xs text-muted-foreground">Loading earlier messages…</p>
      )}

      <div className="flex flex-col pb-3">
        {shown.map((m) => (
          <MessageBubble key={m.id} message={m} contactName={contact.name} onReply={onReply} />
        ))}
      </div>
    </div>
  );
});
