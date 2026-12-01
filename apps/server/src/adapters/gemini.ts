import fs from 'node:fs';
import path from 'node:path';
import type { AdapterProbeResult, CliAdapter, CliRunRequest, CliRunResult, NormalizedEvent } from './types.js';
import { captureGitStatusMap, collectChangedFiles, killProcessTree, resolveWindowsCli, runQuickCommand, spawnLineProcess } from './win-proc.js';

export class GeminiAdapter implements CliAdapter {
  readonly engineId = 'gemini' as const;

  async probe(executableOverride?: string): Promise<AdapterProbeResult> {
    const bin = resolveWindowsCli('gemini', executableOverride);
    if (!bin) {
      return { engineId: 'gemini', executablePath: '', invocationType: 'node_script', authStatus: 'missing' };
    }
    const ver = await runQuickCommand(bin.command, [...bin.prefixArgs, '--version'], undefined, 4000);
    return {
      engineId: 'gemini',
      executablePath: bin.rawPath,
      invocationType: bin.invocationType,
      detectedVersion: ver.code === 0 ? ver.stdout.trim() : undefined,
      // Probe auth cheaply by checking if ~/.gemini/oauth_creds.json exists
      authStatus: hasGeminiAuth() ? 'ready' : 'unauthenticated'
    };
  }

  async run(req: CliRunRequest, emit: (ev: NormalizedEvent) => void, abortSignal: AbortSignal): Promise<CliRunResult> {
    const bin = resolveWindowsCli('gemini', req.executableOverride);
    if (!bin) {
      return { exitCode: 1, finalText: '', inputTokens: 0, outputTokens: 0, changedFiles: [], errorMessage: 'Gemini CLI 未安装或路径无效' };
    }
    fs.mkdirSync(path.dirname(req.logFilePath), { recursive: true });

    const args: string[] = [
      ...bin.prefixArgs,
      '-p', 'Follow the instructions provided on stdin.',
      '-o', 'stream-json',
      '--skip-trust',
      '-m', req.model
    ];
    if (req.resumeSessionId) args.push('-r', req.resumeSessionId);
    if (req.permission === 'readonly') {
      args.push('--approval-mode', 'plan');
    } else if (req.approvalMode === 'bypass') {
      args.push('--approval-mode', 'yolo');
    } else {
      args.push('--approval-mode', 'auto_edit');
    }
    if (req.extraArgs?.length) args.push(...req.extraArgs);

    const fullPrompt = req.systemPrompt
      ? `<role_instructions>\n${req.systemPrompt}\n</role_instructions>\n\n${req.prompt}`
      : req.prompt;

    const gitBefore = req.permission === 'readwrite' ? await captureGitStatusMap(req.cwd) : new Map();
    let finalText = '';
    let externalSessionId: string | undefined;
    let inputTokens = 0;
    let outputTokens = 0;
    let errText = '';
    let unauthenticated = false;

    const { child, done } = spawnLineProcess({
      command: bin.command,
      args,
      cwd: req.cwd,
      stdinText: fullPrompt,
      timeoutMs: req.timeoutMs,
      abortSignal,
      onStdoutLine: (line) => {
        fs.appendFileSync(req.logFilePath, line + '\n', 'utf8');
        emit({ type: 'raw_line', line });
        if (line.includes('Opening authentication page')) {
          unauthenticated = true;
          killProcessTree(child.pid);
          return;
        }
        try {
          const obj = JSON.parse(line);
          if (obj.session_id && !externalSessionId) {
            externalSessionId = obj.session_id;
            emit({ type: 'session_id', externalSessionId: obj.session_id });
          }
          if (obj.type === 'message' && obj.role === 'assistant' && obj.content) {
            finalText += obj.content;
            emit({ type: 'text_delta', text: obj.content });
          } else if (obj.type === 'result' && obj.stats) {
            inputTokens = obj.stats.input_tokens || 0;
            outputTokens = obj.stats.output_tokens || 0;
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
    if (unauthenticated) {
      return {
        exitCode: 1,
        finalText: '',
        inputTokens: 0,
        outputTokens: 0,
        changedFiles: [],
        errorMessage: 'Gemini CLI 尚未登录认证，请先在终端运行 gemini 完成一次登录。'
      };
    }
    const changedFiles = req.permission === 'readwrite' ? await collectChangedFiles(req.cwd, gitBefore) : [];
    return {
      exitCode,
      finalText,
      externalSessionId,
      inputTokens,
      outputTokens,
      changedFiles,
      errorMessage: exitCode !== 0 ? (errText.trim() || `Gemini exited with code ${exitCode}`) : undefined
    };
  }
}

function hasGeminiAuth(): boolean {
  const home = process.env.USERPROFILE || process.env.HOME || '';
  if (!home) return false;
  return fs.existsSync(path.join(home, '.gemini', 'oauth_creds.json'));
}
