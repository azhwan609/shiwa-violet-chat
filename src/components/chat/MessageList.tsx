import { memo, useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import type { ChatMessage } from "@/lib/chat-state";
import {
  disablePushOnThisDevice,
  enablePushOnThisDevice,
  getPushSubscription,
  getPushSupport,
} from "@/lib/push-notifications";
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
    // Web Audio may be unavailable or suspended in background tabs.
  }
}

type Props = {
  contact: Contact;
  messages: ChatMessage[];
  onReply: (m: ChatMessage) => void;
  onAiDoubleTap: (m: ChatMessage) => void;
  partnerTyping?: boolean;
  aiTyping?: boolean;
};

function PushNotificationsControl() {
  const [support, setSupport] = useState<ReturnType<typeof getPushSupport>>("unsupported");
  const [subscribed, setSubscribed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");

  useEffect(() => {
    setSupport(getPushSupport());
    let active = true;
    void getPushSubscription()
      .then((subscription) => {
        if (active) setSubscribed(Boolean(subscription));
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, []);

  const toggle = async () => {
    setBusy(true);
    setMessage("");
    try {
      if (subscribed) {
        await disablePushOnThisDevice();
        setSubscribed(false);
        setMessage("Push disabled on this device.");
      } else {
        await enablePushOnThisDevice();
        setSubscribed(true);
        setMessage("This device is subscribed. Server delivery is not configured yet.");
      }
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Could not update push settings.");
    } finally {
      setBusy(false);
    }
  };

  if (support === "unsupported") return null;
  const needsSetup = support === "missing-vapid-key";
  return (
    <div className="flex flex-wrap items-center gap-2 px-3 py-2 text-xs text-muted-foreground">
      <button
        type="button"
        onClick={() => void toggle()}
        disabled={busy || (needsSetup && !subscribed)}
        title={
          needsSetup
            ? "Configure VITE_VAPID_PUBLIC_KEY and the push backend to enable push."
            : undefined
        }
        className="rounded-full border border-border px-3 py-1.5 hover:bg-muted disabled:cursor-not-allowed disabled:opacity-60"
      >
        {busy
          ? "Updating…"
          : subscribed
            ? "Turn off push on this device"
            : needsSetup
              ? "Push setup required"
              : "Enable push on this device"}
      </button>
      <span role="status" aria-live="polite">
        {message ||
          (subscribed
            ? "Device subscription only; server delivery is not configured."
            : needsSetup
              ? "VAPID key and backend setup are required."
              : "Push subscriptions are not yet registered with the server.")}
      </span>
    </div>
  );
}

/** Transcript and away alerts for new incoming messages. */
export const MessageList = memo(function MessageList({ contact, messages, onReply, onAiDoubleTap, partnerTyping = false, aiTyping = false }: Props) {
  const scroller = useRef<HTMLDivElement>(null);
  const [visible, setVisible] = useState(PAGE);
  const prevHeight = useRef<number | null>(null);
  const lastCount = useRef(0);
  const knownMessageIds = useRef<Set<string> | null>(null);
  const awayNotificationCount = useRef(0);
  const originalTitle = useRef<string | null>(null);
  const serviceWorkerRegistration = useRef<Promise<ServiceWorkerRegistration> | null>(null);

  const visibleMessages = messages.filter((message) => message.aiMode === undefined);
  const start = Math.max(0, visibleMessages.length - visible);
  const shown = visibleMessages.slice(start);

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
    if (!("serviceWorker" in navigator)) return;
    serviceWorkerRegistration.current = navigator.serviceWorker.register("/sw.js").then(
      () => navigator.serviceWorker.ready,
    );
    void serviceWorkerRegistration.current.catch((error) => {
      console.warn("Could not register notification service worker", error);
      serviceWorkerRegistration.current = null;
    });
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
    if (!incoming.length || (!document.hidden && document.hasFocus())) return;

    originalTitle.current ??= document.title;
    awayNotificationCount.current += incoming.length;
    document.title = `(${awayNotificationCount.current}) ${APP_TITLE}`;

    for (const message of incoming) {
      const body = message.text?.trim() || (message.kind === "image"
        ? "Photo"
        : message.kind === "audio"
          ? "Voice message"
          : message.kind === "file"
            ? message.fileName || "File"
            : "New message");
      if ("Notification" in window && Notification.permission === "granted") {
        const options: NotificationOptions = {
          body: body.slice(0, 180),
          icon: "/favicon.ico",
          tag: `shiwa-${message.id}`,
        };
        const registration = serviceWorkerRegistration.current;
        if (registration) {
          void registration.then((ready) => ready.showNotification(APP_TITLE, options)).catch(() => {
            try {
              new Notification(APP_TITLE, options);
            } catch {
              // Browser policy or installed-app requirements may block notifications.
            }
          });
        } else {
          try {
            new Notification(APP_TITLE, options);
          } catch {
            // Browser policy or installed-app requirements may block notifications.
          }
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
      <PushNotificationsControl />
      {start > 0 && (
        <p className="py-2 text-center text-xs text-muted-foreground">Loading earlier messages…</p>
      )}
      <div className="flex flex-col pb-3">
        {shown.map((message) => (
          <MessageBubble
            key={message.id}
            message={message}
            contactName={contact.name}
            contactAvatarUrl={contact.avatarUrl}
            onReply={onReply}
            onAiDoubleTap={onAiDoubleTap}
          />
        ))}
        {partnerTyping && (
          <div className="chatBubbleTyping" role="status" aria-live="polite">
            <span className="chatBubbleDots" aria-hidden="true">
              <i />
              <i />
              <i />
            </span>
            <span>SHIWA is typing…</span>
          </div>
        )}
        {aiTyping && (
          <div
            className="chatBubbleMessage chatBubbleIncoming chatBubbleTyping"
            role="status"
            aria-label="AI Friend is typing"
            aria-live="polite"
          >
            <img className="chatBubbleAvatar" src={contact.avatarUrl} alt="Profile" aria-hidden="true" />
            <div className="chatBubbleBody">
              <span className="chatBubbleDots" aria-hidden="true"><i /><i /><i /></span>
            </div>
          </div>
        )}
      </div>
    </div>
  );
});
