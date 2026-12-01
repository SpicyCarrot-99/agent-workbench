import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createWorkbenchApp } from './index.js';
import { MockAdapter } from './adapters/mock.js';
import { compactSessionContext } from './orchestrator/compact.js';
import { buildDelegateEnvelope } from './orchestrator/envelope.js';
import { DelegateStreamFilter } from './orchestrator/parser.js';

test('DelegateStreamFilter hides delegate fence and preserves normal markdown', () => {
  const filter = new DelegateStreamFilter();
  let visible = '';
  visible += filter.push('我先规划一下：\n');
  visible += filter.push('```delegate\n');
  visible += filter.push('{"mode":"parallel","tasks":[{"role":"点子王","instruction":"出方案"}]}\n');
  visible += filter.push('```\n');
  visible += filter.push('```ts\nconst a = 1;\n```\n');
  visible += filter.flush();

  assert.equal(filter.payloads.length, 1);
  assert.equal(filter.payloads[0].tasks[0].role, '点子王');
  assert.ok(!visible.includes('delegate'));
  assert.ok(visible.includes('const a = 1;'));
});

test('buildDelegateEnvelope trims overly long summaries', () => {
  const longText = 'A'.repeat(5000);
  const env = buildDelegateEnvelope({
    id: 'run-1',
    sessionId: 's1',
    turnId: 't1',
    depth: 1,
    batchIndex: 1,
    roleNameSnapshot: '调研员',
    permissionSnapshot: 'readonly',
    cliEngine: 'mock',
    model: 'mock-fast',
    taskInstruction: 'test',
    status: 'completed',
    finalSummary: longText,
    changedFiles: [],
    logFilePath: 'data/logs/run-1.jsonl',
    inputTokens: 10,
    outputTokens: 10,
    startedAt: new Date().toISOString()
  });
  assert.ok(env.summary.length < 3600);
  assert.ok(env.summary.includes('中间内容已裁剪'));
});

test('Security middleware blocks missing token and allows valid requests', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'wb-test-'));
  const { app } = createWorkbenchApp({ dataDir: tmpDir, fixedToken: 'test-token-123' });

  const badRes = await app.request('/api/roles', {
    headers: { host: '127.0.0.1:4311' }
  });
  assert.equal(badRes.status, 403);

  const badHost = await app.request('/api/roles', {
    headers: { host: 'evil.com', 'x-workbench-token': 'test-token-123' }
  });
  assert.equal(badHost.status, 403);

  const okRes = await app.request('/api/roles', {
    headers: { host: '127.0.0.1:4311', 'x-workbench-token': 'test-token-123' }
  });
  assert.equal(okRes.status, 200);
  const data = await okRes.json();
  assert.equal(data.roles.length, 9);
});

test('Mock end-to-end turn execution and session state hydration', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'wb-e2e-'));
  const { app, repo } = createWorkbenchApp({ dataDir: tmpDir, fixedToken: 'tok' });
  const headers = {
    host: '127.0.0.1:4311',
    'content-type': 'application/json',
    'x-workbench-token': 'tok'
  };

  const createSess = await app.request('/api/sessions', {
    method: 'POST',
    headers,
    body: JSON.stringify({
      projectPath: tmpDir,
      primaryCliEngine: 'mock',
      primaryModel: 'mock-fast'
    })
  });
  assert.equal(createSess.status, 201);
  const { session } = await createSess.json();

  // Send message to mock
  const msgRes = await app.request(`/api/sessions/${session.id}/messages`, {
    method: 'POST',
    headers,
    body: JSON.stringify({
      content: '你好，测试一下',
      mentions: [],
      attachments: []
    })
  });
  assert.equal(msgRes.status, 201);

  // Wait briefly for mock turn to complete
  await new Promise((r) => setTimeout(r, 400));
  const stateRes = await app.request(`/api/sessions/${session.id}/state`, { headers });
  const state = await stateRes.json();
  assert.ok(state.messages.length >= 2);
  assert.equal(state.activeTurn, null);

  // Switch engine should clear externalSessionId
  repo.updateSession(session.id, {
    externalSessionId: 'mock-123',
    externalSessionEngine: 'mock',
    externalSessionProjectPath: tmpDir
  });
  await app.request(`/api/sessions/${session.id}/messages`, {
    method: 'POST',
    headers,
    body: JSON.stringify({
      content: '切换引擎',
      mentions: [],
      attachments: [],
      primaryCliEngine: 'claude'
    })
  });
  const afterSwitch = repo.getSession(session.id)!;
  assert.equal(afterSwitch.primaryCliEngine, 'claude');
  assert.equal(afterSwitch.externalSessionId, undefined);
});

test('compactSessionContext rolls previous activeSnapshot into second compaction and clears externalSessionId', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'wb-compact-'));
  const { repo } = createWorkbenchApp({ dataDir: tmpDir, fixedToken: 'tok' });
  const sess = repo.createSession({ projectPath: tmpDir, primaryCliEngine: 'mock', primaryModel: 'mock-fast' });
  repo.updateSession(sess.id, { externalSessionId: 'ext-1', externalSessionEngine: 'mock', externalSessionProjectPath: tmpDir });

  repo.createMessage({
    id: 'm1', sessionId: sess.id, turnId: 't1', role: 'user', content: '第一轮核心目标：搭建工作台',
    mentions: [], attachments: [], linkedRunIds: [], isCompacted: false, createdAt: new Date().toISOString()
  });

  let capturedPrompts: string[] = [];
  const spyAdapter = new MockAdapter();
  const origRun = spyAdapter.run.bind(spyAdapter);
  spyAdapter.run = async (req, emit, sig) => {
    capturedPrompts.push(req.prompt);
    return origRun(req, emit, sig);
  };

  const snap1 = await compactSessionContext({ repo, adapter: spyAdapter, sessionId: sess.id, dataDir: tmpDir, abortSignal: new AbortController().signal });
  assert.equal(repo.getSession(sess.id)!.externalSessionId, undefined);
  assert.equal(repo.getSession(sess.id)!.activeSnapshotId, snap1.id);

  repo.createMessage({
    id: 'm2', sessionId: sess.id, turnId: 't2', role: 'user', content: '第二轮补充需求',
    mentions: [], attachments: [], linkedRunIds: [], isCompacted: false, createdAt: new Date().toISOString()
  });
  await compactSessionContext({ repo, adapter: spyAdapter, sessionId: sess.id, dataDir: tmpDir, abortSignal: new AbortController().signal });
  assert.equal(capturedPrompts.length, 2);
  assert.ok(capturedPrompts[1].includes('早期归档摘要'));
});

test('Leading single @Role routes directly to readonly AgentRun', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'wb-direct-'));
  const { app, repo } = createWorkbenchApp({ dataDir: tmpDir, fixedToken: 'tok' });
  const reviewer = repo.getRoleByName('审查官')!;
  repo.updateRole(reviewer.id, { cliEngine: 'mock', model: 'mock-fast' });

  const headers = { host: '127.0.0.1:4311', 'content-type': 'application/json', 'x-workbench-token': 'tok' };
  const sessRes = await app.request('/api/sessions', {
    method: 'POST', headers, body: JSON.stringify({ projectPath: tmpDir, primaryCliEngine: 'mock', primaryModel: 'mock-fast' })
  });
  const { session } = await sessRes.json();

  await app.request(`/api/sessions/${session.id}/messages`, {
    method: 'POST',
    headers,
    body: JSON.stringify({
      content: '@审查官 检查一下代码',
      mentions: [{ roleId: reviewer.id, roleName: '审查官', startOffset: 0, endOffset: 4 }],
      attachments: []
    })
  });

  await new Promise((r) => setTimeout(r, 400));
  const runs = repo.listRuns(session.id);
  assert.equal(runs.length, 1);
  assert.equal(runs[0].depth, 1);
  assert.equal(runs[0].permissionSnapshot, 'readonly');
  assert.equal(runs[0].status, 'completed');
});
