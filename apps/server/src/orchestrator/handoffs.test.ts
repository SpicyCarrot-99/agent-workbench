import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import type { CliRunRequest, CliRunResult, NormalizedEvent } from '../adapters/types.js';
import { createWorkbenchApp } from '../index.js';
import { MAX_HANDOFF_SUMMARY_CHARS, truncateHandoffSummary } from './envelope.js';

test('truncateHandoffSummary enforces MAX_HANDOFF_SUMMARY_CHARS', () => {
  const long = 'X'.repeat(MAX_HANDOFF_SUMMARY_CHARS + 900);
  const out = truncateHandoffSummary(long, 'run-abc');
  assert.ok(out.length <= MAX_HANDOFF_SUMMARY_CHARS + 80);
  assert.ok(out.includes('run-abc'));
});

test('A -> B -> A TeamHandoff persistence, hydration, and source_run_id validation', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'wb-handoff-'));
  const { app, repo, engine } = createWorkbenchApp({ dataDir: tmpDir, fixedToken: 'tok' });
  const adapters = (engine as any).adapters;
  const headers = { host: '127.0.0.1:4311', 'content-type': 'application/json', 'x-workbench-token': 'tok' };

  const ideaRole = repo.getRoleByName('点子王')!;
  const revRole = repo.getRoleByName('审查官')!;
  repo.updateRole(ideaRole.id, { cliEngine: 'mock', model: 'mock-fast' });
  repo.updateRole(revRole.id, { cliEngine: 'mock', model: 'mock-fast' });

  let waveCalls = 0;
  const origMockRun = adapters.mock.run.bind(adapters.mock);
  adapters.mock.run = async (req: CliRunRequest, emit: (ev: NormalizedEvent) => void, sig: AbortSignal): Promise<CliRunResult> => {
    if (req.depth === 0) {
      waveCalls += 1;
      if (waveCalls === 1) {
        const text = '```delegate\n{"mode":"serial","tasks":[{"role":"点子王","instruction":"产出方案 [TAG-A1]"}]}\n```';
        emit({ type: 'text_delta', text });
        return { exitCode: 0, finalText: text, inputTokens: 10, outputTokens: 10, changedFiles: [] };
      }
      if (waveCalls === 2) {
        const text = '```delegate\n{"mode":"serial","tasks":[{"role":"审查官","instruction":"基于方案评审","from_role":"点子王","handoff_summary":"方案包含 [TAG-A1]"}]}\n```';
        emit({ type: 'text_delta', text });
        return { exitCode: 0, finalText: text, inputTokens: 10, outputTokens: 10, changedFiles: [] };
      }
      if (waveCalls === 3) {
        const text = '```delegate\n{"mode":"serial","tasks":[{"role":"点子王","instruction":"根据评审修订","from_role":"审查官","source_run_id":"cross-session-fake-id","handoff_summary":"请补充边界"}]}\n```';
        emit({ type: 'text_delta', text });
        return { exitCode: 0, finalText: text, inputTokens: 10, outputTokens: 10, changedFiles: [] };
      }
      const doneText = '已完成 A -> B -> A 协作闭环。';
      emit({ type: 'text_delta', text: doneText });
      return { exitCode: 0, finalText: doneText, inputTokens: 10, outputTokens: 10, changedFiles: [] };
    }
    return origMockRun(req, emit, sig);
  };

  const sessRes = await app.request('/api/sessions', {
    method: 'POST', headers, body: JSON.stringify({ projectPath: tmpDir, primaryCliEngine: 'mock', primaryModel: 'mock-fast' })
  });
  const { session } = await sessRes.json();

  await app.request(`/api/sessions/${session.id}/messages`, {
    method: 'POST', headers, body: JSON.stringify({ content: '让点子王和审查官协作', mentions: [], attachments: [] })
  });

  await new Promise((r) => setTimeout(r, 900));
  const stateRes = await app.request(`/api/sessions/${session.id}/state`, { headers });
  const state = await stateRes.json();

  assert.equal(state.handoffs.length, 2);
  assert.equal(state.handoffs[0].fromRole, '点子王');
  assert.equal(state.handoffs[0].toRole, '审查官');
  assert.equal(state.handoffs[0].sequence, 1);
  assert.equal(state.handoffs[0].status, 'consumed');
  assert.ok(state.handoffs[0].sourceRunId);

  // Fake cross-session source_run_id must be stripped
  assert.equal(state.handoffs[1].sequence, 2);
  assert.equal(state.handoffs[1].toRole, '点子王');
  assert.equal(state.handoffs[1].sourceRunId, undefined);
});
