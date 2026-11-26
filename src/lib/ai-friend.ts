import type { ChatMessage } from "@/lib/chat-state";

export const AI_MODE_ON_MARKER = "__SHIWA_AI_MODE_ON__";
export const AI_MODE_OFF_MARKER = "__SHIWA_AI_MODE_OFF__";
export const AI_MODE_ON_PREFIX = "shiwa-ai-mode-on-";
export const AI_MODE_OFF_PREFIX = "shiwa-ai-mode-off-";
export const AI_MESSAGE_PREFIX = "shiwa-ai-";
export const AI_GREETING = "👀 سـلام رڣـقـاے مـن در خـدمـتـم";
export const AI_NAME = "𝔸𝕘𝕖𝕟𝕥";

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

/** Remove role labels and Persian punctuation glitches without corrupting web addresses. */
export function cleanAiReply(text: string): string {
  const urls: string[] = [];
  const protectedText = text.trim().replace(/https?:\/\/[^\s]+/giu, (url) => {
    urls.push(url);
    return `SHIWAURLTOKEN${urls.length - 1}END`;
  });
  return protectedText
    .replace(/^(?:(?:𝔸𝕘𝕖𝕟𝕥|Agent|هوش\s*مصنوعی\s*SHIWA|رفیق\s*هوشمند|جوکر)\s*[:：]\s*)+/iu, "")
    .replace(/\s+([،.!؟?])/gu, "$1")
    .replace(/([،.!؟?])(?=\S)/gu, "$1 ")
    .replace(/SHIWAURLTOKEN(\d+)END/gu, (_token, index: string) => urls[Number(index)] ?? "")
    .trim();
}

/** Ask AI only for explicit triggers; ordinary two-person questions stay private. */
export function shouldAskAi(text: string, force = false): boolean {
  if (force) return true;
  const normalized = text
    .normalize("NFKC")
    .replace(/[يى]/gu, "ی")
    .replace(/ك/gu, "ک")
    .replace(/[\u064B-\u065F\u0670]/gu, "")
    .trim()
    .toLocaleLowerCase("fa-IR");
  if (!normalized) return false;
  if (/(?:^|[^\p{L}\p{N}_])(?:جوکر|جرکر|joker|agent|ایجنت|ایجنت شيwa)(?=$|[^\p{L}\p{N}_])/iu.test(normalized)) return true;
  return /(?:@ai\b|@bot\b|هوش\s*مصنوعی|رفیق\s*هوشمند|ربات)/iu.test(normalized);
}

export function latestAiMode(messages: ChatMessage[]): boolean | null {
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const mode = messages[index]?.aiMode;
    if (mode !== undefined) return mode;
  }
  return null;
}
