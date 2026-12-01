import type { GlobalSseEvent, SessionSseEvent } from '@workbench/shared';

type Listener<T> = (id: number, event: T) => void;

export class EventBus {
  private seq = 1;
  private readonly sessionListeners = new Map<string, Set<Listener<SessionSseEvent>>>();
  private readonly globalListeners = new Set<Listener<GlobalSseEvent>>();
  private readonly history = new Map<string, Array<{ id: number; event: SessionSseEvent }>>();

  emitSession(sessionId: string, event: SessionSseEvent): void {
    const id = this.seq++;
    const buf = this.history.get(sessionId) || [];
    buf.push({ id, event });
    if (buf.length > 200) buf.shift();
    this.history.set(sessionId, buf);

    const set = this.sessionListeners.get(sessionId);
    if (set) {
      for (const fn of set) fn(id, event);
    }
  }

  emitGlobal(event: GlobalSseEvent): void {
    const id = this.seq++;
    for (const fn of this.globalListeners) fn(id, event);
  }

  subscribeSession(sessionId: string, lastEventId: number | undefined, fn: Listener<SessionSseEvent>): () => void {
    if (lastEventId !== undefined && Number.isFinite(lastEventId)) {
      const buf = this.history.get(sessionId) || [];
      for (const item of buf) {
        if (item.id > lastEventId) fn(item.id, item.event);
      }
    }
    let set = this.sessionListeners.get(sessionId);
    if (!set) {
      set = new Set();
      this.sessionListeners.set(sessionId, set);
    }
    set.add(fn);
    return () => {
      set?.delete(fn);
    };
  }

  subscribeGlobal(fn: Listener<GlobalSseEvent>): () => void {
    this.globalListeners.add(fn);
    return () => {
      this.globalListeners.delete(fn);
    };
  }
}
