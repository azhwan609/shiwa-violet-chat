/** Pure chat state: messages, outbox lifecycle, and self-destruct timers. */

export type MessageKind = "text" | "image" | "audio" | "file";
export type MessageStatus = "queued" | "sent" | "seen" | "failed";

export type ReplyRef = { id: string; from: "me" | "them" | "ai"; preview: string };

export type ChatMessage = {
  id: string;
  from: "me" | "them" | "ai";
  kind: MessageKind;
  text?: string | undefined;
  mediaUrl?: string | undefined;
  fileName?: string | undefined;
  durationMs?: number | undefined;
  replyTo?: ReplyRef | undefined;
  createdAt: number;
  status: MessageStatus;
  /** Epoch ms after which the message self-destructs. */
  expiresAt?: number | undefined;
  /** Room-level AI Friend on/off event; hidden from the visible transcript. */
  aiMode?: boolean | undefined;
};

export type ChatAction =
  | { type: "hydrate"; messages: ChatMessage[] }
  | { type: "clear" }
  | { type: "enqueue"; message: ChatMessage }
  | { type: "patch"; id: string; patch: Partial<ChatMessage> }
  | { type: "delivered"; id: string }
  | { type: "seen"; id: string }
  | { type: "failed"; id: string }
  | { type: "expire"; now: number };

const messageStatusRank: Record<MessageStatus, number> = {
  queued: 0,
  failed: 0,
  sent: 1,
  seen: 2,
};

export function chatReducer(state: ChatMessage[], action: ChatAction): ChatMessage[] {
  switch (action.type) {
    case "hydrate": {
      const messagesById = new Map(state.map((message) => [message.id, message]));
      for (const incoming of action.messages) {
        const current = messagesById.get(incoming.id);
        if (!current) {
          messagesById.set(incoming.id, incoming);
          continue;
        }
        const status =
          messageStatusRank[current.status] > messageStatusRank[incoming.status]
            ? current.status
            : incoming.status;
        messagesById.set(incoming.id, { ...current, ...incoming, status });
      }
      return [...messagesById.values()].sort((a, b) => a.createdAt - b.createdAt);
    }
    case "clear":
      return [];
    case "enqueue":
      if (state.some((message) => message.id === action.message.id)) return state;
      return [...state, action.message];
    case "patch":
      return state.map((message) =>
        message.id === action.id ? { ...message, ...action.patch } : message,
      );
    case "delivered":
      return state.map((m) =>
        m.id === action.id && m.status !== "seen" ? { ...m, status: "sent" } : m,
      );
    case "seen":
      return state.map((m) => (m.id === action.id ? { ...m, status: "seen" } : m));
    case "failed":
      return state.map((m) =>
        m.id === action.id && m.status !== "sent" && m.status !== "seen"
          ? { ...m, status: "failed" }
          : m,
      );
    case "expire": {
      const next = state.filter((m) => !m.expiresAt || m.expiresAt > action.now);
      return next.length === state.length ? state : next;
    }
  }
}

export function previewOf(m: Pick<ChatMessage, "kind" | "text" | "fileName">): string {
  if (m.kind === "image") return m.text ? `📷 ${m.text}` : "📷 Photo";
  if (m.kind === "audio") return "🎤 Voice message";
  if (m.kind === "file") return `📎 ${m.fileName ?? "File"}`;
  return (m.text ?? "").slice(0, 120);
}

/** Self-destruct timer options, in seconds (0 = off). */
export const SELF_DESTRUCT_OPTIONS = [
  { label: "Off", seconds: 0 },
  { label: "10 seconds", seconds: 10 },
  { label: "1 minute", seconds: 60 },
  { label: "1 hour", seconds: 3600 },
  { label: "1 day", seconds: 86400 },
] as const;

export function expiryFor(createdAt: number, seconds: number): number | undefined {
  return seconds > 0 ? createdAt + seconds * 1000 : undefined;
}

export function newId(): string {
  return typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID()
    : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
}
