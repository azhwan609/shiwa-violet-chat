import { useCallback, useEffect, useReducer, useRef, useState } from "react";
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
import { createPhotoThumbnail, requestShiwaRelay, retryBackoffMs } from "@/lib/shiwa.functions";
import { RealtimeReadinessGate } from "@/lib/realtime-readiness";
import { CallOverlay, type CallKind } from "./CallOverlay";
import { ChatHeader } from "./ChatHeader";
import { Composer } from "./Composer";
import { MessageList } from "./MessageList";
import { SettingsDialog } from "./SettingsDialog";
import { IntroVideo, INTRO_SEEN_KEY } from "./IntroVideo";
import { InviteScreen } from "./InviteScreen";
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
  thumbnail?: string;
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
  const [relayMode, setRelayMode] = useState(false);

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

  useEffect(() => {
    try {
      if (localStorage.getItem(INTRO_SEEN_KEY) === "1") setStage("invite");
    } catch {
      /* Keep the intro when storage is unavailable. */
    }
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
          (incoming.kind === "image" &&
            typeof incoming.mediaPath !== "string" &&
            !(
              typeof incoming.thumbnail === "string" && incoming.thumbnail.startsWith("data:image/")
            ))
        )
          return;
        const mediaUrl = incoming.kind === "image" ? incoming.thumbnail : undefined;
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
        if (incoming.kind === "image" && incoming.mediaPath) {
          void supabase.storage
            .from("chat-media")
            .createSignedUrl(incoming.mediaPath, 86_400)
            .then(({ data, error }) => {
              if (error || !data?.signedUrl) {
                if (!incoming.thumbnail) {
                  toast.error(
                    "A partner photo arrived but could not be opened. Check media access.",
                  );
                }
                return;
              }
              dispatch({ type: "patch", id: incoming.id!, patch: { mediaUrl: data.signedUrl } });
            });
        }
        void acknowledgeSeen(incoming.id);
      })
      .on("broadcast", { event: "media_ready" }, async ({ payload }) => {
        const ready = payload as { id?: string; senderId?: string; mediaPath?: string };
        if (
          ready.senderId === ownDeviceId ||
          typeof ready.id !== "string" ||
          typeof ready.mediaPath !== "string"
        )
          return;
        const { data, error } = await supabase.storage
          .from("chat-media")
          .createSignedUrl(ready.mediaPath, 86_400);
        if (!error && data?.signedUrl) {
          dispatch({ type: "patch", id: ready.id, patch: { mediaUrl: data.signedUrl } });
        }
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

  // Restricted networks can sever Realtime WebSockets; REST polling keeps the room usable.
  useEffect(() => {
    if (!relayMode || !room || !userId || room.id.startsWith("local-pair-")) return;
    let active = true;
    let busy = false;
    let timer: number | undefined;
    const poll = async () => {
      if (!active) return;
      if (busy) {
        timer = window.setTimeout(() => void poll(), 1_000);
        return;
      }
      busy = true;
      try {
        const { data: auth } = await supabase.auth.getSession();
        if (!auth.session?.access_token) throw new Error("Sign in to use HTTP relay sync.");
        const result = await requestShiwaRelay<{ messages: StoredMessage[] }>(
          auth.session.access_token,
          { action: "poll", roomId: room.id },
          AbortSignal.timeout(16_000),
        );
        if (!active) return;
        if (result.messages) {
          const known = new Set(messagesRef.current.map((message) => message.id));
          const fresh = await Promise.all(
            result.messages
              .filter((row) => !known.has(row.client_id || row.id))
              .map((row) => messageFromRow(row, userId)),
          );
          for (const message of fresh.sort((a, b) => a.createdAt - b.createdAt)) {
            dispatch({ type: "enqueue", message });
            if (message.from === "them") void acknowledgeSeen(message.id);
          }
        }
      } catch (error) {
        console.warn("HTTP relay sync failed", error);
      } finally {
        busy = false;
        if (active) {
          const delay = document.visibilityState === "visible" ? 1_500 : 15_000;
          timer = window.setTimeout(() => void poll(), delay);
        }
      }
    };
    void poll();
    return () => {
      active = false;
      if (timer !== undefined) window.clearTimeout(timer);
    };
  }, [acknowledgeSeen, relayMode, room, userId]);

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
        // The client ID remains stable across retries and is also used as the DB idempotency key.
        for (let attempt = 0; attempt < 4; attempt += 1) {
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
          if (attempt < 3) {
            await new Promise((resolve) => setTimeout(resolve, retryBackoffMs(attempt)));
          }
        }
      })();

      // Local invite rooms rely on Broadcast only; signed-in rooms also persist to Supabase.
      if (!userId || room.id.startsWith("local-pair-")) return;
      const persistMessage = async () => {
        if (relayMode) {
          const { data: auth } = await supabase.auth.getSession();
          if (!auth.session?.access_token) throw new Error("Your session has expired.");
          await requestShiwaRelay(auth.session.access_token, {
            action: "send-text",
            roomId: room.id,
            clientId,
            text,
            ...(expiresAt === undefined ? {} : { expiresAt }),
          });
          return;
        }
        const { error } = await supabase.from("messages").insert({
          room_id: room.id,
          sender_id: userId,
          client_id: clientId,
          kind: "text",
          body: text,
          expires_at: expiresAt ? new Date(expiresAt).toISOString() : null,
        });
        if (error) throw error;
      };
      void persistMessage().then(
        () => {
          persisted = true;
          dispatch({ type: "delivered", id: clientId });
          clearTimeout(timeout);
        },
        (error: unknown) => {
          console.warn("Message persistence failed", error);
          if (!broadcastAccepted) {
            dispatch({ type: "failed", id: clientId });
            clearTimeout(timeout);
            toast.error("Message could not be saved or delivered.");
          } else {
            toast.error("Sent live, but could not be saved to message history.");
          }
        },
      );
    },
    [enqueue, relayMode, room, sendRoomBroadcast, userId],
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
      const replyToValue = replyRef.current ?? undefined;
      dispatch({
        type: "enqueue",
        message: {
          id: clientId,
          from: "me",
          kind: "image",
          mediaUrl: dataUrl,
          text: caption || undefined,
          createdAt,
          status: "queued",
          replyTo: replyToValue,
          expiresAt,
        },
      });
      setReplyTo(null);
      try {
        const match = dataUrl.match(/^data:(image\/[a-zA-Z0-9.+-]+);base64,([\s\S]+)$/);
        if (!match?.[1] || !match[2]) throw new Error("Invalid photo data.");
        const mimeType = match[1];
        const bytes = Uint8Array.from(atob(match[2]), (character) => character.charCodeAt(0));
        const blob = new Blob([bytes], { type: mimeType });
        const extension = mimeType.split("/")[1]?.replace("jpeg", "jpg") || "jpg";
        const mediaPath = `${room.id}/${clientId}.${extension}`;
        const thumbnail = await createPhotoThumbnail(dataUrl);
        const uploadPromise = supabase.storage
          .from("chat-media")
          .upload(mediaPath, blob, { contentType: mimeType, upsert: false });
        const senderId = deviceIdRef.current ?? "shiwa-device";
        const previewPayload: RoomMessagePayload = {
          id: clientId,
          senderId,
          kind: "image",
          thumbnail,
          fileName: `photo.${extension}`,
          createdAt,
          ...(caption ? { text: caption } : {}),
          ...(expiresAt === undefined ? {} : { expiresAt }),
        };
        const previewStatus = await sendRoomBroadcast("message", previewPayload);
        const { error: uploadError } = await uploadPromise;
        if (uploadError) throw uploadError;
        const { data: signed, error: signError } = await supabase.storage
          .from("chat-media")
          .createSignedUrl(mediaPath, 86_400);
        if (signError || !signed?.signedUrl)
          throw signError ?? new Error("Could not create photo access URL.");
        dispatch({ type: "patch", id: clientId, patch: { mediaUrl: signed.signedUrl } });
        const [readyStatus, saved] = await Promise.all([
          sendRoomBroadcast("media_ready", { id: clientId, senderId, mediaPath }),
          supabase.from("messages").insert({
            room_id: room.id,
            sender_id: userId,
            client_id: clientId,
            kind: "image",
            body: caption || null,
            media_path: mediaPath,
            file_name: `photo.${extension}`,
            expires_at: expiresAt ? new Date(expiresAt).toISOString() : null,
          }),
        ]);
        if (saved.error && readyStatus !== "ok" && previewStatus !== "ok") throw saved.error;
        if (saved.error) console.warn("Photo sent live but not saved to history", saved.error);
        dispatch({ type: "delivered", id: clientId });
      } catch (error) {
        console.error("Photo delivery failed", error);
        dispatch({ type: "failed", id: clientId });
        toast.error("Photo could not be shared. Check connection and media access.");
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
    if (relayMode) {
      setRelayMode(false);
      toast.info("Direct connection enabled.");
      return;
    }
    if (!userId || !room || room.id.startsWith("local-pair-")) {
      toast.error("App HTTP relay requires a signed-in, paired room.");
      return;
    }
    setRelayMode(true);
    toast.success("App HTTP relay enabled · messages sync through this app's server.");
  }, [relayMode, room, userId]);

  if (stage === "intro") {
    return <IntroVideo onSkip={() => setStage("invite")} />;
  }

  if (stage === "invite") {
    const inviteUrl = `${window.location.origin}/?invite=${encodeURIComponent(myInviteCode)}`;
    return (
      <InviteScreen
        inviteUrl={inviteUrl}
        myInviteCode={myInviteCode}
        friendCode={friendCode}
        copied={copied}
        connecting={connecting}
        resettingInvite={resettingInvite}
        partnerConnected={partnerConnected}
        onFriendCodeChange={setFriendCode}
        onCopy={() => void handleCopyCode()}
        onShare={() => void handleShare()}
        onReset={() => void handleResetInviteCode()}
        onConnect={() => void handleConnect()}
        onEnterPartnerChat={() => void handleEnterPartnerChat()}
      />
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
          relayMode={relayMode}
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
