import type { DelegatePayload } from '@workbench/shared';

/**
 * Line-prefix fence state machine:
 * Buffers lines starting with ``` until we know whether it's a ```delegate block.
 * Non-delegate text is flushed immediately; ```delegate blocks are captured silently.
 */
export class DelegateStreamFilter {
  private buffer = '';
  private inDelegateFence = false;
  private delegateBody = '';
  public readonly payloads: DelegatePayload[] = [];

  push(delta: string): string {
    this.buffer += delta;
    let out = '';

    while (true) {
      const nlIdx = this.buffer.indexOf('\n');
      if (nlIdx === -1) {
        // Hold partial line only if it could be a fence prefix
        if (!this.inDelegateFence && !this.buffer.startsWith('`')) {
          out += this.buffer;
          this.buffer = '';
        }
        break;
      }

      const line = this.buffer.slice(0, nlIdx + 1);
      this.buffer = this.buffer.slice(nlIdx + 1);
      const trimmed = line.trim();

      if (!this.inDelegateFence) {
        if (/^```delegate\b/i.test(trimmed)) {
          this.inDelegateFence = true;
          this.delegateBody = '';
        } else {
          out += line;
        }
      } else {
        if (trimmed === '```') {
          this.inDelegateFence = false;
          const parsed = parseDelegateJson(this.delegateBody);
          if (parsed) this.payloads.push(parsed);
          this.delegateBody = '';
        } else {
          this.delegateBody += line;
        }
      }
    }

    return out;
  }

  flush(): string {
    let out = '';
    if (this.inDelegateFence) {
      const parsed = parseDelegateJson(this.delegateBody);
      if (parsed) this.payloads.push(parsed);
      this.inDelegateFence = false;
      this.delegateBody = '';
    } else if (this.buffer) {
      out += this.buffer;
      this.buffer = '';
    }
    return out;
  }
}

export function parseDelegateJson(raw: string): DelegatePayload | null {
  const cleaned = raw.trim().replace(/,\s*([}\]])/g, '$1');
  try {
    const obj = JSON.parse(cleaned);
    if (!obj || !Array.isArray(obj.tasks) || obj.tasks.length === 0) return null;
    const mode = obj.mode === 'parallel' ? 'parallel' : 'serial';
    const tasks = obj.tasks
      .filter((t: any) => t && typeof t.role === 'string' && typeof t.instruction === 'string')
      .map((t: any) => ({
        role: t.role.trim(),
        instruction: t.instruction.trim(),
        files: Array.isArray(t.files) ? t.files.map(String) : undefined,
        fromRole: typeof (t.from_role ?? t.fromRole) === 'string' ? String(t.from_role ?? t.fromRole).trim() : undefined,
        sourceRunId: typeof (t.source_run_id ?? t.sourceRunId) === 'string' ? String(t.source_run_id ?? t.sourceRunId).trim() : undefined,
        handoffSummary: typeof (t.handoff_summary ?? t.handoffSummary) === 'string' ? String(t.handoff_summary ?? t.handoffSummary).trim() : undefined
      }));
    if (tasks.length === 0) return null;
    return { mode, tasks };
  } catch {
    return null;
  }
}
