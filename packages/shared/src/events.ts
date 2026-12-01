import type { AgentRun, ChangedFileStat, CliEngineId, RunStatus, SessionStatus, TeamHandoff, TurnStatus } from './models.js';

export interface DelegateTaskItem {
  role: string;
  instruction: string;
  files?: string[];
  fromRole?: string;
  sourceRunId?: string;
  handoffSummary?: string;
}

export interface DelegatePayload {
  mode: 'parallel' | 'serial';
  tasks: DelegateTaskItem[];
}

export interface DelegateResultEnvelope {
  role: string;
  runId: string;
  status: RunStatus;
  summary: string;
  changedFiles: ChangedFileStat[];
  pendingWorktree?: boolean;
  limitReached?: boolean;
  logFilePath: string;
  errorMessage?: string;
}

export type SessionSseEvent =
  | {
      type: 'turn.started';
      sessionId: string;
      turnId: string;
      userMessageId: string;
      startedAt: string;
    }
  | {
      type: 'turn.completed' | 'turn.failed' | 'turn.cancelled';
      sessionId: string;
      turnId: string;
      status: TurnStatus;
      finishedAt: string;
      errorMessage?: string;
    }
  | {
      type: 'run.started';
      sessionId: string;
      turnId: string;
      run: AgentRun;
    }
  | {
      type: 'run.status';
      sessionId: string;
      turnId: string;
      runId: string;
      status: RunStatus;
      liveActivity?: string;
    }
  | {
      type: 'run.completed' | 'run.failed' | 'run.cancelled' | 'run.worktree.updated';
      sessionId: string;
      turnId: string;
      run: AgentRun;
    }
  | {
      type: 'message.created';
      sessionId: string;
      turnId: string;
      messageId: string;
      role: 'assistant' | 'system_divider';
      content: string;
      linkedRunIds?: string[];
    }
  | {
      type: 'message.delta';
      sessionId: string;
      turnId: string;
      messageId: string;
      delta: string;
    }
  | {
      type: 'run.log.delta';
      sessionId: string;
      turnId: string;
      runId: string;
      delta: string;
      kind: 'thinking' | 'tool' | 'stderr' | 'info';
    }
  | {
      type: 'run.result.delta';
      sessionId: string;
      turnId: string;
      runId: string;
      delta: string;
    }
  | {
      type: 'metrics.usage';
      sessionId: string;
      turnId: string;
      runId: string;
      tokensPerSec: number;
      contextUsedTokens: number;
      contextLimitTokens: number;
      estimated?: boolean;
    }
  | {
      type: 'permission.denied';
      sessionId: string;
      turnId: string;
      runId: string;
      cliEngine: CliEngineId;
      detail: string;
    }
  | {
      type: 'handoff.created' | 'handoff.updated';
      sessionId: string;
      turnId: string;
      handoff: TeamHandoff;
    };

export type GlobalSseEvent =
  | {
      type: 'session.updated';
      sessionId: string;
      status: SessionStatus;
      hasRunningTurn: boolean;
      hasError?: boolean;
      title?: string;
      updatedAt: string;
    }
  | {
      type: 'turn.status';
      sessionId: string;
      turnId: string;
      status: TurnStatus;
    };
