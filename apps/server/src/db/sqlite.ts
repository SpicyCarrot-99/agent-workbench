import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { createBuiltinRoles, createDefaultAdapters } from '@workbench/shared';

export interface WorkbenchDb {
  db: DatabaseSync;
  ftsEnabled: boolean;
}

export function initDatabase(dbPath: string): WorkbenchDb {
  fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  const db = new DatabaseSync(dbPath);
  db.exec('PRAGMA journal_mode = WAL;');
  db.exec('PRAGMA foreign_keys = ON;');

  db.exec(`
    CREATE TABLE IF NOT EXISTS roles (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL UNIQUE,
      avatar_json TEXT NOT NULL,
      theme_color TEXT NOT NULL,
      permission TEXT NOT NULL CHECK(permission IN ('readonly', 'readwrite')),
      summary TEXT NOT NULL,
      system_prompt TEXT NOT NULL,
      cli_engine TEXT NOT NULL,
      model TEXT NOT NULL,
      effort TEXT,
      is_builtin INTEGER NOT NULL DEFAULT 0,
      sort_order INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS sessions (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'active',
      project_path TEXT NOT NULL,
      git_branch TEXT,
      worktree_path TEXT,
      primary_role_id TEXT,
      primary_cli_engine TEXT NOT NULL,
      primary_model TEXT NOT NULL,
      primary_effort TEXT,
      approval_mode TEXT NOT NULL DEFAULT 'standard',
      external_session_id TEXT,
      external_session_engine TEXT,
      external_session_project_path TEXT,
      context_used_tokens INTEGER NOT NULL DEFAULT 0,
      context_limit_tokens INTEGER NOT NULL DEFAULT 200000,
      active_snapshot_id TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS turns (
      id TEXT PRIMARY KEY,
      session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
      user_message_id TEXT NOT NULL,
      status TEXT NOT NULL,
      active_wave INTEGER NOT NULL DEFAULT 0,
      started_at TEXT NOT NULL,
      finished_at TEXT
    );

    CREATE TABLE IF NOT EXISTS messages (
      id TEXT PRIMARY KEY,
      session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
      turn_id TEXT NOT NULL,
      role TEXT NOT NULL CHECK(role IN ('user', 'assistant', 'system_divider')),
      content TEXT NOT NULL,
      mentions_json TEXT NOT NULL DEFAULT '[]',
      attachments_json TEXT NOT NULL DEFAULT '[]',
      linked_run_ids_json TEXT NOT NULL DEFAULT '[]',
      is_compacted INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS agent_runs (
      id TEXT PRIMARY KEY,
      session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
      turn_id TEXT NOT NULL,
      parent_run_id TEXT,
      depth INTEGER NOT NULL DEFAULT 0,
      batch_index INTEGER NOT NULL DEFAULT 0,
      role_id TEXT,
      role_name_snapshot TEXT NOT NULL,
      permission_snapshot TEXT NOT NULL,
      cli_engine TEXT NOT NULL,
      model TEXT NOT NULL,
      task_instruction TEXT NOT NULL,
      status TEXT NOT NULL,
      live_activity TEXT,
      final_summary TEXT NOT NULL DEFAULT '',
      changed_files_json TEXT NOT NULL DEFAULT '[]',
      worktree_json TEXT,
      log_file_path TEXT NOT NULL,
      input_tokens INTEGER NOT NULL DEFAULT 0,
      output_tokens INTEGER NOT NULL DEFAULT 0,
      cost_usd REAL,
      tokens_per_sec REAL,
      exit_code INTEGER,
      error_message TEXT,
      started_at TEXT NOT NULL,
      finished_at TEXT
    );

    CREATE TABLE IF NOT EXISTS context_snapshots (
      id TEXT PRIMARY KEY,
      session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
      summary_markdown TEXT NOT NULL,
      covered_until_message_id TEXT NOT NULL,
      token_count INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS cli_adapters (
      engine_id TEXT PRIMARY KEY,
      display_name TEXT NOT NULL,
      enabled INTEGER NOT NULL DEFAULT 1,
      executable_path TEXT NOT NULL DEFAULT '',
      invocation_type TEXT NOT NULL,
      default_model TEXT NOT NULL,
      available_models_json TEXT NOT NULL,
      extra_args_json TEXT NOT NULL DEFAULT '[]',
      timeout_ms INTEGER NOT NULL DEFAULT 600000,
      detected_version TEXT,
      auth_status TEXT NOT NULL DEFAULT 'missing',
      sandbox_supported INTEGER,
      last_health_check_at TEXT
    );

    CREATE TABLE IF NOT EXISTS recent_projects (
      path TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      last_used_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS team_handoffs (
      id TEXT PRIMARY KEY,
      session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
      turn_id TEXT NOT NULL,
      round INTEGER NOT NULL DEFAULT 1,
      sequence INTEGER NOT NULL DEFAULT 1,
      from_role TEXT NOT NULL,
      to_role TEXT NOT NULL,
      source_run_id TEXT,
      target_run_id TEXT,
      summary TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_messages_session ON messages(session_id, created_at);
    CREATE INDEX IF NOT EXISTS idx_runs_session ON agent_runs(session_id, started_at);
    CREATE INDEX IF NOT EXISTS idx_turns_session ON turns(session_id, started_at);
    CREATE INDEX IF NOT EXISTS idx_handoffs_session ON team_handoffs(session_id, sequence);
  `);

  if (!db.prepare('PRAGMA table_info(agent_runs)').all().some((column) => column.name === 'worktree_json')) {
    db.exec('ALTER TABLE agent_runs ADD COLUMN worktree_json TEXT');
  }
  const adapterCols = new Set(db.prepare('PRAGMA table_info(cli_adapters)').all().map((c: any) => c.name));
  for (const [col, def] of [
    ['catalog_source', 'TEXT'],
    ['catalog_updated_at', 'TEXT'],
    ['catalog_version', 'TEXT'],
    ['catalog_error', 'TEXT']
  ]) {
    if (!adapterCols.has(col)) db.exec(`ALTER TABLE cli_adapters ADD COLUMN ${col} ${def}`);
  }

  let ftsEnabled = false;
  try {
    db.exec(`
      CREATE VIRTUAL TABLE IF NOT EXISTS search_index USING fts5(
        session_id UNINDEXED,
        source_id UNINDEXED,
        source_type UNINDEXED,
        title_or_role,
        body
      );
    `);
    ftsEnabled = true;
  } catch {
    ftsEnabled = false;
  }

  seedDefaults(db);
  recoverOrphanedTasks(db);
  return { db, ftsEnabled };
}

function seedDefaults(db: DatabaseSync): void {
  const roleCount = db.prepare('SELECT COUNT(*) as c FROM roles').get() as { c: number };
  if (roleCount.c === 0) {
    const insertRole = db.prepare(`
      INSERT INTO roles (id, name, avatar_json, theme_color, permission, summary, system_prompt, cli_engine, model, effort, is_builtin, sort_order, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    for (const r of createBuiltinRoles()) {
      insertRole.run(
        r.id, r.name, JSON.stringify(r.avatar), r.themeColor, r.permission,
        r.summary, r.systemPrompt, r.cliEngine, r.model, r.effort ?? null,
        r.isBuiltin ? 1 : 0, r.sortOrder, r.createdAt, r.updatedAt
      );
    }
  }

  const adapterCount = db.prepare('SELECT COUNT(*) as c FROM cli_adapters').get() as { c: number };
  if (adapterCount.c === 0) {
    const insertAdapter = db.prepare(`
      INSERT INTO cli_adapters (engine_id, display_name, enabled, executable_path, invocation_type, default_model, available_models_json, extra_args_json, timeout_ms, detected_version, auth_status, sandbox_supported, last_health_check_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    for (const a of createDefaultAdapters()) {
      insertAdapter.run(
        a.engineId, a.displayName, a.enabled ? 1 : 0, a.executablePath,
        a.invocationType, a.defaultModel, JSON.stringify(a.availableModels),
        JSON.stringify(a.extraArgs), a.timeoutMs, a.detectedVersion ?? null,
        a.authStatus, a.sandboxSupported == null ? null : (a.sandboxSupported ? 1 : 0),
        a.lastHealthCheckAt ?? null
      );
    }
  }
}

function recoverOrphanedTasks(db: DatabaseSync): void {
  const now = new Date().toISOString();
  db.prepare(`UPDATE turns SET status = 'cancelled', finished_at = ? WHERE status = 'running'`).run(now);
  db.prepare(`UPDATE agent_runs SET status = 'cancelled', error_message = '服务重启中断', finished_at = ? WHERE status IN ('running', 'queued')`).run(now);
  db.prepare(`UPDATE team_handoffs SET status = 'cancelled' WHERE status = 'delivered'`).run();
}
