import type { ApprovalMode, AuthStatus, ChangedFileStat, CliEngineId, EffortLevel, RolePermission } from '@workbench/shared';

export interface AdapterProbeResult {
  engineId: CliEngineId;
  executablePath: string;
  invocationType: 'native_exe' | 'node_script' | 'cmd_shim' | 'mock';
  detectedVersion?: string;
  authStatus: AuthStatus;
  sandboxSupported?: boolean;
}

export interface CliRunRequest {
  runId: string;
  sessionId: string;
  turnId: string;
  cwd: string;
  depth: number;
  permission: RolePermission;
  approvalMode: ApprovalMode;
  model: string;
  effort?: EffortLevel;
  systemPrompt?: string;
  prompt: string;
  resumeSessionId?: string;
  mcpConfigPath?: string;
  allowedTools?: string[];
  imagePaths?: string[];
  timeoutMs: number;
  extraArgs?: string[];
  executableOverride?: string;
  sandboxSupported?: boolean;
  tmpDir: string;
  logFilePath: string;
}

export type NormalizedEvent =
  | { type: 'session_id'; externalSessionId: string }
  | { type: 'text_delta'; text: string }
  | { type: 'thinking_delta'; text: string }
  | { type: 'activity'; text: string }
  | { type: 'log'; text: string; kind: 'thinking' | 'tool' | 'stderr' | 'info' }
  | { type: 'usage'; inputTokens: number; outputTokens: number; costUsd?: number; estimated?: boolean }
  | { type: 'permission_denied'; detail: string }
  | { type: 'raw_line'; line: string };

export interface CliRunResult {
  exitCode: number;
  finalText: string;
  externalSessionId?: string;
  inputTokens: number;
  outputTokens: number;
  costUsd?: number;
  changedFiles: ChangedFileStat[];
  errorMessage?: string;
}

export interface CliAdapter {
  readonly engineId: CliEngineId;
  probe(executableOverride?: string): Promise<AdapterProbeResult>;
  run(
    req: CliRunRequest,
    emit: (ev: NormalizedEvent) => void,
    abortSignal: AbortSignal
  ): Promise<CliRunResult>;
}
