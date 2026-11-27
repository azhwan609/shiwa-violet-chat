import { describe, expect, it } from "vitest";
import { AI_GREETING, AI_NAME, aiModeFromStoredMessage, aiTapRequestId, cleanAiReply, latestAiMode, shouldAskAi } from "@/lib/ai-friend";

describe("SHIWA AI Friend", () => {
  it("responds to direct AI mentions without treating every question as a trigger", () => {
    expect(shouldAskAi("هوش مصنوعی SHIWA، یه جوک بگو")).toBe(true);
    expect(shouldAskAi("@ai اینو توضیح بده")).toBe(true);
    expect(shouldAskAi("@bot اینو توضیح بده")).toBe(true);
    expect(shouldAskAi("به نظرت چرا بارون میاد؟")).toBe(false);
    expect(shouldAskAi("کجا میریم امشب؟")).toBe(false);
  });

  it("responds immediately when the Joker nickname is mentioned as a standalone word", () => {
    expect(shouldAskAi("سلام جوکر خوبی؟")).toBe(true);
    expect(shouldAskAi("مگه نه جرکر حق با من نیست بنظرت")).toBe(true);
    expect(shouldAskAi("Joker, are you there?")).toBe(true);
    expect(shouldAskAi("joker لطفاً این را بررسی کن")).toBe(true);
    expect(shouldAskAi("Agent یه نگاه بنداز")).toBe(true);
    expect(shouldAskAi("ایجنت حواست هست؟")).toBe(true);
    expect(shouldAskAi("مجوکر اومد")).toBe(false);
    expect(shouldAskAi("این پیام برای جوکر نیستم")).toBe(true);
  });

  it("uses the requested stylized Agent display name", () => {
    expect(AI_NAME).toBe("𝔸𝕘𝕖𝕟𝕥");
  });

  it("uses the exact requested greeting on activation", () => {
    expect(AI_GREETING).toBe("👀 سـلام رڣـقـاے مـن در خـدمـتـم");
  });

  it("removes accidental speaker prefixes and repairs punctuation spacing", () => {
    expect(cleanAiReply("Agent: قربون شماها.حرف زدن باهاتون خوبه")).toBe("قربون شماها. حرف زدن باهاتون خوبه");
    expect(cleanAiReply("𝔸𝕘𝕖𝕟𝕥: سلام رفیق ، خوبی؟")).toBe("سلام رفیق، خوبی؟");
    expect(cleanAiReply("جانم رفقای من، در خدمتم!")).toBe("جانم رفقای من، در خدمتم!");
    expect(cleanAiReply("لینک: https://deviceframes.com/\nبعدی: https://playmockup.com/frames")).toBe("لینک: https://deviceframes.com/\nبعدی: https://playmockup.com/frames");
  });

  it("does not interrupt ordinary friend conversation", () => {
    expect(shouldAskAi("امروز خیلی خوش گذشت")).toBe(false);
    expect(shouldAskAi("   ")).toBe(false);
  });

  it("always answers a reply to an AI message, even without a question or mention", () => {
    expect(shouldAskAi("مرسی، بیشتر توضیح بده", true)).toBe(true);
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
    expect(aiTapRequestId("message-a")).not.toBe(aiTapRequestId("message-b"));
  });
});
