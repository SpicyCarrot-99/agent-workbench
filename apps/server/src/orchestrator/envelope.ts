import type { AgentRun, DelegateResultEnvelope } from '@workbench/shared';

const MAX_SUMMARY_CHARS = 3200; // ~1500 tokens
const MAX_FILE_PATH_CHARS = 1200;
export const MAX_HANDOFF_SUMMARY_CHARS = 1800;

export function truncateHandoffSummary(text: string, sourceRunId?: string, limit = MAX_HANDOFF_SUMMARY_CHARS): string {
  const clean = (text || '').trim();
  if (clean.length <= limit) return clean;
  const headLen = Math.floor(limit * 0.6);
  const tailLen = Math.max(200, limit - headLen - 60);
  const ref = sourceRunId ? `（来源 ${sourceRunId}）` : '';
  return `${clean.slice(0, headLen)}\n\n...[交接摘要已截断${ref}]...\n\n${clean.slice(-tailLen)}`;
}

export function buildDelegateEnvelope(run: AgentRun): DelegateResultEnvelope {
  let summary = (run.finalSummary || '').trim();
  if (summary.length > MAX_SUMMARY_CHARS) {
    const head = summary.slice(0, 1800);
    const tail = summary.slice(-1100);
    summary = `${head}\n\n...[中间内容已裁剪，完整日志见 ${run.logFilePath}]...\n\n${tail}`;
  }
  let filePathChars = 0;
  const changedFiles = run.changedFiles.filter((file) => {
    filePathChars += file.path.length + 10;
    return filePathChars <= MAX_FILE_PATH_CHARS;
  });
  return {
    role: run.roleNameSnapshot,
    runId: run.id,
    status: run.status,
    summary,
    changedFiles,
    pendingWorktree: run.worktree?.state === 'ready' || undefined,
    logFilePath: run.logFilePath,
    errorMessage: run.errorMessage?.slice(0, MAX_SUMMARY_CHARS)
  };
}
