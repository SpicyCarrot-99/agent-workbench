export type CliEngineId = 'claude' | 'codex' | 'agy' | 'gemini' | 'mock';
export type RolePermission = 'readonly' | 'readwrite';
export type EffortLevel = 'low' | 'medium' | 'high' | 'xhigh' | 'max';

export interface RoleAvatar {
  kind: 'preset' | 'emoji' | 'image';
  value: string;
  bgColor: string;
}

export interface Role {
  id: string;
  name: string;
  avatar: RoleAvatar;
  themeColor: string;
  permission: RolePermission;
  summary: string;
  systemPrompt: string;
  cliEngine: CliEngineId;
  model: string;
  effort?: EffortLevel;
  isBuiltin: boolean;
  sortOrder: number;
  createdAt: string;
  updatedAt: string;
}

export type SessionStatus = 'active' | 'completed' | 'archived';
export type ApprovalMode = 'standard' | 'bypass' | 'interactive';

export interface CommandApproval {
  id: string;
  command: string;
  cwd: string;
  reason?: string;
}

export interface Session {
  id: string;
  title: string;
  status: SessionStatus;
  projectPath: string;
  gitBranch?: string;
  worktreePath?: string;
  primaryRoleId?: string;
  primaryCliEngine: CliEngineId;
  primaryModel: string;
  primaryEffort?: EffortLevel;
  approvalMode: ApprovalMode;
  externalSessionId?: string;
  externalSessionEngine?: CliEngineId;
  externalSessionProjectPath?: string;
  contextUsedTokens: number;
  contextLimitTokens: number;
  activeSnapshotId?: string;
  createdAt: string;
  updatedAt: string;
}

export type TurnStatus = 'running' | 'completed' | 'failed' | 'cancelled';

export interface Turn {
  id: string;
  sessionId: string;
  userMessageId: string;
  status: TurnStatus;
  activeWave: number;
  startedAt: string;
  finishedAt?: string;
}

export interface MentionRef {
  roleId: string;
  roleName: string;
  startOffset: number;
  endOffset: number;
}

export interface AttachmentRef {
  id: string;
  name: string;
  mimeType: string;
  sizeBytes: number;
  localPath: string;
  previewUrl?: string;
}

export interface Message {
  id: string;
  sessionId: string;
  turnId: string;
  role: 'user' | 'assistant' | 'system_divider';
  content: string;
  mentions: MentionRef[];
  attachments: AttachmentRef[];
  linkedRunIds: string[];
  isCompacted: boolean;
  createdAt: string;
}

export type RunStatus = 'queued' | 'running' | 'completed' | 'failed' | 'cancelled';

export interface ChangedFileStat {
  path: string;
  additions: number;
  deletions: number;
}

export interface RunWorktree {
  repoRoot: string;
  baseCommit: string;
  relativeProjectPath: string;
  state: 'pending' | 'ready' | 'cleanup_pending' | 'applied';
}

export interface AgentRun {
  id: string;
  sessionId: string;
  turnId: string;
  parentRunId?: string;
  depth: number;
  batchIndex: number;
  roleId?: string;
  roleNameSnapshot: string;
  permissionSnapshot: RolePermission;
  cliEngine: CliEngineId;
  model: string;
  taskInstruction: string;
  status: RunStatus;
  liveActivity?: string;
  finalSummary: string;
  changedFiles: ChangedFileStat[];
  worktree?: RunWorktree;
  logFilePath: string;
  inputTokens: number;
  outputTokens: number;
  costUsd?: number;
  tokensPerSec?: number;
  exitCode?: number;
  errorMessage?: string;
  startedAt: string;
  finishedAt?: string;
}

export interface ModelOption {
  id: string;
  label: string;
  contextLimitTokens: number;
  source?: 'preset' | 'cli' | 'custom';
  verified?: boolean;
  verifiedAt?: string;
  lastError?: string;
  updatedAt?: string;
}

export type AuthStatus = 'ready' | 'unauthenticated' | 'missing';

export interface CLIAdapterConfig {
  engineId: CliEngineId;
  displayName: string;
  enabled: boolean;
  executablePath: string;
  invocationType: 'native_exe' | 'node_script' | 'cmd_shim' | 'mock';
  defaultModel: string;
  availableModels: ModelOption[];
  extraArgs: string[];
  timeoutMs: number;
  detectedVersion?: string;
  authStatus: AuthStatus;
  sandboxSupported?: boolean;
  lastHealthCheckAt?: string;
  catalogSource?: 'preset' | 'cli' | 'mixed';
  catalogUpdatedAt?: string;
  catalogVersion?: string;
  catalogError?: string;
}

export interface ContextSnapshot {
  id: string;
  sessionId: string;
  summaryMarkdown: string;
  coveredUntilMessageId: string;
  tokenCount: number;
  createdAt: string;
}

export interface RecentProject {
  path: string;
  name: string;
  lastUsedAt: string;
}

export interface TeamHandoff {
  id: string;
  sessionId: string;
  turnId: string;
  round: number;
  sequence: number;
  fromRole: string;
  toRole: string;
  sourceRunId?: string;
  targetRunId?: string;
  summary: string;
  status: 'delivered' | 'consumed' | 'cancelled' | 'failed';
  createdAt: string;
}

export interface SessionStateHydration {
  session: Session;
  messages: Message[];
  runs: AgentRun[];
  handoffs: TeamHandoff[];
  activeTurn: Turn | null;
  snapshot: ContextSnapshot | null;
}
