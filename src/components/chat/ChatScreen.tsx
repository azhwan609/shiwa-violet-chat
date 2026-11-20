import { useCallback, useEffect, useReducer, useRef, useState } from "react";
import { ArrowRight, Check, Copy, RotateCcw, Share2, Sparkles } from "lucide-react";
import { QRCodeSVG } from "qrcode.react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import {
  chatReducer,
  expiryFor,
  newId,
  previewOf,
  type ChatMessage,
  type ReplyRef,
} from "@/lib/chat-state";
import { RealtimeReadinessGate } from "@/lib/realtime-readiness";
import { CallOverlay, type CallKind } from "./CallOverlay";
import { ChatHeader } from "./ChatHeader";
import { Composer } from "./Composer";
import { MessageList } from "./MessageList";
import { SettingsDialog } from "./SettingsDialog";
import { SHIWA } from "./contact";
import { useChatSettings } from "./useChatSettings";

const STORE_KEY = "shiwa.messages.v1";
const INVITE_STORAGE_KEY = "shiwa.device_invite.v1";
const INTRO_DURATION_MS = 8_000;
const FALLBACK_INVITE_CODE = "SHIWA-7X9K2M4P";
const INVITE_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";

function createDeviceInviteCode(): string {
  const bytes = new Uint8Array(8);
  if (typeof crypto !== "undefined" && typeof crypto.getRandomValues === "function") {
    crypto.getRandomValues(bytes);
  } else {
    for (let index = 0; index < bytes.length; index += 1) {
      bytes[index] = Math.floor(Math.random() * 256);
    }
  }
  const suffix = Array.from(bytes, (byte) => INVITE_ALPHABET[byte % INVITE_ALPHABET.length]).join(
    "",
  );
  return `SHIWA-${suffix}`;
}

function getOrCreateDeviceInviteCode(): string {
  try {
    const stored = localStorage.getItem(INVITE_STORAGE_KEY);
    if (stored && /^SHIWA-[A-HJ-NP-Z2-9]{8}$/.test(stored)) return stored;
    const generated = createDeviceInviteCode();
    localStorage.setItem(INVITE_STORAGE_KEY, generated);
    return generated;
  } catch {
    return createDeviceInviteCode();
  }
}

function persistDeviceInviteCode(code: string) {
  try {
    localStorage.setItem(INVITE_STORAGE_KEY, code);
  } catch {
    // The active code still works for this page if storage is unavailable.
  }
}

function normalizeInviteCode(code: string) {
  return code
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, "");
}

function displayInviteCode(code: string) {
  const suffix = normalizeInviteCode(code).replace(/^SHIWA/, "");
  return `SHIWA-${suffix}`;
}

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
type RoomMessagePayload = {
  id: string;
  senderId: string;
  kind: "text" | "image";
  text?: string;
  mediaPath?: string;
  fileName?: string;
  createdAt: number;
  expiresAt?: number;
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

async function messageFromRow(row: StoredMessage, currentUserId: string): Promise<ChatMessage> {
  const kind =
    row.kind === "image" || row.kind === "audio" || row.kind === "file" ? row.kind : "text";
  let mediaUrl: string | undefined;
  if (row.media_path) {
    if (kind === "image") {
      const { data, error } = await supabase.storage
        .from("chat-media")
        .createSignedUrl(row.media_path, 86_400);
      if (!error) mediaUrl = data.signedUrl;
    } else {
      mediaUrl = row.media_path;
    }
  }
  return {
    id: row.client_id || row.id,
    from: row.sender_id === currentUserId ? "me" : "them",
    kind,
    text: row.body ?? undefined,
    mediaUrl,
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

async function broadcastPairingEvent(inviteCode: string, roomId: string, backendRoom: boolean) {
  let channel: ReturnType<typeof supabase.channel> | undefined;
  try {
    channel = supabase.channel(`shiwa-pairing-${normalizeInviteCode(inviteCode)}`);
    await new Promise<void>((resolve, reject) => {
      channel?.subscribe((status) => {
        if (status === "SUBSCRIBED") resolve();
        if (status === "CHANNEL_ERROR" || status === "TIMED_OUT") {
          reject(new Error(`Pairing channel ${status}`));
        }
      });
    });
    await channel.send({
      type: "broadcast",
      event: "partner-connected",
      payload: { roomId, backendRoom, timestamp: Date.now() },
    });
  } catch (error) {
    console.warn("Pairing broadcast unavailable", error);
  } finally {
    if (channel) await supabase.removeChannel(channel);
  }
}

export function ChatScreen() {
  const contact = SHIWA;
  // The first render is deterministic on both server and browser; browser state is read in effects.
  const [stage, setStage] = useState<"intro" | "invite" | "chat">("intro");
  const [myInviteCode, setMyInviteCode] = useState(FALLBACK_INVITE_CODE);
  const [friendCode, setFriendCode] = useState("");
  const [copied, setCopied] = useState(false);
  const [userId, setUserId] = useState<string | null>(null);
  const [room, setRoom] = useState<Room | null>(null);
  const [connecting, setConnecting] = useState(false);
  const [resettingInvite, setResettingInvite] = useState(false);
  const [partnerConnected, setPartnerConnected] = useState<{
    roomId: string;
    backendRoom: boolean;
  } | null>(null);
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
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [call, setCall] = useState<CallKind | null>(null);
  const { settings, update, style } = useChatSettings();

  const messagesRef = useRef(messages);
  messagesRef.current = messages;
  const replyRef = useRef(replyTo);
  replyRef.current = replyTo;
  const timerRef = useRef(timer);
  timerRef.current = timer;
  const roomChannelRef = useRef<ReturnType<typeof supabase.channel> | null>(null);
  const roomChannelReadinessRef = useRef<{
    channel: ReturnType<typeof supabase.channel>;
    gate: RealtimeReadinessGate;
  } | null>(null);
  const deviceIdRef = useRef<string | null>(null);
  deviceIdRef.current ??= newId();
  const outgoingTypingRef = useRef(false);
  const lastTypingSignalAtRef = useRef(0);
  const outgoingTypingTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const incomingTypingTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [partnerTyping, setPartnerTyping] = useState(false);
  const [proxyUnavailable, setProxyUnavailable] = useState(false);

  const seenReceiptIdsRef = useRef(new Set<string>());
  const pendingSeenReceiptIdsRef = useRef(new Set<string>());

  const sendRoomBroadcast = useCallback(
    async (event: string, payload: unknown, timeoutMs = 5_000) => {
      const connection = roomChannelReadinessRef.current;
      if (!connection || roomChannelRef.current !== connection.channel) return "unavailable";
      const ready = await connection.gate.wait(timeoutMs);
      if (!ready || roomChannelReadinessRef.current !== connection) return "unavailable";
      try {
        return await connection.channel.send({ type: "broadcast", event, payload });
      } catch (error) {
        console.warn(`Room ${event} broadcast failed`, error);
        return "error";
      }
    },
    [],
  );

  const acknowledgeSeen = useCallback(
    async (messageId: string) => {
      if (
        seenReceiptIdsRef.current.has(messageId) ||
        pendingSeenReceiptIdsRef.current.has(messageId)
      ) {
        return;
      }
      pendingSeenReceiptIdsRef.current.add(messageId);
      try {
        const ownDeviceId = deviceIdRef.current ?? "shiwa-device";
        const status = await sendRoomBroadcast("read_receipt", {
          messageId,
          senderId: ownDeviceId,
          status: "seen",
        });
        if (status === "ok") seenReceiptIdsRef.current.add(messageId);
      } finally {
        pendingSeenReceiptIdsRef.current.delete(messageId);
      }
    },
    [sendRoomBroadcast],
  );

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
      toast.error("Could not load message history.");
      return;
    }
    const local = readLocalMessages();
    const remote = await Promise.all(
      (data as StoredMessage[]).map((row) => messageFromRow(row, currentUserId)),
    );
    dispatch({
      type: "hydrate",
      messages: chatReducer(local, { type: "hydrate", messages: remote }),
    });
  }, []);

  // The local key is ready immediately; an existing authenticated session may optionally upgrade it.
  useEffect(() => {
    let active = true;
    const initialize = async () => {
      const localCode = getOrCreateDeviceInviteCode();
      if (active) setMyInviteCode(localCode);
      const incomingCode = new URLSearchParams(window.location.search).get("invite");
      if (incomingCode) setFriendCode(incomingCode.toUpperCase());
      try {
        const { data: sessionData, error } = await supabase.auth.getSession();
        if (error) return;
        const session = sessionData.session;
        const currentUserId = session?.user.id;
        if (!currentUserId || !active) return;
        setUserId(currentUserId);

        const { data: invite, error: inviteError } = await supabase.rpc("get_my_invite");
        if (!inviteError && invite && active) {
          const formattedInvite = displayInviteCode(invite);
          setMyInviteCode(formattedInvite);
          persistDeviceInviteCode(formattedInvite);
        }

        const { data: existingRoom, error: roomError } = await supabase
          .from("rooms")
          .select("id,user_a,user_b")
          .or(`user_a.eq.${currentUserId},user_b.eq.${currentUserId}`)
          .order("created_at", { ascending: false })
          .limit(1)
          .maybeSingle();
        if (roomError) return;
        if (active && existingRoom) await activateRoom(existingRoom, currentUserId);
      } catch (error) {
        // Pairing remains available via the durable device key when backend auth is unavailable.
        console.info("SHIWA is using its device invite key", error);
      }
    };
    void initialize();
    return () => {
      active = false;
    };
  }, [activateRoom]);

  // Invite owners listen by code, even if this browser has no signed-in Supabase identity.
  useEffect(() => {
    if (!myInviteCode) return;
    let channel: ReturnType<typeof supabase.channel> | undefined;
    try {
      channel = supabase
        .channel(`shiwa-pairing-${normalizeInviteCode(myInviteCode)}`)
        .on("broadcast", { event: "partner-connected" }, ({ payload }) => {
          const event = payload as { roomId?: string; backendRoom?: boolean };
          if (!event.roomId) return;
          if (!event.backendRoom) {
            setPartnerConnected({ roomId: event.roomId, backendRoom: false });
            return;
          }
          if (userId) {
            void supabase
              .from("rooms")
              .select("id,user_a,user_b")
              .eq("id", event.roomId)
              .maybeSingle()
              .then(({ data }) => {
                if (data) void activateRoom(data, userId);
                else setPartnerConnected({ roomId: event.roomId!, backendRoom: true });
              });
          } else {
            setPartnerConnected({ roomId: event.roomId, backendRoom: true });
          }
        })
        .subscribe();
    } catch (error) {
      console.info("Pairing broadcast listener unavailable", error);
    }
    return () => {
      if (channel) void supabase.removeChannel(channel);
    };
  }, [myInviteCode, userId, activateRoom]);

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

  // One room channel carries message payloads, seen receipts, and debounced typing state.
  useEffect(() => {
    if (!room) return;
    const ownDeviceId = deviceIdRef.current ?? "shiwa-device";
    const channel = supabase.channel(`room:${room.id}`, {
      config: { broadcast: { self: false, ack: true } },
    });
    const gate = new RealtimeReadinessGate();
    roomChannelRef.current = channel;
    roomChannelReadinessRef.current = { channel, gate };
    const syncRecentMessages = async () => {
      if (!userId || room.id.startsWith("local-pair-")) return;
      const knownIds = new Set(messagesRef.current.map((message) => message.id));
      try {
        const { data, error } = await supabase
          .from("messages")
          .select("*")
          .eq("room_id", room.id)
          .order("created_at", { ascending: false })
          .limit(100);
        if (error || !data) {
          if (error) console.warn("Could not sync recent room messages", error);
          return;
        }
        const missingRows = (data as StoredMessage[]).filter(
          (row) => !knownIds.has(row.client_id || row.id),
        );
        const missed = await Promise.all(missingRows.map((row) => messageFromRow(row, userId)));
        for (const message of missed.sort((a, b) => a.createdAt - b.createdAt)) {
          dispatch({ type: "enqueue", message });
          if (message.from === "them") void acknowledgeSeen(message.id);
        }
      } catch (error) {
        console.warn("Could not sync recent room messages", error);
      }
    };
    channel
      .on("broadcast", { event: "message" }, async ({ payload }) => {
        const incoming = payload as Partial<RoomMessagePayload>;
        if (
          typeof incoming.id !== "string" ||
          typeof incoming.senderId !== "string" ||
          (incoming.kind !== "text" && incoming.kind !== "image") ||
          typeof incoming.createdAt !== "number" ||
          incoming.senderId === ownDeviceId ||
          (incoming.kind === "text" && typeof incoming.text !== "string") ||
          (incoming.kind === "image" && typeof incoming.mediaPath !== "string")
        )
          return;
        let mediaUrl: string | undefined;
        if (incoming.kind === "image" && incoming.mediaPath) {
          const { data, error } = await supabase.storage
            .from("chat-media")
            .createSignedUrl(incoming.mediaPath, 86_400);
          if (error || !data?.signedUrl) {
            toast.error(
              "A partner photo arrived but could not be opened. Check chat-media access.",
            );
            return;
          }
          mediaUrl = data.signedUrl;
        }
        dispatch({
          type: "enqueue",
          message: {
            id: incoming.id,
            from: "them",
            kind: incoming.kind,
            text: incoming.text,
            mediaUrl,
            fileName: incoming.fileName,
            createdAt: incoming.createdAt,
            status: "sent",
            expiresAt: incoming.expiresAt,
          },
        });
        void acknowledgeSeen(incoming.id);
      })
      .on("broadcast", { event: "read_receipt" }, ({ payload }) => {
        const receipt = payload as { messageId?: string; senderId?: string; status?: string };
        if (receipt.senderId === ownDeviceId || !receipt.messageId) return;
        if (receipt.status === "seen") dispatch({ type: "seen", id: receipt.messageId });
        else if (receipt.status === "delivered")
          dispatch({ type: "delivered", id: receipt.messageId });
      })
      .on("broadcast", { event: "receipt" }, ({ payload }) => {
        const receipt = payload as { messageId?: string; senderId?: string; status?: string };
        if (receipt.senderId === ownDeviceId || !receipt.messageId) return;
        if (receipt.status === "seen") dispatch({ type: "seen", id: receipt.messageId });
        else if (receipt.status === "delivered")
          dispatch({ type: "delivered", id: receipt.messageId });
      })
      .on("broadcast", { event: "typing" }, ({ payload }) => {
        const typing = payload as { senderId?: string; typing?: boolean };
        if (typing.senderId === ownDeviceId) return;
        if (incomingTypingTimeoutRef.current) clearTimeout(incomingTypingTimeoutRef.current);
        setPartnerTyping(Boolean(typing.typing));
        if (typing.typing) {
          incomingTypingTimeoutRef.current = setTimeout(() => setPartnerTyping(false), 2_000);
        }
      })
      .subscribe((status) => {
        gate.update(status);
        if (status === "SUBSCRIBED") {
          void syncRecentMessages();
          if (outgoingTypingRef.current) {
            void channel.send({
              type: "broadcast",
              event: "typing",
              payload: { senderId: ownDeviceId, typing: true },
            });
          }
        }
      });

    return () => {
      if (outgoingTypingTimeoutRef.current) clearTimeout(outgoingTypingTimeoutRef.current);
      if (incomingTypingTimeoutRef.current) clearTimeout(incomingTypingTimeoutRef.current);
      if (outgoingTypingRef.current) {
        void channel.send({
          type: "broadcast",
          event: "typing",
          payload: { senderId: ownDeviceId, typing: false },
        });
      }
      outgoingTypingRef.current = false;
      setPartnerTyping(false);
      gate.close();
      if (roomChannelReadinessRef.current?.channel === channel) {
        roomChannelReadinessRef.current = null;
      }
      if (roomChannelRef.current === channel) roomChannelRef.current = null;
      void supabase.removeChannel(channel);
    };
  }, [acknowledgeSeen, room, userId]);

  const handleTypingDraft = useCallback(
    (draft: string) => {
      const ownDeviceId = deviceIdRef.current ?? "shiwa-device";
      if (draft.trim()) {
        const now = Date.now();
        if (!outgoingTypingRef.current || now - lastTypingSignalAtRef.current >= 1_000) {
          outgoingTypingRef.current = true;
          lastTypingSignalAtRef.current = now;
          void sendRoomBroadcast("typing", { senderId: ownDeviceId, typing: true }, 0);
        }
      }
      if (outgoingTypingTimeoutRef.current) clearTimeout(outgoingTypingTimeoutRef.current);
      if (!draft.trim()) {
        outgoingTypingRef.current = false;
        lastTypingSignalAtRef.current = 0;
        void sendRoomBroadcast("typing", { senderId: ownDeviceId, typing: false }, 0);
        return;
      }
      outgoingTypingTimeoutRef.current = setTimeout(() => {
        outgoingTypingRef.current = false;
        void sendRoomBroadcast("typing", { senderId: ownDeviceId, typing: false }, 0);
      }, 2_000);
    },
    [sendRoomBroadcast],
  );

  // Postgres changes remain a durable fallback and are deduplicated against broadcasts.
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
          void messageFromRow(row, userId).then((message) => {
            dispatch({ type: "enqueue", message });
            if (message.from === "them") void acknowledgeSeen(message.id);
          });
        },
      )
      .subscribe();
    return () => {
      void supabase.removeChannel(channel);
    };
  }, [acknowledgeSeen, room, userId]);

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
    const freshCode = createDeviceInviteCode();
    persistDeviceInviteCode(freshCode);
    setMyInviteCode(freshCode);
    setResettingInvite(true);
    window.setTimeout(() => setResettingInvite(false), 650);
    toast.success("A fresh invite key is ready.");

    if (!userId) return;
    try {
      const { data, error } = await supabase.rpc("reset_my_invite");
      if (!error && data) {
        const formattedInvite = displayInviteCode(data);
        setMyInviteCode(formattedInvite);
        persistDeviceInviteCode(formattedInvite);
      }
    } catch {
      // Keep the newly generated local key when the optional backend reset is unavailable.
    }
  };

  const handleCopyCode = async () => {
    try {
      await navigator.clipboard.writeText(myInviteCode);
      setCopied(true);
      toast.success("Invite key copied.");
      setTimeout(() => setCopied(false), 1800);
    } catch {
      toast.error("Could not copy the invite key.");
    }
  };

  const handleShare = async () => {
    const shareUrl = `${window.location.origin}?invite=${encodeURIComponent(myInviteCode)}`;
    if (navigator.share) {
      try {
        await navigator.share({
          title: "SHIWA CIPHER — Secure Pairing",
          text: `Join my private SHIWA chat with invite key ${myInviteCode}`,
          url: shareUrl,
        });
      } catch {
        /* User cancelled the native share sheet. */
      }
      return;
    }
    try {
      await navigator.clipboard.writeText(shareUrl);
      toast.success("Invite link copied.");
    } catch {
      toast.error("Sharing is not available in this browser.");
    }
  };

  const handleConnect = async () => {
    const cleanCode = friendCode.trim().toUpperCase();
    if (!cleanCode) {
      toast.error("Enter your partner's invite key.");
      return;
    }
    if (!/^(?:SHIWA-)?[A-HJ-NP-Z2-9]{8}$/i.test(cleanCode)) {
      toast.error("Enter a valid 8-character SHIWA key.");
      return;
    }
    if (normalizeInviteCode(cleanCode) === normalizeInviteCode(myInviteCode)) {
      toast.error("You cannot connect to your own invite key.");
      return;
    }
    setConnecting(true);
    if (userId) {
      try {
        const { data: roomId, error } = await supabase.rpc("join_with_code", { _code: cleanCode });
        if (!error && roomId) {
          const { data: pairedRoom, error: loadError } = await supabase
            .from("rooms")
            .select("id,user_a,user_b")
            .eq("id", roomId)
            .single();
          if (!loadError && pairedRoom) {
            await activateRoom(pairedRoom, userId);
            void broadcastPairingEvent(cleanCode, roomId, true);
            setConnecting(false);
            toast.success("Secure room connected.");
            return;
          }
        }
      } catch {
        // Use the local-only chat fallback below if backend pairing cannot be reached.
      }
    }
    const localPairRoomId = `local-pair-${[
      normalizeInviteCode(myInviteCode),
      normalizeInviteCode(cleanCode),
    ]
      .sort()
      .join("-")}`;
    void broadcastPairingEvent(cleanCode, localPairRoomId, false);
    setRoom({
      id: localPairRoomId,
      user_a: "this-device",
      user_b: "partner",
    });
    setStage("chat");
    setConnecting(false);
    toast.success(
      "Chat opened in local mode. Cross-device pairing needs a signed-in backend session.",
    );
  };

  const handleEnterPartnerChat = async () => {
    if (!partnerConnected) return;
    const connection = partnerConnected;
    setPartnerConnected(null);
    if (connection.backendRoom && userId) {
      try {
        const { data } = await supabase
          .from("rooms")
          .select("id,user_a,user_b")
          .eq("id", connection.roomId)
          .maybeSingle();
        if (data) {
          await activateRoom(data, userId);
          return;
        }
      } catch {
        // Open the same paired fallback if the backend room is not accessible here.
      }
    }
    setRoom({
      id: connection.roomId,
      user_a: "paired-device-a",
      user_b: "paired-device-b",
    });
    setStage("chat");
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
      toast.info("Voice dictation stopped.");
      return;
    }
    const browserWindow = window as typeof window & {
      SpeechRecognition?: SpeechRecognitionConstructor;
      webkitSpeechRecognition?: SpeechRecognitionConstructor;
    };
    const Recognition = browserWindow.SpeechRecognition || browserWindow.webkitSpeechRecognition;
    if (!Recognition) {
      toast.error("This browser does not support Web Speech API.");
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
          toast.error(`Speech recognition error: ${event.error}`);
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
      toast.error("Microphone access was not granted.");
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
      if (!room) {
        dispatch({ type: "failed", id: clientId });
        toast.error("Join a chat room before sending messages.");
        return;
      }

      const createdAt = Date.now();
      const expiresAt = expiryFor(createdAt, timerRef.current);
      const ownDeviceId = deviceIdRef.current ?? "shiwa-device";
      const payload: RoomMessagePayload = {
        id: clientId,
        senderId: ownDeviceId,
        kind: "text",
        text,
        createdAt,
        ...(expiresAt === undefined ? {} : { expiresAt }),
      };
      let broadcastAccepted = false;
      let persisted = false;
      const timeout = setTimeout(() => {
        if (!broadcastAccepted && !persisted) {
          dispatch({ type: "failed", id: clientId });
          toast.error("Message could not reach your partner. Check the connection and retry.");
        }
      }, 12_000);

      void (async () => {
        for (let attempt = 0; attempt < 3; attempt += 1) {
          const status = await sendRoomBroadcast("message", payload);
          if (status === "ok") {
            broadcastAccepted = true;
            dispatch({ type: "delivered", id: clientId });
            clearTimeout(timeout);
            return;
          }
          if (status === "unavailable") {
            if (!userId || room.id.startsWith("local-pair-")) {
              dispatch({ type: "failed", id: clientId });
              clearTimeout(timeout);
              toast.error("Message could not reach your partner. Check the connection and retry.");
            }
            return;
          }
          if (attempt < 2) await new Promise((resolve) => setTimeout(resolve, 200));
        }
      })();

      // Local invite rooms rely on Broadcast only; signed-in rooms also persist to Supabase.
      if (!userId || room.id.startsWith("local-pair-")) return;
      void supabase
        .from("messages")
        .insert({
          room_id: room.id,
          sender_id: userId,
          client_id: clientId,
          kind: "text",
          body: text,
          expires_at: expiresAt ? new Date(expiresAt).toISOString() : null,
        })
        .then(
          ({ error }) => {
            if (error) {
              console.warn("Message persistence failed after live send", error);
              if (!broadcastAccepted) {
                dispatch({ type: "failed", id: clientId });
                clearTimeout(timeout);
                toast.error("Message could not be saved or delivered.");
              } else {
                toast.error("Sent live, but could not be saved to message history.");
              }
              return;
            }
            persisted = true;
            dispatch({ type: "delivered", id: clientId });
            clearTimeout(timeout);
          },
          (error: unknown) => {
            console.warn("Message persistence request failed", error);
            if (!broadcastAccepted) {
              dispatch({ type: "failed", id: clientId });
              clearTimeout(timeout);
              toast.error("Message could not be saved or delivered.");
            }
          },
        );
    },
    [enqueue, room, sendRoomBroadcast, userId],
  );

  const onSendImage = useCallback(
    async (dataUrl: string, caption: string) => {
      if (!room || !userId || room.id.startsWith("local-pair-")) {
        toast.error(
          "Photo delivery needs an authenticated, paired room. Local-only chats cannot share photos.",
        );
        return;
      }
      const clientId = newId();
      const createdAt = Date.now();
      const expiresAt = expiryFor(createdAt, timerRef.current);
      try {
        const match = dataUrl.match(/^data:(image\/[a-zA-Z0-9.+-]+);base64,([\s\S]+)$/);
        if (!match?.[1] || !match[2]) throw new Error("Invalid photo data.");
        const mimeType = match[1];
        const bytes = Uint8Array.from(atob(match[2]), (character) => character.charCodeAt(0));
        const blob = new Blob([bytes], { type: mimeType });
        const extension = mimeType.split("/")[1]?.replace("jpeg", "jpg") || "jpg";
        const mediaPath = `${room.id}/${clientId}.${extension}`;
        const { error: uploadError } = await supabase.storage
          .from("chat-media")
          .upload(mediaPath, blob, {
            contentType: mimeType,
            upsert: false,
          });
        if (uploadError) throw uploadError;
        const { data: signed, error: signError } = await supabase.storage
          .from("chat-media")
          .createSignedUrl(mediaPath, 86_400);
        if (signError || !signed?.signedUrl)
          throw signError ?? new Error("Could not create photo access URL.");
        dispatch({
          type: "enqueue",
          message: {
            id: clientId,
            from: "me",
            kind: "image",
            mediaUrl: signed.signedUrl,
            text: caption || undefined,
            createdAt,
            status: "queued",
            replyTo: replyRef.current ?? undefined,
            expiresAt,
          },
        });
        setReplyTo(null);
        const payload: RoomMessagePayload = {
          id: clientId,
          senderId: deviceIdRef.current ?? "shiwa-device",
          kind: "image",
          mediaPath,
          fileName: `photo.${extension}`,
          createdAt,
          ...(caption ? { text: caption } : {}),
          ...(expiresAt === undefined ? {} : { expiresAt }),
        };
        const broadcastStatus = await sendRoomBroadcast("message", payload);
        if (broadcastStatus !== "ok") throw new Error("Room broadcast was not acknowledged.");
        const { error: saveError } = await supabase.from("messages").insert({
          room_id: room.id,
          sender_id: userId,
          client_id: clientId,
          kind: "image",
          body: caption || null,
          media_path: mediaPath,
          file_name: `photo.${extension}`,
          expires_at: expiresAt ? new Date(expiresAt).toISOString() : null,
        });
        if (saveError) {
          console.warn("Photo sent live but not saved to history", saveError);
          dispatch({ type: "delivered", id: clientId });
          toast.error("Photo sent, but could not be saved to message history.");
          return;
        }
        dispatch({ type: "delivered", id: clientId });
      } catch (error) {
        console.error("Photo delivery failed", error);
        dispatch({ type: "failed", id: clientId });
        toast.error(
          "Photo could not be shared. Check sign-in, paired-room access, and the chat-media bucket.",
        );
      }
    },
    [room, userId, sendRoomBroadcast],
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

  const onBack = useCallback(() => {
    if (room) setStage("invite");
    else toast("No connected conversation yet.");
  }, [room]);
  const onCall = useCallback(() => setCall("voice"), []);
  const onVideo = useCallback(() => setCall("video"), []);
  const onSettings = useCallback(() => setSettingsOpen(true), []);
  const onProxyToggle = useCallback(() => {
    if (proxyUnavailable) {
      setProxyUnavailable(false);
      toast.info("DIRECT CONNECTION · relay remains unconfigured.");
      return;
    }
    setProxyUnavailable(true);
    toast.error("PROXY UNAVAILABLE · no HTTPS/WSS relay is configured; traffic stays direct.");
  }, [proxyUnavailable]);

  if (stage === "intro") {
    return (
      <div className="shiwa-intro relative flex h-[100svh] min-h-[520px] w-full flex-col items-center justify-between overflow-hidden bg-black px-6 py-7 text-white">
        <style>{`
          @keyframes shiwa-drift { from { transform: translate3d(-2%, -1%, 0) scale(1); } to { transform: translate3d(2%, 2%, 0) scale(1.12); } }
          @keyframes shiwa-orbit { to { transform: rotate(360deg); } }
          @keyframes shiwa-pulse { 0%,100% { opacity:.25; transform:scale(.92); } 50% { opacity:.72; transform:scale(1.06); } }
          @keyframes shiwa-scan { 0% { transform:translateY(-30vh); opacity:0; } 20%,80% { opacity:.6; } 100% { transform:translateY(110vh); opacity:0; } }
          @keyframes shiwa-grid { from { transform:perspective(360px) rotateX(66deg) translateY(0); } to { transform:perspective(360px) rotateX(66deg) translateY(52px); } }
          .shiwa-nebula { animation:shiwa-drift 12s ease-in-out infinite alternate; }
          .shiwa-orbit { animation:shiwa-orbit 28s linear infinite; }
          .shiwa-orbit-reverse { animation:shiwa-orbit 38s linear infinite reverse; }
          .shiwa-pulse { animation:shiwa-pulse 4s ease-in-out infinite; }
          .shiwa-scan { animation:shiwa-scan 6s linear infinite; }
          .shiwa-grid { animation:shiwa-grid 3s linear infinite; }
          @media (prefers-reduced-motion: reduce) { .shiwa-nebula,.shiwa-orbit,.shiwa-orbit-reverse,.shiwa-pulse,.shiwa-scan,.shiwa-grid { animation-duration:30s; } }
        `}</style>
        <div aria-hidden="true" className="pointer-events-none absolute inset-0 overflow-hidden">
          <div className="shiwa-nebula absolute -inset-1/3 bg-[radial-gradient(ellipse_at_50%_45%,rgba(108,56,255,.24),transparent_33%),radial-gradient(ellipse_at_18%_28%,rgba(45,18,117,.27),transparent_32%),radial-gradient(ellipse_at_84%_73%,rgba(62,30,124,.2),transparent_34%)] blur-3xl" />
          <div className="shiwa-pulse absolute left-1/2 top-[38%] h-[min(74vw,420px)] w-[min(74vw,420px)] -translate-x-1/2 -translate-y-1/2 rounded-full border border-violet-500/20 shadow-[0_0_90px_rgba(108,56,255,.12)]" />
          <div className="shiwa-orbit absolute left-1/2 top-[38%] h-[min(96vw,540px)] w-[min(96vw,540px)] -translate-x-1/2 -translate-y-1/2 rounded-full border border-violet-400/10" />
          <div className="shiwa-orbit-reverse absolute left-1/2 top-[38%] h-[min(62vw,340px)] w-[min(62vw,340px)] -translate-x-1/2 -translate-y-1/2 rounded-full border border-violet-300/15 [transform:rotateX(68deg)]">
            <span className="absolute left-1/2 top-0 h-2 w-2 rounded-full bg-violet-300 shadow-[0_0_16px_#8b5cf6]" />
          </div>
          <div className="shiwa-grid absolute -bottom-[34%] -left-[45%] h-[75%] w-[190%] origin-top [background-image:linear-gradient(rgba(108,56,255,.23)_1px,transparent_1px),linear-gradient(90deg,rgba(108,56,255,.17)_1px,transparent_1px)] [background-size:36px_36px] opacity-50 [mask-image:linear-gradient(to_bottom,transparent,black_30%,transparent)]" />
          <div className="shiwa-scan absolute -top-[10%] left-0 h-px w-full bg-gradient-to-r from-transparent via-violet-300/80 to-transparent shadow-[0_0_18px_4px_rgba(108,56,255,.32)]" />
          <div className="absolute inset-0 bg-[radial-gradient(ellipse_at_center,transparent_20%,#000_88%)]" />
        </div>
        <header className="relative z-10 flex w-full max-w-xl items-center justify-between pt-1">
          <div className="flex items-center gap-3">
            <span className="grid h-9 w-9 place-items-center rounded-xl border border-violet-400/30 bg-violet-500/10 shadow-[0_0_25px_rgba(108,56,255,.18)]">
              <Sparkles size={17} className="text-violet-300" />
            </span>
            <span className="text-[11px] font-bold tracking-[.28em] text-violet-100">
              SHIWA <span className="text-violet-400">CIPHER</span>
            </span>
          </div>
          <button
            onClick={() => setStage("invite")}
            className="rounded-full border border-white/10 bg-white/[.04] px-4 py-2 text-[10px] font-bold tracking-[.2em] text-white/65 backdrop-blur-xl transition hover:border-violet-400/40 hover:text-white"
          >
            SKIP
          </button>
        </header>
        <main className="relative z-10 my-auto flex w-full max-w-md flex-col items-center pb-5 text-center">
          <div className="relative mb-8 grid h-32 w-32 place-items-center sm:h-40 sm:w-40">
            <div className="shiwa-orbit absolute inset-0 rounded-[34%] border border-violet-300/25 shadow-[0_0_44px_rgba(108,56,255,.16)]" />
            <div className="shiwa-orbit-reverse absolute inset-3 rounded-full border border-violet-400/20" />
            <div className="relative grid h-[72%] w-[72%] place-items-center rounded-[30%] border border-violet-300/30 bg-black/60 shadow-[0_0_54px_rgba(108,56,255,.32)] backdrop-blur-xl">
              <span className="text-5xl font-black tracking-[-.1em] text-white drop-shadow-[0_0_18px_rgba(167,139,250,.8)] sm:text-6xl">
                S
              </span>
              <span className="absolute bottom-3 text-[7px] font-bold tracking-[.32em] text-violet-300">
                ENCRYPTED
              </span>
            </div>
          </div>
          <p className="mb-3 text-[9px] font-bold uppercase tracking-[.42em] text-violet-300/90">
            Private by design · Two minds, one cipher
          </p>
          <h1 className="text-4xl font-black tracking-[.16em] text-white sm:text-5xl">SHIWA</h1>
          <p className="mt-4 max-w-xs text-sm leading-6 text-white/50">
            A quieter space. A direct line. Yours alone.
          </p>
        </main>
        <footer className="relative z-10 w-full max-w-xs pb-[max(env(safe-area-inset-bottom),8px)]">
          <button
            onClick={() => setStage("invite")}
            className="group flex w-full items-center justify-center gap-3 rounded-2xl border border-violet-300/30 bg-[#6C38FF] py-4 text-xs font-black tracking-[.28em] text-white shadow-[0_0_35px_rgba(108,56,255,.38)] transition duration-300 hover:scale-[1.02] hover:bg-[#794cff] active:scale-[.98]"
          >
            <span>ENTER SHIWA</span>
            <ArrowRight size={16} className="transition-transform group-hover:translate-x-1" />
          </button>
          <p className="mt-4 text-center text-[8px] font-semibold tracking-[.32em] text-white/25">
            END-TO-END PRIVATE EXPERIENCE
          </p>
        </footer>
      </div>
    );
  }

  if (stage === "invite") {
    const inviteUrl = `${window.location.origin}/?invite=${encodeURIComponent(myInviteCode)}`;
    return (
      <div className="relative flex h-[100svh] min-h-[580px] flex-col overflow-y-auto bg-black px-5 py-6 text-white sm:px-7">
        <video
          autoPlay
          loop
          muted
          playsInline
          preload="auto"
          src="/shiwa-pairing.mp4"
          className="absolute inset-0 w-full h-full object-cover"
        />
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 z-[1] bg-black/75 backdrop-blur-md"
        />
        <div
          aria-hidden="true"
          className="pointer-events-none fixed inset-0 z-[2] bg-[radial-gradient(ellipse_at_50%_42%,rgba(108,56,255,.11),transparent_38%)]"
        />
        <div className="relative z-10 mx-auto flex w-full max-w-md flex-1 flex-col justify-center gap-6 py-2">
          <header className="flex items-center justify-between">
            <div>
              <p className="text-[9px] font-bold tracking-[.32em] text-violet-300">
                SHIWA <span className="text-violet-500">CIPHER</span>
              </p>
              <p className="mt-1 text-[8px] font-medium tracking-[.18em] text-white/35">
                PRIVATE CONNECTION PROTOCOL
              </p>
            </div>
            <span className="inline-flex items-center gap-2 rounded-full border border-emerald-400/15 bg-emerald-300/[.04] px-3 py-1.5 text-[8px] font-bold tracking-[.18em] text-emerald-200/75">
              <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-emerald-300" />
              KEY READY
            </span>
          </header>
          <section className="text-center">
            <p className="text-[9px] font-bold tracking-[.38em] text-violet-300">
              01 / SECURE PAIRING
            </p>
            <h1 className="mt-3 text-2xl font-black tracking-[.12em] sm:text-3xl">
              YOUR PRIVATE LINE
            </h1>
            <p className="mt-2 text-[11px] tracking-wide text-white/40">
              Share a key. Keep the conversation between you.
            </p>
          </section>
          <section className="rounded-[28px] border border-violet-300/15 bg-white/[.035] p-5 shadow-[0_0_35px_rgba(108,56,255,.22)] backdrop-blur-2xl sm:p-6">
            <div className="mb-4 flex items-center justify-between">
              <p className="text-[9px] font-extrabold tracking-[.24em] text-white/65">
                YOUR ENCRYPTED INVITE CODE
              </p>
              <span className="rounded-full border border-white/10 px-2 py-1 text-[7px] font-bold tracking-[.17em] text-white/35">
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
            <p className="mt-3 text-center text-[8px] font-bold tracking-[.3em] text-violet-200/60">
              SCAN QR TO PAIR
            </p>
            <div className="mt-4 rounded-2xl border border-white/[.08] bg-black/55 px-4 py-3 text-center">
              <p className="mb-1 text-[7px] font-bold tracking-[.27em] text-white/35">
                YOUR KEY · SAVED ON THIS DEVICE
              </p>
              <p className="font-mono text-lg font-black tracking-[.18em] text-violet-200">
                {myInviteCode}
              </p>
            </div>
            <div className="mt-4 grid grid-cols-3 gap-2">
              <button
                onClick={() => void handleCopyCode()}
                className="flex min-h-11 items-center justify-center gap-2 rounded-xl border border-white/10 bg-white/[.045] px-2 text-[8px] font-extrabold tracking-[.14em] text-white/80 transition hover:border-violet-300/35 hover:bg-white/[.08]"
              >
                {copied ? (
                  <Check size={14} className="text-emerald-300" />
                ) : (
                  <Copy size={14} className="text-violet-300" />
                )}
                {copied ? "COPIED" : "COPY CODE"}
              </button>
              <button
                onClick={() => void handleShare()}
                className="flex min-h-11 items-center justify-center gap-2 rounded-xl border border-violet-300/20 bg-violet-500/10 px-2 text-[8px] font-extrabold tracking-[.14em] text-violet-100 transition hover:border-violet-300/45 hover:bg-violet-500/20"
              >
                <Share2 size={14} />
                SHARE LINK
              </button>
              <button
                onClick={() => void handleResetInviteCode()}
                title="RESET CODE"
                aria-label="RESET CODE"
                className="flex min-h-11 items-center justify-center gap-1.5 rounded-xl border border-white/10 bg-white/[.045] px-1.5 text-[8px] font-extrabold tracking-[.08em] text-white/65 transition hover:border-violet-300/35 hover:text-white"
              >
                <RotateCcw
                  size={15}
                  className={resettingInvite ? "animate-[spin_650ms_ease-in-out]" : ""}
                />
                RESET CODE
              </button>
            </div>
            <p className="mt-3 text-center text-[8px] leading-4 text-white/30">
              Your key stays yours until you reset it. Keep it private.
            </p>
          </section>
          <section className="rounded-[22px] border border-white/[.09] bg-white/[.025] p-4 backdrop-blur-2xl sm:p-5">
            <label
              htmlFor="friend-invite"
              className="mb-3 block text-[9px] font-extrabold tracking-[.22em] text-white/65"
            >
              ENTER PARTNER KEY
            </label>
            <div className="flex gap-2">
              <input
                id="friend-invite"
                autoComplete="off"
                type="text"
                placeholder="SHIWA-XXXXXXXX"
                value={friendCode}
                onChange={(event) => setFriendCode(event.target.value.toUpperCase())}
                onKeyDown={(event) => {
                  if (event.key === "Enter") void handleConnect();
                }}
                className="min-w-0 flex-1 rounded-xl border border-white/10 bg-black/70 px-3 py-3 font-mono text-xs font-bold tracking-[.12em] text-white outline-none placeholder:text-white/20 focus:border-violet-400/50"
              />
              <button
                disabled={connecting}
                onClick={() => void handleConnect()}
                className="min-w-[98px] rounded-xl bg-[#6C38FF] px-4 text-[9px] font-black tracking-[.2em] text-white shadow-[0_0_24px_rgba(108,56,255,.32)] transition hover:bg-[#805cff] active:scale-95 disabled:opacity-60"
              >
                {connecting ? "CONNECTING" : "CONNECT"}
              </button>
            </div>
            <p className="mt-3 text-[8px] leading-relaxed text-white/35">
              With an authenticated backend session, keys create a shared realtime room. Offline
              fallback opens a local chat on this device.
            </p>
          </section>
        </div>
        {partnerConnected && (
          <div className="fixed inset-0 z-30 grid place-items-center bg-black/70 p-5 backdrop-blur-md">
            <section className="w-full max-w-sm rounded-3xl border border-violet-300/25 bg-[#090711]/95 p-6 text-center shadow-[0_0_45px_rgba(108,56,255,.3)]">
              <span className="mx-auto grid h-12 w-12 place-items-center rounded-2xl border border-violet-300/20 bg-violet-500/15 text-violet-200 shadow-[0_0_25px_rgba(108,56,255,.25)]">
                <Sparkles size={20} />
              </span>
              <h2 className="mt-4 text-sm font-black tracking-[.2em] text-white">
                PARTNER CONNECTED
              </h2>
              <p className="mt-2 text-xs text-white/50">
                {partnerConnected.backendRoom
                  ? "Your private room is ready. Enter the chat to continue."
                  : "Invite activity detected. Cross-device messaging needs an authenticated backend session."}
              </p>
              <button
                onClick={() => void handleEnterPartnerChat()}
                className="mt-5 w-full rounded-xl bg-[#6C38FF] py-3 text-[9px] font-black tracking-[.22em] text-white shadow-[0_0_25px_rgba(108,56,255,.32)] transition hover:bg-[#805cff]"
              >
                ENTER CHAT
              </button>
            </section>
          </div>
        )}
        <p className="relative z-10 pb-[max(env(safe-area-inset-bottom),4px)] pt-4 text-center text-[7px] font-semibold tracking-[.3em] text-white/20">
          SHIWA · PRIVATE BY DESIGN
        </p>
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
          proxyUnavailable={proxyUnavailable}
          onBack={onBack}
          onCall={onCall}
          onVideo={onVideo}
          onSettings={onSettings}
          onProxyToggle={onProxyToggle}
        />
        {partnerTyping && (
          <div
            role="status"
            aria-live="polite"
            className="flex h-7 shrink-0 items-center gap-2 px-4 text-[10px] font-semibold tracking-[.08em] text-violet-300"
          >
            <span className="flex gap-0.5" aria-hidden="true">
              <span className="h-1 w-1 animate-bounce rounded-full bg-violet-300 [animation-delay:-.2s]" />
              <span className="h-1 w-1 animate-bounce rounded-full bg-violet-300 [animation-delay:-.1s]" />
              <span className="h-1 w-1 animate-bounce rounded-full bg-violet-300" />
            </span>
            SHIWA is typing...
          </div>
        )}
        <MessageList contact={contact} messages={messages} onReply={onReply} />
        {isVoiceTyping && (
          <div className="mx-4 mb-2 flex items-center justify-between rounded-2xl border border-[#6C38FF] bg-[#6C38FF]/15 p-3 backdrop-blur-md">
            <div className="flex min-w-0 items-center gap-2">
              <span className="h-2.5 w-2.5 shrink-0 animate-ping rounded-full bg-[#6C38FF]" />
              <span className="truncate text-xs font-medium text-violet-200">
                {voiceText || "Listening… speak naturally in Persian"}
              </span>
            </div>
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
          onTyping={handleTypingDraft}
          dictationText={voiceText}
          dictationTick={dictationTick}
          voiceTyping={isVoiceTyping}
          onToggleVoiceTyping={toggleVoiceTyping}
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
