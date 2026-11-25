import type { ChatMessage, ReplyRef } from "@/lib/chat-state";

export const AI_MODE_ON_MARKER = "__SHIWA_AI_MODE_ON__";
export const AI_MODE_OFF_MARKER = "__SHIWA_AI_MODE_OFF__";
export const AI_MODE_ON_PREFIX = "shiwa-ai-mode-on-";
export const AI_MODE_OFF_PREFIX = "shiwa-ai-mode-off-";
export const AI_MESSAGE_PREFIX = "shiwa-ai-";
export const AI_GREETING = "جانم رفقای من، در خدمتم!";
export const AI_NAME = "هوش مصنوعی SHIWA";

export function aiModeFromStoredMessage(
  clientId: string | null | undefined,
  body: string | null | undefined,
): boolean | null {
  if (clientId?.startsWith(AI_MODE_ON_PREFIX) || body === AI_MODE_ON_MARKER) return true;
  if (clientId?.startsWith(AI_MODE_OFF_PREFIX) || body === AI_MODE_OFF_MARKER) return false;
  return null;
}

export function isAiMessageId(clientId: string | null | undefined): boolean {
  return Boolean(clientId?.startsWith(AI_MESSAGE_PREFIX));
}

/** Stable, schema-safe request id for a double-tap "answer this" trigger on an AI bubble. */
export function aiTapRequestId(messageId: string): string {
  return `${AI_MESSAGE_PREFIX}tap-${messageId}`.replace(/[^A-Za-z0-9-]/g, "-").slice(0, 80);
}

/** Ask AI for direct mentions or unmistakable questions; ordinary friend chat stays uninterrupted. */
export function shouldAskAi(text: string, replyTo?: ReplyRef | null): boolean {
  const normalized = text.trim().toLocaleLowerCase("fa-IR");
  if (!normalized) return false;
  if (replyTo?.from === "ai") return true;
  if (/(?:@ai\b|@bot\b|هوش\s*مصنوعی|رفیق\s*هوشمند|ربات)/iu.test(normalized)) return true;
  return /[؟?]/u.test(normalized) ||
    /(?:^|\s)(?:چی|چیه|چرا|چطور|چجوری|کجا|کی|کدوم|آیا|میشه|میتونی|می‌تونی|میتونید|می‌تونید)(?:\s|$)/u.test(normalized);
}

export function latestAiMode(messages: ChatMessage[]): boolean | null {
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const mode = messages[index]?.aiMode;
    if (mode !== undefined) return mode;
  }
  return null;
}
