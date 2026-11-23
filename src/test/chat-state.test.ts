import { describe, expect, it } from "vitest";
import { chatReducer, expiryFor, type ChatMessage } from "@/lib/chat-state";
import { retryBackoffMs } from "@/lib/shiwa.functions";

const msg = (over: Partial<ChatMessage> = {}): ChatMessage => ({
  id: "a",
  from: "me",
  kind: "text",
  text: "hi",
  createdAt: 1000,
  status: "queued",
  ...over,
});

describe("outbox", () => {
  it("shows a sent message immediately as queued, then marks it delivered", () => {
    const queued = chatReducer([], { type: "enqueue", message: msg() });
    expect(queued[0]?.status).toBe("queued");
    expect(chatReducer(queued, { type: "delivered", id: "a" })[0]?.status).toBe("sent");
  });
  it("deduplicates the same message arriving through broadcast and database changes", () => {
    const queued = chatReducer([], { type: "enqueue", message: msg() });
    expect(chatReducer(queued, { type: "enqueue", message: msg({ from: "them" }) })).toHaveLength(
      1,
    );
  });
  it("keeps messages received while the initial history is still loading", () => {
    const live = chatReducer([], {
      type: "enqueue",
      message: msg({ id: "live", from: "them", status: "sent", createdAt: 2_000 }),
    });

    const hydrated = chatReducer(live, {
      type: "hydrate",
      messages: [msg({ id: "history", status: "sent", createdAt: 1_000 })],
    });

    expect(hydrated.map((message) => message.id)).toEqual(["history", "live"]);
  });
  it("keeps a seen receipt when history sync returns the same message as sent", () => {
    const hydrated = chatReducer([msg({ status: "seen" })], {
      type: "hydrate",
      messages: [msg({ status: "sent" })],
    });

    expect(hydrated[0]?.status).toBe("seen");
  });
  it("keeps seen receipts when a late persistence acknowledgement arrives", () => {
    const seen = chatReducer([msg({ status: "seen" })], { type: "delivered", id: "a" });
    expect(seen[0]?.status).toBe("seen");
  });
});

describe("self-destruct timer", () => {
  it("removes a 10-second message once 10 seconds have passed", () => {
    const m = msg({ expiresAt: expiryFor(1000, 10) });
    expect(chatReducer([m], { type: "expire", now: 10_999 })).toHaveLength(1);
    expect(chatReducer([m], { type: "expire", now: 11_000 })).toHaveLength(0);
  });
  it("never expires messages when the timer is off", () => {
    expect(expiryFor(1000, 0)).toBeUndefined();
  });
});

describe("outbox retry timing", () => {
  it("uses capped exponential backoff", () => {
    expect([0, 1, 2, 3, 4].map((attempt) => retryBackoffMs(attempt))).toEqual([
      350, 700, 1_400, 2_800, 5_000,
    ]);
  });

  it("treats negative attempt values as the first attempt", () => {
    expect(retryBackoffMs(-1)).toBe(350);
  });
});

describe("invite reset", () => {
  it("clear removes every previous message from the chat", async () => {
    const { chatReducer } = await import("@/lib/chat-state");
    const state = chatReducer([], {
      type: "enqueue",
      message: { id: "a", from: "me", kind: "text", text: "old", createdAt: 1, status: "sent" },
    });
    expect(state).toHaveLength(1);
    expect(chatReducer(state, { type: "clear" })).toEqual([]);
  });
});
