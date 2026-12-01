import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { createWorkbenchApp } from '../index.js';

test('interactive Codex forwards individual approval decisions to the originating process', { timeout: 12000 }, async () => {
  const project = fs.mkdtempSync(path.join(os.tmpdir(), 'wb-approval-'));
  const fixture = path.join(project, 'fixture.mjs');
  fs.writeFileSync(fixture, [
    "import { createInterface } from 'node:readline';",
    'const output = (value) => console.log(JSON.stringify(value));',
    "createInterface({input:process.stdin}).on('line', (line) => {",
    '  const msg = JSON.parse(line);',
    "  if (msg.method === 'initialize') output({id:1,result:{}});",
    "  if (msg.method === 'thread/start') { if (msg.params.approvalPolicy !== 'on-request') process.exit(3); output({id:2,result:{thread:{id:'thread'}}}); }",
    "  if (msg.method === 'turn/start') { output({id:3,result:{}}); output({id:'command-1',method:'item/commandExecution/requestApproval',params:{threadId:'thread',command:'echo reviewed'}}); }",
    "  if (msg.id === 'command-1') output({id:'command-2',method:'item/commandExecution/requestApproval',params:{threadId:'thread',command:'echo declined',reason:msg.result.decision}});",
    "  if (msg.id === 'command-2') { output({method:'item/agentMessage/delta',params:{threadId:'thread',delta:msg.result.decision}}); output({method:'turn/completed',params:{threadId:'thread',turn:{status:'completed'}}}); }",
    '});'
  ].join('\n'));
  const { app, repo, engine } = createWorkbenchApp({ dataDir: project, fixedToken: 'approval-test' });
  repo.updateAdapter('codex', { executablePath: fixture, timeoutMs: 7000 });
  const session = repo.createSession({ projectPath: project, primaryCliEngine: 'codex', primaryModel: 'auto', approvalMode: 'interactive' });
  const headers = { host: '127.0.0.1:4311', 'content-type': 'application/json', 'x-workbench-token': 'approval-test' };
  const url = '/api/sessions/' + session.id + '/approvals';
  await engine.startTurn({ sessionId: session.id, content: 'Check approval', mentions: [], attachments: [] });
  const first = await pending();
  assert.equal(first.command, 'echo reviewed');
  const decide = (id: string, decision: string) => app.request(url + '/' + id, { method: 'POST', headers, body: JSON.stringify({ decision }) });
  assert.equal((await decide(first.id, 'accept')).status, 200);
  assert.equal((await decide(first.id, 'accept')).status, 404);
  const second = await pending();
  assert.equal(second.reason, 'accept');
  assert.equal((await decide(second.id, 'decline')).status, 200);
  for (let i = 0; i < 100 && engine.isSessionLocked(session.id); i++) await delay(30);
  assert.equal(engine.isSessionLocked(session.id), false);
  assert.equal(repo.listMessages(session.id).find((message) => message.role === 'assistant')?.content, 'decline');

  async function pending() {
    for (let i = 0; i < 100; i++) {
      const res = await app.request(url, { headers });
      const { approvals } = await res.json();
      if (approvals.length) return approvals[0];
      await delay(30);
    }
    assert.fail('No command approval arrived');
  }
});
