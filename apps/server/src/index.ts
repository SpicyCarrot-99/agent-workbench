import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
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
import { getGitBranch, readGitDiffForFile, runQuickCommand } from './adapters/win-proc.js';
import { WorkbenchRepo } from './db/repo.js';
import { initDatabase } from './db/sqlite.js';
import { SecurityManager } from './middleware/security.js';
import { compactSessionContext } from './orchestrator/compact.js';
import { OrchestratorEngine } from './orchestrator/engine.js';
import { EventBus } from './orchestrator/event-bus.js';

export function createWorkbenchApp(options?: { dataDir?: string; fixedToken?: string; port?: number }) {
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
    mock: new MockAdapter()
  };

  const engine = new OrchestratorEngine(repo, adapters, bus, dataDir, security.token, port);
  const app = new Hono();

  app.use('*', security.middleware());

  app.get('/api/health', (c) => c.json({ ok: true, ftsEnabled: wdb.ftsEnabled }));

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
    const session = repo.createSession({
      title: body.title,
      projectPath,
      gitBranch,
      primaryCliEngine: body.primaryCliEngine || 'claude',
      primaryModel: body.primaryModel || 'claude-opus-5-5',
      primaryRoleId: body.primaryRoleId,
      approvalMode: body.approvalMode || 'standard',
      contextLimitTokens: body.contextLimitTokens || 200000
    });
    return c.json({ session }, 201);
  });
  app.get('/api/sessions/:id/state', (c) => {
    const state = repo.getSessionState(c.req.param('id'));
    if (!state) return c.json({ error: 'Session not found' }, 404);
    return c.json(state);
  });
  app.patch('/api/sessions/:id', async (c) => {
    const body = await c.req.json();
    if (body.projectPath) {
      body.gitBranch = await getGitBranch(body.projectPath);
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
    const sess = repo.getSession(c.req.param('id'));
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
    const sess = repo.getSession(run.sessionId);
    const file = c.req.query('file');
    if (!sess || !file) return c.json({ diff: '' });
    const diff = await readGitDiffForFile(sess.projectPath, file);
    return c.json({ diff });
  });
  app.get('/api/runs/:runId/log', (c) => {
    const run = repo.getRun(c.req.param('runId'));
    if (!run || !fs.existsSync(run.logFilePath)) return c.json({ lines: [] });
    const text = fs.readFileSync(run.logFilePath, 'utf8');
    return c.json({ lines: text.split(/\r?\n/).filter(Boolean).slice(-200) });
  });

  // ---- Internal MCP Delegate ----
  app.post('/api/internal/delegate', async (c) => {
    const body = await c.req.json();
    const env = await engine.handleInternalMcpDelegate({
      sessionId: String(body.sessionId || ''),
      turnId: String(body.turnId || ''),
      parentRunId: body.parentRunId || undefined,
      roleName: String(body.role || ''),
      instruction: String(body.instruction || '')
    });
    return c.json(env);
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

  // ---- File System & Search & Attachments ----
  app.get('/api/fs/recent', (c) => c.json({ projects: repo.listRecentProjects(5) }));
  app.post('/api/fs/open-explorer', async (c) => {
    const body = await c.req.json();
    const target = String(body.path || '');
    if (target && fs.existsSync(target) && process.platform === 'win32') {
      await runQuickCommand('explorer.exe', [target], undefined, 2000);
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

  return { app, repo, security, bus, engine };
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === path.resolve(import.meta.filename);
if (isMain) {
  const port = Number(process.env.PORT || 4311);
  const { app } = createWorkbenchApp({ port });
  serve({ fetch: app.fetch, hostname: '127.0.0.1', port }, () => {
    console.log(`[Agent Workbench Server] Listening on http://127.0.0.1:${port}`);
  });
}
