import { describe, expect, it } from "vitest";
import { chatReducer, expiryFor, nextProxyState, type ChatMessage } from "@/lib/chat-state";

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

describe("vpn button", () => {
  it("goes Direct → Connecting, and back to Direct from Connected", () => {
    expect(nextProxyState("direct")).toBe("connecting");
    expect(nextProxyState("connected")).toBe("direct");
  });
});
