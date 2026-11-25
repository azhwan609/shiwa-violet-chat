import { describe, expect, it } from "vitest";
import { aiModeFromStoredMessage, aiTapRequestId, latestAiMode, shouldAskAi } from "@/lib/ai-friend";

describe("SHIWA AI Friend", () => {
  it("responds to direct Persian mentions and questions", () => {
    expect(shouldAskAi("هوش مصنوعی SHIWA، یه جوک بگو")).toBe(true);
    expect(shouldAskAi("به نظرت چرا بارون میاد؟")).toBe(true);
    expect(shouldAskAi("@bot اینو توضیح بده")).toBe(true);
  });

  it("does not interrupt ordinary friend conversation", () => {
    expect(shouldAskAi("امروز خیلی خوش گذشت")).toBe(false);
    expect(shouldAskAi("   ")).toBe(false);
  });

  it("always triggers when replying to an AI message", () => {
    expect(
      shouldAskAi("دقیقا موافقم باهات", { id: "shiwa-ai-1", from: "ai", preview: "جانم رفقای من، در خدمتم!" }),
    ).toBe(true);
    expect(
      shouldAskAi("دقیقا موافقم باهات", { id: "msg-1", from: "them", preview: "سلام" }),
    ).toBe(false);
  });

  it("reads persisted room mode markers", () => {
    expect(aiModeFromStoredMessage("shiwa-ai-mode-on-123", null)).toBe(true);
    expect(aiModeFromStoredMessage("shiwa-ai-mode-off-123", null)).toBe(false);
    expect(aiModeFromStoredMessage("ordinary-id", "__SHIWA_AI_MODE_ON__")).toBe(true);
    expect(aiModeFromStoredMessage("ordinary-id", "Hello")).toBeNull();
  });

  it("uses the latest mode change from the transcript", () => {
    expect(latestAiMode([{ id: "on", from: "ai", kind: "text", aiMode: true, createdAt: 1, status: "sent" }, { id: "off", from: "ai", kind: "text", aiMode: false, createdAt: 2, status: "sent" }])).toBe(false);
    expect(latestAiMode([])).toBeNull();
  });

  it("builds schema-safe request ids for double-tap AI triggers", () => {
    const id = aiTapRequestId("shiwa-ai-reply-abc:123/فارسی");
    expect(id.startsWith("shiwa-ai-tap-")).toBe(true);
    expect(id).toMatch(/^[A-Za-z0-9-]+$/);
    expect(id.length).toBeLessThanOrEqual(80);
    expect(aiTapRequestId("same-message")).toBe(aiTapRequestId("same-message"));
  });
});
