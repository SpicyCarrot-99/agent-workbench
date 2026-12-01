import crypto from 'node:crypto';
import path from 'node:path';
import type {
  AgentRun,
  CLIAdapterConfig,
  CliEngineId,
  ContextSnapshot,
  Message,
  ModelOption,
  RecentProject,
  Role,
  Session,
  SessionStateHydration,
  TeamHandoff,
  Turn
} from '@workbench/shared';
import { createBuiltinRoles } from '@workbench/shared';
import type { WorkbenchDb } from './sqlite.js';

export class WorkbenchRepo {
  constructor(private readonly wdb: WorkbenchDb) {}

  private get db() {
    return this.wdb.db;
  }

  // ---- Roles ----
  listRoles(): Role[] {
    const rows = this.db.prepare('SELECT * FROM roles ORDER BY sort_order ASC, created_at ASC').all() as any[];
    return rows.map(mapRole);
  }

  getRole(id: string): Role | null {
    const row = this.db.prepare('SELECT * FROM roles WHERE id = ?').get(id) as any;
    return row ? mapRole(row) : null;
  }

  getRoleByName(name: string): Role | null {
    const row = this.db.prepare('SELECT * FROM roles WHERE name = ?').get(name) as any;
    return row ? mapRole(row) : null;
  }

  createRole(input: Omit<Role, 'id' | 'createdAt' | 'updatedAt'>): Role {
    const now = new Date().toISOString();
    const role: Role = {
      ...input,
      id: `role-${crypto.randomUUID().slice(0, 8)}`,
      createdAt: now,
      updatedAt: now
    };
    this.db.prepare(`
      INSERT INTO roles (id, name, avatar_json, theme_color, permission, summary, system_prompt, cli_engine, model, effort, is_builtin, sort_order, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      role.id, role.name, JSON.stringify(role.avatar), role.themeColor, role.permission,
      role.summary, role.systemPrompt, role.cliEngine, role.model, role.effort ?? null,
      role.isBuiltin ? 1 : 0, role.sortOrder, role.createdAt, role.updatedAt
    );
    return role;
  }

  updateRole(id: string, patch: Partial<Role>): Role | null {
    const existing = this.getRole(id);
    if (!existing) return null;
    const updated: Role = {
      ...existing,
      ...patch,
      id: existing.id,
      updatedAt: new Date().toISOString()
    };
    this.db.prepare(`
      UPDATE roles SET name=?, avatar_json=?, theme_color=?, permission=?, summary=?, system_prompt=?, cli_engine=?, model=?, effort=?, sort_order=?, updated_at=?
      WHERE id=?
    `).run(
      updated.name, JSON.stringify(updated.avatar), updated.themeColor, updated.permission,
      updated.summary, updated.systemPrompt, updated.cliEngine, updated.model,
      updated.effort ?? null, updated.sortOrder, updated.updatedAt, id
    );
    return updated;
  }

  deleteRole(id: string): boolean {
    const res = this.db.prepare('DELETE FROM roles WHERE id = ?').run(id);
    return Number(res.changes) > 0;
  }

  resetBuiltinRoles(): Role[] {
    const now = new Date().toISOString();
    this.db.prepare('DELETE FROM roles WHERE is_builtin = 1').run();
    const insertRole = this.db.prepare(`
      INSERT OR REPLACE INTO roles (id, name, avatar_json, theme_color, permission, summary, system_prompt, cli_engine, model, effort, is_builtin, sort_order, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    for (const r of createBuiltinRoles(now)) {
      insertRole.run(
        r.id, r.name, JSON.stringify(r.avatar), r.themeColor, r.permission,
        r.summary, r.systemPrompt, r.cliEngine, r.model, r.effort ?? null,
        1, r.sortOrder, r.createdAt, r.updatedAt
      );
    }
    return this.listRoles();
  }

  // ---- Sessions ----
  listSessions(): Session[] {
    const rows = this.db.prepare('SELECT * FROM sessions ORDER BY updated_at DESC').all() as any[];
    return rows.map(mapSession);
  }

  getSession(id: string): Session | null {
    const row = this.db.prepare('SELECT * FROM sessions WHERE id = ?').get(id) as any;
    return row ? mapSession(row) : null;
  }

  createSession(input: {
    title?: string;
    projectPath: string;
    gitBranch?: string;
    primaryCliEngine: Session['primaryCliEngine'];
    primaryModel: string;
    primaryRoleId?: string;
    approvalMode?: Session['approvalMode'];
    contextLimitTokens?: number;
  }): Session {
    const now = new Date().toISOString();
    const session: Session = {
      id: `sess-${crypto.randomUUID().slice(0, 12)}`,
      title: input.title?.trim() || '新任务',
      status: 'active',
      projectPath: input.projectPath,
      gitBranch: input.gitBranch,
      primaryRoleId: input.primaryRoleId,
      primaryCliEngine: input.primaryCliEngine,
      primaryModel: input.primaryModel,
      primaryEffort: 'medium',
      approvalMode: input.approvalMode ?? 'standard',
      contextUsedTokens: 0,
      contextLimitTokens: input.contextLimitTokens ?? 200000,
      createdAt: now,
      updatedAt: now
    };
    this.db.prepare(`
      INSERT INTO sessions (id, title, status, project_path, git_branch, worktree_path, primary_role_id, primary_cli_engine, primary_model, primary_effort, approval_mode, external_session_id, external_session_engine, external_session_project_path, context_used_tokens, context_limit_tokens, active_snapshot_id, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      session.id, session.title, session.status, session.projectPath, session.gitBranch ?? null,
      null, session.primaryRoleId ?? null, session.primaryCliEngine, session.primaryModel,
      session.primaryEffort ?? null, session.approvalMode, null, null, null,
      0, session.contextLimitTokens, null, session.createdAt, session.updatedAt
    );
    this.touchRecentProject(session.projectPath);
    return session;
  }

  updateSession(id: string, patch: Partial<Session>): Session | null {
    const existing = this.getSession(id);
    if (!existing) return null;
    const updated: Session = {
      ...existing,
      ...patch,
      id: existing.id,
      updatedAt: new Date().toISOString()
    };
    this.db.prepare(`
      UPDATE sessions SET
        title=?, status=?, project_path=?, git_branch=?, worktree_path=?,
        primary_role_id=?, primary_cli_engine=?, primary_model=?, primary_effort=?,
        approval_mode=?, external_session_id=?, external_session_engine=?, external_session_project_path=?,
        context_used_tokens=?, context_limit_tokens=?, active_snapshot_id=?, updated_at=?
      WHERE id=?
    `).run(
      updated.title, updated.status, updated.projectPath, updated.gitBranch ?? null, updated.worktreePath ?? null,
      updated.primaryRoleId ?? null, updated.primaryCliEngine, updated.primaryModel, updated.primaryEffort ?? null,
      updated.approvalMode, updated.externalSessionId ?? null, updated.externalSessionEngine ?? null,
      updated.externalSessionProjectPath ?? null, updated.contextUsedTokens, updated.contextLimitTokens,
      updated.activeSnapshotId ?? null, updated.updatedAt, id
    );
    if (patch.projectPath) this.touchRecentProject(patch.projectPath);
    return updated;
  }

  deleteSession(id: string): boolean {
    if (this.wdb.ftsEnabled) {
      this.db.prepare('DELETE FROM search_index WHERE session_id = ?').run(id);
    }
    const res = this.db.prepare('DELETE FROM sessions WHERE id = ?').run(id);
    return Number(res.changes) > 0;
  }

  // ---- Turns ----
  createTurn(turn: Turn): void {
    this.db.prepare(`
      INSERT INTO turns (id, session_id, user_message_id, status, active_wave, started_at, finished_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `).run(turn.id, turn.sessionId, turn.userMessageId, turn.status, turn.activeWave, turn.startedAt, turn.finishedAt ?? null);
  }

  updateTurn(id: string, patch: Partial<Turn>): void {
    const row = this.db.prepare('SELECT * FROM turns WHERE id = ?').get(id) as any;
    if (!row) return;
    this.db.prepare(`
      UPDATE turns SET status = ?, active_wave = ?, finished_at = ? WHERE id = ?
    `).run(patch.status ?? row.status, patch.activeWave ?? row.active_wave, patch.finishedAt ?? row.finished_at, id);
  }

  getActiveTurn(sessionId: string): Turn | null {
    const row = this.db.prepare(`SELECT * FROM turns WHERE session_id = ? AND status = 'running' ORDER BY started_at DESC LIMIT 1`).get(sessionId) as any;
    return row ? mapTurn(row) : null;
  }

  // ---- Messages ----
  listMessages(sessionId: string): Message[] {
    const rows = this.db.prepare('SELECT * FROM messages WHERE session_id = ? ORDER BY created_at ASC').all(sessionId) as any[];
    return rows.map(mapMessage);
  }

  createMessage(msg: Message): void {
    this.db.prepare(`
      INSERT INTO messages (id, session_id, turn_id, role, content, mentions_json, attachments_json, linked_run_ids_json, is_compacted, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      msg.id, msg.sessionId, msg.turnId, msg.role, msg.content,
      JSON.stringify(msg.mentions), JSON.stringify(msg.attachments),
      JSON.stringify(msg.linkedRunIds), msg.isCompacted ? 1 : 0, msg.createdAt
    );
    if (this.wdb.ftsEnabled && msg.role !== 'system_divider') {
      const sess = this.getSession(msg.sessionId);
      this.db.prepare('INSERT INTO search_index (session_id, source_id, source_type, title_or_role, body) VALUES (?, ?, ?, ?, ?)')
        .run(msg.sessionId, msg.id, 'message', sess?.title || msg.role, msg.content);
    }
  }

  updateMessageContent(id: string, content: string): void {
    this.db.prepare('UPDATE messages SET content = ? WHERE id = ?').run(content, id);
    if (this.wdb.ftsEnabled) {
      this.db.prepare('UPDATE search_index SET body = ? WHERE source_id = ? AND source_type = ?').run(content, id, 'message');
    }
  }

  markMessagesCompacted(sessionId: string): void {
    this.db.prepare('UPDATE messages SET is_compacted = 1 WHERE session_id = ? AND is_compacted = 0').run(sessionId);
  }

  // ---- AgentRuns ----
  findAssistantMessageId(sessionId: string, turnId: string): string | undefined {
    const row = this.db.prepare(`
      SELECT id FROM messages WHERE session_id = ? AND turn_id = ? AND role = 'assistant' ORDER BY created_at DESC LIMIT 1
    `).get(sessionId, turnId);
    return row?.id as string | undefined;
  }

  listRuns(sessionId: string): AgentRun[] {
    const rows = this.db.prepare('SELECT * FROM agent_runs WHERE session_id = ? ORDER BY started_at ASC').all(sessionId) as any[];
    return rows.map(mapRun);
  }

  getRun(id: string): AgentRun | null {
    const row = this.db.prepare('SELECT * FROM agent_runs WHERE id = ?').get(id) as any;
    return row ? mapRun(row) : null;
  }

  createRun(run: AgentRun, assistantMessageId?: string): void {
    this.db.exec('SAVEPOINT create_agent_run');
    try {
      this.insertRun(run);
      if (assistantMessageId) {
        const { changes } = this.db.prepare(`
          UPDATE messages SET linked_run_ids_json = json_insert(linked_run_ids_json, '$[#]', ?)
          WHERE id = ? AND session_id = ? AND turn_id = ? AND role = 'assistant'
        `).run(run.id, assistantMessageId, run.sessionId, run.turnId);
        if (!changes) throw new Error('Assistant message not found for run');
      }
      this.db.exec('RELEASE create_agent_run');
    } catch (err) {
      this.db.exec('ROLLBACK TO create_agent_run; RELEASE create_agent_run');
      throw err;
    }
  }

  private insertRun(run: AgentRun): void {
    this.db.prepare(`
      INSERT INTO agent_runs (id, session_id, turn_id, parent_run_id, depth, batch_index, role_id, role_name_snapshot, permission_snapshot, cli_engine, model, task_instruction, status, live_activity, final_summary, changed_files_json, worktree_json, log_file_path, input_tokens, output_tokens, cost_usd, tokens_per_sec, exit_code, error_message, started_at, finished_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      run.id, run.sessionId, run.turnId, run.parentRunId ?? null, run.depth, run.batchIndex,
      run.roleId ?? null, run.roleNameSnapshot, run.permissionSnapshot, run.cliEngine, run.model,
      run.taskInstruction, run.status, run.liveActivity ?? null, run.finalSummary,
      JSON.stringify(run.changedFiles), run.worktree ? JSON.stringify(run.worktree) : null, run.logFilePath, run.inputTokens, run.outputTokens,
      run.costUsd ?? null, run.tokensPerSec ?? null, run.exitCode ?? null, run.errorMessage ?? null,
      run.startedAt, run.finishedAt ?? null
    );
  }

  updateRun(id: string, patch: Partial<AgentRun>): AgentRun | null {
    const existing = this.getRun(id);
    if (!existing) return null;
    const u: AgentRun = { ...existing, ...patch };
    this.db.prepare(`
      UPDATE agent_runs SET
        status=?, live_activity=?, final_summary=?, changed_files_json=?, worktree_json=?,
        input_tokens=?, output_tokens=?, cost_usd=?, tokens_per_sec=?,
        exit_code=?, error_message=?, finished_at=?
      WHERE id=?
    `).run(
      u.status, u.liveActivity ?? null, u.finalSummary, JSON.stringify(u.changedFiles), u.worktree ? JSON.stringify(u.worktree) : null,
      u.inputTokens, u.outputTokens, u.costUsd ?? null, u.tokensPerSec ?? null,
      u.exitCode ?? null, u.errorMessage ?? null, u.finishedAt ?? null, id
    );
    if (this.wdb.ftsEnabled && u.status === 'completed' && u.finalSummary) {
      this.db.prepare('DELETE FROM search_index WHERE source_id = ? AND source_type = ?').run(id, 'run');
      this.db.prepare('INSERT INTO search_index (session_id, source_id, source_type, title_or_role, body) VALUES (?, ?, ?, ?, ?)')
        .run(u.sessionId, id, 'run', u.roleNameSnapshot, u.finalSummary);
    }
    return u;
  }

  // ---- Snapshots ----
  createSnapshot(snap: ContextSnapshot): void {
    this.db.prepare(`
      INSERT INTO context_snapshots (id, session_id, summary_markdown, covered_until_message_id, token_count, created_at)
      VALUES (?, ?, ?, ?, ?, ?)
    `).run(snap.id, snap.sessionId, snap.summaryMarkdown, snap.coveredUntilMessageId, snap.tokenCount, snap.createdAt);
  }

  getSnapshot(id?: string): ContextSnapshot | null {
    if (!id) return null;
    const row = this.db.prepare('SELECT * FROM context_snapshots WHERE id = ?').get(id) as any;
    if (!row) return null;
    return {
      id: row.id,
      sessionId: row.session_id,
      summaryMarkdown: row.summary_markdown,
      coveredUntilMessageId: row.covered_until_message_id,
      tokenCount: row.token_count,
      createdAt: row.created_at
    };
  }

  // ---- Team Handoffs ----
  listHandoffs(sessionId: string): TeamHandoff[] {
    const rows = this.db.prepare('SELECT * FROM team_handoffs WHERE session_id = ? ORDER BY sequence ASC, created_at ASC').all(sessionId) as any[];
    return rows.map(mapHandoff);
  }

  createHandoff(h: TeamHandoff): void {
    this.db.prepare(`
      INSERT INTO team_handoffs (id, session_id, turn_id, round, sequence, from_role, to_role, source_run_id, target_run_id, summary, status, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      h.id, h.sessionId, h.turnId, h.round, h.sequence,
      h.fromRole, h.toRole, h.sourceRunId ?? null, h.targetRunId ?? null,
      h.summary, h.status, h.createdAt
    );
  }

  updateHandoff(id: string, patch: Partial<TeamHandoff>): TeamHandoff | null {
    const row = this.db.prepare('SELECT * FROM team_handoffs WHERE id = ?').get(id) as any;
    if (!row) return null;
    const u: TeamHandoff = { ...mapHandoff(row), ...patch, id };
    this.db.prepare(`
      UPDATE team_handoffs SET target_run_id = ?, summary = ?, status = ? WHERE id = ?
    `).run(u.targetRunId ?? null, u.summary, u.status, id);
    return u;
  }

  cancelTurnHandoffs(turnId: string): TeamHandoff[] {
    const rows = this.db.prepare(`SELECT * FROM team_handoffs WHERE turn_id = ? AND status = 'delivered'`).all(turnId) as any[];
    if (rows.length === 0) return [];
    this.db.prepare(`UPDATE team_handoffs SET status = 'cancelled' WHERE turn_id = ? AND status = 'delivered'`).run(turnId);
    return rows.map((r) => ({ ...mapHandoff(r), status: 'cancelled' as const }));
  }

  getSessionState(sessionId: string): SessionStateHydration | null {
    const session = this.getSession(sessionId);
    if (!session) return null;
    return {
      session,
      messages: this.listMessages(sessionId),
      runs: this.listRuns(sessionId),
      handoffs: this.listHandoffs(sessionId),
      activeTurn: this.getActiveTurn(sessionId),
      snapshot: this.getSnapshot(session.activeSnapshotId)
    };
  }

  // ---- Adapters ----
  listAdapters(): CLIAdapterConfig[] {
    const rows = this.db.prepare('SELECT * FROM cli_adapters').all() as any[];
    return rows.map(mapAdapter);
  }

  getAdapter(engineId: string): CLIAdapterConfig | null {
    const row = this.db.prepare('SELECT * FROM cli_adapters WHERE engine_id = ?').get(engineId) as any;
    return row ? mapAdapter(row) : null;
  }

  updateAdapter(engineId: string, patch: Partial<CLIAdapterConfig>): CLIAdapterConfig | null {
    const existing = this.getAdapter(engineId);
    if (!existing) return null;
    const u: CLIAdapterConfig = { ...existing, ...patch, engineId: existing.engineId };
    this.db.prepare(`
      UPDATE cli_adapters SET
        enabled=?, executable_path=?, invocation_type=?, default_model=?,
        available_models_json=?, extra_args_json=?, timeout_ms=?,
        detected_version=?, auth_status=?, sandbox_supported=?, last_health_check_at=?,
        catalog_source=?, catalog_updated_at=?, catalog_version=?, catalog_error=?
      WHERE engine_id=?
    `).run(
      u.enabled ? 1 : 0, u.executablePath, u.invocationType, u.defaultModel,
      JSON.stringify(u.availableModels), JSON.stringify(u.extraArgs), u.timeoutMs,
      u.detectedVersion ?? null, u.authStatus,
      u.sandboxSupported == null ? null : (u.sandboxSupported ? 1 : 0),
      u.lastHealthCheckAt ?? null,
      u.catalogSource ?? null, u.catalogUpdatedAt ?? null, u.catalogVersion ?? null, u.catalogError ?? null,
      engineId
    );
    return u;
  }

  // ---- Recent Projects ----
  touchRecentProject(projectPath: string): void {
    if (!projectPath) return;
    const name = path.basename(projectPath) || projectPath;
    this.db.prepare(`
      INSERT INTO recent_projects (path, name, last_used_at) VALUES (?, ?, ?)
      ON CONFLICT(path) DO UPDATE SET name = excluded.name, last_used_at = excluded.last_used_at
    `).run(projectPath, name, new Date().toISOString());
  }

  listRecentProjects(limit = 5): RecentProject[] {
    const rows = this.db.prepare('SELECT * FROM recent_projects ORDER BY last_used_at DESC LIMIT ?').all(limit) as any[];
    return rows.map((r) => ({ path: r.path, name: r.name, lastUsedAt: r.last_used_at }));
  }

  // ---- Search (FTS5 or LIKE fallback) ----
  search(query: string, projectPath?: string): Array<{ sessionId: string; sessionTitle: string; sourceType: string; snippet: string }> {
    const q = query.trim();
    if (!q) return [];
    if (this.wdb.ftsEnabled) {
      const ftsQuery = q.replace(/["']/g, ' ').split(/\s+/).filter(Boolean).map((w) => `"${w}"*`).join(' ');
      if (ftsQuery) {
        const sql = projectPath
          ? `SELECT si.session_id, s.title as session_title, si.source_type, snippet(search_index, 4, '<mark>', '</mark>', '...', 24) as snippet
             FROM search_index si JOIN sessions s ON s.id = si.session_id
             WHERE search_index MATCH ? AND s.project_path = ? LIMIT 30`
          : `SELECT si.session_id, s.title as session_title, si.source_type, snippet(search_index, 4, '<mark>', '</mark>', '...', 24) as snippet
             FROM search_index si JOIN sessions s ON s.id = si.session_id
             WHERE search_index MATCH ? LIMIT 30`;
        const rows = (projectPath
          ? this.db.prepare(sql).all(ftsQuery, projectPath)
          : this.db.prepare(sql).all(ftsQuery)) as any[];
        return rows.map((r) => ({
          sessionId: r.session_id,
          sessionTitle: r.session_title,
          sourceType: r.source_type,
          snippet: r.snippet
        }));
      }
    }
    const like = `%${q}%`;
    const rows = this.db.prepare(`
      SELECT m.session_id, s.title as session_title, 'message' as source_type, substr(m.content, 1, 140) as snippet
      FROM messages m JOIN sessions s ON s.id = m.session_id
      WHERE (m.content LIKE ? OR s.title LIKE ?) ${projectPath ? 'AND s.project_path = ?' : ''}
      ORDER BY m.created_at DESC LIMIT 30
    `).all(...(projectPath ? [like, like, projectPath] : [like, like])) as any[];
    return rows.map((r) => ({
      sessionId: r.session_id,
      sessionTitle: r.session_title,
      sourceType: r.source_type,
      snippet: r.snippet
    }));
  }
}

function mapRole(r: any): Role {
  return {
    id: r.id,
    name: r.name,
    avatar: JSON.parse(r.avatar_json),
    themeColor: r.theme_color,
    permission: r.permission,
    summary: r.summary,
    systemPrompt: r.system_prompt,
    cliEngine: r.cli_engine,
    model: r.model,
    effort: r.effort ?? undefined,
    isBuiltin: Boolean(r.is_builtin),
    sortOrder: r.sort_order,
    createdAt: r.created_at,
    updatedAt: r.updated_at
  };
}

function mapSession(r: any): Session {
  return {
    id: r.id,
    title: r.title,
    status: r.status,
    projectPath: r.project_path,
    gitBranch: r.git_branch ?? undefined,
    worktreePath: r.worktree_path ?? undefined,
    primaryRoleId: r.primary_role_id ?? undefined,
    primaryCliEngine: r.primary_cli_engine,
    primaryModel: r.primary_model,
    primaryEffort: r.primary_effort ?? undefined,
    approvalMode: r.approval_mode,
    externalSessionId: r.external_session_id ?? undefined,
    externalSessionEngine: r.external_session_engine ?? undefined,
    externalSessionProjectPath: r.external_session_project_path ?? undefined,
    contextUsedTokens: r.context_used_tokens,
    contextLimitTokens: r.context_limit_tokens,
    activeSnapshotId: r.active_snapshot_id ?? undefined,
    createdAt: r.created_at,
    updatedAt: r.updated_at
  };
}

function mapTurn(r: any): Turn {
  return {
    id: r.id,
    sessionId: r.session_id,
    userMessageId: r.user_message_id,
    status: r.status,
    activeWave: r.active_wave,
    startedAt: r.started_at,
    finishedAt: r.finished_at ?? undefined
  };
}

function mapMessage(r: any): Message {
  return {
    id: r.id,
    sessionId: r.session_id,
    turnId: r.turn_id,
    role: r.role,
    content: r.content,
    mentions: JSON.parse(r.mentions_json || '[]'),
    attachments: JSON.parse(r.attachments_json || '[]'),
    linkedRunIds: JSON.parse(r.linked_run_ids_json || '[]'),
    isCompacted: Boolean(r.is_compacted),
    createdAt: r.created_at
  };
}

function mapRun(r: any): AgentRun {
  return {
    id: r.id,
    sessionId: r.session_id,
    turnId: r.turn_id,
    parentRunId: r.parent_run_id ?? undefined,
    depth: r.depth,
    batchIndex: r.batch_index,
    roleId: r.role_id ?? undefined,
    roleNameSnapshot: r.role_name_snapshot,
    permissionSnapshot: r.permission_snapshot,
    cliEngine: r.cli_engine,
    model: r.model,
    taskInstruction: r.task_instruction,
    status: r.status,
    liveActivity: r.live_activity ?? undefined,
    finalSummary: r.final_summary,
    changedFiles: JSON.parse(r.changed_files_json || '[]'),
    worktree: r.worktree_json ? JSON.parse(r.worktree_json) : undefined,
    logFilePath: r.log_file_path,
    inputTokens: r.input_tokens,
    outputTokens: r.output_tokens,
    costUsd: r.cost_usd ?? undefined,
    tokensPerSec: r.tokens_per_sec ?? undefined,
    exitCode: r.exit_code ?? undefined,
    errorMessage: r.error_message ?? undefined,
    startedAt: r.started_at,
    finishedAt: r.finished_at ?? undefined
  };
}

export function mergeAdapterModels(existing: ModelOption[], discovered: ModelOption[], engineId: CliEngineId): ModelOption[] {
  const prevMap = new Map(existing.map((m) => [m.id, m]));
  const result: ModelOption[] = [];
  const seen = new Set<string>();
  const add = (m: ModelOption) => {
    if (seen.has(m.id)) return;
    seen.add(m.id);
    const prev = prevMap.get(m.id);
    result.push({
      ...m,
      verified: m.verified ?? prev?.verified,
      verifiedAt: m.verifiedAt ?? prev?.verifiedAt,
      lastError: m.lastError ?? prev?.lastError
    });
  };
  const autoOpt = prevMap.get('auto') ?? {
    id: 'auto',
    label: engineId === 'codex' ? '自动（Codex CLI 默认）' : '自动（CLI 默认）',
    contextLimitTokens: engineId === 'gemini' ? 1048576 : engineId === 'agy' ? 750000 : 200000,
    source: 'preset' as const
  };
  if (engineId !== 'mock') add(autoOpt);
  for (const m of existing) {
    if (m.source === 'custom') add(m);
  }
  for (const m of discovered) add(m);
  return result;
}

function mapHandoff(r: any): TeamHandoff {
  return {
    id: r.id,
    sessionId: r.session_id,
    turnId: r.turn_id,
    round: r.round,
    sequence: r.sequence,
    fromRole: r.from_role,
    toRole: r.to_role,
    sourceRunId: r.source_run_id ?? undefined,
    targetRunId: r.target_run_id ?? undefined,
    summary: r.summary,
    status: r.status,
    createdAt: r.created_at
  };
}

function mapAdapter(r: any): CLIAdapterConfig {
  const availableModels: ModelOption[] = JSON.parse(r.available_models_json || '[]');
  if (r.engine_id !== 'mock' && !availableModels.some((model) => model.id === 'auto')) {
    availableModels.unshift({
      id: 'auto',
      label: r.engine_id === 'codex' ? '自动（Codex CLI 默认）' : '自动（CLI 默认）',
      contextLimitTokens: r.engine_id === 'gemini' ? 1048576 : r.engine_id === 'agy' ? 750000 : 200000,
      source: 'preset'
    });
  }
  return {
    engineId: r.engine_id,
    displayName: r.display_name,
    enabled: Boolean(r.enabled),
    executablePath: r.executable_path,
    invocationType: r.invocation_type,
    defaultModel: r.default_model,
    availableModels,
    extraArgs: JSON.parse(r.extra_args_json || '[]'),
    timeoutMs: r.timeout_ms,
    detectedVersion: r.detected_version ?? undefined,
    authStatus: r.auth_status,
    sandboxSupported: r.sandbox_supported == null ? undefined : Boolean(r.sandbox_supported),
    lastHealthCheckAt: r.last_health_check_at ?? undefined,
    catalogSource: r.catalog_source ?? undefined,
    catalogUpdatedAt: r.catalog_updated_at ?? undefined,
    catalogVersion: r.catalog_version ?? undefined,
    catalogError: r.catalog_error ?? undefined
  };
}
