import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import type { WorkbenchRepo } from '../db/repo.js';
import type { OrchestratorEngine } from './engine.js';
import type { EventBus } from './event-bus.js';

export class Automations {
  constructor(private db: DatabaseSync, private repo: WorkbenchRepo, private engine: OrchestratorEngine, private bus: EventBus) {
    db.exec("CREATE TABLE IF NOT EXISTS automations (id TEXT PRIMARY KEY, name TEXT NOT NULL, session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE, steps TEXT NOT NULL, minutes INTEGER, next_at INTEGER, status TEXT NOT NULL DEFAULT 'idle')");
    db.exec("UPDATE automations SET status = 'interrupted' WHERE status = 'running'");
  }

  list() {
    return this.db.prepare('SELECT id, name, session_id AS sessionId, steps, minutes, next_at AS nextAt, status FROM automations ORDER BY name').all()
      .map((row) => ({
        id: String(row.id), name: String(row.name), sessionId: String(row.sessionId), status: String(row.status),
        minutes: typeof row.minutes === 'number' ? row.minutes : null,
        nextAt: typeof row.nextAt === 'number' ? row.nextAt : null,
        steps: JSON.parse(String(row.steps)) as string[]
      }));
  }

  create(input: { name?: unknown; sessionId?: unknown; steps?: unknown; minutes?: unknown }) {
    const name = typeof input.name === 'string' ? input.name.trim() : '';
    const steps = Array.isArray(input.steps) ? input.steps.filter((step): step is string => typeof step === 'string').map((step) => step.trim()).filter(Boolean) : [];
    const minutes = input.minutes == null ? null : Number(input.minutes);
    if (!name || name.length > 100 || !steps.length || steps.length > 10 || steps.some((step) => step.length > 10000) ||
      typeof input.sessionId !== 'string' || !this.repo.getSession(input.sessionId) ||
      (minutes !== null && (!Number.isInteger(minutes) || minutes < 1 || minutes > 525600))) {
      throw new Error('请检查名称、任务、执行步骤与间隔分钟数');
    }
    this.db.prepare('INSERT INTO automations (id, name, session_id, steps, minutes, next_at) VALUES (?, ?, ?, ?, ?, ?)')
      .run(randomUUID(), name, input.sessionId, JSON.stringify(steps), minutes, minutes === null ? null : Date.now() + minutes * 60000);
  }

  remove(id: string) {
    const row = this.list().find((item) => item.id === id);
    if (row?.status === 'running') throw new Error('流水线正在运行');
    this.db.prepare('DELETE FROM automations WHERE id = ?').run(id);
  }

  tick() {
    for (const item of this.list()) {
      if (typeof item.nextAt === 'number' && item.nextAt <= Date.now() && item.status !== 'running') {
        try { this.trigger(String(item.id)); } catch { /* A busy project will be retried on the next tick. */ }
      }
    }
  }

  trigger(id: string) {
    const item = this.list().find((row) => row.id === id);
    if (!item) throw new Error('流水线不存在');
    const sessionId = String(item.sessionId);
    const busy = this.db.prepare("SELECT 1 FROM automations WHERE session_id = ? AND status = 'running'").get(sessionId);
    if (busy || this.engine.isSessionLocked(sessionId)) throw new Error('该任务正在执行');
    const nextAt = typeof item.minutes === 'number' ? Date.now() + item.minutes * 60000 : null;
    this.db.prepare("UPDATE automations SET status = 'running', next_at = ? WHERE id = ?").run(nextAt, id);
    void this.runSteps(sessionId, item.steps).then(
      () => this.setStatus(id, 'completed'),
      () => this.setStatus(id, 'failed')
    );
  }

  private setStatus(id: string, status: string) {
    this.db.prepare('UPDATE automations SET status = ? WHERE id = ?').run(status, id);
  }

  private async runSteps(sessionId: string, steps: string[]) {
    for (const content of steps) {
      let unsubscribe = () => {};
      const finished = new Promise<boolean>((resolve) => {
        unsubscribe = this.bus.subscribeSession(sessionId, undefined, (_, event) => {
          if (event.type === 'turn.completed' || event.type === 'turn.failed' || event.type === 'turn.cancelled') resolve(event.type === 'turn.completed');
        });
      });
      try {
        await this.engine.startTurn({ sessionId, content, mentions: [], attachments: [], executionApprovalMode: 'standard' });
        if (!await finished) throw new Error('流水线步骤执行失败');
        await new Promise<void>((resolve) => setImmediate(resolve));
      } finally {
        unsubscribe();
      }
    }
  }
}
