import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import type { AgentRun, CliEngineId } from '@workbench/shared';
import { MockAdapter } from '../adapters/mock.js';
import { runQuickCommand } from '../adapters/win-proc.js';
import { createWorkbenchApp } from '../index.js';

const headers = { host: '127.0.0.1:4311', 'content-type': 'application/json', 'x-workbench-token': 'worktree-test' };
const ok = { exitCode: 0, finalText: '', inputTokens: 0, outputTokens: 0, changedFiles: [] };
const binary = Buffer.from([0, 1, 2, 128, 255]);

async function git(cwd: string, ...args: string[]): Promise<string> {
  const result = await runQuickCommand('git', args, cwd);
  assert.equal(result.code, 0, result.stderr);
  return result.stdout.trim();
}

async function setup(primaryCliEngine: CliEngineId, withGit: boolean) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'wb-worktree-test-'));
  const root = path.join(dataDir, 'repo');
  const projectPath = path.join(root, 'workspace');
  fs.mkdirSync(projectPath, { recursive: true });
  if (withGit) {
    await git(root, 'init', '-q');
    await git(root, 'config', 'user.email', 'test@example.invalid');
    await git(root, 'config', 'user.name', 'Workbench Test');
    for (const file of ['a.txt', 'b.txt', 'staged.txt']) {
      fs.writeFileSync(path.join(projectPath, file), 'base ' + file + '\n');
    }
    await git(root, 'add', '.');
    await git(root, 'commit', '-qm', 'base');
    fs.writeFileSync(path.join(projectPath, 'staged.txt'), 'existing staged edit\n');
    fs.writeFileSync(path.join(projectPath, 'local.txt'), 'existing local file\n');
    await git(root, 'add', 'workspace/staged.txt');
  }

  const adapter = new MockAdapter();
  const { app, repo, bus, engine } = createWorkbenchApp({
    dataDir, fixedToken: 'worktree-test', adapters: { codex: adapter, mock: adapter }
  });
  const roles = repo.listRoles().filter((role) => role.permission === 'readwrite').slice(0, 2);
  for (const role of roles) repo.updateRole(role.id, { cliEngine: 'mock', model: 'mock-fast' });
  const tasks = roles.map((role, i) => ({ role: role.name, instruction: i === 0 ? 'a' : 'b' }));
  const visited: string[] = [];
  let running = 0;
  let peak = 0;
  let release!: () => void;
  const bothStarted = new Promise<void>((resolve) => { release = resolve; });
  adapter.run = async (req, emit) => {
    if (req.depth === 0) {
      if (primaryCliEngine === 'codex') {
        const responses = await Promise.all(tasks.map((task) => app.request('/api/internal/delegate', {
          method: 'POST', headers, body: JSON.stringify({ ...task, sessionId: req.sessionId, turnId: req.turnId, parentRunId: req.runId })
        })));
        assert.ok(responses.every((response) => response.status === 200));
      } else if (!req.prompt.includes('runId')) {
        const fence = '\x60\x60\x60';
        emit({ type: 'text_delta', text: fence + 'delegate\n' + JSON.stringify({ mode: 'parallel', tasks }) + '\n' + fence });
      }
    } else {
      visited.push(req.cwd);
      peak = Math.max(peak, ++running);
      if (running === 2) release();
      if (withGit) {
        const controller = new AbortController();
        const timeout = delay(7000, undefined, { signal: controller.signal }).then(() => { throw new Error('writers did not overlap'); });
        try {
          await Promise.race([bothStarted, timeout]);
        } finally {
          controller.abort();
        }
        assert.equal(path.basename(req.cwd), 'workspace');
        assert.equal(fs.existsSync(path.join(req.cwd, 'local.txt')), false);
        fs.writeFileSync(path.join(req.cwd, req.prompt + '.txt'), 'agent ' + req.prompt + '\n');
        if (req.prompt === 'a') {
          await git(req.cwd, 'commit', '-qam', 'agent commit');
          fs.writeFileSync(path.join(req.cwd, '新 文件.txt'), '你好\n');
          fs.writeFileSync(path.join(req.cwd, 'data.bin'), binary);
        } else {
          fs.writeFileSync(path.join(req.cwd, 'added.txt'), 'second change\n');
        }
      } else {
        await delay(30);
      }
      running--;
    }
    return ok;
  };
  const session = repo.createSession({ projectPath, primaryCliEngine, primaryModel: 'test' });
  const turnFinished = new Promise<void>((resolve, reject) => {
    bus.subscribeSession(session.id, undefined, (_, event) => {
      if (event.type === 'turn.completed') resolve();
      if (event.type === 'turn.failed') reject(new Error(event.errorMessage));
    });
  });
  await engine.startTurn({ sessionId: session.id, content: 'Run both roles', mentions: [], attachments: [] });
  await turnFinished;
  const runs = repo.listRuns(session.id).sort((a, b) => a.taskInstruction.localeCompare(b.taskInstruction));
  return { app, runs, root, projectPath, peak, visited };
}

for (const engine of ['mock', 'codex'] as const) {
  test(engine + ' isolates parallel Git writers and applies only the reviewed patch', { timeout: 25000 }, async () => {
    const { app, runs, root, projectPath, peak, visited } = await setup(engine, true);
    const [first, second] = runs;
    assert.equal(peak, 2);
    assert.equal(new Set(visited).size, 2);
    assert.ok(visited.every((cwd) => !path.relative(root, cwd) || path.relative(root, cwd).startsWith('..')));
    assert.equal(first.worktree?.state, 'ready', first.errorMessage);
    assert.equal(second.worktree?.state, 'ready', second.errorMessage);
    assert.equal(first.worktree.baseCommit, second.worktree.baseCommit);
    assert.deepEqual(new Set(first.changedFiles.map((f) => f.path)),
      new Set(['workspace/a.txt', 'workspace/新 文件.txt', 'workspace/data.bin']));
    assert.equal(fs.readFileSync(path.join(projectPath, 'a.txt'), 'utf8').trim(), 'base a.txt');

    const preview = (run: AgentRun, file: string) => app.request('/api/runs/' + run.id + '/diff?file=' + encodeURIComponent(file), { headers });
    const apply = (run: AgentRun) => app.request('/api/runs/' + run.id + '/apply', { method: 'POST', headers, body: '{}' });
    const diff = await (await preview(first, 'workspace/新 文件.txt')).json();
    assert.match(diff.diff, /\+你好/);
    assert.doesNotMatch(diff.diff, /\+agent a|GIT binary patch/);
    assert.match((await (await preview(first, 'workspace/data.bin')).json()).diff, /GIT binary patch/);

    await git(root, 'switch', '-qc', 'review');
    const applied = await Promise.all([apply(first), apply(first)]);
    for (const response of applied) {
      assert.equal(response.status, 200, await response.clone().text());
      assert.equal((await response.json()).run.worktree.state, 'applied');
    }
    assert.equal(await git(root, 'branch', '--show-current'), 'review');
    assert.equal(await git(root, 'rev-parse', 'HEAD'), first.worktree.baseCommit);
    assert.equal(fs.readFileSync(path.join(projectPath, 'a.txt'), 'utf8').trim(), 'agent a');
    assert.deepEqual(fs.readFileSync(path.join(projectPath, 'data.bin')), binary);
    assert.deepEqual(await (await preview(first, 'workspace/新 文件.txt')).json(), diff);

    fs.writeFileSync(path.join(projectPath, 'b.txt'), 'conflicting local edit\n');
    const conflict = await apply(second);
    assert.equal(conflict.status, 409, await conflict.clone().text());
    assert.match(await conflict.text(), /临时 worktree 已保留/);
    assert.equal(fs.readFileSync(path.join(projectPath, 'b.txt'), 'utf8').trim(), 'conflicting local edit');
    assert.equal(fs.existsSync(path.join(projectPath, 'added.txt')), false);
    assert.equal((await git(root, 'worktree', 'list', '--porcelain')).match(/^worktree /gm)?.length, 2);

    fs.writeFileSync(path.join(projectPath, 'b.txt'), 'base b.txt\n');
    const retry = await apply(second);
    assert.equal(retry.status, 200, await retry.clone().text());
    assert.equal((await retry.json()).run.worktree.state, 'applied');
    assert.equal(await git(root, 'diff', '--cached', '--name-only'), 'workspace/staged.txt');
    assert.equal(fs.readFileSync(path.join(projectPath, 'local.txt'), 'utf8').trim(), 'existing local file');
    assert.equal((await git(root, 'worktree', 'list', '--porcelain')).match(/^worktree /gm)?.length, 1);
    assert.ok(visited.every((cwd) => !fs.existsSync(cwd)));
  });

  test(engine + ' keeps non-Git writers serial', { timeout: 10000 }, async () => {
    const { runs, projectPath, peak, visited } = await setup(engine, false);
    assert.equal(peak, 1);
    assert.deepEqual(visited, [projectPath, projectPath]);
    assert.equal(runs.length, 2);
    assert.ok(runs.every((run) => run.status === 'completed' && !run.worktree));
  });
}
