import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { createWorkbenchApp } from '../index.js';
import { MockAdapter } from '../adapters/mock.js';

test('manual and timed pipelines run ordered steps in the selected session without duplicate triggers', { timeout: 10000 }, async () => {
  const project = fs.mkdtempSync(path.join(os.tmpdir(), 'wb-flow-'));
  const mock = new MockAdapter();
  const calls: string[] = [];
  mock.run = async (req) => {
    calls.push(req.prompt.split('## 当前用户指令\n').at(-1)!.split('\n')[0]);
    await delay(10);
    return { exitCode: 0, finalText: '', inputTokens: 0, outputTokens: 0, changedFiles: [] };
  };
  const { app, repo, automations } = createWorkbenchApp({ dataDir: project, fixedToken: 'flow-test', adapters: { mock } });
  const session = repo.createSession({ projectPath: project, primaryCliEngine: 'mock', primaryModel: 'mock-fast' });
  const headers = { host: '127.0.0.1:4311', 'content-type': 'application/json', 'x-workbench-token': 'flow-test' };
  const create = (name: string, steps: string[], minutes?: number) => app.request('/api/automations', {
    method: 'POST', headers, body: JSON.stringify({ name, sessionId: session.id, steps, minutes })
  });
  const manual = await create('Manual', ['first', 'second']);
  assert.equal(manual.status, 201);
  const id = (await manual.json()).automations[0].id;
  const trigger = () => app.request('/api/automations/' + id + '/run', { method: 'POST', headers, body: '{}' });
  assert.equal((await trigger()).status, 202);
  assert.equal((await trigger()).status, 409);
  await waitForStatus(id, 'completed');
  assert.deepEqual(calls, ['first', 'second']);
  assert.equal((await create('Timer', ['third'], 1)).status, 201);
  const timed = automations.list().find((item) => item.name === 'Timer')!;
  const clock = test.mock.method(Date, 'now', () => timed.nextAt! + 1);
  try {
    automations.tick();
    automations.tick();
    await waitForStatus(timed.id, 'completed');
    assert.deepEqual(calls, ['first', 'second', 'third']);
  } finally {
    clock.mock.restore();
  }

  async function waitForStatus(runId: string, status: string) {
    for (let i = 0; i < 100; i++) {
      const current = automations.list().find((item) => item.id === runId)?.status;
      if (current === status) return;
      assert.notEqual(current, 'failed');
      await delay(20);
    }
    assert.fail('Pipeline did not reach ' + status);
  }
});
