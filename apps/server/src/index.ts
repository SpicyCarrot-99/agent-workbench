import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { serve } from '@hono/node-server';
import { Hono } from 'hono';
import { streamSSE } from 'hono/streaming';
import type { CliEngineId } from '@workbench/shared';
import { AgyAdapter } from './adapters/agy.js';
import { ClaudeAdapter } from './adapters/claude.js';
import { CodexAdapter } from './adapters/codex.js';
import { GeminiAdapter } from './adapters/gemini.js';
import { MockAdapter } from './adapters/mock.js';
import type { CliAdapter } from './adapters/types.js';
import { ensureCrossPlatformPath, getGitBranch, readGitDiffForFile, resolveWindowsCli, runQuickCommand } from './adapters/win-proc.js';
import { mergeAdapterModels, WorkbenchRepo } from './db/repo.js';
import { initDatabase } from './db/sqlite.js';
import { SecurityManager } from './middleware/security.js';
import { compactSessionContext } from './orchestrator/compact.js';
import { OrchestratorEngine } from './orchestrator/engine.js';
import { EventBus } from './orchestrator/event-bus.js';
import { Automations } from './orchestrator/automations.js';

export function resolvePlatformInstallCommand(platform: NodeJS.Platform = process.platform): string {
  return platform === 'win32' ? 'npm.cmd' : 'npm';
}

export function formatPosixShellArgs(parts: string[]): string {
  return parts.map((p) => `'${String(p).replace(/'/g, `'\\''`)}'`).join(' ');
}

export function createWorkbenchApp(options?: {
  dataDir?: string;
  fixedToken?: string;
  port?: number;
  adapters?: Partial<Record<CliEngineId, CliAdapter>>;
}) {
  const rootDir = path.resolve(import.meta.dirname, '..', '..', '..');
  const dataDir = options?.dataDir ?? path.join(rootDir, 'data');
  const tmpDir = path.join(dataDir, 'tmp');
  const dbPath = path.join(dataDir, 'workbench.db');
  const port = options?.port ?? 4311;

  const wdb = initDatabase(dbPath);
  const repo = new WorkbenchRepo(wdb);
  const security = new SecurityManager(tmpDir, options?.fixedToken);
  const bus = new EventBus();

  const adapters: Record<CliEngineId, CliAdapter> = {
    claude: new ClaudeAdapter(),
    codex: new CodexAdapter(),
    agy: new AgyAdapter(),
    gemini: new GeminiAdapter(),
    mock: new MockAdapter(),
    ...options?.adapters
  };

  const engine = new OrchestratorEngine(repo, adapters, bus, dataDir, security.internalToken, port);
  const automations = new Automations(wdb.db, repo, engine, bus);
  const app = new Hono();

  app.use('*', security.middleware());

  app.get('/api/health', (c) => c.json({ ok: true, ftsEnabled: wdb.ftsEnabled }));
  app.get('/api/sessions/:id/approvals', (c) => c.json({ approvals: engine.listApprovals(c.req.param('id')) }));
  app.post('/api/sessions/:id/approvals/:approvalId', async (c) => {
    const { decision } = await c.req.json();
    if (decision !== 'accept' && decision !== 'decline') return c.json({ error: '审批选项无效' }, 400);
    const ok = engine.decideApproval(c.req.param('id'), c.req.param('approvalId'), decision === 'accept');
    return ok ? c.json({ ok }) : c.json({ error: '该审批已经结束' }, 404);
  });
  app.get('/api/automations', (c) => c.json({ automations: automations.list() }));
  app.post('/api/automations', async (c) => {
    try {
      automations.create(await c.req.json());
      return c.json({ automations: automations.list() }, 201);
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : String(err) }, 400);
    }
  });
  app.post('/api/automations/:id/run', (c) => {
    try {
      automations.trigger(c.req.param('id'));
      return c.json({ automations: automations.list() }, 202);
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : String(err) }, 409);
    }
  });
  app.delete('/api/automations/:id', (c) => {
    try {
      automations.remove(c.req.param('id'));
      return c.json({ automations: automations.list() });
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : String(err) }, 409);
    }
  });

  app.post('/api/sse-ticket', (c) => c.json({ ticket: security.issueSseTicket() }));

  // ---- Roles ----
  app.get('/api/roles', (c) => c.json({ roles: repo.listRoles() }));
  app.post('/api/roles', async (c) => {
    const body = await c.req.json();
    const role = repo.createRole(body);
    return c.json({ role }, 201);
  });
  app.patch('/api/roles/:id', async (c) => {
    const body = await c.req.json();
    const role = repo.updateRole(c.req.param('id'), body);
    if (!role) return c.json({ error: 'Role not found' }, 404);
    return c.json({ role });
  });
  app.delete('/api/roles/:id', (c) => {
    const ok = repo.deleteRole(c.req.param('id'));
    return c.json({ ok });
  });
  app.post('/api/roles/reset', (c) => {
    return c.json({ roles: repo.resetBuiltinRoles() });
  });

  // ---- Sessions ----
  app.get('/api/sessions', (c) => c.json({ sessions: repo.listSessions() }));
  app.post('/api/sessions', async (c) => {
    const body = await c.req.json();
    const projectPath = body.projectPath || process.cwd();
    const gitBranch = await getGitBranch(projectPath);
    const primaryCliEngine = body.primaryCliEngine || 'claude';
    const session = repo.createSession({
      title: body.title,
      projectPath,
      gitBranch,
      primaryCliEngine,
      primaryModel: body.primaryModel || repo.getAdapter(primaryCliEngine)?.defaultModel || 'claude-opus-5-5',
      primaryRoleId: body.primaryRoleId,
      approvalMode: body.approvalMode || 'standard',
      contextLimitTokens: body.contextLimitTokens || 200000
    });
    return c.json({ session }, 201);
  });
  app.get('/api/sessions/:id/state', async (c) => {
    const sessionId = c.req.param('id');
    await engine.recoverWorktreeResults(sessionId);
    const state = repo.getSessionState(sessionId);
    if (!state) return c.json({ error: 'Session not found' }, 404);
    return c.json(state);
  });
  app.patch('/api/sessions/:id', async (c) => {
    const body = await c.req.json();
    if (Object.hasOwn(body, 'projectPath')) {
      if (typeof body.projectPath !== 'string' || !path.isAbsolute(body.projectPath) ||
        !fs.statSync(body.projectPath, { throwIfNoEntry: false })?.isDirectory()) {
        return c.json({ error: '请选择存在的本机目录' }, 400);
      }
      if (engine.isSessionLocked(c.req.param('id'))) {
        return c.json({ error: '当前任务执行中，完成后可切换项目' }, 409);
      }
      body.projectPath = fs.realpathSync(body.projectPath);
      body.gitBranch = await getGitBranch(body.projectPath);
      if (engine.isSessionLocked(c.req.param('id'))) return c.json({ error: '当前任务执行中' }, 409);
      if (repo.getSession(c.req.param('id'))?.projectPath !== body.projectPath) {
        body.externalSessionId = undefined;
        body.externalSessionEngine = undefined;
        body.externalSessionProjectPath = undefined;
        body.contextUsedTokens = 0;
      }
    }
    const session = repo.updateSession(c.req.param('id'), body);
    if (!session) return c.json({ error: 'Session not found' }, 404);
    return c.json({ session });
  });
  app.delete('/api/sessions/:id', (c) => {
    const ok = repo.deleteSession(c.req.param('id'));
    return c.json({ ok });
  });

  app.post('/api/sessions/:id/messages', async (c) => {
    const body = await c.req.json();
    try {
      const res = await engine.startTurn({
        sessionId: c.req.param('id'),
        content: String(body.content || ''),
        mentions: Array.isArray(body.mentions) ? body.mentions : [],
        attachments: Array.isArray(body.attachments) ? body.attachments : [],
        primaryCliEngine: body.primaryCliEngine,
        primaryModel: body.primaryModel,
        approvalMode: body.approvalMode
      });
      return c.json(res, 201);
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : String(err) }, 409);
    }
  });

  app.post('/api/sessions/:id/compact', async (c) => {
    const sessionId = c.req.param('id');
    if (engine.isSessionLocked(sessionId)) {
      return c.json({ error: '当前任务执行中，完成后可压缩上下文' }, 409);
    }
    const sess = repo.getSession(sessionId);
    if (!sess) return c.json({ error: 'Session not found' }, 404);
    const adapter = adapters[sess.primaryCliEngine] || adapters.mock;
    const snap = await compactSessionContext({
      repo,
      adapter,
      sessionId: sess.id,
      dataDir,
      abortSignal: new AbortController().signal
    });
    return c.json({ snapshot: snap });
  });

  // ---- Runs ----
  app.post('/api/runs/:runId/cancel', (c) => {
    const ok = engine.cancelRun(c.req.param('runId'));
    return c.json({ ok });
  });
  app.post('/api/turns/:turnId/cancel', (c) => {
    const ok = engine.cancelTurn(c.req.param('turnId'));
    return c.json({ ok });
  });
  app.post('/api/runs/:runId/retry', async (c) => {
    const body = await c.req.json().catch(() => ({}));
    const run = await engine.retryRun(c.req.param('runId'), body);
    return c.json({ run });
  });
  app.get('/api/runs/:runId/diff', async (c) => {
    const run = repo.getRun(c.req.param('runId'));
    if (!run) return c.json({ error: 'Run not found' }, 404);
    const file = c.req.query('file');
    const fileIndex = run.changedFiles.findIndex((changed) => changed.path === file);
    if (!file || fileIndex < 0) return c.json({ diff: '' });
    const sess = repo.getSession(run.sessionId);
    const diff = run.worktree
      ? await engine.worktreeDiff(run, fileIndex)
      : sess ? await readGitDiffForFile(sess.projectPath, file) : '';
    return c.json({ diff });
  });
  app.post('/api/runs/:runId/apply', async (c) => {
    try {
      return c.json(await engine.applyRunChanges(c.req.param('runId')));
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : String(err) }, 409);
    }
  });
  app.get('/api/runs/:runId/log', (c) => {
    const run = repo.getRun(c.req.param('runId'));
    if (!run || !fs.existsSync(run.logFilePath)) return c.json({ lines: [] });
    const text = fs.readFileSync(run.logFilePath, 'utf8');
    return c.json({ lines: text.split(/\r?\n/).filter(Boolean).slice(-200) });
  });

  // ---- Internal MCP Delegate ----
  app.post('/api/internal/delegate', async (c) => {
    try {
      const body = await c.req.json();
      const env = await engine.handleInternalMcpDelegate({
        sessionId: String(body.sessionId || ''),
        turnId: String(body.turnId || ''),
        parentRunId: String(body.parentRunId || ''),
        roleName: String(body.role || ''),
        instruction: String(body.instruction || ''),
        fromRole: typeof body.fromRole === 'string' ? body.fromRole : undefined,
        sourceRunId: typeof body.sourceRunId === 'string' ? body.sourceRunId : undefined,
        handoffSummary: typeof body.handoffSummary === 'string' ? body.handoffSummary : undefined
      });
      return c.json(env);
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : String(err) }, 409);
    }
  });

  // ---- Adapters ----
  app.get('/api/adapters', (c) => c.json({ adapters: repo.listAdapters() }));
  app.patch('/api/adapters/:engineId', async (c) => {
    const body = await c.req.json();
    const adapter = repo.updateAdapter(c.req.param('engineId'), body);
    if (!adapter) return c.json({ error: 'Adapter not found' }, 404);
    return c.json({ adapter });
  });
  app.get('/api/adapters/health', async (c) => {
    const configs = repo.listAdapters();
    const results = await Promise.all(
      configs.map(async (cfg) => {
        const impl = adapters[cfg.engineId];
        if (!impl) return cfg;
        const probe = await impl.probe(cfg.executablePath || undefined);
        return repo.updateAdapter(cfg.engineId, {
          executablePath: probe.executablePath || cfg.executablePath,
          invocationType: probe.invocationType,
          detectedVersion: probe.detectedVersion,
          authStatus: probe.authStatus,
          sandboxSupported: probe.sandboxSupported,
          lastHealthCheckAt: new Date().toISOString()
        });
      })
    );
    return c.json({ adapters: results });
  });
  const refreshAdapterCatalog = async (engineId: CliEngineId, resetPath = false) => {
    const cfg = repo.getAdapter(engineId);
    const impl = adapters[engineId];
    if (!cfg || !impl) return null;
    const probe = await impl.probe(resetPath ? undefined : (cfg.executablePath || undefined));
    const resolvedPath = probe.executablePath || (resetPath ? '' : cfg.executablePath);
    if (!impl.listModels || probe.authStatus === 'missing') {
      return repo.updateAdapter(engineId, {
        executablePath: resolvedPath,
        invocationType: probe.invocationType,
        detectedVersion: probe.detectedVersion,
        authStatus: probe.authStatus,
        sandboxSupported: probe.sandboxSupported,
        lastHealthCheckAt: new Date().toISOString(),
        catalogSource: cfg.availableModels.some((m) => m.source === 'custom') ? 'mixed' : 'preset',
        catalogUpdatedAt: new Date().toISOString(),
        catalogVersion: probe.detectedVersion,
        catalogError: undefined
      });
    }
    try {
      const discovered = await impl.listModels(resolvedPath || undefined);
      const merged = mergeAdapterModels(cfg.availableModels, discovered, engineId);
      const hasCustom = merged.some((m) => m.source === 'custom');
      return repo.updateAdapter(engineId, {
        executablePath: resolvedPath,
        invocationType: probe.invocationType,
        detectedVersion: probe.detectedVersion,
        authStatus: probe.authStatus,
        sandboxSupported: probe.sandboxSupported,
        lastHealthCheckAt: new Date().toISOString(),
        availableModels: merged,
        catalogSource: hasCustom ? 'mixed' : 'cli',
        catalogUpdatedAt: new Date().toISOString(),
        catalogVersion: probe.detectedVersion,
        catalogError: undefined
      });
    } catch (err) {
      return repo.updateAdapter(engineId, {
        executablePath: resolvedPath,
        invocationType: probe.invocationType,
        detectedVersion: probe.detectedVersion,
        authStatus: probe.authStatus,
        sandboxSupported: probe.sandboxSupported,
        lastHealthCheckAt: new Date().toISOString(),
        catalogError: err instanceof Error ? err.message : String(err)
      });
    }
  };

  const launchTerminalTask = (title: string, command: string, args: string[]) => {
    if (process.platform === 'win32') {
      const child = spawn('cmd.exe', ['/c', 'start', title, command, ...args], {
        detached: true,
        stdio: 'ignore',
        shell: false
      });
      child.on('error', () => {});
      child.unref();
      return;
    }
    if (process.platform === 'darwin') {
      fs.mkdirSync(tmpDir, { recursive: true });
      const scriptPath = path.join(tmpDir, `launch-${crypto.randomUUID().slice(0, 8)}.command`);
      const lines = [
        '#!/bin/sh',
        'trap \'rm -f -- "$0"\' EXIT',
        `export PATH=${formatPosixShellArgs([ensureCrossPlatformPath()])}`
      ];
      if (command === process.execPath && process.env.ELECTRON_RUN_AS_NODE === '1') {
        lines.push('export ELECTRON_RUN_AS_NODE=1');
      }
      lines.push(formatPosixShellArgs([command, ...args]), '');
      fs.writeFileSync(scriptPath, lines.join('\n'), { encoding: 'utf8', mode: 0o700 });
      const child = spawn('open', ['-a', 'Terminal', scriptPath], {
        detached: true,
        stdio: 'ignore',
        shell: false
      });
      child.on('error', () => {});
      child.unref();
      return;
    }
    const child = spawn('x-terminal-emulator', ['-e', command, ...args], {
      detached: true,
      stdio: 'ignore',
      shell: false
    });
    child.on('error', () => {});
    child.unref();
  };

  app.post('/api/adapters/connect-all', async (c) => {
    const configs = repo.listAdapters();
    const results = await Promise.all(
      configs.map((cfg) => (cfg.engineId === 'mock' ? Promise.resolve(cfg) : refreshAdapterCatalog(cfg.engineId, false)))
    );
    return c.json({ adapters: results.filter(Boolean) });
  });

  app.post('/api/adapters/:engineId/connect', async (c) => {
    const engineId = c.req.param('engineId') as CliEngineId;
    const cfg = repo.getAdapter(engineId);
    const impl = adapters[engineId];
    if (!cfg || !impl) return c.json({ error: 'Adapter not found' }, 404);
    const body = await c.req.json().catch(() => ({} as Record<string, unknown>));
    const action = body.action === 'login' || body.action === 'install' ? body.action : 'auto';
    const resetPath = Boolean(body.resetPath);

    if (action === 'install') {
      const npmPackages: Partial<Record<CliEngineId, string>> = {
        claude: '@anthropic-ai/claude-code',
        codex: '@openai/codex',
        gemini: '@google/gemini-cli'
      };
      const pkg = npmPackages[engineId];
      if (!pkg) {
        return c.json({ ok: false, message: '该引擎需通过官方桌面端安装（如 Antigravity）' }, 400);
      }
      launchTerminalTask(`安装 ${cfg.displayName}`, resolvePlatformInstallCommand(), ['install', '-g', pkg]);
      return c.json({
        ok: true,
        launched: true,
        message: `已打开安装窗口（npm install -g ${pkg}），完成后请点击「重新扫描」`,
        adapter: cfg
      });
    }

    if (action === 'login') {
      const bin = resolveWindowsCli(engineId, cfg.executablePath || undefined);
      if (!bin) {
        return c.json({ ok: false, message: `未检测到 ${cfg.displayName} 可执行文件，请先安装或点击重新扫描` }, 400);
      }
      const loginArgsMap: Partial<Record<CliEngineId, string[]>> = {
        claude: ['auth', 'login'],
        codex: ['login'],
        gemini: [],
        agy: []
      };
      const extraArgs = loginArgsMap[engineId] || [];
      launchTerminalTask(`连接登录 ${cfg.displayName}`, bin.command, [...bin.prefixArgs, ...extraArgs]);
      return c.json({
        ok: true,
        launched: true,
        message: `已打开 ${cfg.displayName} 官方登录窗口，完成授权后请点击「刷新状态」`,
        adapter: cfg
      });
    }

    const updated = await refreshAdapterCatalog(engineId, resetPath);
    if (!updated) return c.json({ error: 'Adapter not found' }, 404);
    return c.json({
      ok: updated.authStatus === 'ready',
      status: updated.authStatus,
      adapter: updated
    });
  });

  app.post('/api/adapters/:engineId/models/refresh', async (c) => {
    const engineId = c.req.param('engineId') as CliEngineId;
    const updated = await refreshAdapterCatalog(engineId, false);
    if (!updated) return c.json({ error: 'Adapter not found' }, 404);
    return c.json({ adapter: updated });
  });
  app.post('/api/adapters/:engineId/models/custom', async (c) => {
    const engineId = c.req.param('engineId') as CliEngineId;
    const cfg = repo.getAdapter(engineId);
    if (!cfg) return c.json({ error: 'Adapter not found' }, 404);
    const body = await c.req.json();
    const id = String(body.id || '').trim();
    if (!id) return c.json({ error: '模型 ID 不能为空' }, 400);
    const action = body.action === 'remove' ? 'remove' : 'add';
    let next = [...cfg.availableModels];
    if (action === 'remove') {
      next = next.filter((m) => !(m.id === id && m.source === 'custom'));
    } else if (!next.some((m) => m.id === id)) {
      next.push({
        id,
        label: String(body.label || id).trim(),
        contextLimitTokens: Number(body.contextLimitTokens) || 200000,
        source: 'custom',
        updatedAt: new Date().toISOString()
      });
    }
    const updated = repo.updateAdapter(engineId, {
      availableModels: next,
      catalogSource: next.some((m) => m.source === 'cli') ? 'mixed' : 'preset'
    });
    return c.json({ adapter: updated });
  });
  app.post('/api/adapters/:engineId/models/verify', async (c) => {
    const engineId = c.req.param('engineId') as CliEngineId;
    const cfg = repo.getAdapter(engineId);
    const impl = adapters[engineId];
    if (!cfg || !impl) return c.json({ error: 'Adapter not found' }, 404);
    const body = await c.req.json();
    const modelId = String(body.model || cfg.defaultModel).trim();
    const verifyDir = path.join(dataDir, 'tmp', `verify-${crypto.randomUUID().slice(0, 8)}`);
    fs.mkdirSync(verifyDir, { recursive: true });
    const runId = `verify-${crypto.randomUUID().slice(0, 8)}`;
    const now = new Date().toISOString();
    try {
      const res = await impl.run(
        {
          runId,
          sessionId: 'verify',
          turnId: runId,
          cwd: verifyDir,
          depth: 1,
          permission: 'readonly',
          approvalMode: 'standard',
          model: modelId,
          prompt: 'Reply with exactly OK',
          timeoutMs: 25000,
          executableOverride: cfg.executablePath || undefined,
          sandboxSupported: cfg.sandboxSupported,
          verifyOnly: true,
          tmpDir: path.join(dataDir, 'tmp'),
          logFilePath: path.join(dataDir, 'logs', `${runId}.jsonl`)
        },
        () => {},
        new AbortController().signal
      );
      const ok = res.exitCode === 0;
      const nextModels = cfg.availableModels.map((m) =>
        m.id === modelId
          ? { ...m, verified: ok, verifiedAt: now, lastError: ok ? undefined : (res.errorMessage || '验证失败') }
          : m
      );
      const updated = repo.updateAdapter(engineId, { availableModels: nextModels });
      return c.json({ ok, model: modelId, error: ok ? undefined : res.errorMessage, adapter: updated });
    } finally {
      try { fs.rmSync(verifyDir, { recursive: true, force: true }); } catch { /* ignore */ }
    }
  });

  // ---- File System & Search & Attachments ----
  app.get('/api/fs/recent', (c) => c.json({ projects: repo.listRecentProjects(5) }));
  app.get('/api/fs/directories', async (c) => {
    const target = c.req.query('path') || os.homedir();
    if (!path.isAbsolute(target)) return c.json({ error: '请选择本机目录' }, 400);
    try {
      const current = await fs.promises.realpath(target);
      const parent = path.dirname(current);
      const directories = (await fs.promises.readdir(current, { withFileTypes: true }))
        .filter((entry) => entry.isDirectory())
        .sort((a, b) => a.name.localeCompare(b.name))
        .map((entry) => ({ name: entry.name, path: path.join(current, entry.name) }));
      const drivePaths = process.platform === 'win32'
        ? Array.from({ length: 26 }, (_, i) => String.fromCharCode(65 + i) + ':' + path.sep)
        : ['/'];
      const roots = (await Promise.all(drivePaths.map(async (drive) =>
        (await fs.promises.stat(drive).catch(() => null))?.isDirectory() ? drive : null))).filter(Boolean);
      return c.json({ current, parent: parent !== current ? parent : null, directories, roots });
    } catch {
      return c.json({ error: '无法读取该目录' }, 400);
    }
  });
  app.post('/api/fs/open-explorer', async (c) => {
    const body = await c.req.json();
    const target = String(body.path || '');
    if (!target || !path.isAbsolute(target)) {
      return c.json({ error: '请选择本机目录' }, 400);
    }
    const stat = fs.statSync(target, { throwIfNoEntry: false });
    if (!stat?.isDirectory()) {
      return c.json({ error: '目标不是有效目录' }, 400);
    }
    const resolved = fs.realpathSync(target);
    if (process.platform === 'win32') {
      await runQuickCommand('explorer.exe', [resolved], undefined, 2000);
    } else if (process.platform === 'darwin') {
      await runQuickCommand('open', ['--', resolved], undefined, 2000);
    } else {
      await runQuickCommand('xdg-open', ['--', resolved], undefined, 2000);
    }
    return c.json({ ok: true });
  });
  app.get('/api/search', (c) => {
    const q = c.req.query('q') || '';
    const project = c.req.query('project') || undefined;
    return c.json({ results: repo.search(q, project) });
  });
  app.post('/api/attachments', async (c) => {
    const form = await c.req.formData();
    const file = form.get('file');
    const sessionId = String(form.get('sessionId') || 'common');
    if (!(file instanceof File)) return c.json({ error: 'Missing file' }, 400);
    const dir = path.join(dataDir, 'attachments', sessionId);
    fs.mkdirSync(dir, { recursive: true });
    const id = `att-${crypto.randomUUID().slice(0, 8)}`;
    const safeName = file.name.replace(/[^a-zA-Z0-9._-\u4e00-\u9fa5]/g, '_');
    const localPath = path.join(dir, `${id}-${safeName}`);
    const buf = Buffer.from(await file.arrayBuffer());
    fs.writeFileSync(localPath, buf);
    return c.json({
      attachment: {
        id,
        name: file.name,
        mimeType: file.type || 'application/octet-stream',
        sizeBytes: buf.length,
        localPath
      }
    });
  });

  // ---- SSE Streams ----
  app.get('/api/sessions/:id/events', (c) => {
    const sessionId = c.req.param('id');
    const lastIdHeader = c.req.header('last-event-id');
    const lastId = lastIdHeader ? Number.parseInt(lastIdHeader, 10) : undefined;
    return streamSSE(c, async (stream) => {
      const unsub = bus.subscribeSession(sessionId, lastId, (id, ev) => {
        void stream.writeSSE({ id: String(id), event: ev.type, data: JSON.stringify(ev) });
      });
      stream.onAbort(() => unsub());
      while (true) {
        await stream.sleep(15000);
        await stream.writeSSE({ event: 'ping', data: '{}' });
      }
    });
  });

  app.get('/api/events/global', (c) => {
    return streamSSE(c, async (stream) => {
      const unsub = bus.subscribeGlobal((id, ev) => {
        void stream.writeSSE({ id: String(id), event: ev.type, data: JSON.stringify(ev) });
      });
      stream.onAbort(() => unsub());
      while (true) {
        await stream.sleep(15000);
        await stream.writeSSE({ event: 'ping', data: '{}' });
      }
    });
  });

  return { app, repo, security, bus, engine, automations };
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === path.resolve(import.meta.filename);
if (isMain && process.env.WORKBENCH_BUNDLED_SERVER !== '1') {
  const port = Number(process.env.PORT || 4311);
  const { app, automations } = createWorkbenchApp({ port });
  setInterval(() => automations.tick(), 1000).unref();
  serve({ fetch: app.fetch, hostname: '127.0.0.1', port }, () => {
    console.log(`[Agent Workbench Server] Listening on http://127.0.0.1:${port}`);
  });
}
