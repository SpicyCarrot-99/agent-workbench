import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type {
  AgentRun,
  AttachmentRef,
  CliEngineId,
  CommandApproval,
  DelegatePayload,
  DelegateResultEnvelope,
  MentionRef,
  Message,
  Role,
  RolePermission,
  RunWorktree,
  Session,
  TeamHandoff,
  Turn
} from '@workbench/shared';
import type { CliAdapter, CliRunRequest, CliRunResult, NormalizedEvent } from '../adapters/types.js';
import type { WorkbenchRepo } from '../db/repo.js';
import { buildDelegateEnvelope, MAX_HANDOFF_SUMMARY_CHARS, truncateHandoffSummary } from './envelope.js';
import type { EventBus } from './event-bus.js';
import { DelegateStreamFilter } from './parser.js';
import { RunWorktrees } from './worktrees.js';

export interface StartTurnInput {
  sessionId: string;
  content: string;
  mentions: MentionRef[];
  attachments: AttachmentRef[];
  primaryCliEngine?: CliEngineId;
  primaryModel?: string;
  approvalMode?: Session['approvalMode'];
  executionApprovalMode?: Session['approvalMode'];
}

interface McpAttempt {
  session: Session;
  parentRunId: string;
  assistantMessageId: string;
  batchIndex: number;
  pending: Set<Promise<AgentRun>>;
  delegated: boolean;
  signal: AbortSignal;
  worktreePlan?: Promise<RunWorktree | undefined>;
}

export const MAX_HANDOFF_ROUNDS = 6;
export const MAX_TURN_DELEGATIONS = 12;

interface TurnBudget {
  delegationCount: number;
  handoffRound: number;
  sequence: number;
}

export class OrchestratorEngine {
  private readonly sessionLocks = new Set<string>();
  private readonly activeRunAborts = new Map<string, AbortController>();
  private readonly activeTurnAborts = new Map<string, AbortController>();
  private readonly activeMcpAttempts = new Map<string, McpAttempt>();
  private readonly turnBudgets = new Map<string, TurnBudget>();
  private readonly pendingApprovals = new Map<string, { sessionId: string; approval: CommandApproval; resolve: (decision: boolean) => void }>();
  private readonly worktrees: RunWorktrees;
  private readonly directWrites = new Map<string, Promise<unknown>>();
  private readonly worktreeOperations = new Map<string, Promise<unknown>>();
  private readonly maxHandoffRounds: number;
  private readonly maxTurnDelegations: number;

  constructor(
    private readonly repo: WorkbenchRepo,
    private readonly adapters: Record<CliEngineId, CliAdapter>,
    private readonly bus: EventBus,
    private readonly dataDir: string,
    private readonly internalToken: string,
    private serverPort = 4311,
    limits?: { maxHandoffRounds?: number; maxTurnDelegations?: number }
  ) {
    this.worktrees = new RunWorktrees(dataDir);
    this.maxHandoffRounds = limits?.maxHandoffRounds ?? MAX_HANDOFF_ROUNDS;
    this.maxTurnDelegations = limits?.maxTurnDelegations ?? MAX_TURN_DELEGATIONS;
  }

  bindServerPort(port: number): void {
    this.serverPort = port;
  }

  cancelAll(): void {
    for (const controller of this.activeTurnAborts.values()) controller.abort();
    for (const controller of this.activeRunAborts.values()) controller.abort();
  }

  isSessionLocked(sessionId: string): boolean {
    return this.sessionLocks.has(sessionId);
  }

  listApprovals(sessionId: string): CommandApproval[] {
    return [...this.pendingApprovals.values()].filter((item) => item.sessionId === sessionId).map((item) => item.approval);
  }

  decideApproval(sessionId: string, id: string, approved: boolean): boolean {
    const pending = this.pendingApprovals.get(id);
    if (!pending || pending.sessionId !== sessionId) return false;
    pending.resolve(approved);
    return true;
  }

  private requestApproval(sessionId: string, request: Omit<CommandApproval, 'id'>, signal: AbortSignal): Promise<boolean> {
    if (signal.aborted) return Promise.resolve(false);
    return new Promise((resolve) => {
      const id = crypto.randomUUID();
      const deny = () => complete(false);
      const timer = setTimeout(deny, 120000);
      const complete = (decision: boolean) => {
        clearTimeout(timer);
        signal.removeEventListener('abort', deny);
        this.pendingApprovals.delete(id);
        resolve(decision);
      };
      signal.addEventListener('abort', deny, { once: true });
      this.pendingApprovals.set(id, { sessionId, approval: { id, ...request }, resolve: complete });
    });
  }

  cancelRun(runId: string): boolean {
    const ctrl = this.activeRunAborts.get(runId);
    if (ctrl) {
      ctrl.abort();
      return true;
    }
    return false;
  }

  cancelTurn(turnId: string): boolean {
    const ctrl = this.activeTurnAborts.get(turnId);
    if (ctrl) {
      ctrl.abort();
      return true;
    }
    return false;
  }

  async startTurn(input: StartTurnInput): Promise<{ turn: Turn; userMessage: Message }> {
    const session = this.repo.getSession(input.sessionId);
    if (!session) throw new Error('Session not found');
    if (this.sessionLocks.has(session.id)) {
      throw new Error('当前任务正在执行中，请等待完成或先中止');
    }

    // Apply optional overrides & invalidate externalSessionId if engine changed
    const nextEngine = input.primaryCliEngine ?? session.primaryCliEngine;
    const nextModel = input.primaryModel ?? session.primaryModel;
    const nextApproval = input.approvalMode ?? session.approvalMode;
    const engineChanged = nextEngine !== session.primaryCliEngine;

    const updatedSession = this.repo.updateSession(session.id, {
      primaryCliEngine: nextEngine,
      primaryModel: nextModel,
      approvalMode: nextApproval,
      ...(engineChanged
        ? { externalSessionId: undefined, externalSessionEngine: undefined, externalSessionProjectPath: undefined }
        : {})
    })!;

    const turnId = `turn-${crypto.randomUUID().slice(0, 10)}`;
    const now = new Date().toISOString();

    const userMessage: Message = {
      id: `msg-${crypto.randomUUID().slice(0, 10)}`,
      sessionId: session.id,
      turnId,
      role: 'user',
      content: input.content,
      mentions: input.mentions,
      attachments: input.attachments,
      linkedRunIds: [],
      isCompacted: false,
      createdAt: now
    };
    this.repo.createMessage(userMessage);

    // Auto-title on first user message
    if (updatedSession.title === '新任务' && input.content.trim()) {
      const autoTitle = input.content.trim().replace(/\s+/g, ' ').slice(0, 28);
      this.repo.updateSession(session.id, { title: autoTitle });
    }

    const turn: Turn = {
      id: turnId,
      sessionId: session.id,
      userMessageId: userMessage.id,
      status: 'running',
      activeWave: 0,
      startedAt: now
    };
    this.repo.createTurn(turn);

    this.sessionLocks.add(session.id);
    const turnAbort = new AbortController();
    this.activeTurnAborts.set(turnId, turnAbort);
    this.turnBudgets.set(turnId, { delegationCount: 0, handoffRound: 0, sequence: 0 });

    this.bus.emitSession(session.id, {
      type: 'turn.started',
      sessionId: session.id,
      turnId,
      userMessageId: userMessage.id,
      startedAt: now
    });
    this.bus.emitGlobal({
      type: 'session.updated',
      sessionId: session.id,
      status: updatedSession.status,
      hasRunningTurn: true,
      title: this.repo.getSession(session.id)?.title,
      updatedAt: now
    });

    // Run asynchronously
    const executionSession = input.executionApprovalMode ? { ...updatedSession, approvalMode: input.executionApprovalMode } : updatedSession;
    void this.executeTurn(executionSession, turn, userMessage, turnAbort).finally(() => {
      this.sessionLocks.delete(session.id);
      this.activeTurnAborts.delete(turnId);
      this.turnBudgets.delete(turnId);
    });

    return { turn, userMessage };
  }

  private async executeTurn(
    session: Session,
    turn: Turn,
    userMessage: Message,
    turnAbort: AbortController
  ): Promise<void> {
    try {
      const roles = this.repo.listRoles();
      const primaryRole = session.primaryRoleId ? this.repo.getRole(session.primaryRoleId) : null;

      // Check leading single @Role direct route
      const trimmed = userMessage.content.trim();
      const isLeadingSingleMention =
        userMessage.mentions.length === 1 &&
        userMessage.mentions[0].startOffset <= 1 &&
        trimmed.startsWith(`@${userMessage.mentions[0].roleName}`);

      if (isLeadingSingleMention) {
        const targetRole = roles.find((r) => r.id === userMessage.mentions[0].roleId || r.name === userMessage.mentions[0].roleName);
        if (targetRole) {
          const cleanInstruction = trimmed.slice(targetRole.name.length + 1).trim() || trimmed;
          const run = await this.runSingleAgent({
            session,
            turnId: turn.id,
            depth: 1,
            batchIndex: 1,
            role: targetRole,
            instruction: this.buildContextualPrompt(session, cleanInstruction, userMessage.attachments),
            attachments: userMessage.attachments,
            abortSignal: turnAbort.signal
          });

          const assistantMsg: Message = {
            id: `msg-${crypto.randomUUID().slice(0, 10)}`,
            sessionId: session.id,
            turnId: turn.id,
            role: 'assistant',
            content: '',
            mentions: [],
            attachments: [],
            linkedRunIds: [run.id],
            isCompacted: false,
            createdAt: new Date().toISOString()
          };
          this.repo.createMessage(assistantMsg);
          this.bus.emitSession(session.id, {
            type: 'message.created',
            sessionId: session.id,
            turnId: turn.id,
            messageId: assistantMsg.id,
            role: 'assistant',
            content: '',
            linkedRunIds: [run.id]
          });

          const finalStatus = turnAbort.signal.aborted ? 'cancelled' : run.status === 'failed' ? 'failed' : 'completed';
          this.finishTurn(session.id, turn.id, finalStatus, run.errorMessage);
          return;
        }
      }

      const permission = primaryRole?.permission ?? 'readwrite';
      const teamRoles = roles.filter((role) => permission === 'readwrite' || role.permission === 'readonly');
      let useMcp = permission === 'readwrite' && (session.primaryCliEngine === 'claude' || session.primaryCliEngine === 'codex');
      const basePrompt = this.buildContextualPrompt(session, userMessage.content, userMessage.attachments);

      const assistantMsgId = `msg-${crypto.randomUUID().slice(0, 10)}`;
      const assistantMsg: Message = {
        id: assistantMsgId,
        sessionId: session.id,
        turnId: turn.id,
        role: 'assistant',
        content: '',
        mentions: [],
        attachments: [],
        linkedRunIds: [],
        isCompacted: false,
        createdAt: new Date().toISOString()
      };
      this.repo.createMessage(assistantMsg);
      this.bus.emitSession(session.id, {
        type: 'message.created',
        sessionId: session.id,
        turnId: turn.id,
        messageId: assistantMsgId,
        role: 'assistant',
        content: '',
        linkedRunIds: []
      });

      const roleDirectory = teamRoles.map((r) => `- @${r.name} [${r.permission === 'readonly' ? '只读' : '可写'}]: ${r.summary}`).join('\n');
      const mcpGuide = `用 Workbench 工具委派被 @ 提及的职位。单项任务用 \`call_role(role, instruction)\`，多个独立任务放进 \`call_roles(tasks)\` 并行。\n若存在前后依赖（如 A 产出后由 B 评审再回传 A 修订），必须等前置调用返回后再派发下一棒，并在参数中带上 \`from_role\`、\`source_run_id\`（回执中的 runId）与 \`handoff_summary\`。\n可用职位：\n${roleDirectory}`;
      const delegateGuide = `如果需要调度团队职位协助，请先简述分工计划，然后在回复末尾输出一个 \`\`\`delegate 代码块并立即结束本轮输出（等待系统回传结果后再继续）：\n\`\`\`delegate\n{"mode":"parallel","tasks":[{"role":"职位名","instruction":"具体任务","from_role":"可选来源职位","source_run_id":"可选来源编号","handoff_summary":"可选交接摘要"}]}\n\`\`\`\n可用职位：\n${roleDirectory}`;
      const delegatePrompt = `${basePrompt}\n\n## 团队调度规范\n${delegateGuide}`;
      let currentPrompt = useMcp ? `${basePrompt}\n\n## 团队调度规范\n${mcpGuide}` : delegatePrompt;
      let accumulatedAssistantText = '';

      for (let wave = 0; wave < this.maxHandoffRounds + 1; wave++) {
        if (turnAbort.signal.aborted) break;
        this.repo.updateTurn(turn.id, { activeWave: wave + 1 });

        const latestSession = { ...this.repo.getSession(session.id)!, approvalMode: session.approvalMode };
        const canResume =
          Boolean(latestSession.externalSessionId) &&
          latestSession.externalSessionEngine === latestSession.primaryCliEngine &&
          latestSession.externalSessionProjectPath === latestSession.projectPath;

        const filter = new DelegateStreamFilter();
        const runId = `run-${crypto.randomUUID().slice(0, 10)}`;
        const adapter = this.adapters[latestSession.primaryCliEngine] || this.adapters.mock;
        const adapterCfg = this.repo.getAdapter(latestSession.primaryCliEngine);
        let mcpConfigPath: string | undefined;
        let codexMcp: CliRunRequest['codexMcp'];
        let mcpAttempt: McpAttempt | undefined;
        if (useMcp) {
          const bridgePath = path.resolve(import.meta.dirname, '..', 'mcp', 'bridge.mjs');
          const env: Record<string, string> = {
            WORKBENCH_API_URL: `http://127.0.0.1:${this.serverPort}`,
            WORKBENCH_INTERNAL_TOKEN: this.internalToken,
            WORKBENCH_SESSION_ID: session.id,
            WORKBENCH_TURN_ID: turn.id,
            WORKBENCH_PARENT_RUN_ID: runId,
            ...(process.env.WORKBENCH_BUNDLED_SERVER === '1' ? { ELECTRON_RUN_AS_NODE: '1' } : {})
          };
          if (latestSession.primaryCliEngine === 'codex') {
            const roleTimeoutMs = Math.max(600000, ...teamRoles.map((role) => this.repo.getAdapter(role.cliEngine)?.timeoutMs ?? 0));
            codexMcp = { bridgePath, env, toolTimeoutSec: Math.ceil(roleTimeoutMs / 1000) + 30 };
          } else {
            const tmpDir = path.join(this.dataDir, 'tmp');
            fs.mkdirSync(tmpDir, { recursive: true });
            mcpConfigPath = path.join(tmpDir, `mcp-${runId}.json`);
            fs.writeFileSync(mcpConfigPath, JSON.stringify({
              mcpServers: { workbench: { command: process.execPath, args: [bridgePath], env } }
            }), { encoding: 'utf8', mode: 0o600 });
          }
          mcpAttempt = {
            session: latestSession, parentRunId: runId, assistantMessageId: assistantMsgId, batchIndex: wave + 1,
            pending: new Set(), delegated: false, signal: turnAbort.signal
          };
          this.activeMcpAttempts.set(turn.id, mcpAttempt);
        }

        const mainRes = await this.executeMainWave({
          session: latestSession,
          turnId: turn.id,
          runId,
          adapter,
          permission,
          executableOverride: adapterCfg?.executablePath,
          sandboxSupported: adapterCfg?.sandboxSupported,
          timeoutMs: adapterCfg?.timeoutMs ?? 600000,
          extraArgs: adapterCfg?.extraArgs,
          systemPrompt: primaryRole?.systemPrompt,
          prompt: currentPrompt,
          resumeSessionId: canResume ? latestSession.externalSessionId : undefined,
          mcpConfigPath,
          codexMcp,
          allowedTools: mcpConfigPath ? ['mcp__workbench__call_role', 'mcp__workbench__call_roles'] : undefined,
          imagePaths: userMessage.attachments.filter((a) => a.mimeType.startsWith('image/')).map((a) => a.localPath),
          abortSignal: turnAbort.signal,
          onTextDelta: (delta) => {
            const visible = filter.push(delta);
            if (visible) {
              accumulatedAssistantText += visible;
              this.bus.emitSession(session.id, {
                type: 'message.delta',
                sessionId: session.id,
                turnId: turn.id,
                messageId: assistantMsgId,
                delta: visible
              });
            }
          }
        }).finally(async () => {
          if (mcpAttempt) {
            this.activeMcpAttempts.delete(turn.id);
            await Promise.allSettled(mcpAttempt.pending);
          }
          if (mcpConfigPath) {
            try { fs.unlinkSync(mcpConfigPath); } catch { /* already removed */ }
          }
        });

        if (codexMcp && mainRes.mcpStartupFailed && !mcpAttempt?.delegated && !turnAbort.signal.aborted) {
          useMcp = false;
          currentPrompt = delegatePrompt;
          wave--;
          continue;
        }

        const tail = filter.flush();
        if (tail) {
          accumulatedAssistantText += tail;
          this.bus.emitSession(session.id, {
            type: 'message.delta',
            sessionId: session.id,
            turnId: turn.id,
            messageId: assistantMsgId,
            delta: tail
          });
        }

        if (mainRes.externalSessionId) {
          this.repo.updateSession(session.id, {
            externalSessionId: mainRes.externalSessionId,
            externalSessionEngine: latestSession.primaryCliEngine,
            externalSessionProjectPath: latestSession.projectPath
          });
        }

        this.repo.updateMessageContent(assistantMsgId, accumulatedAssistantText);

        if (mainRes.exitCode !== 0 && !turnAbort.signal.aborted) {
          this.finishTurn(session.id, turn.id, 'failed', mainRes.errorMessage);
          return;
        }

        if (filter.payloads.length === 0 || mcpAttempt?.delegated || turnAbort.signal.aborted) {
          break;
        }

        // Execute delegated sub-runs from delegate blocks
        const envelopes: DelegateResultEnvelope[] = [];
        for (const payload of filter.payloads) {
          const waveRuns = await this.executeDelegatePayload(latestSession, turn.id, wave + 1, payload, teamRoles, turnAbort.signal, assistantMsgId);
          for (const r of waveRuns) {
            envelopes.push(buildDelegateEnvelope(r));
          }
        }

        currentPrompt = `以下是被调度职位的执行结果汇总，请继续完成后续工作或给出最终答复：\n\n${JSON.stringify(envelopes, null, 2)}`;
      }

      this.finishTurn(session.id, turn.id, turnAbort.signal.aborted ? 'cancelled' : 'completed');
    } catch (err) {
      this.finishTurn(session.id, turn.id, 'failed', err instanceof Error ? err.message : String(err));
    }
  }

  private async executeDelegatePayload(
    session: Session,
    turnId: string,
    batchIndex: number,
    payload: DelegatePayload,
    roles: Role[],
    abortSignal: AbortSignal,
    assistantMessageId: string
  ): Promise<AgentRun[]> {
    const tasks = payload.tasks.flatMap((item) => {
      const role = roles.find((r) => r.name === item.role);
      return role ? [{
        role,
        instruction: item.instruction,
        fromRole: item.fromRole,
        sourceRunId: item.sourceRunId,
        handoffSummary: item.handoffSummary
      }] : [];
    });
    const isolateWrites = payload.mode === 'parallel' && tasks.filter((task) => task.role.permission === 'readwrite').length > 1;
    const worktree = isolateWrites ? await this.worktrees.plan(session.projectPath) : undefined;
    const run = (task: typeof tasks[number]) => this.executeDelegatedTask({
      session,
      turnId,
      assistantMessageId,
      batchIndex,
      role: task.role,
      instruction: task.instruction,
      fromRole: task.fromRole,
      sourceRunId: task.sourceRunId,
      handoffSummary: task.handoffSummary,
      abortSignal,
      worktree: task.role.permission === 'readwrite' ? worktree : undefined
    });
    if (abortSignal.aborted) return [];
    if (payload.mode === 'parallel' && (!isolateWrites || worktree)) {
      return Promise.all(tasks.map(run));
    }
    const results: AgentRun[] = [];
    for (const task of tasks) {
      if (abortSignal.aborted) break;
      results.push(await run(task));
    }
    return results;
  }

  async handleInternalMcpDelegate(params: {
    sessionId: string;
    turnId: string;
    parentRunId?: string;
    roleName: string;
    instruction: string;
    fromRole?: string;
    sourceRunId?: string;
    handoffSummary?: string;
  }): Promise<DelegateResultEnvelope> {
    const attempt = this.activeMcpAttempts.get(params.turnId);
    if (!attempt || attempt.session.id !== params.sessionId || attempt.parentRunId !== params.parentRunId || attempt.signal.aborted) {
      throw new Error('团队调度会话已结束或无效');
    }
    const role = this.repo.getRoleByName(params.roleName);
    if (!role) throw new Error(`未找到职位: ${params.roleName}`);

    attempt.delegated = true;
    const runTask = (worktree?: RunWorktree) => this.executeDelegatedTask({
      session: attempt.session,
      turnId: params.turnId,
      parentRunId: params.parentRunId,
      assistantMessageId: attempt.assistantMessageId,
      batchIndex: attempt.batchIndex,
      role,
      instruction: params.instruction,
      fromRole: params.fromRole,
      sourceRunId: params.sourceRunId,
      handoffSummary: params.handoffSummary,
      abortSignal: attempt.signal,
      worktree
    });
    const pending = role.permission === 'readonly' ? runTask() : this.runMcpWriter(attempt, runTask);
    attempt.pending.add(pending);
    try {
      const result = await pending;
      if ((result as any).limitReached) {
        return {
          role: role.name,
          runId: '',
          status: 'completed',
          summary: result.finalSummary,
          changedFiles: [],
          limitReached: true,
          logFilePath: ''
        };
      }
      return buildDelegateEnvelope(result);
    } finally {
      attempt.pending.delete(pending);
    }
  }

  private async executeDelegatedTask(params: {
    session: Session;
    turnId: string;
    parentRunId?: string;
    assistantMessageId?: string;
    batchIndex: number;
    role: Role;
    instruction: string;
    fromRole?: string;
    sourceRunId?: string;
    handoffSummary?: string;
    abortSignal: AbortSignal;
    worktree?: RunWorktree;
  }): Promise<AgentRun & { limitReached?: boolean }> {
    const budget = this.turnBudgets.get(params.turnId) ?? { delegationCount: 0, handoffRound: 0, sequence: 0 };
    this.turnBudgets.set(params.turnId, budget);

    const hasHandoffHint = Boolean(params.sourceRunId || params.fromRole || params.handoffSummary);
    if (budget.delegationCount >= this.maxTurnDelegations || (hasHandoffHint && budget.handoffRound >= this.maxHandoffRounds)) {
      return {
        id: '',
        sessionId: params.session.id,
        turnId: params.turnId,
        depth: 1,
        batchIndex: params.batchIndex,
        roleNameSnapshot: params.role.name,
        permissionSnapshot: params.role.permission,
        cliEngine: params.role.cliEngine,
        model: params.role.model,
        taskInstruction: params.instruction,
        status: 'completed',
        finalSummary: `已达到本轮团队协作上限（最多 ${this.maxHandoffRounds} 轮交接 / ${this.maxTurnDelegations} 次委派），请基于已有结果直接汇总答复，不要再派发新任务。`,
        changedFiles: [],
        logFilePath: '',
        inputTokens: 0,
        outputTokens: 0,
        startedAt: new Date().toISOString(),
        limitReached: true
      };
    }

    budget.delegationCount += 1;

    // Validate & resolve TeamHandoff if cross-role context is provided
    let handoff: TeamHandoff | undefined;
    let effectiveInstruction = params.instruction;
    if (hasHandoffHint) {
      const turnRuns = this.repo.listRuns(params.session.id).filter(
        (r) => r.turnId === params.turnId && r.status === 'completed'
      );
      let sourceRun = params.sourceRunId
        ? turnRuns.find((r) => r.id === params.sourceRunId)
        : undefined;
      if (!sourceRun && !params.sourceRunId && params.fromRole) {
        const matching = turnRuns.filter((r) => r.roleNameSnapshot === params.fromRole);
        sourceRun = matching[matching.length - 1];
      }

      const validFromRole = sourceRun?.roleNameSnapshot || (params.sourceRunId ? '主控' : params.fromRole || '主控');
      const rawSummary = sourceRun
        ? (params.handoffSummary ? `${params.handoffSummary}\n\n[源结论]\n${sourceRun.finalSummary}` : sourceRun.finalSummary)
        : (params.handoffSummary || '');
      const summary = truncateHandoffSummary(rawSummary, sourceRun?.id, MAX_HANDOFF_SUMMARY_CHARS);

      budget.handoffRound += 1;
      budget.sequence += 1;
      handoff = {
        id: `ho-${crypto.randomUUID().slice(0, 10)}`,
        sessionId: params.session.id,
        turnId: params.turnId,
        round: budget.handoffRound,
        sequence: budget.sequence,
        fromRole: validFromRole,
        toRole: params.role.name,
        sourceRunId: sourceRun?.id,
        summary,
        status: 'delivered',
        createdAt: new Date().toISOString()
      };
      this.repo.createHandoff(handoff);
      this.bus.emitSession(params.session.id, {
        type: 'handoff.created',
        sessionId: params.session.id,
        turnId: params.turnId,
        handoff
      });

      if (summary) {
        const srcAttr = sourceRun ? ` source_run_id="${sourceRun.id}"` : '';
        effectiveInstruction = `<team_handoff from="${validFromRole}"${srcAttr} round="${handoff.round}">\n${summary}\n</team_handoff>\n\n${params.instruction}`;
      }
    }

    const run = await this.runSingleAgent({
      session: params.session,
      turnId: params.turnId,
      parentRunId: params.parentRunId,
      assistantMessageId: params.assistantMessageId,
      depth: 1,
      batchIndex: params.batchIndex,
      role: params.role,
      instruction: effectiveInstruction,
      attachments: [],
      abortSignal: params.abortSignal,
      worktree: params.worktree
    });

    if (handoff) {
      const nextStatus: TeamHandoff['status'] =
        run.status === 'completed' ? 'consumed' : run.status === 'cancelled' ? 'cancelled' : 'failed';
      const updated = this.repo.updateHandoff(handoff.id, { targetRunId: run.id, status: nextStatus });
      if (updated) {
        this.bus.emitSession(params.session.id, {
          type: 'handoff.updated',
          sessionId: params.session.id,
          turnId: params.turnId,
          handoff: updated
        });
      }
    }

    return run;
  }

  private async runMcpWriter(attempt: McpAttempt, run: (worktree?: RunWorktree) => Promise<AgentRun>): Promise<AgentRun> {
    // Independent MCP callbacks do not declare their siblings before they start.
    attempt.worktreePlan ??= this.worktrees.plan(attempt.session.projectPath);
    const worktree = await attempt.worktreePlan;
    if (worktree) return run(worktree);
    const cwd = path.resolve(attempt.session.projectPath);
    return this.serialize(this.directWrites, process.platform === 'win32' ? cwd.toLowerCase() : cwd, () => run());
  }

  private async serialize<T>(queue: Map<string, Promise<unknown>>, key: string, run: () => Promise<T>): Promise<T> {
    const previous = queue.get(key) ?? Promise.resolve();
    const current = previous.catch(() => {}).then(run);
    queue.set(key, current);
    try {
      return await current;
    } finally {
      if (queue.get(key) === current) queue.delete(key);
    }
  }

  worktreeDiff(run: AgentRun, fileIndex: number): Promise<string> {
    return this.worktrees.preview(run.id, fileIndex);
  }

  async recoverWorktreeResults(sessionId: string): Promise<void> {
    const recoverable = this.repo.listRuns(sessionId).filter((run) =>
      run.worktree?.state === 'pending' && run.status !== 'running' && run.status !== 'queued');
    await Promise.all(recoverable.map((run) =>
      this.serialize(this.worktreeOperations, run.worktree!.repoRoot, async () => {
        const current = this.repo.getRun(run.id);
        if (current?.worktree?.state !== 'pending') return;
        const captured = await this.worktrees.capture(current.id, current.worktree);
        this.publishWorktreeUpdate(current.id, captured);
      }).catch(() => { /* Leave the worktree available for later recovery. */ })
    ));
  }

  async applyRunChanges(runId: string): Promise<{ run: AgentRun; cleanupError?: string }> {
    const initial = this.repo.getRun(runId);
    if (!initial?.worktree) throw new Error('该子任务没有可应用的 worktree 差异');
    return this.serialize(this.worktreeOperations, initial.worktree.repoRoot, async () => {
      let run = this.repo.getRun(runId);
      if (!run?.worktree || run.worktree.state === 'pending') throw new Error('子任务差异尚未就绪');
      if (run.worktree.state === 'applied') return { run };
      const worktree = run.worktree;
      if (worktree.state === 'ready') {
        await this.worktrees.apply(runId, worktree);
        run = this.publishWorktreeUpdate(runId, { worktree: { ...worktree, state: 'cleanup_pending' } });
      }
      try {
        await this.worktrees.remove(runId, worktree);
      } catch (err) {
        return { run, cleanupError: err instanceof Error ? err.message : String(err) };
      }
      return { run: this.publishWorktreeUpdate(runId, { worktree: { ...worktree, state: 'applied' } }) };
    });
  }

  private publishWorktreeUpdate(runId: string, patch: Pick<Partial<AgentRun>, 'worktree' | 'changedFiles'>): AgentRun {
    const run = this.repo.updateRun(runId, patch);
    if (!run) throw new Error('子任务记录不存在');
    this.bus.emitSession(run.sessionId, { type: 'run.worktree.updated', sessionId: run.sessionId, turnId: run.turnId, run });
    return run;
  }

  async retryRun(runId: string, override?: { cliEngine?: CliEngineId; model?: string }): Promise<AgentRun> {
    const oldRun = this.repo.getRun(runId);
    if (!oldRun) throw new Error('Run not found');
    const session = this.repo.getSession(oldRun.sessionId);
    if (!session) throw new Error('Session not found');
    const role = oldRun.roleId ? this.repo.getRole(oldRun.roleId) : null;

    const effectiveRole: Role = role ?? {
      id: oldRun.roleId || 'role-custom',
      name: oldRun.roleNameSnapshot,
      avatar: { kind: 'preset', value: 'reviewer', bgColor: '#EEF0F4' },
      themeColor: '#64748B',
      permission: oldRun.permissionSnapshot,
      summary: '',
      systemPrompt: '',
      cliEngine: override?.cliEngine ?? oldRun.cliEngine,
      model: override?.model ?? oldRun.model,
      isBuiltin: false,
      sortOrder: 99,
      createdAt: oldRun.startedAt,
      updatedAt: oldRun.startedAt
    };

    if (override?.cliEngine) effectiveRole.cliEngine = override.cliEngine;
    if (override?.model) effectiveRole.model = override.model;

    const abort = new AbortController();
    return this.runSingleAgent({
      session,
      turnId: oldRun.turnId,
      parentRunId: oldRun.parentRunId,
      assistantMessageId: this.repo.findAssistantMessageId(oldRun.sessionId, oldRun.turnId),
      depth: oldRun.depth,
      batchIndex: oldRun.batchIndex,
      role: effectiveRole,
      instruction: oldRun.taskInstruction,
      attachments: [],
      abortSignal: abort.signal,
      worktree: oldRun.worktree && effectiveRole.permission === 'readwrite'
        ? { ...oldRun.worktree, state: 'pending' }
        : undefined
    });
  }

  private async runSingleAgent(params: {
    session: Session;
    turnId: string;
    parentRunId?: string;
    assistantMessageId?: string;
    depth: number;
    batchIndex: number;
    role: Role;
    instruction: string;
    attachments: AttachmentRef[];
    abortSignal: AbortSignal;
    worktree?: RunWorktree;
  }): Promise<AgentRun> {
    const { session, turnId, parentRunId, depth, batchIndex, role, instruction, attachments, abortSignal } = params;
    const runId = `run-${crypto.randomUUID().slice(0, 10)}`;
    const logFilePath = path.join(this.dataDir, 'logs', `${runId}.jsonl`);
    const now = new Date().toISOString();

    const run: AgentRun = {
      id: runId,
      sessionId: session.id,
      turnId,
      parentRunId,
      depth,
      batchIndex,
      roleId: role.id,
      roleNameSnapshot: role.name,
      permissionSnapshot: role.permission,
      cliEngine: role.cliEngine,
      model: role.model,
      taskInstruction: instruction,
      status: 'running',
      liveActivity: '正在启动...',
      finalSummary: '',
      changedFiles: [],
      worktree: params.worktree,
      logFilePath,
      inputTokens: 0,
      outputTokens: 0,
      startedAt: now
    };
    this.repo.createRun(run, params.assistantMessageId);
    this.bus.emitSession(session.id, { type: 'run.started', sessionId: session.id, turnId, run });

    const runAbort = new AbortController();
    const onParentAbort = () => runAbort.abort();
    abortSignal.addEventListener('abort', onParentAbort, { once: true });
    if (abortSignal.aborted) onParentAbort();
    this.activeRunAborts.set(runId, runAbort);

    const adapter = this.adapters[role.cliEngine] || this.adapters.mock;
    const adapterCfg = this.repo.getAdapter(role.cliEngine);

    let firstDeltaAt: number | undefined;
    let outputChars = 0;

    try {
      let res: CliRunResult;
      try {
        if (runAbort.signal.aborted) throw new Error('子任务已中止');
        const cwd = params.worktree ? await this.worktrees.create(runId, params.worktree) : session.projectPath;
        if (runAbort.signal.aborted) throw new Error('子任务已中止');
        res = await adapter.run(
          {
            runId,
            sessionId: session.id,
            turnId,
            cwd,
            depth,
            permission: role.permission,
            approvalMode: session.approvalMode,
            requestCommandApproval: (request) => this.requestApproval(session.id, request, runAbort.signal),
            model: role.model,
            effort: role.effort,
            systemPrompt: role.systemPrompt,
            prompt: instruction,
            imagePaths: attachments.filter((a) => a.mimeType.startsWith('image/')).map((a) => a.localPath),
            timeoutMs: adapterCfg?.timeoutMs ?? 600000,
            extraArgs: adapterCfg?.extraArgs,
            executableOverride: adapterCfg?.executablePath,
            sandboxSupported: adapterCfg?.sandboxSupported,
            tmpDir: path.join(this.dataDir, 'tmp'),
            logFilePath
          },
          (ev: NormalizedEvent) => {
            if (ev.type === 'text_delta') {
              if (!firstDeltaAt) firstDeltaAt = Date.now();
              outputChars += ev.text.length;
              this.bus.emitSession(session.id, { type: 'run.result.delta', sessionId: session.id, turnId, runId, delta: ev.text });
              const elapsedSec = Math.max(0.5, (Date.now() - firstDeltaAt) / 1000);
              this.bus.emitSession(session.id, {
                type: 'metrics.usage',
                sessionId: session.id,
                turnId,
                runId,
                tokensPerSec: Math.round((outputChars / 2.5) / elapsedSec),
                contextUsedTokens: session.contextUsedTokens,
                contextLimitTokens: session.contextLimitTokens,
                estimated: true
              });
            } else if (ev.type === 'activity') {
              this.repo.updateRun(runId, { liveActivity: ev.text });
              this.bus.emitSession(session.id, { type: 'run.status', sessionId: session.id, turnId, runId, status: 'running', liveActivity: ev.text });
            } else if (ev.type === 'log') {
              this.bus.emitSession(session.id, { type: 'run.log.delta', sessionId: session.id, turnId, runId, delta: ev.text, kind: ev.kind });
            } else if (ev.type === 'permission_denied') {
              this.bus.emitSession(session.id, { type: 'permission.denied', sessionId: session.id, turnId, runId, cliEngine: role.cliEngine, detail: ev.detail });
            }
          },
          runAbort.signal
        );
      } catch (err) {
        res = {
          exitCode: 1, finalText: '', changedFiles: [], inputTokens: 0, outputTokens: 0,
          errorMessage: err instanceof Error ? err.message : String(err)
        };
      }

      let worktree = params.worktree;
      if (worktree) {
        try {
          const captured = await this.worktrees.capture(runId, worktree);
          worktree = captured.worktree;
          res.changedFiles = captured.changedFiles;
        } catch (err) {
          res.changedFiles = [];
          res.errorMessage = [res.errorMessage, err instanceof Error ? err.message : String(err)].filter(Boolean).join('\n');
          res.exitCode ||= 1;
        }
      }
      const finalStatus = runAbort.signal.aborted ? 'cancelled' : res.exitCode === 0 ? 'completed' : 'failed';
      const updatedRun = this.repo.updateRun(runId, {
        status: finalStatus,
        liveActivity: finalStatus === 'completed' ? '已完成' : res.errorMessage,
        finalSummary: res.finalText,
        changedFiles: res.changedFiles,
        worktree,
        inputTokens: res.inputTokens,
        outputTokens: res.outputTokens,
        costUsd: res.costUsd,
        exitCode: res.exitCode,
        errorMessage: res.errorMessage,
        finishedAt: new Date().toISOString()
      })!;

      this.bus.emitSession(session.id, {
        type: finalStatus === 'completed' ? 'run.completed' : finalStatus === 'cancelled' ? 'run.cancelled' : 'run.failed',
        sessionId: session.id,
        turnId,
        run: updatedRun
      });

      return updatedRun;
    } finally {
      abortSignal.removeEventListener('abort', onParentAbort);
      this.activeRunAborts.delete(runId);
    }
  }

  private async executeMainWave(params: {
    session: Session;
    turnId: string;
    runId: string;
    adapter: CliAdapter;
    permission: RolePermission;
    executableOverride?: string;
    sandboxSupported?: boolean;
    timeoutMs: number;
    extraArgs?: string[];
    systemPrompt?: string;
    prompt: string;
    resumeSessionId?: string;
    mcpConfigPath?: string;
    codexMcp?: CliRunRequest['codexMcp'];
    allowedTools?: string[];
    imagePaths?: string[];
    abortSignal: AbortSignal;
    onTextDelta: (delta: string) => void;
  }) {
    const logFilePath = path.join(this.dataDir, 'logs', `${params.runId}.jsonl`);
    let firstDeltaAt: number | undefined;
    let outputChars = 0;

    return params.adapter.run(
      {
        runId: params.runId,
        sessionId: params.session.id,
        turnId: params.turnId,
        cwd: params.session.projectPath,
        depth: 0,
        permission: params.permission,
        approvalMode: params.session.approvalMode,
        requestCommandApproval: (request) => this.requestApproval(params.session.id, request, params.abortSignal),
        model: params.session.primaryModel,
        effort: params.session.primaryEffort,
        systemPrompt: params.systemPrompt,
        prompt: params.prompt,
        resumeSessionId: params.resumeSessionId,
        mcpConfigPath: params.mcpConfigPath,
        codexMcp: params.codexMcp,
        allowedTools: params.allowedTools,
        imagePaths: params.imagePaths,
        timeoutMs: params.timeoutMs,
        extraArgs: params.extraArgs,
        executableOverride: params.executableOverride,
        sandboxSupported: params.sandboxSupported,
        tmpDir: path.join(this.dataDir, 'tmp'),
        logFilePath
      },
      (ev) => {
        if (ev.type === 'text_delta') {
          if (!firstDeltaAt) firstDeltaAt = Date.now();
          outputChars += ev.text.length;
          params.onTextDelta(ev.text);
          const elapsedSec = Math.max(0.5, (Date.now() - firstDeltaAt) / 1000);
          const tps = Math.round((outputChars / 2.5) / elapsedSec);
          this.bus.emitSession(params.session.id, {
            type: 'metrics.usage',
            sessionId: params.session.id,
            turnId: params.turnId,
            runId: params.runId,
            tokensPerSec: tps,
            contextUsedTokens: params.session.contextUsedTokens,
            contextLimitTokens: params.session.contextLimitTokens,
            estimated: true
          });
        } else if (ev.type === 'usage') {
          const used = ev.inputTokens + ev.outputTokens;
          this.repo.updateSession(params.session.id, { contextUsedTokens: used });
          this.bus.emitSession(params.session.id, {
            type: 'metrics.usage',
            sessionId: params.session.id,
            turnId: params.turnId,
            runId: params.runId,
            tokensPerSec: 0,
            contextUsedTokens: used,
            contextLimitTokens: params.session.contextLimitTokens
          });
        }
      },
      params.abortSignal
    );
  }

  private buildContextualPrompt(session: Session, userText: string, attachments: AttachmentRef[]): string {
    const snap = this.repo.getSnapshot(session.activeSnapshotId);
    const recentMsgs = this.repo
      .listMessages(session.id)
      .filter((m) => !m.isCompacted && m.role !== 'system_divider')
      .slice(-8);

    const parts: string[] = [];
    if (snap) {
      parts.push(`## 上下文归档摘要\n${snap.summaryMarkdown}`);
    }
    if (recentMsgs.length > 1) {
      const history = recentMsgs.slice(0, -1).map((m) => `[${m.role}] ${m.content}`).join('\n');
      if (history) parts.push(`## 近期对话\n${history}`);
    }
    if (attachments.length > 0) {
      parts.push(`## 用户附件\n${attachments.map((a) => `- ${a.name}: ${a.localPath}`).join('\n')}`);
    }
    parts.push(`## 当前用户指令\n${userText}`);
    return parts.join('\n\n');
  }

  private finishTurn(sessionId: string, turnId: string, status: Turn['status'], errorMessage?: string): void {
    const finishedAt = new Date().toISOString();
    this.repo.updateTurn(turnId, { status, finishedAt });
    if (status === 'cancelled' || status === 'failed') {
      const cancelled = this.repo.cancelTurnHandoffs(turnId);
      for (const h of cancelled) {
        this.bus.emitSession(sessionId, { type: 'handoff.updated', sessionId, turnId, handoff: h });
      }
    }
    const sess = this.repo.getSession(sessionId);
    const eventType = status === 'completed' ? 'turn.completed' : status === 'cancelled' ? 'turn.cancelled' : 'turn.failed';
    this.bus.emitSession(sessionId, {
      type: eventType,
      sessionId,
      turnId,
      status,
      finishedAt,
      errorMessage
    });
    this.bus.emitGlobal({
      type: 'session.updated',
      sessionId,
      status: sess?.status || 'active',
      hasRunningTurn: false,
      hasError: status === 'failed',
      title: sess?.title,
      updatedAt: finishedAt
    });
  }
}
