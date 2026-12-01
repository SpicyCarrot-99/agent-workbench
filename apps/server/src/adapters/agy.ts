import fs from 'node:fs';
import path from 'node:path';
import type { ModelOption } from '@workbench/shared';
import type { AdapterProbeResult, CliAdapter, CliRunRequest, CliRunResult, NormalizedEvent } from './types.js';
import { captureGitStatusMap, collectChangedFiles, killProcessTree, resolveWindowsCli, runQuickCommand, spawnLineProcess } from './win-proc.js';

export function parseAgyModelsOutput(stdout: string, now = new Date().toISOString()): ModelOption[] {
  const models: ModelOption[] = [];
  for (const raw of stdout.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || !line.includes('\t')) continue;
    const [id, ...rest] = line.split('\t');
    const cleanId = id.trim();
    const label = rest.join('\t').trim() || cleanId;
    if (!cleanId) continue;
    models.push({
      id: cleanId,
      label,
      contextLimitTokens: cleanId.startsWith('claude-') ? 200000 : 750000,
      source: 'cli',
      updatedAt: now
    });
  }
  return models;
}

export class AgyAdapter implements CliAdapter {
  readonly engineId = 'agy' as const;

  async probe(executableOverride?: string): Promise<AdapterProbeResult> {
    const bin = resolveWindowsCli('agy', executableOverride);
    if (!bin) {
      return { engineId: 'agy', executablePath: '', invocationType: 'native_exe', authStatus: 'missing' };
    }
    const ver = await runQuickCommand(bin.command, [...bin.prefixArgs, '--version'], undefined, 4000);
    return {
      engineId: 'agy',
      executablePath: bin.rawPath,
      invocationType: bin.invocationType,
      detectedVersion: ver.code === 0 ? ver.stdout.trim() : undefined,
      authStatus: ver.code === 0 ? 'ready' : 'unauthenticated',
      sandboxSupported: true
    };
  }

  async listModels(executableOverride?: string): Promise<ModelOption[]> {
    const bin = resolveWindowsCli('agy', executableOverride);
    if (!bin) throw new Error('Antigravity CLI (agy) 未安装');
    const res = await runQuickCommand(bin.command, [...bin.prefixArgs, 'models'], undefined, 8000);
    if (res.code !== 0) throw new Error(res.stderr.trim() || `agy models 失败 (${res.code})`);
    return parseAgyModelsOutput(res.stdout);
  }

  async run(req: CliRunRequest, emit: (ev: NormalizedEvent) => void, abortSignal: AbortSignal): Promise<CliRunResult> {
    const bin = resolveWindowsCli('agy', req.executableOverride);
    if (!bin) {
      return { exitCode: 1, finalText: '', inputTokens: 0, outputTokens: 0, changedFiles: [], errorMessage: 'Antigravity CLI (agy) 未安装或路径无效' };
    }
    fs.mkdirSync(req.tmpDir, { recursive: true });
    fs.mkdirSync(path.dirname(req.logFilePath), { recursive: true });

    const fullPrompt = req.systemPrompt
      ? `<role_instructions>\n${req.systemPrompt}\n</role_instructions>\n\n${req.prompt}`
      : req.prompt;

    let promptArg = fullPrompt;
    let tempPromptFile: string | undefined;
    const args: string[] = [
      ...bin.prefixArgs,
      '--output-format', 'stream-json',
      '--print-timeout', `${Math.max(10, Math.ceil(req.timeoutMs / 1000))}s`
    ];
    if (req.model && req.model !== 'auto') args.push('--model', req.model);
    if (req.effort) args.push('--effort', req.effort);
    if (req.resumeSessionId) args.push('-r', req.resumeSessionId);

    if (req.permission === 'readonly') {
      args.push('--mode', 'plan');
      if (req.sandboxSupported !== false) args.push('--sandbox');
    } else if (req.approvalMode === 'bypass') {
      args.push('--dangerously-skip-permissions');
    } else {
      args.push('--mode', 'accept-edits');
    }

    if (fullPrompt.length > 3500 || fullPrompt.includes('\n')) {
      tempPromptFile = path.join(req.tmpDir, `agy-prompt-${req.runId}.md`);
      fs.writeFileSync(tempPromptFile, fullPrompt, 'utf8');
      args.push('--add-dir', req.tmpDir);
      promptArg = `请读取并严格执行以下文件中的指令，不要在回复中提及该文件路径：${tempPromptFile}`;
    }

    args.push(`--print=${promptArg}`);
    if (req.permission === 'readwrite' && req.extraArgs?.length) args.push(...req.extraArgs);

    const gitBefore = req.permission === 'readwrite' ? await captureGitStatusMap(req.cwd) : new Map();
    let finalText = '';
    let externalSessionId: string | undefined;
    let inputTokens = 0;
    let outputTokens = 0;
    let errText = '';
    let resultReceived = false;
    let graceTimer: NodeJS.Timeout | undefined;

    const { child, done } = spawnLineProcess({
      command: bin.command,
      args,
      cwd: req.cwd,
      timeoutMs: req.timeoutMs,
      abortSignal,
      onStdoutLine: (line) => {
        fs.appendFileSync(req.logFilePath, line + '\n', 'utf8');
        emit({ type: 'raw_line', line });
        try {
          const obj = JSON.parse(line);
          if (obj.event === 'init' && obj.conversation_id) {
            externalSessionId = obj.conversation_id;
            emit({ type: 'session_id', externalSessionId: obj.conversation_id });
          } else if (obj.event === 'step_update' && obj.step_update) {
            const su = obj.step_update;
            if (su.text_delta) {
              finalText += su.text_delta;
              emit({ type: 'text_delta', text: su.text_delta });
            }
            if (su.step_type && su.step_type !== 'agent_response' && su.step_type !== 'user_input') {
              emit({ type: 'activity', text: `正在执行 ${su.step_type}` });
            }
            if (su.usage) {
              inputTokens = su.usage.input_tokens || inputTokens;
              outputTokens = su.usage.output_tokens || outputTokens;
              emit({ type: 'usage', inputTokens, outputTokens });
            }
          } else if (obj.event === 'result' && obj.result) {
            resultReceived = true;
            if (obj.result.conversation_id) {
              externalSessionId = obj.result.conversation_id;
              emit({ type: 'session_id', externalSessionId: obj.result.conversation_id });
            }
            if (!finalText && typeof obj.result.response === 'string') {
              finalText = obj.result.response;
              emit({ type: 'text_delta', text: obj.result.response });
            }
            if (obj.result.usage) {
              inputTokens = obj.result.usage.input_tokens || inputTokens;
              outputTokens = obj.result.usage.output_tokens || outputTokens;
              emit({ type: 'usage', inputTokens, outputTokens });
            }
            // agy --print may linger after printing result; reclaim after 2s grace
            graceTimer = setTimeout(() => {
              killProcessTree(child.pid);
            }, 2000);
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

    const rawExit = await done;
    if (graceTimer) clearTimeout(graceTimer);
    if (tempPromptFile && fs.existsSync(tempPromptFile)) {
      try { fs.unlinkSync(tempPromptFile); } catch { /* ignore */ }
    }

    const exitCode = resultReceived ? 0 : rawExit;
    const changedFiles = req.permission === 'readwrite' ? await collectChangedFiles(req.cwd, gitBefore) : [];
    return {
      exitCode,
      finalText,
      externalSessionId,
      inputTokens,
      outputTokens,
      changedFiles,
      errorMessage: exitCode !== 0 ? (errText.trim() || `agy exited with code ${exitCode}`) : undefined
    };
  }
}
