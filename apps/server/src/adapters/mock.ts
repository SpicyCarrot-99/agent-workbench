import fs from 'node:fs';
import path from 'node:path';
import type { AdapterProbeResult, CliAdapter, CliRunRequest, CliRunResult, NormalizedEvent } from './types.js';

export class MockAdapter implements CliAdapter {
  readonly engineId = 'mock' as const;

  async probe(): Promise<AdapterProbeResult> {
    return {
      engineId: 'mock',
      executablePath: 'builtin://mock',
      invocationType: 'mock',
      detectedVersion: '1.0.0',
      authStatus: 'ready',
      sandboxSupported: true
    };
  }

  async run(req: CliRunRequest, emit: (ev: NormalizedEvent) => void, abortSignal: AbortSignal): Promise<CliRunResult> {
    fs.mkdirSync(path.dirname(req.logFilePath), { recursive: true });
    const sessionId = req.resumeSessionId || `mock-sess-${req.sessionId.slice(0, 6)}`;
    emit({ type: 'session_id', externalSessionId: sessionId });

    if (req.prompt.includes('__MOCK_FAIL__')) {
      emit({ type: 'log', text: '[Mock] 模拟网络/限流故障\n', kind: 'stderr' });
      return {
        exitCode: 1,
        finalText: '',
        externalSessionId: sessionId,
        inputTokens: 120,
        outputTokens: 0,
        changedFiles: [],
        errorMessage: 'Mock 模拟故障：上游模型限流 (429)'
      };
    }

    const chunks = [
      '收到，我来分析并推进这项任务。\n\n',
      req.permission === 'readonly'
        ? '当前处于**只读审查模式**，已安全读取上下文并整理结论如下：\n1. 架构边界清晰。\n2. 无阻塞性风险。'
        : '已完成对应模块的实现与自检，关键改动已就绪。'
    ];

    let finalText = '';
    for (const c of chunks) {
      if (abortSignal.aborted) {
        return { exitCode: 130, finalText, externalSessionId: sessionId, inputTokens: 150, outputTokens: 40, changedFiles: [], errorMessage: '已中止' };
      }
      emit({ type: 'activity', text: '正在生成分析与回复' });
      await new Promise((r) => setTimeout(r, 60));
      finalText += c;
      emit({ type: 'text_delta', text: c });
      fs.appendFileSync(req.logFilePath, JSON.stringify({ type: 'mock_delta', text: c }) + '\n', 'utf8');
    }

    emit({ type: 'usage', inputTokens: 320, outputTokens: 96 });
    return {
      exitCode: 0,
      finalText,
      externalSessionId: sessionId,
      inputTokens: 320,
      outputTokens: 96,
      changedFiles: []
    };
  }
}
