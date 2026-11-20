import { describe, expect, it } from "vitest";
import { RealtimeReadinessGate } from "@/lib/realtime-readiness";

describe("RealtimeReadinessGate", () => {
  it("resolves waiting sends when the channel is subscribed", async () => {
    const gate = new RealtimeReadinessGate();
    const ready = gate.wait(100);

    gate.update("SUBSCRIBED");

    await expect(ready).resolves.toBe(true);
    await expect(gate.wait(100)).resolves.toBe(true);
  });

  it("waits through a transient channel error and resolves after reconnect", async () => {
    const gate = new RealtimeReadinessGate();
    gate.update("CHANNEL_ERROR");
    const ready = gate.wait(100);

    gate.update("SUBSCRIBED");

    await expect(ready).resolves.toBe(true);
  });

  it("resolves pending sends as unavailable when the channel closes", async () => {
    const gate = new RealtimeReadinessGate();
    const ready = gate.wait(100);

    gate.update("CLOSED");

    await expect(ready).resolves.toBe(false);
    await expect(gate.wait(100)).resolves.toBe(false);
  });

  it("returns unavailable when subscription does not arrive before timeout", async () => {
    const gate = new RealtimeReadinessGate();

    await expect(gate.wait(1)).resolves.toBe(false);
  });
});
