import crypto from 'node:crypto';
import path from 'node:path';
import type { ContextSnapshot, Message } from '@workbench/shared';
import type { CliAdapter } from '../adapters/types.js';
import type { WorkbenchRepo } from '../db/repo.js';

export async function compactSessionContext(params: {
  repo: WorkbenchRepo;
  adapter: CliAdapter;
  sessionId: string;
  dataDir: string;
  abortSignal: AbortSignal;
}): Promise<ContextSnapshot> {
  const { repo, adapter, sessionId, dataDir, abortSignal } = params;
  const session = repo.getSession(sessionId);
  if (!session) throw new Error('Session not found');

  const prevSnapshot = repo.getSnapshot(session.activeSnapshotId);
  const uncompacted = repo.listMessages(sessionId).filter((m) => !m.isCompacted && m.role !== 'system_divider');
  const runs = repo.listRuns(sessionId).filter((r) => r.status === 'completed' && r.finalSummary);

  const transcript = [
    prevSnapshot ? `## 早期归档摘要\n${prevSnapshot.summaryMarkdown}` : '',
    uncompacted.map((m) => `[${m.role}] ${m.content}`).join('\n\n'),
    runs.slice(-6).map((r) => `[子任务 ${r.roleNameSnapshot}] ${r.finalSummary.slice(0, 500)}`).join('\n')
  ].filter(Boolean).join('\n\n');

  const prompt = `请将以下会话历史压缩为精简、结构化的中文上下文快照（保留：1.核心目标 2.已完成改动与文件路径 3.关键技术决策 4.遗留问题与下一步），控制在 800 字以内：\n\n${transcript}`;

  const runId = `compact-${crypto.randomUUID().slice(0, 8)}`;
  const res = await adapter.run(
    {
      runId,
      sessionId,
      turnId: runId,
      cwd: session.projectPath,
      depth: 1,
      permission: 'readonly',
      approvalMode: 'standard',
      model: session.primaryModel,
      prompt,
      timeoutMs: 120000,
      tmpDir: path.join(dataDir, 'tmp'),
      logFilePath: path.join(dataDir, 'logs', `${runId}.jsonl`)
    },
    () => {},
    abortSignal
  );

  const summaryMarkdown = res.finalText.trim() || transcript.slice(0, 1500);
  const tokenCount = Math.ceil(summaryMarkdown.length / 2.5);
  const lastMsg = uncompacted[uncompacted.length - 1];
  const snap: ContextSnapshot = {
    id: `snap-${crypto.randomUUID().slice(0, 10)}`,
    sessionId,
    summaryMarkdown,
    coveredUntilMessageId: lastMsg?.id || '',
    tokenCount,
    createdAt: new Date().toISOString()
  };

  repo.createSnapshot(snap);
  repo.markMessagesCompacted(sessionId);

  const divider: Message = {
    id: `msg-${crypto.randomUUID().slice(0, 10)}`,
    sessionId,
    turnId: runId,
    role: 'system_divider',
    content: `以上上下文已压缩归档（保留约 ${tokenCount} Tokens 核心记忆）`,
    mentions: [],
    attachments: [],
    linkedRunIds: [],
    isCompacted: false,
    createdAt: new Date().toISOString()
  };
  repo.createMessage(divider);

  repo.updateSession(sessionId, {
    activeSnapshotId: snap.id,
    externalSessionId: undefined,
    externalSessionEngine: undefined,
    externalSessionProjectPath: undefined,
    contextUsedTokens: tokenCount
  });

  return snap;
}
