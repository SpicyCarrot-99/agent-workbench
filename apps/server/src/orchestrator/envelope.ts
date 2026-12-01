import type { AgentRun, DelegateResultEnvelope } from '@workbench/shared';

const MAX_SUMMARY_CHARS = 3200; // ~1500 tokens

export function buildDelegateEnvelope(run: AgentRun): DelegateResultEnvelope {
  let summary = (run.finalSummary || '').trim();
  if (summary.length > MAX_SUMMARY_CHARS) {
    const head = summary.slice(0, 1800);
    const tail = summary.slice(-1100);
    summary = `${head}\n\n...[中间内容已裁剪，完整日志见 ${run.logFilePath}]...\n\n${tail}`;
  }
  return {
    role: run.roleNameSnapshot,
    runId: run.id,
    status: run.status,
    summary,
    changedFiles: run.changedFiles,
    logFilePath: run.logFilePath,
    errorMessage: run.errorMessage
  };
}
