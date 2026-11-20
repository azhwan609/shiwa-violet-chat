type ReadinessWaiter = (ready: boolean) => void;

/** Gates outbound events until a Supabase Realtime channel is joined. */
export class RealtimeReadinessGate {
  private ready = false;
  private closed = false;
  private readonly waiters = new Set<ReadinessWaiter>();

  update(status: string): void {
    if (status === "SUBSCRIBED") {
      this.ready = true;
      this.closed = false;
      this.resolveWaiters(true);
    } else if (status === "CHANNEL_ERROR" || status === "TIMED_OUT") {
      this.ready = false;
    } else if (status === "CLOSED") {
      this.close();
    }
  }

  wait(timeoutMs: number): Promise<boolean> {
    if (this.ready) return Promise.resolve(true);
    if (this.closed) return Promise.resolve(false);

    return new Promise((resolve) => {
      let settled = false;
      const finish: ReadinessWaiter = (ready) => {
        if (settled) return;
        settled = true;
        clearTimeout(timeout);
        this.waiters.delete(finish);
        resolve(ready);
      };
      const timeout = setTimeout(() => finish(false), timeoutMs);
      this.waiters.add(finish);
    });
  }

  close(): void {
    this.ready = false;
    this.closed = true;
    this.resolveWaiters(false);
  }

  private resolveWaiters(ready: boolean): void {
    for (const waiter of this.waiters) waiter(ready);
  }
}
