import fs from 'node:fs';
import path from 'node:path';
import type { AdapterProbeResult, CliAdapter, CliRunRequest, CliRunResult, NormalizedEvent } from './types.js';
import { captureGitStatusMap, collectChangedFiles, resolveWindowsCli, runQuickCommand, spawnLineProcess } from './win-proc.js';

export class CodexAdapter implements CliAdapter {
  readonly engineId = 'codex' as const;

  async probe(executableOverride?: string): Promise<AdapterProbeResult> {
    const bin = resolveWindowsCli('codex', executableOverride);
    if (!bin) {
      return { engineId: 'codex', executablePath: '', invocationType: 'node_script', authStatus: 'missing' };
    }
    const ver = await runQuickCommand(bin.command, [...bin.prefixArgs, '--version'], undefined, 4000);
    return {
      engineId: 'codex',
      executablePath: bin.rawPath,
      invocationType: bin.invocationType,
      detectedVersion: ver.code === 0 ? ver.stdout.trim() : undefined,
      authStatus: ver.code === 0 ? 'ready' : 'unauthenticated'
    };
  }

  async run(req: CliRunRequest, emit: (ev: NormalizedEvent) => void, abortSignal: AbortSignal): Promise<CliRunResult> {
    const bin = resolveWindowsCli('codex', req.executableOverride);
    if (!bin) {
      return { exitCode: 1, finalText: '', inputTokens: 0, outputTokens: 0, changedFiles: [], errorMessage: 'Codex CLI 未安装或路径无效' };
    }
    fs.mkdirSync(path.dirname(req.logFilePath), { recursive: true });

    const args: string[] = [...bin.prefixArgs, 'exec'];
    if (req.resumeSessionId) {
      // codex exec resume does NOT support -C, -s, --approve-for-me, --color
      args.push('resume', '--json', '--skip-git-repo-check', '-m', req.model);
      if (req.permission === 'readonly') {
        args.push('-c', 'sandbox_mode="read-only"');
      } else if (req.approvalMode === 'bypass') {
        args.push('--dangerously-bypass-approvals-and-sandbox');
      } else {
        args.push('-c', 'sandbox_mode="workspace-write"');
      }
      if (req.depth >= 1) args.push('--ephemeral');
      if (req.imagePaths?.length) {
        for (const img of req.imagePaths) args.push('-i', img);
      }
      args.push(req.resumeSessionId, '-');
    } else {
      args.push('--json', '--color', 'never', '--skip-git-repo-check', '-C', req.cwd, '-m', req.model);
      if (req.permission === 'readonly') {
        args.push('-s', 'read-only');
      } else if (req.approvalMode === 'bypass') {
        args.push('--dangerously-bypass-approvals-and-sandbox');
      } else {
        args.push('-s', 'workspace-write', '--approve-for-me');
      }
      if (req.depth >= 1) args.push('--ephemeral');
      if (req.imagePaths?.length) {
        for (const img of req.imagePaths) args.push('-i', img);
      }
      if (req.extraArgs?.length) args.push(...req.extraArgs);
      args.push('-');
    }

    const fullPrompt = req.systemPrompt
      ? `<role_instructions>\n${req.systemPrompt}\n</role_instructions>\n\n${req.prompt}`
      : req.prompt;

    const gitBefore = req.permission === 'readwrite' ? await captureGitStatusMap(req.cwd) : new Map();
    let finalText = '';
    let externalSessionId: string | undefined;
    let inputTokens = 0;
    let outputTokens = 0;
    let errText = '';

    const { done } = spawnLineProcess({
      command: bin.command,
      args,
      cwd: req.cwd,
      stdinText: fullPrompt,
      timeoutMs: req.timeoutMs,
      abortSignal,
      onStdoutLine: (line) => {
        fs.appendFileSync(req.logFilePath, line + '\n', 'utf8');
        emit({ type: 'raw_line', line });
        try {
          const obj = JSON.parse(line);
          if (obj.type === 'thread.started' && obj.thread_id) {
            externalSessionId = obj.thread_id;
            emit({ type: 'session_id', externalSessionId: obj.thread_id });
          } else if (obj.type === 'item.completed' && obj.item) {
            const item = obj.item;
            if (item.type === 'agent_message' && item.text) {
              finalText += (finalText ? '\n' : '') + item.text;
              emit({ type: 'text_delta', text: item.text });
            } else if (item.type === 'reasoning' && item.text) {
              emit({ type: 'log', text: item.text + '\n', kind: 'thinking' });
            } else if (item.type === 'command_execution' || item.type === 'file_change') {
              const summary = `[${item.type}] ${item.command || item.file || ''}`.trim();
              emit({ type: 'activity', text: summary.slice(0, 60) });
              emit({ type: 'log', text: summary + '\n', kind: 'tool' });
            }
          } else if (obj.type === 'turn.completed' && obj.usage) {
            inputTokens = obj.usage.input_tokens || 0;
            outputTokens = obj.usage.output_tokens || 0;
            emit({ type: 'usage', inputTokens, outputTokens });
          }
        } catch {
          // ignore
        }
      },
      onStderrLine: (line) => {
        fs.appendFileSync(req.logFilePath, `[STDERR] ${line}\n`, 'utf8');
        errText += line + '\n';
        emit({ type: 'log', text: line + '\n', kind: 'stderr' });
      }
    });

    const exitCode = await done;
    const changedFiles = req.permission === 'readwrite' ? await collectChangedFiles(req.cwd, gitBefore) : [];
    return {
      exitCode,
      finalText,
      externalSessionId,
      inputTokens,
      outputTokens,
      changedFiles,
      errorMessage: exitCode !== 0 ? (errText.trim() || `Codex exited with code ${exitCode}`) : undefined
    };
  }
}
