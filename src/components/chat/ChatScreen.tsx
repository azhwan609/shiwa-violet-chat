import { useCallback, useEffect, useReducer, useRef, useState } from "react";
import { toast } from "sonner";
import {
  chatReducer,
  expiryFor,
  newId,
  nextProxyState,
  previewOf,
  PROXY_LABEL,
  type ChatMessage,
  type ProxyState,
  type ReplyRef,
} from "@/lib/chat-state";
import { CallOverlay, type CallKind } from "./CallOverlay";
import { ChatHeader } from "./ChatHeader";
import { Composer } from "./Composer";
import { MessageList } from "./MessageList";
import { SettingsDialog } from "./SettingsDialog";
import { SHIWA } from "./contact";
import { useChatSettings } from "./useChatSettings";

const STORE_KEY = "shiwa.messages.v1";

export function ChatScreen() {
  const contact = SHIWA;
  const [messages, dispatch] = useReducer(chatReducer, []);
  const [hydrated, setHydrated] = useState(false);
  const [replyTo, setReplyTo] = useState<ReplyRef | null>(null);
  const [timer, setTimer] = useState(0);
  const [proxy, setProxy] = useState<ProxyState>("direct");
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [call, setCall] = useState<CallKind | null>(null);
  const { settings, update, style } = useChatSettings();
  const replyRef = useRef(replyTo);
  replyRef.current = replyTo;
  const timerRef = useRef(timer);
  timerRef.current = timer;

  // Restore text history on this device.
  useEffect(() => {
    try {
      const raw = localStorage.getItem(STORE_KEY);
      if (raw) dispatch({ type: "hydrate", messages: JSON.parse(raw) as ChatMessage[] });
    } catch {
      /* ignore */
    }
    setHydrated(true);
  }, []);

  useEffect(() => {
    if (!hydrated) return;
    try {
      const persistable = messages
        .filter((m) => m.kind === "text")
        .map((m) => ({ ...m, status: "sent" }));
      localStorage.setItem(STORE_KEY, JSON.stringify(persistable.slice(-500)));
    } catch {
      /* storage full */
    }
  }, [messages, hydrated]);

  // Outbox: flush queued messages whenever the link isn't mid-handshake.
  useEffect(() => {
    if (proxy === "connecting") return;
    const queued = messages.filter((m) => m.status === "queued");
    if (!queued.length) return;
    const t = setTimeout(
      () => queued.forEach((m) => dispatch({ type: "delivered", id: m.id })),
      250,
    );
    return () => clearTimeout(t);
  }, [messages, proxy]);

  // Self-destruct sweep.
  const hasExpiring = messages.some((m) => m.expiresAt);
  useEffect(() => {
    if (!hasExpiring) return;
    const t = setInterval(() => dispatch({ type: "expire", now: Date.now() }), 1000);
    return () => clearInterval(t);
  }, [hasExpiring]);

  const enqueue = useCallback(
    (partial: Omit<ChatMessage, "id" | "from" | "createdAt" | "status">) => {
      const createdAt = Date.now();
      dispatch({
        type: "enqueue",
        message: {
          ...partial,
          id: newId(),
          from: "me",
          createdAt,
          status: "queued",
          replyTo: replyRef.current ?? undefined,
          expiresAt: expiryFor(createdAt, timerRef.current),
        },
      });
      setReplyTo(null);
    },
    [],
  );

  const onSendText = useCallback((text: string) => enqueue({ kind: "text", text }), [enqueue]);
  const onSendImage = useCallback(
    (mediaUrl: string, caption: string) =>
      enqueue({ kind: "image", mediaUrl, text: caption || undefined }),
    [enqueue],
  );
  const onSendAudio = useCallback(
    (mediaUrl: string, durationMs: number) => enqueue({ kind: "audio", mediaUrl, durationMs }),
    [enqueue],
  );
  const onSendFile = useCallback(
    (mediaUrl: string, fileName: string) => enqueue({ kind: "file", mediaUrl, fileName }),
    [enqueue],
  );

  const onReply = useCallback((m: ChatMessage) => {
    setReplyTo({ id: m.id, from: m.from, preview: previewOf(m) });
  }, []);
  const onCancelReply = useCallback(() => setReplyTo(null), []);

  const proxyRef = useRef(proxy);
  proxyRef.current = proxy;
  const onProxyToggle = useCallback(() => {
    const next = nextProxyState(proxyRef.current);
    setProxy(next);
    toast(`BLUE PROXY · ${PROXY_LABEL[next]}`);
  }, []);

  useEffect(() => {
    if (proxy !== "connecting") return;
    const t = setTimeout(() => {
      setProxy("connected");
      toast.success(`BLUE PROXY · ${PROXY_LABEL.connected}`);
    }, 1400);
    return () => clearTimeout(t);
  }, [proxy]);

  const onBack = useCallback(() => {
    if (window.history.length > 1) window.history.back();
    else toast("This is your only conversation");
  }, []);
  const onCall = useCallback(() => setCall("voice"), []);
  const onVideo = useCallback(() => setCall("video"), []);
  const onSettings = useCallback(() => setSettingsOpen(true), []);

  return (
    <div
      style={style}
      className="flex h-dvh flex-col overflow-hidden bg-background font-sans text-foreground"
    >
      <div className="mx-auto flex h-full w-full max-w-[560px] flex-col">
        <ChatHeader
          contact={contact}
          proxy={proxy}
          onBack={onBack}
          onCall={onCall}
          onVideo={onVideo}
          onSettings={onSettings}
          onProxyToggle={onProxyToggle}
        />
        <MessageList contact={contact} messages={messages} onReply={onReply} />
        <Composer
          replyTo={replyTo}
          replyName={contact.name}
          onCancelReply={onCancelReply}
          timerSeconds={timer}
          onTimerChange={setTimer}
          enterToSend={settings.enterToSend}
          onSendText={onSendText}
          onSendImage={onSendImage}
          onSendAudio={onSendAudio}
          onSendFile={onSendFile}
        />
      </div>
      <SettingsDialog
        open={settingsOpen}
        onOpenChange={setSettingsOpen}
        settings={settings}
        onChange={update}
      />
      {call && <CallOverlay contact={contact} kind={call} onEnd={() => setCall(null)} />}
    </div>
  );
}
