import { useCallback, useEffect, useReducer, useRef, useState } from "react";
import { Bot, Check, ChevronLeft, Info, Menu, MessageCircle, MoreVertical, Phone, Settings, ShieldCheck, Trash2, UserRound, Video, VolumeX, X } from "lucide-react";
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
import {
  createPhotoThumbnail,
  DeviceRelayError,
  requestDeviceRelay,
  requestDeviceAi,
  requestShiwaAi,
  requestShiwaRelay,
  RELAY_MAX_FILE_BYTES,
  retryBackoffMs,
  urlToDataUrl,
  type DeviceRelayRow,
} from "@/lib/shiwa.functions";
import { mergeTranscript } from "@/lib/dictation";
import { aiModeFromStoredMessage, aiTapRequestId, isAiMessageId, latestAiMode, shouldAskAi } from "@/lib/ai-friend";
import { RealtimeReadinessGate } from "@/lib/realtime-readiness";
import {
  CallOverlay,
  type CallKind,
  type CallPhase,
  type WebRtcSignalEvent,
  type WebRtcSignalPayload,
} from "./CallOverlay";
import { Composer } from "./Composer";
import { MessageList } from "./MessageList";
import { SettingsDialog } from "./SettingsDialog";
import { IntroVideo } from "./IntroVideo";
import { InviteScreen } from "./InviteScreen";
import { SHIWA } from "./contact";
import { useChatSettings } from "./useChatSettings";
import { IranLiveClock } from "./icons";

function showControlCheck() {
  toast.custom(
    () => (
      <span role="status" aria-label="Done" className="grid h-7 w-7 place-items-center rounded-full border border-emerald-300/80 bg-emerald-500/35 text-[#00F59B] shadow-[0_0_14px_rgba(16,185,129,.55)]">
        <Check size={18} strokeWidth={3.5} />
      </span>
    ),
    { duration: 700, position: "top-right", toasterId: "control-checks", unstyled: true },
  );
}

const STORE_KEY = "shiwa.messages.v1";
const INTRO_SEEN_KEY = "shiwa-welcome-intro-seen";
/** Messages older than this (set by Reset invite) are never shown again on this device. */
const CLEARED_AT_KEY = "shiwa.history_cleared_at.v1";

function readClearedAt(): number {
  try {
    return Number(localStorage.getItem(CLEARED_AT_KEY) ?? 0) || 0;
  } catch {
    return 0;
  }
}
const INVITE_STORAGE_KEY = "shiwa.device_invite.v1";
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

/** `relay` rooms pair two devices through the app's own HTTPS relay (no account needed). */
type Room = { id: string; user_a: string; user_b: string; relay?: boolean };
type PartnerConnection = { roomId: string; backendRoom: boolean; relay?: boolean };
type CallSession = {
  id: string;
  kind: CallKind;
  phase: CallPhase;
  initiator?: boolean;
  startedAt?: number;
  callerName?: string;
};
type CallSignal = {
  callId?: string;
  callerId?: string;
  callerName?: string;
  kind?: CallKind;
  senderId?: string;
  description?: RTCSessionDescriptionInit;
  candidate?: RTCIceCandidateInit;
};
const SUPABASE_MEDIA_ORIGIN = (() => {
  try {
    return new URL(import.meta.env["VITE_SUPABASE_URL"] as string).origin;
  } catch {
    return "";
  }
})();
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
  maxAlternatives?: number;
  onstart: (() => void) | null;
  onresult:
    | ((event: {
        results: ArrayLike<{ isFinal: boolean; 0?: { transcript: string } }>;
        resultIndex: number;
      }) => void)
    | null;
  onerror: ((event: { error: string; message?: string }) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
  abort?: () => void;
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
  const aiMode = aiModeFromStoredMessage(row.client_id, row.body);
  const fromAi = aiMode !== null || isAiMessageId(row.client_id);
  return {
    id: row.client_id || row.id,
    from: fromAi ? "ai" : row.sender_id === currentUserId ? "me" : "them",
    kind,
    text: aiMode !== null ? undefined : row.body ?? undefined,
    aiMode: aiMode ?? undefined,
    mediaUrl,
    fileName: row.file_name ?? undefined,
    durationMs: row.duration_ms ?? undefined,
    createdAt: Date.parse(row.created_at),
    status: "sent",
    expiresAt: row.expires_at ? Date.parse(row.expires_at) : undefined,
  };
}

function messageFromRelayRow(row: DeviceRelayRow, myDeviceId: string | null): ChatMessage {
  const mine = row.sender_device === myDeviceId;
  const aiMode = aiModeFromStoredMessage(row.client_id, row.body);
  const fromAi = aiMode !== null || isAiMessageId(row.client_id);
  return {
    id: row.client_id,
    from: fromAi ? "ai" : mine ? "me" : "them",
    kind:
      row.kind === "image" || row.kind === "file" || row.kind === "audio" ? row.kind : "text",
    text: aiMode !== null ? undefined : row.body ?? undefined,
    aiMode: aiMode ?? undefined,
    mediaUrl: row.media_url ?? undefined,
    fileName: row.file_name ?? undefined,
    durationMs: row.duration_ms ?? undefined,
    createdAt: Date.parse(row.created_at),
    status: mine && row.seen_at ? "seen" : "sent",
    expiresAt: row.expires_at ? Date.parse(row.expires_at) : undefined,
  };
}

function readLocalMessages(): ChatMessage[] {
  try {
    const raw = localStorage.getItem(STORE_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    const clearedAt = readClearedAt();
    return Array.isArray(parsed)
      ? (parsed as ChatMessage[]).filter(
          (message) =>
            message.createdAt > clearedAt && message.from !== "ai" && message.aiMode === undefined,
        )
      : [];
  } catch {
    return [];
  }
}

async function broadcastPairingEvent(
  inviteCode: string,
  roomId: string,
  backendRoom: boolean,
  relay = false,
) {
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
      payload: { roomId, backendRoom, relay, timestamp: Date.now() },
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
  const [partnerConnected, setPartnerConnected] = useState<PartnerConnection | null>(null);
  const [isVoiceTyping, setIsVoiceTyping] = useState(false);
  const [voiceText, setVoiceText] = useState("");
  const [dictationTick, setDictationTick] = useState(0);
  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);
  const recognitionStartingRef = useRef(false);
  const voiceErrorShownRef = useRef(false);
  const voiceEnabledRef = useRef(false);
  const restartTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  /** Finalized dictation text since voice typing was switched on (survives auto-restarts). */
  const committedSpeechRef = useRef("");
  const [messages, dispatch] = useReducer(chatReducer, []);
  const [hydrated, setHydrated] = useState(false);
  const [replyTo, setReplyTo] = useState<ReplyRef | null>(null);
  const [timer, setTimer] = useState(0);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const [call, setCall] = useState<CallSession | null>(null);
  const callRef = useRef<CallSession | null>(null);
  callRef.current = call;
  const callSignalHandlersRef = useRef(
    new Set<(event: WebRtcSignalEvent, payload: WebRtcSignalPayload) => void>(),
  );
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
  const [aiActive, setAiActive] = useState(false);
  const [aiTyping, setAiTyping] = useState(false);
  const [aiToggleBusy, setAiToggleBusy] = useState(false);
  const aiTypingTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const aiPendingRef = useRef(0);
  const aiControllersRef = useRef(new Map<string, AbortController>());
  const askAiFriendRef = useRef<
    ((text: string, requestId: string, force?: boolean, replyContext?: string) => void) | null
  >(null);
  const [relayMode, setRelayMode] = useState(false);
  /** True when the room's Realtime WebSocket is blocked or failed; triggers automatic relay. */
  const [realtimeDown, setRealtimeDown] = useState(false);
  const roomRef = useRef(room);
  roomRef.current = room;
  const introFinishedRef = useRef(false);
  const lastRoomIdRef = useRef<string | null>(room?.id ?? null);
  const deviceRelayIdRef = useRef<string | null>(null);
  const deviceRegistrationRef = useRef<Promise<boolean> | null>(null);
  const dismissedRelayRoomRef = useRef<string | null>(null);
  const relaySeenQueueRef = useRef(new Set<string>());
  const relaySeenSentRef = useRef(new Set<string>());
  const relaySeenTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => {
    try {
      if (localStorage.getItem(INTRO_SEEN_KEY) === "1") {
        introFinishedRef.current = true;
        setStage(roomRef.current ? "chat" : "invite");
      }
    } catch {
      // Storage may be unavailable; the intro remains dismissible in this session.
    }
  }, []);
  const relayCapable = Boolean(
    room && (room.relay || (userId && !room.id.startsWith("local-pair-"))),
  );
  const relayActive = relayCapable && (relayMode || realtimeDown);
  const relayActiveRef = useRef(relayActive);
  relayActiveRef.current = relayActive;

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

  const flushRelaySeen = useCallback(() => {
    relaySeenTimerRef.current = null;
    const currentRoom = roomRef.current;
    const ids = [...relaySeenQueueRef.current];
    relaySeenQueueRef.current.clear();
    if (!currentRoom?.relay || !ids.length) return;
    ids.forEach((id) => relaySeenSentRef.current.add(id));
    void requestDeviceRelay({ action: "seen", roomId: currentRoom.id, ids }).catch((error) => {
      ids.forEach((id) => relaySeenSentRef.current.delete(id));
      console.warn("Relay seen receipt failed", error);
    });
  }, []);

  const acknowledgeSeen = useCallback(
    async (messageId: string) => {
      // Relay rooms also store the receipt server-side so a blocked WebSocket still shows ✓✓.
      if (roomRef.current?.relay && !relaySeenSentRef.current.has(messageId)) {
        relaySeenQueueRef.current.add(messageId);
        relaySeenTimerRef.current ??= setTimeout(flushRelaySeen, 350);
      }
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
    [flushRelaySeen, sendRoomBroadcast],
  );

  const activateRoom = useCallback(async (nextRoom: Room, currentUserId: string) => {
    setRoom(nextRoom);
    roomRef.current = nextRoom;
    if (introFinishedRef.current) setStage("chat");
    const { data, error } = await supabase
      .from("messages")
      .select("*")
      .eq("room_id", nextRoom.id)
      .order("created_at", { ascending: false })
      .limit(500);
    if (error) {
      toast.error("Could not load message history.");
      return;
    }
    const local = readLocalMessages();
    const clearedAt = readClearedAt();
    const remote = await Promise.all(
      (data as StoredMessage[]).reverse()
        .filter((row) => Date.parse(row.created_at) > clearedAt)
        .map((row) => messageFromRow(row, currentUserId)),
    );
    if (roomRef.current?.id !== nextRoom.id) return;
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
          .select("id,user_a,user_b,created_at")
          .or(`user_a.eq.${currentUserId},user_b.eq.${currentUserId}`)
          .order("created_at", { ascending: false })
          .limit(1)
          .maybeSingle();
        if (roomError) return;
        if (active && existingRoom && Date.parse(existingRoom.created_at) > readClearedAt()) {
          await activateRoom(existingRoom, currentUserId);
        }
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

  // Register this device's invite key with the HTTPS relay so friends can pair without an account.
  useEffect(() => {
    if (!myInviteCode || myInviteCode === FALLBACK_INVITE_CODE) return;
    let active = true;
    const registration = requestDeviceRelay<{ deviceId: string }>({
      action: "register",
      code: myInviteCode,
    }).then(
      (result) => {
        deviceRelayIdRef.current = result.deviceId;
        return true;
      },
      (error: unknown) => {
        if (active && error instanceof DeviceRelayError && error.status === 409) {
          const freshCode = createDeviceInviteCode();
          persistDeviceInviteCode(freshCode);
          setMyInviteCode(freshCode);
        } else {
          console.warn("Secure relay registration failed", error);
        }
        return false;
      },
    );
    deviceRegistrationRef.current = registration;
    return () => {
      active = false;
    };
  }, [myInviteCode]);

  // Invite owners also poll the relay, so a friend's CONNECT reaches them even if WebSockets are blocked.
  useEffect(() => {
    if (stage !== "invite" || partnerConnected) return;
    let active = true;
    let timer: number | undefined;
    const check = async () => {
      try {
        if (!(await deviceRegistrationRef.current)) return;
        const result = await requestDeviceRelay<{ room: { id: string } | null }>({
          action: "rooms",
        });
        const found = result.room;
        if (
          active &&
          found &&
          found.id !== roomRef.current?.id &&
          found.id !== dismissedRelayRoomRef.current
        ) {
          setPartnerConnected({ roomId: found.id, backendRoom: false, relay: true });
        }
      } catch (error) {
        console.info("Relay pairing check unavailable", error);
      } finally {
        if (active) timer = window.setTimeout(() => void check(), 2_500);
      }
    };
    timer = window.setTimeout(() => void check(), 600);
    return () => {
      active = false;
      if (timer !== undefined) window.clearTimeout(timer);
    };
  }, [stage, partnerConnected, myInviteCode]);

  // Invite owners listen by code, even if this browser has no signed-in Supabase identity.
  useEffect(() => {
    if (!myInviteCode) return;
    let channel: ReturnType<typeof supabase.channel> | undefined;
    try {
      channel = supabase
        .channel(`shiwa-pairing-${normalizeInviteCode(myInviteCode)}`)
        .on("broadcast", { event: "partner-connected" }, ({ payload }) => {
          const event = payload as { roomId?: string; backendRoom?: boolean; relay?: boolean };
          if (!event.roomId) return;
          if (event.relay) {
            setPartnerConnected({ roomId: event.roomId, backendRoom: false, relay: true });
            return;
          }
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
    // A WebSocket that cannot join within a few seconds is treated as blocked.
    const healthTimer = setTimeout(() => setRealtimeDown(true), 4_500);
    roomChannelRef.current = channel;
    roomChannelReadinessRef.current = { channel, gate };
    const syncRecentMessages = async () => {
      if (!userId || room.relay || room.id.startsWith("local-pair-")) return;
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
        if (
          incoming.kind === "text" &&
          typeof incoming.text === "string" &&
          aiActive &&
          shouldAskAi(incoming.text)
        ) {
          askAiFriendRef.current?.(incoming.text, incoming.id, false);
        }
      })
      .on("broadcast", { event: "call:invite" }, ({ payload }) => {
        const invite = payload as CallSignal;
        if (
          invite.senderId === ownDeviceId ||
          typeof invite.callId !== "string" ||
          typeof invite.callerId !== "string" ||
          (invite.kind !== "voice" && invite.kind !== "video")
        )
          return;
        setCall((current) =>
          current
            ? current
            : {
                id: invite.callId!,
                kind: invite.kind!,
                phase: "incoming",
                initiator: false,
                ...(invite.callerName ? { callerName: invite.callerName } : {}),
              },
        );
      })
      .on("broadcast", { event: "call:accepted" }, ({ payload }) => {
        const signal = payload as CallSignal;
        if (signal.senderId === ownDeviceId || typeof signal.callId !== "string") return;
        setCall((current) => {
          if (!current || current.id !== signal.callId) return current;
          return { ...current, phase: "active", startedAt: Date.now() };
        });
      })
      .on("broadcast", { event: "call:ended" }, ({ payload }) => {
        const signal = payload as CallSignal;
        if (signal.senderId === ownDeviceId) return;
        setCall((current) => (!signal.callId || current?.id === signal.callId ? null : current));
      })
      .on("broadcast", { event: "call:offer" }, ({ payload }) => {
        const signal = payload as CallSignal;
        const current = callRef.current;
        if (
          signal.senderId === ownDeviceId ||
          !current ||
          signal.callId !== current.id ||
          !signal.description
        )
          return;
        callSignalHandlersRef.current.forEach((handler) => handler("call:offer", signal));
      })
      .on("broadcast", { event: "call:answer" }, ({ payload }) => {
        const signal = payload as CallSignal;
        const current = callRef.current;
        if (
          signal.senderId === ownDeviceId ||
          !current ||
          signal.callId !== current.id ||
          !signal.description
        )
          return;
        callSignalHandlersRef.current.forEach((handler) => handler("call:answer", signal));
      })
      .on("broadcast", { event: "call:ice" }, ({ payload }) => {
        const signal = payload as CallSignal;
        const current = callRef.current;
        if (
          signal.senderId === ownDeviceId ||
          !current ||
          signal.callId !== current.id ||
          !signal.candidate
        )
          return;
        callSignalHandlersRef.current.forEach((handler) => handler("call:ice", signal));
      })
      .on("broadcast", { event: "media_ready" }, async ({ payload }) => {
        const ready = payload as {
          id?: string;
          senderId?: string;
          mediaPath?: string;
          mediaUrl?: string;
        };
        if (ready.senderId === ownDeviceId || typeof ready.id !== "string") return;
        if (
          typeof ready.mediaUrl === "string" &&
          SUPABASE_MEDIA_ORIGIN &&
          ready.mediaUrl.startsWith(`${SUPABASE_MEDIA_ORIGIN}/`)
        ) {
          dispatch({ type: "patch", id: ready.id, patch: { mediaUrl: ready.mediaUrl } });
          return;
        }
        if (typeof ready.mediaPath !== "string") return;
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
      .on("broadcast", { event: "ai-typing" }, ({ payload }) => {
        const typing = payload as { senderId?: string; typing?: boolean };
        if (typing.senderId === ownDeviceId) return;
        if (aiTypingTimeoutRef.current) clearTimeout(aiTypingTimeoutRef.current);
        setAiTyping(Boolean(typing.typing));
        if (typing.typing) {
          aiTypingTimeoutRef.current = setTimeout(() => setAiTyping(false), 35_000);
        }
      })
      .subscribe((status) => {
        gate.update(status);
        if (status === "SUBSCRIBED") {
          clearTimeout(healthTimer);
          setRealtimeDown(false);
        } else if (status === "CHANNEL_ERROR" || status === "TIMED_OUT") {
          setRealtimeDown(true);
        }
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
      clearTimeout(healthTimer);
      setRealtimeDown(false);
      gate.close();
      if (roomChannelReadinessRef.current?.channel === channel) {
        roomChannelReadinessRef.current = null;
      }
      if (roomChannelRef.current === channel) roomChannelRef.current = null;
      void supabase.removeChannel(channel);
    };
  }, [acknowledgeSeen, aiActive, room, userId]);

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
    if (!room || !userId || room.relay) return;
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
    if (!relayActive || !room || room.relay || !userId || room.id.startsWith("local-pair-")) return;
    let active = true;
    let busy = false;
    let cursor: number | undefined;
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
          { action: "poll", roomId: room.id, ...(cursor ? { after: cursor } : {}) },
          AbortSignal.timeout(16_000),
        );
        if (!active) return;
        const last = result.messages?.at(-1);
        if (last) cursor = Math.max(cursor ?? 0, Date.parse(last.created_at));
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
          const delay = document.visibilityState === "visible" ? 300 : 15_000;
          timer = window.setTimeout(() => void poll(), delay);
        }
      }
    };
    void poll();
    return () => {
      active = false;
      if (timer !== undefined) window.clearTimeout(timer);
    };
  }, [acknowledgeSeen, relayActive, room, userId]);

  // Device relay rooms: history + catch-up always; fast long-polling while the relay is active.
  useEffect(() => {
    if (!room?.relay) return;
    let active = true;
    let timer: number | undefined;
    let controller: AbortController | undefined;
    let after: string | undefined;
    let seenAfter: string | undefined;
    let first = true;
    const poll = async () => {
      if (!active) return;
      let failed = false;
      try {
        controller = new AbortController();
        const timeout = window.setTimeout(() => controller?.abort(), 15_000);
        const wait = !first && relayActive && document.visibilityState === "visible";
        const result = await requestDeviceRelay<{
          deviceId: string;
          messages: DeviceRelayRow[];
          seen: { client_id: string; seen_at: string }[];
        }>(
          {
            action: "poll",
            roomId: room.id,
            wait,
            ...(after ? { after } : {}),
            ...(seenAfter ? { seenAfter } : {}),
          },
          controller.signal,
        ).finally(() => window.clearTimeout(timeout));
        if (!active) return;
        deviceRelayIdRef.current = result.deviceId;
        const clearedAt = readClearedAt();
        const mapped = result.messages
          .map((row) => messageFromRelayRow(row, result.deviceId))
          .filter((message) => message.createdAt > clearedAt);
        const lastRow = result.messages.at(-1);
        if (lastRow && (!after || lastRow.created_at > after)) after = lastRow.created_at;
        if (first) {
          dispatch({ type: "hydrate", messages: mapped });
          first = false;
        } else {
          const known = new Map(messagesRef.current.map((message) => [message.id, message]));
          for (const message of mapped) {
            const existing = known.get(message.id);
            if (!existing) dispatch({ type: "enqueue", message });
            else if (message.mediaUrl && existing.mediaUrl !== message.mediaUrl && message.from === "them")
              dispatch({ type: "patch", id: message.id, patch: { mediaUrl: message.mediaUrl } });
            if (message.from === "me" && existing && existing.status !== "seen")
              dispatch({ type: "delivered", id: message.id });
          }
        }
        for (const message of mapped) {
          if (message.from === "them") void acknowledgeSeen(message.id);
        }
        for (const receipt of result.seen) {
          dispatch({ type: "seen", id: receipt.client_id });
          if (!seenAfter || receipt.seen_at > seenAfter) seenAfter = receipt.seen_at;
        }
      } catch (error) {
        failed = true;
        if (active) console.warn("Secure relay sync failed", error);
      } finally {
        if (active) {
          const visible = document.visibilityState === "visible";
          const delay = failed ? 2_000 : relayActive && visible ? 150 : visible ? 6_000 : 20_000;
          timer = window.setTimeout(() => void poll(), delay);
        }
      }
    };
    void poll();
    return () => {
      active = false;
      controller?.abort();
      if (timer !== undefined) window.clearTimeout(timer);
    };
  }, [acknowledgeSeen, relayActive, room]);

  // Tell the user once when a blocked WebSocket forces the automatic relay on.
  useEffect(() => {
    if (realtimeDown && relayCapable && !relayMode) {
      toast.info("Live connection blocked · messages now travel through the secure VPN relay.");
    }
  }, [realtimeDown, relayCapable, relayMode]);

  useEffect(() => {
    const localMessages = readLocalMessages();
    if (localMessages.length) dispatch({ type: "hydrate", messages: localMessages });
    setHydrated(true);
  }, []);

  useEffect(() => {
    const active = latestAiMode(messages);
    if (active !== null) setAiActive(active);
  }, [messages]);

  useEffect(() => {
    const nextRoomId = room?.id ?? null;
    if (lastRoomIdRef.current && lastRoomIdRef.current !== nextRoomId) {
      dispatch({ type: "clear" });
      setReplyTo(null);
    }
    lastRoomIdRef.current = nextRoomId;
    setAiActive(false);
    aiControllersRef.current.forEach((controller) => controller.abort());
    aiControllersRef.current.clear();
    aiPendingRef.current = 0;
    setAiTyping(false);
    if (aiTypingTimeoutRef.current) clearTimeout(aiTypingTimeoutRef.current);
  }, [room?.id]);

  useEffect(() => {
    if (!room || (!room.relay && (!userId || room.id.startsWith("local-pair-")))) return;
    let active = true;
    void (async () => {
      try {
        const result = room.relay
          ? await requestDeviceAi<{ active: boolean }>({ action: "status", roomId: room.id })
          : await (async () => {
              const { data: auth } = await supabase.auth.getSession();
              const token = auth.session?.access_token;
              if (!token) throw new Error("Sign in again to use AI Friend in this room.");
              return requestShiwaAi<{ active: boolean }>({ action: "status", roomId: room.id }, token);
            })();
        if (active && roomRef.current?.id === room.id) setAiActive(result.active);
      } catch {
        // Existing room history still hydrates the active marker; ignore transient status failures.
      }
    })();
    return () => {
      active = false;
    };
  }, [room, userId]);

  useEffect(() => {
    if (!hydrated) return;
    try {
      const persistable = messages
        .filter((message) => message.kind === "text" && message.from !== "ai" && message.aiMode === undefined)
        .slice(-500);
      localStorage.setItem(STORE_KEY, JSON.stringify(persistable));
    } catch {
      /* Storage may be unavailable or full. */
    }
  }, [messages, hydrated]);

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
    // A new invite code starts a fresh, empty chat: wipe history here and on the relay.
    const oldRoomId = roomRef.current?.id ?? null;
    try {
      localStorage.setItem(CLEARED_AT_KEY, String(Date.now()));
      localStorage.removeItem(STORE_KEY);
    } catch {
      /* Storage unavailable: the in-memory history is still cleared below. */
    }
    dispatch({ type: "clear" });
    setReplyTo(null);
    setRoom(null);
    setPartnerConnected(null);
    setRelayMode(false);
    setRealtimeDown(false);
    setAiActive(false);
    setAiTyping(false);
    if (oldRoomId) dismissedRelayRoomRef.current = oldRoomId;
    void requestDeviceRelay({ action: "reset" }).catch((error) =>
      console.warn("Relay history reset failed", error),
    );
    const freshCode = createDeviceInviteCode();
    persistDeviceInviteCode(freshCode);
    setMyInviteCode(freshCode);
    setResettingInvite(true);
    window.setTimeout(() => setResettingInvite(false), 650);
    toast.success("New invite key ready · previous chat history cleared.");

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
    try {
      if (deviceRegistrationRef.current) await deviceRegistrationRef.current;
      const paired = await requestDeviceRelay<{ roomId: string; deviceId: string }>({
        action: "pair",
        friendCode: cleanCode,
      });
      deviceRelayIdRef.current = paired.deviceId;
      dispatch({ type: "hydrate", messages: [] });
      setRoom({ id: paired.roomId, user_a: "this-device", user_b: "partner", relay: true });
      setStage("chat");
      setConnecting(false);
      void broadcastPairingEvent(cleanCode, paired.roomId, false, true);
      toast.success("Secure room connected.");
      return;
    } catch (error) {
      if (error instanceof DeviceRelayError && error.status === 404) {
        toast.error("Invite key not found. Ask your friend to open SHIWA and share a fresh key.");
        setConnecting(false);
        return;
      }
      console.warn("Secure relay pairing unavailable; opening local mode", error);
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
    if (connection.relay) {
      dismissedRelayRoomRef.current = connection.roomId;
      setRoom({ id: connection.roomId, user_a: "this-device", user_b: "partner", relay: true });
      setStage("chat");
      return;
    }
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

  /** The composer sent or cleared the dictated draft; start the next dictation from empty. */
  const onDictationConsumed = useCallback(() => {
    committedSpeechRef.current = "";
    setVoiceText("");
  }, []);

  const stopVoiceTyping = useCallback(() => {
    voiceEnabledRef.current = false;
    recognitionStartingRef.current = false;
    if (restartTimerRef.current) clearTimeout(restartTimerRef.current);
    restartTimerRef.current = null;
    const recognition = recognitionRef.current;
    recognitionRef.current = null;
    try {
      recognition?.abort?.();
      recognition?.stop();
    } catch {
      // The browser may already have ended the session.
    }
    committedSpeechRef.current = "";
    setIsVoiceTyping(false);
    setVoiceText("");
    setDictationTick((tick) => tick + 1);
  }, []);

  const toggleVoiceTyping = useCallback(() => {
    if (voiceEnabledRef.current) {
      stopVoiceTyping();
      showControlCheck();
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
      recognition.maxAlternatives = 1;
      voiceEnabledRef.current = true;
      voiceErrorShownRef.current = false;
      committedSpeechRef.current = "";
      setVoiceText("");
      setDictationTick((tick) => tick + 1);
      recognition.onstart = () => {
        recognitionStartingRef.current = false;
        setIsVoiceTyping(true);
      };
      recognition.onresult = (event) => {
        // Only look at results that changed; merge finals so replays never duplicate words.
        let interimText = "";
        for (let index = event.resultIndex; index < event.results.length; index += 1) {
          const result = event.results[index];
          const transcript = result?.[0]?.transcript?.trim();
          if (!result || !transcript) continue;
          if (result.isFinal) {
            committedSpeechRef.current = mergeTranscript(committedSpeechRef.current, transcript);
          } else {
            interimText = interimText ? mergeTranscript(interimText, transcript) : transcript;
          }
        }
        const shown = interimText
          ? mergeTranscript(committedSpeechRef.current, interimText)
          : committedSpeechRef.current;
        setVoiceText(shown);
        setDictationTick((tick) => tick + 1);
      };
      recognition.onerror = (event) => {
        recognitionStartingRef.current = false;
        if (event.error === "no-speech" || event.error === "aborted") return;

        const fatal = ["not-allowed", "service-not-allowed", "audio-capture", "network"].includes(
          event.error,
        );
        if (!fatal) return;

        voiceEnabledRef.current = false;
        if (restartTimerRef.current) clearTimeout(restartTimerRef.current);
        restartTimerRef.current = null;
        setIsVoiceTyping(false);
        if (!voiceErrorShownRef.current) {
          voiceErrorShownRef.current = true;
          const message =
            event.error === "not-allowed" || event.error === "service-not-allowed"
              ? "اجازهٔ میکروفون برای تایپ صوتی فعال نیست."
              : event.error === "audio-capture"
                ? "میکروفون در دسترس نیست."
                : "اتصال تشخیص گفتار برقرار نشد؛ دوباره تلاش کنید.";
          toast.error(message);
        }
      };
      recognition.onend = () => {
        recognitionStartingRef.current = false;
        if (!voiceEnabledRef.current || recognitionRef.current !== recognition) return;
        if (restartTimerRef.current) clearTimeout(restartTimerRef.current);
        restartTimerRef.current = setTimeout(() => {
          restartTimerRef.current = null;
          if (!voiceEnabledRef.current || recognitionRef.current !== recognition || recognitionStartingRef.current) return;
          recognitionStartingRef.current = true;
          try {
            recognition.start();
          } catch {
            recognitionStartingRef.current = false;
          }
        }, 250);
      };
      recognitionRef.current = recognition;
      recognitionStartingRef.current = true;
      recognition.start();
      setIsVoiceTyping(true);
    } catch {
      voiceEnabledRef.current = false;
      recognitionStartingRef.current = false;
      recognitionRef.current = null;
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

  const askAiFriend = useCallback(
    (text: string, requestId: string, force = false, replyContext?: string) => {
      if (!aiActive || !room || !shouldAskAi(text, force) || aiControllersRef.current.has(requestId)) return;
      const senderId = deviceIdRef.current ?? "shiwa-device";
      const controller = new AbortController();
      aiControllersRef.current.set(requestId, controller);
      aiPendingRef.current += 1;
      setAiTyping(true);
      void sendRoomBroadcast("ai-typing", { senderId, typing: true }, 0);
      void (async () => {
        try {
          const payload = {
            action: "reply",
            roomId: room.id,
            requestId,
            text,
            ...(replyContext ? { replyContext } : {}),
          };
          const result = room.relay
            ? await requestDeviceAi<{ message: { id: string; text: string; createdAt: number } }>(payload, controller.signal)
            : await (async () => {
                const { data: auth } = await supabase.auth.getSession();
                const token = auth.session?.access_token;
                if (!token) throw new Error("Sign in again to use AI Friend in this room.");
                return requestShiwaAi<{ message: { id: string; text: string; createdAt: number } }>(payload, token, controller.signal);
              })();
          if (roomRef.current?.id !== room.id) return;
          dispatch({
            type: "enqueue",
            message: {
              id: result.message.id,
              from: "ai",
              kind: "text",
              text: result.message.text,
              createdAt: result.message.createdAt,
              status: "sent",
            },
          });
        } catch (error) {
          if (controller.signal.aborted) return;
          toast.error(error instanceof Error ? error.message : "AI Friend could not respond right now.");
        } finally {
          aiControllersRef.current.delete(requestId);
          aiPendingRef.current = Math.max(0, aiPendingRef.current - 1);
          setAiTyping(aiPendingRef.current > 0);
          if (roomRef.current?.id === room.id && aiPendingRef.current === 0) {
            void sendRoomBroadcast("ai-typing", { senderId, typing: false }, 0);
          }
        }
      })();
    },
    [aiActive, room, sendRoomBroadcast],
  );
  askAiFriendRef.current = askAiFriend;

  const onSendText = useCallback(
    (text: string) => {
      const replyToMessage = replyRef.current;
      const replyContext = replyToMessage?.from === "ai"
        ? messagesRef.current.find((message) => message.id === replyToMessage.id)?.text ?? replyToMessage.preview
        : undefined;
      const clientId = enqueue({ kind: "text", text });
      if (!room) {
        dispatch({ type: "failed", id: clientId });
        toast.error("Join a chat room before sending messages.");
        return;
      }
      if (replyToMessage?.from === "ai") askAiFriend(text, clientId, true, replyContext);
      else askAiFriend(text, clientId);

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
            if ((!userId && !room.relay) || room.id.startsWith("local-pair-")) {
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

      // Device relay rooms always store the message on the app's HTTPS relay (WebSocket-independent).
      if (room.relay) {
        void (async () => {
          for (let attempt = 0; attempt < 5; attempt += 1) {
            try {
              await requestDeviceRelay({
                action: "send-text",
                roomId: room.id,
                clientId,
                text,
                ...(expiresAt === undefined ? {} : { expiresAt }),
              });
              persisted = true;
              dispatch({ type: "delivered", id: clientId });
              clearTimeout(timeout);
              return;
            } catch (error) {
              console.warn("Secure relay send failed", error);
              if (error instanceof DeviceRelayError && error.status < 500 && error.status !== 429)
                break;
              await new Promise((resolve) => setTimeout(resolve, retryBackoffMs(attempt, 400, 3_000)));
            }
          }
        })();
        return;
      }
      // Local invite rooms rely on Broadcast only; signed-in rooms also persist to Supabase.
      if (!userId || room.id.startsWith("local-pair-")) return;
      const persistMessage = async () => {
        if (relayActiveRef.current) {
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
    [askAiFriend, enqueue, room, sendRoomBroadcast, userId],
  );

  const onSendImage = useCallback(
    async (dataUrl: string, caption: string) => {
      if (room?.relay) {
        const clientId = newId();
        const createdAt = Date.now();
        const expiresAt = expiryFor(createdAt, timerRef.current);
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
            replyTo: replyRef.current ?? undefined,
            expiresAt,
          },
        });
        setReplyTo(null);
        const senderId = deviceIdRef.current ?? "shiwa-device";
        try {
          const [upload, thumbnail] = await Promise.all([
            createPhotoThumbnail(dataUrl, 1280, 0.8),
            createPhotoThumbnail(dataUrl),
          ]);
          if (!relayActiveRef.current) {
            void sendRoomBroadcast(
              "message",
              {
                id: clientId,
                senderId,
                kind: "image",
                thumbnail,
                fileName: "photo.jpg",
                createdAt,
                ...(caption ? { text: caption } : {}),
                ...(expiresAt === undefined ? {} : { expiresAt }),
              } satisfies RoomMessagePayload,
              1_500,
            );
          }
          let result: { message: DeviceRelayRow } | null = null;
          for (let attempt = 0; attempt < 3 && !result; attempt += 1) {
            try {
              result = await requestDeviceRelay<{ message: DeviceRelayRow }>({
                action: "send-image",
                roomId: room.id,
                clientId,
                dataUrl: upload,
                ...(caption ? { caption } : {}),
                ...(expiresAt === undefined ? {} : { expiresAt }),
              });
            } catch (error) {
              if (attempt === 2 || (error instanceof DeviceRelayError && error.status < 500))
                throw error;
              await new Promise((resolve) => setTimeout(resolve, retryBackoffMs(attempt, 500)));
            }
          }
          const mediaUrl = result?.message.media_url;
          if (mediaUrl) {
            dispatch({ type: "patch", id: clientId, patch: { mediaUrl } });
            void sendRoomBroadcast("media_ready", { id: clientId, senderId, mediaUrl }, 1_000);
          }
          dispatch({ type: "delivered", id: clientId });
        } catch (error) {
          console.error("Relay photo delivery failed", error);
          dispatch({ type: "failed", id: clientId });
          toast.error("Photo could not be shared. Check the connection and retry.");
        }
        return;
      }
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
  /** Files and voice messages travel through the HTTPS relay so the partner really receives them. */
  const sendMediaThroughRelay = useCallback(
    async (clientId: string, mediaKind: "file" | "audio", mediaUrl: string, fileName: string, durationMs?: number) => {
      const currentRoom = roomRef.current;
      if (!currentRoom?.relay) {
        dispatch({ type: "failed", id: clientId });
        toast.error("Connect with an invite key to share files and voice messages.");
        return;
      }
      try {
        const { dataUrl, size } = await urlToDataUrl(mediaUrl);
        if (size > RELAY_MAX_FILE_BYTES) {
          dispatch({ type: "failed", id: clientId });
          toast.error("Files up to 5 MB can be sent.");
          return;
        }
        const expiresAt = messagesRef.current.find((m) => m.id === clientId)?.expiresAt;
        let result: { message: DeviceRelayRow } | null = null;
        for (let attempt = 0; attempt < 4 && !result; attempt += 1) {
          try {
            result = await requestDeviceRelay<{ message: DeviceRelayRow }>({
              action: "send-file",
              roomId: currentRoom.id,
              clientId,
              mediaKind,
              dataUrl,
              fileName,
              ...(durationMs === undefined ? {} : { durationMs: Math.round(durationMs) }),
              ...(expiresAt === undefined ? {} : { expiresAt }),
            });
          } catch (error) {
            if (attempt === 3 || (error instanceof DeviceRelayError && error.status < 500)) throw error;
            await new Promise((resolve) => setTimeout(resolve, retryBackoffMs(attempt, 400, 3_000)));
          }
        }
        dispatch({ type: "delivered", id: clientId });
      } catch (error) {
        console.error("Relay media delivery failed", error);
        dispatch({ type: "failed", id: clientId });
        toast.error(mediaKind === "audio" ? "Voice message could not be sent." : "File could not be sent.");
      }
    },
    [],
  );
  const onSendAudio = useCallback(
    (mediaUrl: string, durationMs: number) => {
      const id = enqueue({ kind: "audio", mediaUrl, durationMs });
      void sendMediaThroughRelay(id, "audio", mediaUrl, "voice-message.webm", durationMs);
    },
    [enqueue, sendMediaThroughRelay],
  );
  const onSendFile = useCallback(
    (mediaUrl: string, fileName: string) => {
      const id = enqueue({ kind: "file", mediaUrl, fileName });
      void sendMediaThroughRelay(id, "file", mediaUrl, fileName);
    },
    [enqueue, sendMediaThroughRelay],
  );
  const onReply = useCallback(
    (message: ChatMessage) =>
      setReplyTo({ id: message.id, from: message.from, preview: previewOf(message) }),
    [],
  );
  const onAiDoubleTap = useCallback(
    (message: ChatMessage) => {
      if (message.from !== "ai" || !message.text) return;
      if (!aiActive) {
        toast.info("First turn on the AI Friend button to chat with it.");
        return;
      }
      askAiFriend("یکی از دوست‌ها روی پیامت دوبار زده؛ با یک جواب کوتاه و مرتبط ادامه بده.", aiTapRequestId(message.id), true, message.text);
    },
    [aiActive, askAiFriend],
  );
  const onCancelReply = useCallback(() => setReplyTo(null), []);

  const onBack = useCallback(() => {
    if (room) setStage("invite");
    else toast("No connected conversation yet.");
  }, [room]);
  const sendCallSignal = useCallback(async (event: string, payload: CallSignal) => {
    const channel = roomChannelRef.current;
    if (!channel) return false;
    try {
      return (await channel.send({ type: "broadcast", event, payload })) === "ok";
    } catch {
      return false;
    }
  }, []);
  const registerCallSignalHandler = useCallback(
    (handler: (event: WebRtcSignalEvent, payload: WebRtcSignalPayload) => void) => {
      callSignalHandlersRef.current.add(handler);
      return () => {
        callSignalHandlersRef.current.delete(handler);
      };
    },
    [],
  );
  const sendWebRtcSignal = useCallback(
    (event: WebRtcSignalEvent, payload: WebRtcSignalPayload) => {
      const current = callRef.current;
      if (!current) return Promise.resolve(false);
      return sendCallSignal(event, {
        ...payload,
        callId: current.id,
        senderId: deviceIdRef.current ?? "shiwa-device",
      });
    },
    [sendCallSignal],
  );
  const onCall = useCallback(() => {
    if (!room || !roomChannelRef.current) {
      toast.error("Connect to a chat room before starting a call.");
      return;
    }
    const callId = `call-${newId()}`;
    setCall({ id: callId, kind: "voice", phase: "outgoing", initiator: true });
    void sendCallSignal("call:invite", {
      callId,
      callerId: deviceIdRef.current ?? "shiwa-device",
      callerName: "SHIWA",
      kind: "voice",
      senderId: deviceIdRef.current ?? "shiwa-device",
    });
  }, [room, sendCallSignal]);
  const finishIntro = useCallback(() => {
    introFinishedRef.current = true;
    try {
      localStorage.setItem(INTRO_SEEN_KEY, "1");
    } catch {
      // Keep the in-memory completion even if persistent storage is unavailable.
    }
    setStage(roomRef.current ? "chat" : "invite");
  }, []);
  const onVideo = useCallback(() => {
    if (!room || !roomChannelRef.current) {
      toast.error("Connect to a chat room before starting a call.");
      return;
    }
    const callId = `call-${newId()}`;
    setCall({ id: callId, kind: "video", phase: "outgoing", initiator: true });
    void sendCallSignal("call:invite", {
      callId,
      callerId: deviceIdRef.current ?? "shiwa-device",
      callerName: "SHIWA",
      kind: "video",
      senderId: deviceIdRef.current ?? "shiwa-device",
    });
  }, [room, sendCallSignal]);
  const acceptCall = useCallback(() => {
    const current = callRef.current;
    if (!current || current.phase !== "incoming") return;
    const startedAt = Date.now();
    setCall({ ...current, phase: "active", startedAt });
    void sendCallSignal("call:accepted", {
      callId: current.id,
      kind: current.kind,
      senderId: deviceIdRef.current ?? "shiwa-device",
    });
  }, [sendCallSignal]);
  const declineCall = useCallback(() => {
    const current = callRef.current;
    if (!current) return;
    void sendCallSignal("call:ended", {
      callId: current.id,
      kind: current.kind,
      senderId: deviceIdRef.current ?? "shiwa-device",
    });
    setCall(null);
  }, [sendCallSignal]);
  const endCall = useCallback(() => {
    const current = callRef.current;
    if (current) {
      void sendCallSignal("call:ended", {
        callId: current.id,
        kind: current.kind,
        senderId: deviceIdRef.current ?? "shiwa-device",
      });
    }
    setCall(null);
  }, [sendCallSignal]);
  const onSettings = useCallback(() => setSettingsOpen(true), []);
  const onToggleAi = useCallback(async () => {
    if (!room) return;
    if (!room.relay && (!userId || room.id.startsWith("local-pair-"))) {
      toast.error("AI Friend needs a paired secure room. Connect with an invite key first.");
      return;
    }
    setAiToggleBusy(true);
    const active = !aiActive;
    const requestId = newId();
    try {
      const payload = { action: "mode", roomId: room.id, requestId, active };
      const result = room.relay
        ? await requestDeviceAi<{
            active: boolean;
            control: { id: string; active: boolean; createdAt: number };
            greeting: { id: string; text: string; createdAt: number } | null;
          }>(payload)
        : await (async () => {
            const { data: auth } = await supabase.auth.getSession();
            const token = auth.session?.access_token;
            if (!token) throw new Error("Sign in again to use AI Friend in this room.");
            return requestShiwaAi<{
              active: boolean;
              control: { id: string; active: boolean; createdAt: number };
              greeting: { id: string; text: string; createdAt: number } | null;
            }>(payload, token);
          })();
      if (roomRef.current?.id !== room.id) return;
      setAiActive(result.active);
      if (!result.active) {
        aiControllersRef.current.forEach((controller) => controller.abort());
        aiControllersRef.current.clear();
        aiPendingRef.current = 0;
        setAiTyping(false);
      }
      dispatch({
        type: "enqueue",
        message: {
          id: result.control.id,
          from: "ai",
          kind: "text",
          createdAt: result.control.createdAt,
          status: "sent",
          aiMode: result.control.active,
        },
      });
      if (result.greeting) {
        dispatch({
          type: "enqueue",
          message: {
            id: result.greeting.id,
            from: "ai",
            kind: "text",
            text: result.greeting.text,
            createdAt: result.greeting.createdAt,
            status: "sent",
          },
        });
      }
      showControlCheck();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "AI Friend could not be updated.");
    } finally {
      setAiToggleBusy(false);
    }
  }, [aiActive, room, userId]);

  const onProxyToggle = useCallback(() => {
    if (relayMode) {
      setRelayMode(false);
      showControlCheck();
      return;
    }
    if (!relayCapable) {
      toast.error("Connect with an invite key first to use the secure VPN relay.");
      return;
    }
    setRelayMode(true);
    showControlCheck();
  }, [relayCapable, relayMode]);

  if (stage === "intro") {
    return <IntroVideo onSkip={finishIntro} />;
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

  const relayLabel = relayActive ? (realtimeDown ? "Connecting" : "Connected") : "Direct";
  return (
    <div
      style={style}
      className="mainApp relative h-dvh overflow-hidden bg-black font-sans text-foreground"
    >
      <aside className="leftPanel" aria-label="SHIWA navigation">
        <button
          type="button"
          className="chatButton active"
          onClick={() => setDrawerOpen(false)}
          aria-label="Open SHIWA chat"
        >
          <img src={contact.avatarUrl} alt="" />
          <span className="chatButtonStatus" />
          {messages.filter((m) => m.from === "them").length > 0 && (
            <b>{Math.min(99, messages.filter((m) => m.from === "them").length)}</b>
          )}
        </button>
        <div className="dock">
          <button type="button" className="dockTile" onClick={onCall} aria-label="Voice call">
            <Phone size={20} />
            <span>Call</span>
          </button>
          <button
            type="button"
            className={`dockTile ${relayActive ? "isOn" : ""}`}
            onClick={onProxyToggle}
            aria-label={`Relay ${relayLabel}`}
          >
            <ShieldCheck size={20} />
            <span>{relayLabel}</span>
          </button>
          <button
            type="button"
            className={`dockTile agentTile ${aiActive ? "isOn talking" : ""}`}
            onClick={onToggleAi}
            aria-label="Toggle AI assistant"
            disabled={aiToggleBusy}
          >
            <Bot size={20} />
            <span>Agent</span>
          </button>
          <button
            type="button"
            className="dockTile"
            onClick={() =>
              document.querySelector<HTMLTextAreaElement>("textarea[aria-label=Message]")?.focus()
            }
            aria-label="Focus chat"
          >
            <MessageCircle size={20} />
            <span>Chat</span>
          </button>
          <button
            type="button"
            className="dockTile"
            onClick={() => setDrawerOpen(true)}
            aria-label="Open settings"
          >
            <Settings size={20} />
            <span>Settings</span>
          </button>
        </div>
      </aside>
      <main className="rightPanel">
        <div className="topBar">
          <div className="topBarStart">
            <button
              type="button"
              className="topBarIcon"
              aria-label="Toggle sidebar"
              onClick={() => document.body.classList.toggle("sidebar-collapsed")}
            >
              <Menu size={20} />
            </button>
            <img className="topBarAvatar" src={contact.avatarUrl} alt={contact.spokenName} />
            <div className="topBarIdentity">
              <strong>{contact.name}</strong>
              <span>
                {relayLabel} · {partnerConnected ? "online" : "ready"}
              </span>
            </div>
            <div className="topBarActions" dir="ltr">
              <IranLiveClock />
              <button type="button" className="topBarIcon" aria-label="Voice call" onClick={onCall}>
                <Phone size={19} />
              </button>
              <button type="button" className="topBarIcon" aria-label="Video call" onClick={onVideo}>
                <Video size={19} />
              </button>
              <button type="button" className="topBarIcon" aria-label="Settings" onClick={onSettings}>
                <Settings size={19} />
              </button>
            </div>
          </div>
          <div className="topBarEnd">
            <button
              type="button"
              className="topBarIcon"
              aria-label="More options"
              onClick={() => setMoreOpen((value) => !value)}
            >
              <MoreVertical size={20} />
            </button>
            {moreOpen && (
              <div className="moreMenu">
                <button type="button" onClick={() => toast.info(`${contact.name} · ${relayLabel}`)}>
                  <Info size={16} />
                  Info
                </button>
                <button type="button" onClick={() => toast("Notifications muted")}>
                  <VolumeX size={16} />
                  Mute
                </button>
                <button
                  type="button"
                  onClick={() => {
                    dispatch({ type: "clear" });
                    setMoreOpen(false);
                  }}
                >
                  <Trash2 size={16} />
                  Clear chat
                </button>
              </div>
            )}
          </div>
        </div>
        <section className="convHistory">
          <div className="contactHero">
            <img src={contact.avatarUrl} alt={contact.spokenName} />
            <strong>{contact.name}</strong>
            <span>{relayLabel} connection</span>
          </div>
          {aiActive && (
            <div role="status" className="presenceLine">
              <Bot size={14} /> agent فعال
            </div>
          )}
          <MessageList
            contact={contact}
            messages={messages}
            partnerTyping={partnerTyping}
            aiTyping={aiTyping}
            onReply={onReply}
            onAiDoubleTap={onAiDoubleTap}
          />
        </section>
        <div className="replyBar">
          {isVoiceTyping && (
            <div className="voiceOverlay">
              <span className="voiceLiveDot" />
              <span>{voiceText || "Listening… speak naturally in Persian"}</span>
              <button type="button" onClick={toggleVoiceTyping} aria-label="Stop Persian dictation">
                <X size={16} />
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
            aiActive={aiActive}
            aiBusy={aiToggleBusy}
            onToggleAi={onToggleAi}
            onSendText={onSendText}
            onSendImage={onSendImage}
            onSendAudio={onSendAudio}
            onSendFile={onSendFile}
            onTyping={handleTypingDraft}
            dictationText={voiceText}
            dictationTick={dictationTick}
            voiceTyping={isVoiceTyping}
            onToggleVoiceTyping={toggleVoiceTyping}
            onDictationConsumed={onDictationConsumed}
            relayOn={relayActive}
            autoRelay={relayActive && !relayMode}
            onRelayToggle={onProxyToggle}
          />
        </div>
      </main>
      {drawerOpen && (
        <>
          <button
            type="button"
            className="overlay"
            aria-label="Close drawer"
            onClick={() => setDrawerOpen(false)}
          />
          <aside className="drawer" role="dialog" aria-label="SHIWA menu">
            <div className="drawerBanner">
              <img src={contact.avatarUrl} alt="" />
              <div>
                <strong>{contact.name}</strong>
                <span>{contact.spokenName}</span>
              </div>
              <button type="button" onClick={() => setDrawerOpen(false)} aria-label="Close">
                <X size={18} />
              </button>
            </div>
            <button
              type="button"
              className="drawerItem"
              onClick={() => toast("New groups are coming soon")}
            >
              <UserRound size={18} />
              New Group
            </button>
            <button type="button" className="drawerItem" onClick={() => toast("Contacts")}>
              <UserRound size={18} />
              Contacts
            </button>
            <button type="button" className="drawerItem" onClick={onCall}>
              <Phone size={18} />
              Calls History
            </button>
            <button
              type="button"
              className="drawerItem"
              onClick={() => {
                setDrawerOpen(false);
                onSettings();
              }}
            >
              <Settings size={18} />
              Settings
            </button>
            <button
              type="button"
              className="drawerItem danger"
              onClick={() => {
                setDrawerOpen(false);
                onBack();
              }}
            >
              <ChevronLeft size={18} />
              Logout
            </button>
          </aside>
        </>
      )}
      <SettingsDialog
        open={settingsOpen}
        onOpenChange={setSettingsOpen}
        settings={settings}
        onChange={update}
      />
      {call && (
        <CallOverlay
          contact={contact}
          kind={call.kind}
          phase={call.phase}
          isInitiator={call.initiator === true}
          {...(call.startedAt !== undefined ? { startedAt: call.startedAt } : {})}
          onAccept={acceptCall}
          onDecline={declineCall}
          onEnd={endCall}
          onSignal={registerCallSignalHandler}
          sendSignal={sendWebRtcSignal}
        />
      )}
    </div>
  );
}
