import fs from 'node:fs';
import path from 'node:path';
import type { AdapterProbeResult, CliAdapter, CliRunRequest, CliRunResult, NormalizedEvent } from './types.js';
import { captureGitStatusMap, collectChangedFiles, resolveWindowsCli, runQuickCommand, spawnLineProcess } from './win-proc.js';

export class ClaudeAdapter implements CliAdapter {
  readonly engineId = 'claude' as const;

  async probe(executableOverride?: string): Promise<AdapterProbeResult> {
    const bin = resolveWindowsCli('claude', executableOverride);
    if (!bin) {
      return { engineId: 'claude', executablePath: '', invocationType: 'native_exe', authStatus: 'missing' };
    }
    const ver = await runQuickCommand(bin.command, [...bin.prefixArgs, '--version'], undefined, 4000);
    return {
      engineId: 'claude',
      executablePath: bin.rawPath,
      invocationType: bin.invocationType,
      detectedVersion: ver.code === 0 ? ver.stdout.trim() : undefined,
      authStatus: ver.code === 0 ? 'ready' : 'unauthenticated'
    };
  }

  async run(req: CliRunRequest, emit: (ev: NormalizedEvent) => void, abortSignal: AbortSignal): Promise<CliRunResult> {
    const bin = resolveWindowsCli('claude', req.executableOverride);
    if (!bin) {
      return { exitCode: 1, finalText: '', inputTokens: 0, outputTokens: 0, changedFiles: [], errorMessage: 'Claude Code 未安装或路径无效' };
    }

    fs.mkdirSync(req.tmpDir, { recursive: true });
    fs.mkdirSync(path.dirname(req.logFilePath), { recursive: true });
    const emptyMcpPath = path.join(req.tmpDir, 'empty-mcp.json');
    if (!fs.existsSync(emptyMcpPath)) {
      fs.writeFileSync(emptyMcpPath, '{"mcpServers":{}}', 'utf8');
    }

    const args = [
      ...bin.prefixArgs,
      '-p',
      '--output-format', 'stream-json',
      '--verbose',
      '--include-partial-messages'
    ];
    if (req.model && req.model !== 'auto') args.push('--model', req.model);
    if (req.effort) args.push('--effort', req.effort);
    if (req.resumeSessionId) args.push('--resume', req.resumeSessionId);
    if (req.depth >= 1) args.push('--no-session-persistence');
    if (req.systemPrompt) {
      args.push('--append-system-prompt', req.systemPrompt, '--system-prompt-snapshot', 'off');
    }

    if (req.permission === 'readonly') {
      args.push(
        '--permission-mode', 'plan',
        '--tools', req.verifyOnly ? '' : 'Read,Glob,Grep',
        '--strict-mcp-config',
        '--mcp-config', emptyMcpPath,
        '--permission-prompts', 'none',
        '--disable-slash-commands'
      );
    } else {
      if (req.approvalMode === 'bypass') {
        args.push('--dangerously-skip-permissions');
      } else {
        args.push('--permission-mode', 'acceptEdits', '--permission-prompts', 'none');
      }
      if (req.mcpConfigPath) {
        args.push('--mcp-config', req.mcpConfigPath);
      }
      if (req.allowedTools?.length) {
        args.push('--allowedTools', req.allowedTools.join(','));
      }
    }

    if (req.permission === 'readwrite' && req.extraArgs?.length) args.push(...req.extraArgs);

    const gitBefore = req.permission === 'readwrite' ? await captureGitStatusMap(req.cwd) : new Map();
    let finalText = '';
    let externalSessionId: string | undefined;
    let inputTokens = 0;
    let outputTokens = 0;
    let costUsd: number | undefined;
    let errText = '';

    const { done } = spawnLineProcess({
      command: bin.command,
      args,
      cwd: req.cwd,
      stdinText: req.prompt,
      timeoutMs: req.timeoutMs,
      abortSignal,
      onStdoutLine: (line) => {
        fs.appendFileSync(req.logFilePath, line + '\n', 'utf8');
        emit({ type: 'raw_line', line });
        try {
          const obj = JSON.parse(line);
          if (obj.session_id && !externalSessionId) {
            externalSessionId = obj.session_id;
            emit({ type: 'session_id', externalSessionId: obj.session_id });
          }
          if (obj.type === 'stream_event' && obj.event) {
            const ev = obj.event;
            if (ev.type === 'content_block_delta') {
              if (ev.delta?.type === 'text_delta' && ev.delta.text) {
                finalText += ev.delta.text;
                emit({ type: 'text_delta', text: ev.delta.text });
              } else if (ev.delta?.type === 'thinking_delta' && ev.delta.thinking) {
                emit({ type: 'thinking_delta', text: ev.delta.thinking });
                emit({ type: 'log', text: ev.delta.thinking, kind: 'thinking' });
              }
            } else if (ev.type === 'content_block_start' && ev.content_block?.type === 'tool_use') {
              const toolName = ev.content_block.name || 'tool';
              emit({ type: 'activity', text: `正在调用 ${toolName}` });
              emit({ type: 'log', text: `\n[tool_use] ${toolName}\n`, kind: 'tool' });
            }
          }
          if (obj.usage) {
            inputTokens = (obj.usage.input_tokens || 0) + (obj.usage.cache_creation_input_tokens || 0) + (obj.usage.cache_read_input_tokens || 0);
            outputTokens = obj.usage.output_tokens || 0;
            if (typeof obj.total_cost_usd === 'number') costUsd = obj.total_cost_usd;
            emit({ type: 'usage', inputTokens, outputTokens, costUsd });
          }
          if (!finalText && typeof obj.result === 'string' && obj.result) {
            finalText = obj.result;
            emit({ type: 'text_delta', text: obj.result });
          }
        } catch {
          // ignore non-json line
        }
      },
      onStderrLine: (line) => {
        fs.appendFileSync(req.logFilePath, `[STDERR] ${line}\n`, 'utf8');
        errText += line + '\n';
        emit({ type: 'log', text: line + '\n', kind: 'stderr' });
        if (/permission|denied|not allowed/i.test(line)) {
          emit({ type: 'permission_denied', detail: line });
        }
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
      costUsd,
      changedFiles,
      errorMessage: exitCode !== 0 ? (errText.trim() || `Claude exited with code ${exitCode}`) : undefined
    };
  }
}
