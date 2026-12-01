import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createServer } from 'node:http';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import type { SessionSseEvent } from '@workbench/shared';
import { CodexAdapter } from '../adapters/codex.js';
import { MockAdapter } from '../adapters/mock.js';
import type { CliAdapter } from '../adapters/types.js';
import { spawnLineProcess } from '../adapters/win-proc.js';
import { createWorkbenchApp } from '../index.js';
import type { EventBus } from './event-bus.js';

const headers = { host: '127.0.0.1:4311', 'content-type': 'application/json', 'x-workbench-token': 'mcp-test' };
const ok = { exitCode: 0, finalText: '', inputTokens: 0, outputTokens: 0, changedFiles: [] };

function turnFinished(bus: EventBus, sessionId: string) {
  return new Promise<Extract<SessionSseEvent, { finishedAt: string }>>((resolve) => {
    const stop = bus.subscribeSession(sessionId, undefined, (_, event) => {
      if (event.type === 'turn.completed' || event.type === 'turn.failed' || event.type === 'turn.cancelled') {
        stop();
        resolve(event);
      }
    });
  });
}

test('one Codex attempt handles overlapping MCP callbacks and persists all run links', { timeout: 10000 }, async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'wb-mcp-'));
  let mainStarts = 0;
  let running = 0;
  let peak = 0;
  let release!: () => void;
  const bothStarted = new Promise<void>((resolve) => { release = resolve; });
  const mock = new MockAdapter();
  mock.run = async (req) => {
    assert.equal(req.depth, 1);
    assert.equal(req.codexMcp, undefined);
    peak = Math.max(peak, ++running);
    if (running === 2) release();
    await bothStarted;
    running--;
    return { ...ok, finalText: req.prompt };
  };
  const codex: CliAdapter = {
    engineId: 'codex',
    probe: mock.probe.bind(mock),
    async run(req, emit) {
      mainStarts++;
      assert.equal(req.codexMcp?.env.WORKBENCH_PARENT_RUN_ID, req.runId);
      function call(role: string, instruction: string, parentRunId = req.runId) {
        return app.request('/api/internal/delegate', {
          method: 'POST', headers: { ...headers, 'x-workbench-token': req.codexMcp!.env.WORKBENCH_INTERNAL_TOKEN },
          body: JSON.stringify({ sessionId: req.sessionId, turnId: req.turnId, parentRunId, role, instruction })
        });
      }
      assert.equal((await app.request('/api/roles', {
        headers: { ...headers, 'x-workbench-token': req.codexMcp!.env.WORKBENCH_INTERNAL_TOKEN }
      })).status, 403);
      assert.equal((await call(roles[0].name, 'ignored', 'bad-parent')).status, 409);
      const batch = await Promise.all([call(roles[0].name, 'first result'), call(roles[1].name, 'second result')]);
      assert.ok(batch.every((res) => res.status === 200));
      assert.equal((await call(roles[0].name, 'later result')).status, 200);
      emit({ type: 'text_delta', text: 'MCP done' });
      return ok;
    }
  };
  const { app, repo, bus, engine } = createWorkbenchApp({ dataDir, fixedToken: 'mcp-test', adapters: { codex, mock } });
  const roles = repo.listRoles().filter((role) => role.permission === 'readonly').slice(0, 2);
  for (const role of roles) repo.updateRole(role.id, { cliEngine: 'mock', model: 'mock-fast' });
  const session = repo.createSession({ projectPath: dataDir, primaryCliEngine: 'codex', primaryModel: 'test' });
  const finished = turnFinished(bus, session.id);
  await engine.startTurn({ sessionId: session.id, content: 'Delegate', mentions: [], attachments: [] });
  const final = await finished;
  assert.equal(final.status, 'completed', final.errorMessage);
  assert.equal(mainStarts, 1);
  assert.equal(peak, 2);
  const res = await app.request('/api/sessions/' + session.id + '/state', { headers });
  const { messages, runs } = await res.json();
  assert.equal(runs.length, 3);
  assert.equal(new Set(runs.map((r: { parentRunId: string }) => r.parentRunId)).size, 1);
  const assistant = messages.find((m: { role: string }) => m.role === 'assistant');
  assert.equal(assistant.content, 'MCP done');
  assert.deepEqual(new Set(assistant.linkedRunIds), new Set(runs.map((r: { id: string }) => r.id)));
  assert.equal(assistant.linkedRunIds.length, 3);
});

test('Codex read-only runs override bypass on initial and resumed execution', { timeout: 10000 }, async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'wb-codex-readonly-'));
  const executableOverride = path.join(dataDir, 'codex-fixture.mjs');
  const logFilePath = path.join(dataDir, 'run.jsonl');
  fs.writeFileSync(executableOverride, "console.log(JSON.stringify(process.argv.slice(2)));");
  const cli = new CodexAdapter();
  for (const resumeSessionId of [undefined, 'previous-session']) {
    const result = await cli.run({
      runId: 'run-readonly',
      sessionId: 'session',
      turnId: 'turn',
      cwd: dataDir,
      depth: 1,
      permission: 'readonly',
      approvalMode: 'bypass',
      extraArgs: ['--dangerously-bypass-approvals-and-sandbox'],
      model: 'auto',
      prompt: 'Read only',
      resumeSessionId,
      executableOverride,
      timeoutMs: 5000,
      tmpDir: dataDir,
      logFilePath
    }, () => {}, new AbortController().signal);
    assert.equal(result.exitCode, 0);
  }
  const [initial, resumed] = fs.readFileSync(logFilePath, 'utf8').trim().split('\n').map((line) => JSON.parse(line));
  for (const args of [initial, resumed]) {
    assert.ok(args.includes('--ephemeral'));
    assert.ok(!args.includes('--dangerously-bypass-approvals-and-sandbox'));
    assert.ok(!args.includes('-m'));
  }
  assert.equal(initial[initial.indexOf('-s') + 1], 'read-only');
  assert.ok(resumed.includes('sandbox_mode="read-only"'));
  assert.ok(resumed.includes('approval_policy="never"'));
  assert.ok(['-C', '-s', '--approve-for-me', '--color'].every((option) => !resumed.includes(option)));
});

test('MCP batch fans out HTTP requests before waiting for any response', { timeout: 10000 }, async () => {
  const requests: Array<{ role: string; parentRunId: string }> = [];
  const sendResponses: Array<() => void> = [];
  const server = createServer(async (req, res) => {
    req.setEncoding('utf8');
    let content = '';
    for await (const chunk of req) content += chunk;
    const body = JSON.parse(content);
    requests.push(body);
    sendResponses.push(() => {
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify({ role: body.role, status: 'completed', summary: body.instruction }));
    });
    if (requests.length === 2) sendResponses.forEach((reply) => reply());
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  try {
    const address = server.address();
    assert.ok(address && typeof address === 'object');
    const output: any[] = [];
    const { done } = spawnLineProcess({
      command: process.execPath,
      args: [path.resolve(import.meta.dirname, '..', 'mcp', 'bridge.mjs')],
      cwd: os.tmpdir(),
      env: {
        WORKBENCH_API_URL: 'http://127.0.0.1:' + address.port,
        WORKBENCH_SESSION_ID: 'session',
        WORKBENCH_TURN_ID: 'turn',
        WORKBENCH_PARENT_RUN_ID: 'parent'
      },
      stdinText: JSON.stringify({
        jsonrpc: '2.0', id: 1, method: 'tools/call',
        params: { name: 'call_roles', arguments: { tasks: [
          { role: '前端设计师', instruction: 'A' },
          { role: '后端大师', instruction: 'B' }
        ] } }
      }) + '\n',
      timeoutMs: 5000,
      abortSignal: new AbortController().signal,
      onStdoutLine: (line) => output.push(JSON.parse(line)),
      onStderrLine: () => {}
    });
    assert.equal(await done, 0);
    assert.deepEqual(new Set(requests.map((req) => req.role)), new Set(['前端设计师', '后端大师']));
    assert.ok(requests.every((req) => req.parentRunId === 'parent'));
    assert.equal(output.length, 1);
    assert.equal(output[0].result.isError, false);
    assert.equal(output[0].result.content.length, 2);
  } finally {
    server.closeAllConnections();
    server.close();
  }
});

test('Codex startup errors fall back to delegate fences without resuming the failed thread', { timeout: 15000 }, async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'wb-mcp-fallback-'));
  const { repo, bus, engine } = createWorkbenchApp({ dataDir, fixedToken: 'mcp-test' });
  const role = repo.listRoles().find((r) => r.permission === 'readonly')!;
  repo.updateRole(role.id, { cliEngine: 'mock', model: 'mock-fast' });
  const executablePath = path.join(dataDir, 'codex-fixture.mjs');
  const launchFile = path.join(dataDir, 'launches.jsonl');
  const fence = ['\x60\x60\x60delegate', JSON.stringify({
    mode: 'parallel', tasks: [{ role: role.name, instruction: 'Check result' }]
  }), '\x60\x60\x60'].join('\n');
  fs.writeFileSync(executablePath, [
    "import fs from 'node:fs';",
    'const args = process.argv.slice(2);',
    "const injected = args.find((arg) => arg.startsWith('mcp_servers.workbench='));",
    "const prompt = fs.readFileSync(0, 'utf8');",
    'const print = (message) => console.log(JSON.stringify(message));',
    'fs.appendFileSync(' + JSON.stringify(launchFile) + ", JSON.stringify({args, prompt, tokenForwarded: Boolean(process.env.WORKBENCH_INTERNAL_TOKEN)}) + '\\n');",
    "if (injected) { print({type:'thread.started', thread_id:'failed-start'}); print({type:'turn.failed', error:{message:'required MCP servers failed to initialize: workbench: program not found'}}); process.exitCode = 1; }",
    "else if (args.includes('previous-session')) { print({type:'thread.started', thread_id:'fallback-session'}); print({type:'item.completed', item:{type:'agent_message', text:" + JSON.stringify(fence) + '}}); }',
    "else { print({type:'item.completed', item:{type:'agent_message', text:'Fallback done'}}); }"
  ].join('\n'));
  repo.updateAdapter('codex', { executablePath });
  const session = repo.createSession({ projectPath: dataDir, primaryCliEngine: 'codex', primaryModel: 'test' });
  repo.updateSession(session.id, {
    externalSessionId: 'previous-session',
    externalSessionEngine: 'codex',
    externalSessionProjectPath: dataDir
  });
  const finished = turnFinished(bus, session.id);
  await engine.startTurn({ sessionId: session.id, content: 'Delegate', mentions: [], attachments: [] });
  const final = await finished;
  assert.equal(final.status, 'completed', final.errorMessage);
  const launches = fs.readFileSync(launchFile, 'utf8').trim().split('\n').map((line) => JSON.parse(line));
  assert.equal(launches.length, 3);
  assert.match(launches[0].args.join(' '), /mcp_servers\.workbench=.*required=true,supports_parallel_tool_calls=true/);
  assert.match(launches[0].args.join(' '), /tools=\{call_role=\{approval_mode="approve"\},call_roles=\{approval_mode="approve"\}\}/);
  assert.ok(launches[0].args.includes('previous-session'));
  assert.ok(launches[0].tokenForwarded);
  assert.ok(launches[1].args.includes('previous-session'));
  assert.ok(launches[2].args.includes('fallback-session'));
  assert.ok(launches.slice(1).every((launch) => !launch.tokenForwarded && !launch.args.join(' ').includes('mcp_servers.workbench')));
  const assistant = repo.listMessages(session.id).find((m) => m.role === 'assistant')!;
  assert.equal(assistant.content, 'Fallback done');
  assert.deepEqual(assistant.linkedRunIds, repo.listRuns(session.id).map((r) => r.id));
});
