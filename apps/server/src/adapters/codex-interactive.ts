import fs from 'node:fs';
import { captureGitStatusMap, collectChangedFiles, spawnLineProcess, type ResolvedBinary } from './win-proc.js';
import type { CliRunRequest, CliRunResult, NormalizedEvent } from './types.js';

export async function runInteractiveCodex(
  bin: ResolvedBinary, req: CliRunRequest, mcpOptions: string[], prompt: string,
  emit: (event: NormalizedEvent) => void, signal: AbortSignal
): Promise<CliRunResult> {
  const before = await captureGitStatusMap(req.cwd);
  const control = new AbortController();
  const abort = () => control.abort();
  signal.addEventListener('abort', abort, { once: true });
  if (signal.aborted) abort();
  const args = [...bin.prefixArgs, 'app-server', '--listen', 'stdio://', ...mcpOptions];
  let threadId: string | undefined;
  let text = '';
  let error = '';
  let diagnostics = '';
  let completed = false;
  let started = false;

  const { child, done } = spawnLineProcess({
    command: bin.command, args, cwd: req.cwd, env: req.codexMcp?.env, keepStdinOpen: true,
    timeoutMs: req.timeoutMs, abortSignal: control.signal,
    onStderrLine(line) {
      diagnostics += line + '\n';
      fs.appendFileSync(req.logFilePath, '[STDERR] ' + line + '\n');
    },
    onStdoutLine(line) {
      fs.appendFileSync(req.logFilePath, line + '\n');
      let message;
      try { message = JSON.parse(line); } catch { return; }
      if (message.method && message.id !== undefined) {
        const params = message.params ?? {};
        if (message.method === 'item/commandExecution/requestApproval' && params.threadId === threadId && typeof params.command === 'string') {
          void req.requestCommandApproval?.({
            command: params.command, cwd: typeof params.cwd === 'string' ? params.cwd : req.cwd, reason: params.reason ?? undefined
          }).then((accepted) => send({ id: message.id, result: { decision: accepted ? 'accept' : 'decline' } }),
            () => send({ id: message.id, result: { decision: 'decline' } }));
        } else if (message.method === 'item/fileChange/requestApproval' || message.method === 'item/commandExecution/requestApproval') {
          send({ id: message.id, result: { decision: 'decline' } });
        } else {
          send({ id: message.id, error: { code: -32601, message: 'Unsupported server request' } });
        }
        return;
      }
      if (message.error && message.id !== undefined) {
        error = String(message.error.message ?? message.error);
        control.abort();
      } else if (message.id === 1) {
        send({ method: 'initialized' });
        send({ id: 2, method: req.resumeSessionId ? 'thread/resume' : 'thread/start', params: {
          ...(req.resumeSessionId ? { threadId: req.resumeSessionId, excludeTurns: true } : { ephemeral: req.depth > 0 }),
          ...(req.model && req.model !== 'auto' ? { model: req.model } : {}),
          cwd: req.cwd, approvalPolicy: 'on-request', approvalsReviewer: 'user', sandbox: 'workspace-write'
        } });
      } else if (message.id === 2) {
        threadId = message.result?.thread?.id;
        if (!threadId) { error = 'Codex 未返回会话 ID'; control.abort(); return; }
        emit({ type: 'session_id', externalSessionId: threadId });
        send({ id: 3, method: 'turn/start', params: {
          threadId, input: [{ type: 'text', text: prompt }, ...(req.imagePaths ?? []).map((path) => ({ type: 'localImage', path }))]
        } });
      } else if (message.id === 3) {
        started = true;
      } else if (message.method === 'item/agentMessage/delta') {
        const delta = message.params?.delta;
        if (typeof delta === 'string') { text += delta; emit({ type: 'text_delta', text: delta }); }
      } else if (message.method === 'turn/completed' && message.params?.threadId === threadId) {
        const turn = message.params.turn;
        completed = turn?.status === 'completed';
        if (!completed) error = turn?.error?.message || 'Codex 执行未完成';
        control.abort();
      }
    }
  });
  function send(message: object) {
    if (child.stdin?.writable && !control.signal.aborted) child.stdin.write(JSON.stringify(message) + '\n');
  }
  send({ id: 1, method: 'initialize', params: { clientInfo: { name: 'agent_workbench', title: 'Agent Workbench', version: '0.1.0' } } });
  try {
    await done;
    return {
      exitCode: completed ? 0 : 1, finalText: text, externalSessionId: threadId, inputTokens: 0, outputTokens: 0,
      changedFiles: await collectChangedFiles(req.cwd, before),
      errorMessage: completed ? undefined : (error || diagnostics.trim() || 'Codex 交互进程已结束'),
      mcpStartupFailed: !started && /required MCP servers? failed.*workbench/i.test(error + diagnostics)
    };
  } finally {
    signal.removeEventListener('abort', abort);
  }
}
