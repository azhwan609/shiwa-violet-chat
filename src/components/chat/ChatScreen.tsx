import { useCallback, useEffect, useReducer, useRef, useState } from "react";
import {
  ArrowRight,
  Check,
  Copy,
  FastForward,
  Mic,
  MicOff,
  RotateCcw,
  Share2,
  Sparkles,
} from "lucide-react";
import { QRCodeSVG } from "qrcode.react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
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
const INTRO_DURATION_MS = 8_000;

type Room = { id: string; user_a: string; user_b: string };
type StoredMessage = {
  id: string;
  room_id: string;
  sender_id: string;
  client_id: string | null;
  kind: string;
  body: string | null;
  media_path: string | null;
  file_name: string | null;
  duration_ms: number | null;
  reply_to: unknown;
  created_at: string;
  expires_at: string | null;
};

type SpeechRecognitionLike = {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onstart: (() => void) | null;
  onresult:
    | ((event: {
        results: ArrayLike<{ isFinal: boolean; 0: { transcript: string } }>;
        resultIndex: number;
      }) => void)
    | null;
  onerror: ((event: { error: string }) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
};

type SpeechRecognitionConstructor = new () => SpeechRecognitionLike;

function messageFromRow(row: StoredMessage, currentUserId: string): ChatMessage {
  const kind =
    row.kind === "image" || row.kind === "audio" || row.kind === "file" ? row.kind : "text";
  return {
    id: row.client_id || row.id,
    from: row.sender_id === currentUserId ? "me" : "them",
    kind,
    text: row.body ?? undefined,
    mediaUrl: row.media_path ?? undefined,
    fileName: row.file_name ?? undefined,
    durationMs: row.duration_ms ?? undefined,
    createdAt: Date.parse(row.created_at),
    status: "sent",
    expiresAt: row.expires_at ? Date.parse(row.expires_at) : undefined,
  };
}

function readLocalMessages(): ChatMessage[] {
  try {
    const raw = localStorage.getItem(STORE_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as ChatMessage[]) : [];
  } catch {
    return [];
  }
}

export function ChatScreen() {
  const contact = SHIWA;
  // The first render is deterministic on both server and browser; browser state is read in effects.
  const [stage, setStage] = useState<"intro" | "invite" | "chat">("intro");
  const [myInviteCode, setMyInviteCode] = useState("");
  const [friendCode, setFriendCode] = useState("");
  const [copied, setCopied] = useState(false);
  const [userId, setUserId] = useState<string | null>(null);
  const [room, setRoom] = useState<Room | null>(null);
  const [connecting, setConnecting] = useState(false);
  const [authReady, setAuthReady] = useState(false);
  const [isVoiceTyping, setIsVoiceTyping] = useState(false);
  const [voiceText, setVoiceText] = useState("");
  const [dictationTick, setDictationTick] = useState(0);
  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);
  const voiceEnabledRef = useRef(false);
  const restartTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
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

  const loadMyInvite = useCallback(async () => {
    const { data, error } = await supabase.rpc("get_my_invite");
    if (error) {
      toast.error("کد دعوت در دسترس نیست؛ اتصال حساب را بررسی کنید.");
      return;
    }
    setMyInviteCode(data);
  }, []);

  const activateRoom = useCallback(async (nextRoom: Room, currentUserId: string) => {
    setRoom(nextRoom);
    setStage("chat");
    const { data, error } = await supabase
      .from("messages")
      .select("*")
      .eq("room_id", nextRoom.id)
      .order("created_at", { ascending: true })
      .limit(500);
    if (error) {
      toast.error("تاریخچه پیام‌ها بارگیری نشد.");
      return;
    }
    const local = readLocalMessages();
    const remote = (data as StoredMessage[]).map((row) => messageFromRow(row, currentUserId));
    const byId = new Map<string, ChatMessage>();
    [...local, ...remote].forEach((message) => byId.set(message.id, message));
    dispatch({
      type: "hydrate",
      messages: [...byId.values()].sort((a, b) => a.createdAt - b.createdAt),
    });
  }, []);

  // Authenticate and load the durable invite/room only in the browser to avoid hydration mismatch.
  useEffect(() => {
    let active = true;
    const initialize = async () => {
      try {
        const { data: sessionData, error } = await supabase.auth.getSession();
        if (error) throw error;
        let session = sessionData.session;
        if (!session) {
          const anonymous = await supabase.auth.signInAnonymously();
          if (anonymous.error) throw anonymous.error;
          session = anonymous.data.session;
        }
        const currentUserId = session?.user.id;
        if (!currentUserId || !active) throw new Error("Authentication did not return a user");
        const incomingCode = new URLSearchParams(window.location.search).get("invite");
        if (incomingCode) setFriendCode(incomingCode.toUpperCase());
        setUserId(currentUserId);
        setAuthReady(true);

        const { data: invite, error: inviteError } = await supabase.rpc("get_my_invite");
        if (inviteError) throw inviteError;
        if (!active) return;
        setMyInviteCode(invite);

        const { data: existingRoom, error: roomError } = await supabase
          .from("rooms")
          .select("id,user_a,user_b")
          .or(`user_a.eq.${currentUserId},user_b.eq.${currentUserId}`)
          .order("created_at", { ascending: false })
          .limit(1)
          .maybeSingle();
        if (roomError) throw roomError;
        if (active && existingRoom) await activateRoom(existingRoom, currentUserId);
      } catch (error) {
        if (!active) return;
        setAuthReady(true);
        console.error("SHIWA pairing initialization failed", error);
        toast.error("اتصال امن آماده نشد. ورود ناشناس را در تنظیمات Supabase فعال کنید.");
      }
    };
    void initialize();
    return () => {
      active = false;
    };
  }, [activateRoom]);

  // If another person joins this invite, both sides are moved into the same realtime room.
  useEffect(() => {
    if (!userId || room) return;
    const channel = supabase
      .channel(`shiwa-rooms-${userId}`)
      .on("postgres_changes", { event: "INSERT", schema: "public", table: "rooms" }, (payload) => {
        const incoming = payload.new as Room;
        if (incoming.user_a === userId || incoming.user_b === userId) {
          void activateRoom(incoming, userId);
        }
      })
      .subscribe();
    return () => {
      void supabase.removeChannel(channel);
    };
  }, [userId, room, activateRoom]);

  // Realtime inserts from the paired person appear immediately in the transcript.
  useEffect(() => {
    if (!room || !userId) return;
    const channel = supabase
      .channel(`shiwa-messages-${room.id}`)
      .on(
        "postgres_changes",
        { event: "INSERT", schema: "public", table: "messages", filter: `room_id=eq.${room.id}` },
        (payload) => {
          const row = payload.new as StoredMessage;
          if (row.sender_id === userId) return;
          dispatch({ type: "enqueue", message: messageFromRow(row, userId) });
        },
      )
      .subscribe();
    return () => {
      void supabase.removeChannel(channel);
    };
  }, [room, userId]);

  useEffect(() => {
    const localMessages = readLocalMessages();
    if (localMessages.length) dispatch({ type: "hydrate", messages: localMessages });
    setHydrated(true);
  }, []);

  useEffect(() => {
    if (!hydrated) return;
    try {
      const persistable = messages.filter((message) => message.kind === "text").slice(-500);
      localStorage.setItem(STORE_KEY, JSON.stringify(persistable));
    } catch {
      /* Storage may be unavailable or full. */
    }
  }, [messages, hydrated]);

  useEffect(() => {
    if (stage !== "intro") return;
    const timeout = setTimeout(() => setStage("invite"), INTRO_DURATION_MS);
    return () => clearTimeout(timeout);
  }, [stage]);

  useEffect(() => {
    if (!isVoiceTyping) return;
    return () => {
      voiceEnabledRef.current = false;
      if (restartTimerRef.current) clearTimeout(restartTimerRef.current);
      recognitionRef.current?.stop();
      recognitionRef.current = null;
    };
  }, [isVoiceTyping]);

  const handleResetInviteCode = async () => {
    const { data, error } = await supabase.rpc("reset_my_invite");
    if (error) {
      toast.error("بازنشانی کد دعوت انجام نشد.");
      return;
    }
    setMyInviteCode(data);
    toast.success("کد دعوت جدید ساخته شد و کد قبلی باطل شد.");
  };

  const handleCopyCode = async () => {
    try {
      await navigator.clipboard.writeText(myInviteCode);
      setCopied(true);
      toast.success("کد دعوت کپی شد.");
      setTimeout(() => setCopied(false), 1800);
    } catch {
      toast.error("کپی کد انجام نشد.");
    }
  };

  const handleShare = async () => {
    const shareUrl = `${window.location.origin}?invite=${encodeURIComponent(myInviteCode)}`;
    if (navigator.share) {
      try {
        await navigator.share({
          title: "SHIWA — چت امن دو نفره",
          text: `کد دعوت من: ${myInviteCode}`,
          url: shareUrl,
        });
      } catch {
        /* User cancelled the native share sheet. */
      }
      return;
    }
    try {
      await navigator.clipboard.writeText(shareUrl);
      toast.success("لینک دعوت کپی شد.");
    } catch {
      toast.error("اشتراک‌گذاری در این مرورگر پشتیبانی نمی‌شود.");
    }
  };

  const handleConnect = async () => {
    const cleanCode = friendCode.trim().toUpperCase();
    if (!cleanCode) {
      toast.error("کد دعوت دوستت را وارد کن.");
      return;
    }
    if (!authReady || !userId) {
      toast.error("اتصال حساب هنوز آماده نیست.");
      return;
    }
    setConnecting(true);
    const { data: roomId, error } = await supabase.rpc("join_with_code", { _code: cleanCode });
    if (error || !roomId) {
      const message = error?.message.toLowerCase().includes("own code")
        ? "نمی‌توانی به کد خودت متصل شوی."
        : error?.message.toLowerCase().includes("invalid code")
          ? "کد دعوت معتبر نیست."
          : "اتصال انجام نشد؛ دوباره تلاش کن.";
      toast.error(message);
      setConnecting(false);
      return;
    }
    const { data: pairedRoom, error: loadError } = await supabase
      .from("rooms")
      .select("id,user_a,user_b")
      .eq("id", roomId)
      .single();
    if (loadError || !pairedRoom) {
      toast.error("اتاق ساخته شد اما بارگیری آن ممکن نشد.");
      setConnecting(false);
      return;
    }
    await activateRoom(pairedRoom, userId);
    setConnecting(false);
    toast.success("اتصال برقرار شد؛ وارد گفت‌وگوی دو نفره شدید.");
  };

  const stopVoiceTyping = useCallback(() => {
    voiceEnabledRef.current = false;
    if (restartTimerRef.current) clearTimeout(restartTimerRef.current);
    recognitionRef.current?.stop();
    setIsVoiceTyping(false);
    setVoiceText("");
    setDictationTick((tick) => tick + 1);
  }, []);

  const toggleVoiceTyping = useCallback(() => {
    if (voiceEnabledRef.current) {
      stopVoiceTyping();
      toast.info("تایپ صوتی متوقف شد.");
      return;
    }
    const browserWindow = window as typeof window & {
      SpeechRecognition?: SpeechRecognitionConstructor;
      webkitSpeechRecognition?: SpeechRecognitionConstructor;
    };
    const Recognition = browserWindow.SpeechRecognition || browserWindow.webkitSpeechRecognition;
    if (!Recognition) {
      toast.error("مرورگر شما از Web Speech API پشتیبانی نمی‌کند.");
      return;
    }
    try {
      const recognition = new Recognition();
      recognition.lang = "fa-IR";
      recognition.continuous = true;
      recognition.interimResults = true;
      voiceEnabledRef.current = true;
      setVoiceText("");
      setDictationTick((tick) => tick + 1);
      recognition.onstart = () => setIsVoiceTyping(true);
      recognition.onresult = (event) => {
        let finalText = "";
        let interimText = "";
        for (let index = 0; index < event.results.length; index += 1) {
          const result = event.results[index];
          if (!result) continue;
          if (result.isFinal) finalText += result[0].transcript;
          else interimText += result[0].transcript;
        }
        setVoiceText([finalText.trim(), interimText.trim()].filter(Boolean).join(" "));
        setDictationTick((tick) => tick + 1);
      };
      recognition.onerror = (event) => {
        if (event.error !== "no-speech" && event.error !== "aborted")
          toast.error(`خطای گفتار: ${event.error}`);
      };
      recognition.onend = () => {
        if (!voiceEnabledRef.current) return;
        restartTimerRef.current = setTimeout(() => {
          try {
            recognition.start();
          } catch {
            // Some browsers dispatch duplicate end events; the next end/start cycle retries.
          }
        }, 250);
      };
      recognitionRef.current = recognition;
      recognition.start();
      setIsVoiceTyping(true);
    } catch {
      voiceEnabledRef.current = false;
      setIsVoiceTyping(false);
      toast.error("دسترسی میکروفون ممکن نشد.");
    }
  }, [stopVoiceTyping]);

  const enqueue = useCallback(
    (partial: Omit<ChatMessage, "id" | "from" | "createdAt" | "status">) => {
      const createdAt = Date.now();
      const id = newId();
      dispatch({
        type: "enqueue",
        message: {
          ...partial,
          id,
          from: "me",
          createdAt,
          status: "queued",
          replyTo: replyRef.current ?? undefined,
          expiresAt: expiryFor(createdAt, timerRef.current),
        },
      });
      setReplyTo(null);
      return id;
    },
    [],
  );

  const onSendText = useCallback(
    (text: string) => {
      const clientId = enqueue({ kind: "text", text });
      if (!room || !userId) return;
      void supabase
        .from("messages")
        .insert({
          room_id: room.id,
          sender_id: userId,
          client_id: clientId,
          kind: "text",
          body: text,
          expires_at:
            timerRef.current > 0
              ? new Date(Date.now() + timerRef.current * 1000).toISOString()
              : null,
        })
        .then(({ error }) => {
          if (error) {
            dispatch({ type: "failed", id: clientId });
            toast.error("ارسال پیام به دوستت انجام نشد.");
          } else {
            dispatch({ type: "delivered", id: clientId });
          }
        });
    },
    [enqueue, room, userId],
  );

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
  const onReply = useCallback(
    (message: ChatMessage) =>
      setReplyTo({ id: message.id, from: message.from, preview: previewOf(message) }),
    [],
  );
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
    const timeout = setTimeout(() => {
      setProxy("connected");
      toast.success(`BLUE PROXY · ${PROXY_LABEL.connected}`);
    }, 1400);
    return () => clearTimeout(timeout);
  }, [proxy]);

  const onBack = useCallback(() => {
    if (room) setStage("invite");
    else toast("هنوز گفت‌وگوی متصل ندارید.");
  }, [room]);
  const onCall = useCallback(() => setCall("voice"), []);
  const onVideo = useCallback(() => setCall("video"), []);
  const onSettings = useCallback(() => setSettingsOpen(true), []);

  if (stage === "intro") {
    return (
      <div className="relative flex h-dvh w-full flex-col items-center justify-between overflow-hidden bg-black p-6 font-sans text-white">
        <video
          autoPlay
          muted
          loop
          playsInline
          className="absolute inset-0 h-full w-full object-cover opacity-60"
          src="https://assets.mixkit.co/videos/preview/mixkit-digital-animation-of-screens-with-code-31911-large.mp4"
        />
        <div className="pointer-events-none absolute inset-0 bg-gradient-to-b from-black/80 via-[#6C38FF]/20 to-black/95" />
        <div className="relative z-10 flex w-full items-center justify-between pt-4">
          <div className="flex items-center gap-2">
            <span className="h-3 w-3 animate-ping rounded-full bg-[#6C38FF]" />
            <span className="text-sm font-bold tracking-widest text-violet-300">
              SHIWA ENCRYPTED
            </span>
          </div>
          <button
            onClick={() => setStage("invite")}
            className="flex items-center gap-1.5 rounded-full bg-white/10 px-4 py-1.5 text-xs font-semibold backdrop-blur-md transition hover:bg-white/20 active:scale-95"
          >
            <span>رد کردن</span>
            <FastForward size={14} />
          </button>
        </div>
        <div className="relative z-10 my-auto max-w-sm space-y-3 text-center">
          <div className="inline-flex items-center justify-center rounded-2xl border border-[#6C38FF]/40 bg-[#6C38FF]/20 p-4 shadow-[0_0_40px_rgba(108,56,255,0.4)]">
            <Sparkles className="h-10 w-10 text-[#6C38FF]" />
          </div>
          <h1 className="text-3xl font-extrabold tracking-tight text-white drop-shadow-md">
            چت امن دو نفره SHIWA
          </h1>
          <p className="text-sm leading-relaxed text-neutral-300">
            ارتباط خصوصی دو نفره با کد دعوت اختصاصی و گفتار فارسی
          </p>
        </div>
        <div className="relative z-10 w-full max-w-xs pb-6">
          <button
            onClick={() => setStage("invite")}
            className="flex w-full items-center justify-center gap-2 rounded-2xl bg-[#6C38FF] py-4 text-base font-bold shadow-[0_0_25px_rgba(108,56,255,0.6)] transition hover:bg-[#5b2de3] active:scale-[0.98]"
          >
            <span>شروع و اتصال</span>
            <ArrowRight size={18} />
          </button>
        </div>
      </div>
    );
  }

  if (stage === "invite" || !room) {
    const inviteUrl =
      typeof window === "undefined"
        ? "https://shiwa.app"
        : `${window.location.origin}/?invite=${encodeURIComponent(myInviteCode)}`;
    return (
      <div className="flex h-dvh flex-col overflow-y-auto bg-black p-5 font-sans text-white">
        <div className="mx-auto my-auto flex w-full max-w-md flex-col items-center justify-center space-y-6 py-6">
          <div className="space-y-1 text-center">
            <h2 className="text-2xl font-black text-white">جفت‌سازی و دعوت‌نامه</h2>
            <p className="text-xs text-neutral-400">این کد تا زمان بازنشانی دستی معتبر می‌ماند</p>
          </div>
          <div className="flex w-full flex-col items-center space-y-5 rounded-3xl border border-violet-900/40 bg-neutral-950/80 p-6 shadow-[0_0_35px_rgba(108,56,255,0.2)] backdrop-blur-xl">
            <div className="rounded-2xl bg-white p-3 shadow-inner">
              {myInviteCode ? (
                <QRCodeSVG
                  value={inviteUrl}
                  size={170}
                  level="H"
                  fgColor="#0a0a0a"
                  bgColor="#ffffff"
                />
              ) : (
                <div className="grid h-[170px] w-[170px] place-items-center text-center text-xs text-neutral-500">
                  {authReady ? "کد دعوت بارگیری نشد" : "در حال اتصال…"}
                </div>
              )}
            </div>
            <div className="w-full space-y-1.5 text-center">
              <span className="text-[11px] font-medium uppercase tracking-wider text-neutral-400">
                کد اختصاصی شما
              </span>
              <div className="font-mono text-xl font-extrabold tracking-widest text-[#6C38FF]">
                {myInviteCode || "— — — — — — — —"}
              </div>
            </div>
            <div className="flex w-full gap-2 pt-1">
              <button
                disabled={!myInviteCode}
                onClick={() => void handleCopyCode()}
                className="flex flex-1 items-center justify-center gap-2 rounded-xl border border-neutral-800 bg-neutral-900 py-2.5 text-xs font-semibold text-neutral-200 transition hover:bg-neutral-800 disabled:opacity-40"
              >
                {copied ? <Check size={16} className="text-green-400" /> : <Copy size={16} />}
                <span>{copied ? "کپی شد" : "کپی کد"}</span>
              </button>
              <button
                disabled={!myInviteCode}
                onClick={() => void handleShare()}
                className="flex flex-1 items-center justify-center gap-2 rounded-xl border border-[#6C38FF]/30 bg-[#6C38FF]/20 py-2.5 text-xs font-semibold text-[#8f64ff] transition hover:bg-[#6C38FF]/30 disabled:opacity-40"
              >
                <Share2 size={16} />
                <span>اشتراک‌گذاری</span>
              </button>
              <button
                disabled={!myInviteCode}
                onClick={() => void handleResetInviteCode()}
                title="بازنشانی کد دعوت"
                className="grid h-10 w-10 shrink-0 place-items-center rounded-xl border border-neutral-800 bg-neutral-900 text-neutral-400 transition hover:bg-neutral-800 hover:text-white disabled:opacity-40"
              >
                <RotateCcw size={16} />
              </button>
            </div>
          </div>
          <div className="w-full space-y-3 rounded-2xl border border-neutral-800 bg-neutral-950 p-4">
            <label htmlFor="friend-invite" className="text-xs font-medium text-neutral-300">
              کد دعوت دوستت را وارد کن:
            </label>
            <div className="flex gap-2">
              <input
                id="friend-invite"
                autoComplete="off"
                type="text"
                placeholder="مثال: 8 رقمی"
                value={friendCode}
                onChange={(event) => setFriendCode(event.target.value.toUpperCase())}
                onKeyDown={(event) => {
                  if (event.key === "Enter") void handleConnect();
                }}
                className="min-w-0 flex-1 rounded-xl border border-neutral-800 bg-neutral-900 px-3.5 py-2.5 font-mono text-sm tracking-wider text-white outline-none placeholder:text-neutral-500 focus:border-[#6C38FF]"
              />
              <button
                disabled={connecting || !authReady}
                onClick={() => void handleConnect()}
                className="rounded-xl bg-[#6C38FF] px-5 py-2.5 text-xs font-bold text-white shadow-[0_0_15px_rgba(108,56,255,0.4)] transition hover:bg-[#5b2de3] active:scale-95 disabled:cursor-not-allowed disabled:opacity-50"
              >
                {connecting ? "در حال اتصال…" : "اتصال"}
              </button>
            </div>
            <p className="text-[11px] leading-relaxed text-neutral-500">
              با اتصال، اتاق مشترک ساخته می‌شود و پیام‌های متنی برای هر دو نفر به‌صورت زنده همگام
              می‌شوند.
            </p>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div
      style={style}
      className="relative flex h-dvh flex-col overflow-hidden bg-background font-sans text-foreground"
    >
      <div className="relative mx-auto flex h-full w-full max-w-[560px] flex-col">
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
        {isVoiceTyping && (
          <div className="mx-4 mb-2 flex items-center justify-between rounded-2xl border border-[#6C38FF] bg-[#6C38FF]/15 p-3 backdrop-blur-md">
            <div className="flex min-w-0 items-center gap-2">
              <span className="h-2.5 w-2.5 shrink-0 animate-ping rounded-full bg-[#6C38FF]" />
              <span className="truncate text-xs font-medium text-violet-200">
                {voiceText || "در حال گوش دادن… فارسی صحبت کنید"}
              </span>
            </div>
            <button
              onClick={() => {
                stopVoiceTyping();
                toast.info("متن گفتار در کادر پیام باقی ماند.");
              }}
              className="rounded-lg bg-[#6C38FF] px-3 py-1 text-xs font-bold text-white"
            >
              پایان
            </button>
          </div>
        )}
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
          dictationText={voiceText}
          dictationTick={dictationTick}
        />
        <button
          type="button"
          onClick={toggleVoiceTyping}
          title={isVoiceTyping ? "قطع تایپ صوتی" : "فعال‌سازی تایپ صوتی فارسی"}
          aria-label={isVoiceTyping ? "قطع تایپ صوتی" : "فعال‌سازی تایپ صوتی فارسی"}
          className={`absolute bottom-20 end-4 z-30 grid h-12 w-12 place-items-center rounded-full shadow-2xl transition-all active:scale-90 ${isVoiceTyping ? "animate-pulse bg-red-500 text-white ring-4 ring-red-500/40" : "bg-[#6C38FF] text-white shadow-[0_0_20px_rgba(108,56,255,0.6)] hover:bg-[#5b2de3]"}`}
        >
          {isVoiceTyping ? <MicOff size={22} /> : <Mic size={22} />}
        </button>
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
