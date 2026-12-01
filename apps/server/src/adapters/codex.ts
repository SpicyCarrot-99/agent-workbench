import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import type { ModelOption } from '@workbench/shared';
import type { AdapterProbeResult, CliAdapter, CliRunRequest, CliRunResult, NormalizedEvent } from './types.js';
import { captureGitStatusMap, collectChangedFiles, killProcessTree, resolveWindowsCli, runQuickCommand, spawnLineProcess } from './win-proc.js';
import { runInteractiveCodex } from './codex-interactive.js';

export function parseCodexModelList(payload: any, now = new Date().toISOString()): ModelOption[] {
  const list = payload?.result?.data;
  if (!Array.isArray(list)) return [];
  const models: ModelOption[] = [];
  for (const item of list) {
    if (!item || item.hidden === true || typeof item.id !== 'string') continue;
    models.push({
      id: item.id,
      label: typeof item.displayName === 'string' && item.displayName ? item.displayName : item.id,
      contextLimitTokens: 200000,
      source: 'cli',
      updatedAt: now
    });
  }
  return models;
}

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

  async listModels(executableOverride?: string): Promise<ModelOption[]> {
    const bin = resolveWindowsCli('codex', executableOverride);
    if (!bin) throw new Error('Codex CLI 未安装');
    return new Promise((resolve, reject) => {
      const child = spawn(bin.command, [...bin.prefixArgs, 'app-server', '--stdio'], {
        shell: false,
        windowsHide: true,
        detached: process.platform !== 'win32',
        env: { ...process.env, LANG: 'C.UTF-8', NO_COLOR: '1' }
      });
      let out = '';
      let err = '';
      let settled = false;
      const timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        killProcessTree(child.pid);
        reject(new Error(err.trim() || 'Codex model/list 超时'));
      }, 10000);

      child.stdout?.on('data', (chunk: Buffer) => {
        out += chunk.toString('utf8');
        for (const line of out.split(/\r?\n/)) {
          if (!line.includes('"id":2')) continue;
          try {
            const parsed = JSON.parse(line);
            if (parsed?.id === 2) {
              settled = true;
              clearTimeout(timer);
              killProcessTree(child.pid);
              resolve(parseCodexModelList(parsed));
              return;
            }
          } catch {
            // wait for complete line
          }
        }
      });
      child.stderr?.on('data', (chunk: Buffer) => { err += chunk.toString('utf8'); });
      child.on('error', (e) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        reject(e);
      });
      child.on('close', (code) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        reject(new Error(err.trim() || `Codex app-server 退出 (${code})`));
      });

      child.stdin?.write(JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'initialize',
        params: { clientInfo: { name: 'agent-workbench', version: '0.1.0' }, capabilities: {} }
      }) + '\n');
      setTimeout(() => {
        if (settled || child.killed) return;
        child.stdin?.write(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) + '\n');
        child.stdin?.write(JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'model/list', params: {} }) + '\n');
      }, 450);
    });
  }

  async run(req: CliRunRequest, emit: (ev: NormalizedEvent) => void, abortSignal: AbortSignal): Promise<CliRunResult> {
    const bin = resolveWindowsCli('codex', req.executableOverride);
    if (!bin) {
      return { exitCode: 1, finalText: '', inputTokens: 0, outputTokens: 0, changedFiles: [], errorMessage: 'Codex CLI 未安装或路径无效' };
    }
    fs.mkdirSync(path.dirname(req.logFilePath), { recursive: true });

    const mcp = req.depth === 0 && req.permission === 'readwrite' ? req.codexMcp : undefined;
    const modelArgs = req.model && req.model !== 'auto' ? ['-m', req.model] : [];
    const args: string[] = [...bin.prefixArgs, 'exec'];
    if (req.resumeSessionId) {
      // codex exec resume does NOT support -C, -s, --approve-for-me, --color
      args.push('resume', '--json', '--skip-git-repo-check', ...modelArgs);
      if (req.permission === 'readonly') {
        args.push('-c', 'sandbox_mode="read-only"', '-c', 'approval_policy="never"');
      } else if (req.approvalMode === 'bypass') {
        args.push('--dangerously-bypass-approvals-and-sandbox');
      } else {
        args.push('-c', 'sandbox_mode="workspace-write"');
      }
      if (req.depth >= 1) args.push('--ephemeral');
      if (req.imagePaths?.length) {
        for (const img of req.imagePaths) args.push('-i', img);
      }
    } else {
      args.push('--json', '--color', 'never', '--skip-git-repo-check', '-C', req.cwd, ...modelArgs);
      if (req.permission === 'readonly') {
        args.push('-s', 'read-only', '-c', 'approval_policy="never"');
      } else if (req.approvalMode === 'bypass') {
        args.push('--dangerously-bypass-approvals-and-sandbox');
      } else {
        args.push('--approve-for-me');
      }
      if (req.depth >= 1) args.push('--ephemeral');
      if (req.imagePaths?.length) {
        for (const img of req.imagePaths) args.push('-i', img);
      }
      if (req.permission === 'readwrite' && req.extraArgs?.length) args.push(...req.extraArgs);
    }
    const mcpOptions: string[] = [];
    if (mcp) {
      // Pass credentials in the child environment, outside arguments and MCP logs.
      const fields = [
        `command=${JSON.stringify(process.execPath)}`,
        `args=[${JSON.stringify(mcp.bridgePath)}]`,
        `env_vars=${JSON.stringify(Object.keys(mcp.env))}`,
        'required=true',
        'supports_parallel_tool_calls=true',
        `tool_timeout_sec=${mcp.toolTimeoutSec}`,
        // Only the Workbench callbacks are preapproved; resumed exec cannot use --approve-for-me.
        'tools={call_role={approval_mode="approve"},call_roles={approval_mode="approve"}}'
      ];
      mcpOptions.push('-c', `mcp_servers.workbench={${fields.join(',')}}`);
    }
    args.push(...mcpOptions);
    if (req.resumeSessionId) args.push(req.resumeSessionId);
    args.push('-');

    const fullPrompt = req.systemPrompt
      ? `<role_instructions>\n${req.systemPrompt}\n</role_instructions>\n\n${req.prompt}`
      : req.prompt;
    if (req.permission === 'readwrite' && req.approvalMode === 'interactive' && req.requestCommandApproval) {
      return runInteractiveCodex(bin, req, mcpOptions, fullPrompt, emit, abortSignal);
    }

    const gitBefore = req.permission === 'readwrite' ? await captureGitStatusMap(req.cwd) : new Map();
    let finalText = '';
    let externalSessionId: string | undefined;
    let inputTokens = 0;
    let outputTokens = 0;
    let errText = '';
    let eventError = '';
    let hasCompletedItem = false;

    const { done } = spawnLineProcess({
      command: bin.command,
      args,
      cwd: req.cwd,
      env: mcp?.env,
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
            hasCompletedItem = true;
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
          } else if (obj.type === 'turn.failed' || obj.type === 'error') {
            eventError += (obj.error?.message || obj.message || '') + '\n';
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
    const errors = (errText + eventError).trim();
    const mcpStartupFailed = Boolean(mcp && !hasCompletedItem && /workbench/i.test(errors) &&
      /required MCP servers? failed|MCP (?:client|server).*(?:fail|timed out|not found|disabled)|mcp_servers\.workbench|invalid.*config/i.test(errors));
    return {
      exitCode,
      finalText,
      externalSessionId,
      inputTokens,
      outputTokens,
      changedFiles,
      mcpStartupFailed,
      errorMessage: exitCode !== 0 ? (errors || `Codex exited with code ${exitCode}`) : undefined
    };
  }
}
