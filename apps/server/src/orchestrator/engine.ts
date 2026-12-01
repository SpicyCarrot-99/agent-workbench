import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type {
  AgentRun,
  AttachmentRef,
  CliEngineId,
  DelegatePayload,
  DelegateResultEnvelope,
  MentionRef,
  Message,
  Role,
  Session,
  Turn
} from '@workbench/shared';
import type { CliAdapter, NormalizedEvent } from '../adapters/types.js';
import type { WorkbenchRepo } from '../db/repo.js';
import { buildDelegateEnvelope } from './envelope.js';
import type { EventBus } from './event-bus.js';
import { DelegateStreamFilter } from './parser.js';

export interface StartTurnInput {
  sessionId: string;
  content: string;
  mentions: MentionRef[];
  attachments: AttachmentRef[];
  primaryCliEngine?: CliEngineId;
  primaryModel?: string;
  approvalMode?: Session['approvalMode'];
}

export class OrchestratorEngine {
  private readonly sessionLocks = new Set<string>();
  private readonly activeRunAborts = new Map<string, AbortController>();
  private readonly activeTurnAborts = new Map<string, AbortController>();

  constructor(
    private readonly repo: WorkbenchRepo,
    private readonly adapters: Record<CliEngineId, CliAdapter>,
    private readonly bus: EventBus,
    private readonly dataDir: string,
    private readonly internalToken: string,
    private readonly serverPort = 4311
  ) {}

  isSessionLocked(sessionId: string): boolean {
    return this.sessionLocks.has(sessionId);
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
    void this.executeTurn(updatedSession, turn, userMessage, turnAbort).finally(() => {
      this.sessionLocks.delete(session.id);
      this.activeTurnAborts.delete(turnId);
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

      // Main orchestrator loop (MCP call_role for Claude, delegate fence fallback for others)
      const useMcp = session.primaryCliEngine === 'claude' && !primaryRole?.permission?.includes('readonly');
      let mcpConfigPath: string | undefined;
      if (useMcp) {
        const tmpDir = path.join(this.dataDir, 'tmp');
        fs.mkdirSync(tmpDir, { recursive: true });
        mcpConfigPath = path.join(tmpDir, `mcp-${turn.id}.json`);
        const bridgePath = path.resolve(import.meta.dirname, '..', 'mcp', 'bridge.mjs');
        fs.writeFileSync(
          mcpConfigPath,
          JSON.stringify({
            mcpServers: {
              workbench: {
                command: process.execPath,
                args: [bridgePath],
                env: {
                  WORKBENCH_API_URL: `http://127.0.0.1:${this.serverPort}`,
                  WORKBENCH_INTERNAL_TOKEN: this.internalToken,
                  WORKBENCH_SESSION_ID: session.id,
                  WORKBENCH_TURN_ID: turn.id,
                  WORKBENCH_PARENT_RUN_ID: ''
                }
              }
            }
          }),
          'utf8'
        );
      }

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

      const roleDirectory = roles.map((r) => `- @${r.name} [${r.permission === 'readonly' ? '只读' : '可写'}]: ${r.summary}`).join('\n');
      const orchestrationGuide = useMcp
        ? `你可以调用工具 \`call_role(role, instruction)\` 将子任务委派给以下团队职位（不要自己越权替代被 @ 提及的职位工作）：\n${roleDirectory}`
        : `如果需要调度团队职位协助，请先简述分工计划，然后在回复末尾输出一个 \`\`\`delegate 代码块并立即结束本轮输出（等待系统回传结果后再继续）：\n\`\`\`delegate\n{"mode":"parallel","tasks":[{"role":"职位名","instruction":"具体任务"}]}\n\`\`\`\n可用职位：\n${roleDirectory}`;

      let currentPrompt = this.buildContextualPrompt(session, userMessage.content, userMessage.attachments, orchestrationGuide);
      let accumulatedAssistantText = '';
      const linkedRunIds: string[] = [];

      for (let wave = 0; wave < 4; wave++) {
        if (turnAbort.signal.aborted) break;
        this.repo.updateTurn(turn.id, { activeWave: wave + 1 });

        const latestSession = this.repo.getSession(session.id)!;
        const canResume =
          Boolean(latestSession.externalSessionId) &&
          latestSession.externalSessionEngine === latestSession.primaryCliEngine &&
          latestSession.externalSessionProjectPath === latestSession.projectPath;

        const filter = new DelegateStreamFilter();
        const runId = `run-${crypto.randomUUID().slice(0, 10)}`;
        const adapter = this.adapters[latestSession.primaryCliEngine] || this.adapters.mock;
        const adapterCfg = this.repo.getAdapter(latestSession.primaryCliEngine);

        const mainRes = await this.executeMainWave({
          session: latestSession,
          turnId: turn.id,
          runId,
          adapter,
          executableOverride: adapterCfg?.executablePath,
          sandboxSupported: adapterCfg?.sandboxSupported,
          timeoutMs: adapterCfg?.timeoutMs ?? 600000,
          extraArgs: adapterCfg?.extraArgs,
          systemPrompt: primaryRole?.systemPrompt,
          prompt: currentPrompt,
          resumeSessionId: canResume ? latestSession.externalSessionId : undefined,
          mcpConfigPath,
          allowedTools: useMcp ? ['mcp__workbench__call_role'] : undefined,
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
        });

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

        this.repo.updateMessageContent(assistantMsgId, accumulatedAssistantText, linkedRunIds);

        if (mainRes.exitCode !== 0 && !turnAbort.signal.aborted) {
          this.finishTurn(session.id, turn.id, 'failed', mainRes.errorMessage);
          return;
        }

        if (filter.payloads.length === 0 || turnAbort.signal.aborted) {
          break;
        }

        // Execute delegated sub-runs from delegate blocks
        const envelopes: DelegateResultEnvelope[] = [];
        for (const payload of filter.payloads) {
          const waveRuns = await this.executeDelegatePayload(session, turn.id, wave + 1, payload, roles, turnAbort.signal);
          for (const r of waveRuns) {
            linkedRunIds.push(r.id);
            envelopes.push(buildDelegateEnvelope(r));
          }
        }
        this.repo.updateMessageContent(assistantMsgId, accumulatedAssistantText, linkedRunIds);

        currentPrompt = `以下是被调度职位的执行结果汇总，请继续完成后续工作或给出最终答复：\n\n${JSON.stringify(envelopes, null, 2)}`;
      }

      if (mcpConfigPath && fs.existsSync(mcpConfigPath)) {
        try { fs.unlinkSync(mcpConfigPath); } catch { /* ignore */ }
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
    abortSignal: AbortSignal
  ): Promise<AgentRun[]> {
    const resolved = payload.tasks.map((t) => ({
      item: t,
      role: roles.find((r) => r.name === t.role)
    }));

    const writeCount = resolved.filter((x) => x.role?.permission === 'readwrite').length;
    const canParallel = payload.mode === 'parallel' && writeCount <= 1;

    if (!canParallel) {
      const out: AgentRun[] = [];
      for (const entry of resolved) {
        if (abortSignal.aborted) break;
        if (!entry.role) continue;
        out.push(
          await this.runSingleAgent({
            session,
            turnId,
            depth: 1,
            batchIndex,
            role: entry.role,
            instruction: entry.item.instruction,
            attachments: [],
            abortSignal
          })
        );
      }
      return out;
    }

    // Parallel readonly (cap 3)
    const results: AgentRun[] = [];
    const queue = resolved.filter((x) => x.role);
    for (let i = 0; i < queue.length; i += 3) {
      const slice = queue.slice(i, i + 3);
      const batch = await Promise.all(
        slice.map((entry) =>
          this.runSingleAgent({
            session,
            turnId,
            depth: 1,
            batchIndex,
            role: entry.role!,
            instruction: entry.item.instruction,
            attachments: [],
            abortSignal
          })
        )
      );
      results.push(...batch);
    }
    return results;
  }

  async handleInternalMcpDelegate(params: {
    sessionId: string;
    turnId: string;
    parentRunId?: string;
    roleName: string;
    instruction: string;
  }): Promise<DelegateResultEnvelope> {
    const session = this.repo.getSession(params.sessionId);
    if (!session) throw new Error('Session not found');
    const role = this.repo.getRoleByName(params.roleName);
    if (!role) throw new Error(`未找到职位: ${params.roleName}`);

    const turnAbort = this.activeTurnAborts.get(params.turnId)?.signal ?? new AbortController().signal;
    const run = await this.runSingleAgent({
      session,
      turnId: params.turnId,
      parentRunId: params.parentRunId,
      depth: 1,
      batchIndex: 1,
      role,
      instruction: params.instruction,
      attachments: [],
      abortSignal: turnAbort
    });

    // Link run to latest assistant message in this turn
    const msgs = this.repo.listMessages(session.id).filter((m) => m.turnId === params.turnId && m.role === 'assistant');
    const lastAssistant = msgs[msgs.length - 1];
    if (lastAssistant) {
      const nextLinks = [...lastAssistant.linkedRunIds, run.id];
      this.repo.updateMessageContent(lastAssistant.id, lastAssistant.content, nextLinks);
    }

    return buildDelegateEnvelope(run);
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
      depth: oldRun.depth,
      batchIndex: oldRun.batchIndex,
      role: effectiveRole,
      instruction: oldRun.taskInstruction,
      attachments: [],
      abortSignal: abort.signal
    });
  }

  private async runSingleAgent(params: {
    session: Session;
    turnId: string;
    parentRunId?: string;
    depth: number;
    batchIndex: number;
    role: Role;
    instruction: string;
    attachments: AttachmentRef[];
    abortSignal: AbortSignal;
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
      logFilePath,
      inputTokens: 0,
      outputTokens: 0,
      startedAt: now
    };
    this.repo.createRun(run);
    this.bus.emitSession(session.id, { type: 'run.started', sessionId: session.id, turnId, run });

    const runAbort = new AbortController();
    const onParentAbort = () => runAbort.abort();
    abortSignal.addEventListener('abort', onParentAbort, { once: true });
    this.activeRunAborts.set(runId, runAbort);

    const adapter = this.adapters[role.cliEngine] || this.adapters.mock;
    const adapterCfg = this.repo.getAdapter(role.cliEngine);

    let firstDeltaAt: number | undefined;
    let outputChars = 0;

    try {
      const res = await adapter.run(
        {
          runId,
          sessionId: session.id,
          turnId,
          cwd: session.projectPath,
          depth,
          permission: role.permission,
          approvalMode: session.approvalMode,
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
            const tps = Math.round((outputChars / 2.5) / elapsedSec);
            this.bus.emitSession(session.id, {
              type: 'metrics.usage',
              sessionId: session.id,
              turnId,
              runId,
              tokensPerSec: tps,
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
          } else if (ev.type === 'usage') {
            const used = ev.inputTokens + ev.outputTokens;
            this.repo.updateSession(session.id, { contextUsedTokens: used });
            this.bus.emitSession(session.id, {
              type: 'metrics.usage',
              sessionId: session.id,
              turnId,
              runId,
              tokensPerSec: 0,
              contextUsedTokens: used,
              contextLimitTokens: session.contextLimitTokens,
              estimated: ev.estimated
            });
          }
        },
        runAbort.signal
      );

      const finalStatus = runAbort.signal.aborted ? 'cancelled' : res.exitCode === 0 ? 'completed' : 'failed';
      const updatedRun = this.repo.updateRun(runId, {
        status: finalStatus,
        liveActivity: finalStatus === 'completed' ? '已完成' : res.errorMessage,
        finalSummary: res.finalText,
        changedFiles: res.changedFiles,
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
    executableOverride?: string;
    sandboxSupported?: boolean;
    timeoutMs: number;
    extraArgs?: string[];
    systemPrompt?: string;
    prompt: string;
    resumeSessionId?: string;
    mcpConfigPath?: string;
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
        permission: 'readwrite',
        approvalMode: params.session.approvalMode,
        model: params.session.primaryModel,
        effort: params.session.primaryEffort,
        systemPrompt: params.systemPrompt,
        prompt: params.prompt,
        resumeSessionId: params.resumeSessionId,
        mcpConfigPath: params.mcpConfigPath,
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

  private buildContextualPrompt(session: Session, userText: string, attachments: AttachmentRef[], orchestrationGuide?: string): string {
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
    if (orchestrationGuide) {
      parts.push(`## 团队调度规范\n${orchestrationGuide}`);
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
