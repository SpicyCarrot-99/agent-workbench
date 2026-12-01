import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { parseAgyModelsOutput } from './agy.js';
import { parseCodexModelList } from './codex.js';
import { parseGeminiModelsOutput } from './gemini.js';
import { mergeAdapterModels } from '../db/repo.js';
import { createWorkbenchApp } from '../index.js';

test('parseCodexModelList filters hidden models and maps displayName', () => {
  const models = parseCodexModelList({
    id: 2,
    result: {
      data: [
        { id: 'gpt-6.2-sol', displayName: 'GPT-6.2-Sol', hidden: false },
        { id: 'internal-hidden', displayName: 'Hidden', hidden: true },
        { id: 'gpt-6.2-astra', displayName: 'GPT-6.2-Astra', hidden: false }
      ]
    }
  });
  assert.equal(models.length, 2);
  assert.equal(models[0].id, 'gpt-6.2-sol');
  assert.equal(models[0].source, 'cli');
  assert.equal(models[1].label, 'GPT-6.2-Astra');
});

test('parseAgyModelsOutput parses id\\tlabel lines and sets context limits', () => {
  const sample = `
Fetching available models...
gemini-4-neon-high\tGemini 4 Neon (High)
claude-opus-5-5-medium\tClaude Opus 5.5 (Medium)
`;
  const models = parseAgyModelsOutput(sample);
  assert.equal(models.length, 2);
  assert.equal(models[0].id, 'gemini-4-neon-high');
  assert.equal(models[0].contextLimitTokens, 750000);
  assert.equal(models[1].contextLimitTokens, 200000);
});

test('parseGeminiModelsOutput parses models, context limit, and skips duplicate auto', () => {
  const sample = `
Available Gemini Models:

auto (Auto)
  Description: Let Gemini CLI decide
  Context limit: 1,048,576 input tokens / 65,536 output tokens

gemini-2.5-pro (gemini-2.5-pro)
  Context limit: 1,048,576 input tokens / 65,536 output tokens
`;
  const models = parseGeminiModelsOutput(sample);
  assert.equal(models.length, 1);
  assert.equal(models[0].id, 'gemini-2.5-pro');
  assert.equal(models[0].contextLimitTokens, 1048576);
});

test('mergeAdapterModels keeps custom items, deduplicates by id, and preserves verified status', () => {
  const existing = [
    { id: 'auto', label: '自动（CLI 默认）', contextLimitTokens: 200000, source: 'preset' as const, verified: true, verifiedAt: '2026-12-01T00:00:00Z' },
    { id: 'my-custom-id', label: 'my-custom-id', contextLimitTokens: 200000, source: 'custom' as const },
    { id: 'gpt-6.2-sol', label: 'GPT-6.2-Sol', contextLimitTokens: 200000, source: 'cli' as const, verified: true, verifiedAt: '2026-12-01T01:00:00Z' }
  ];
  const discovered = [
    { id: 'auto', label: 'Auto', contextLimitTokens: 200000, source: 'cli' as const },
    { id: 'gpt-6.2-sol', label: 'GPT-6.2-Sol', contextLimitTokens: 200000, source: 'cli' as const },
    { id: 'gpt-6.2-astra', label: 'GPT-6.2-Astra', contextLimitTokens: 200000, source: 'cli' as const }
  ];
  const merged = mergeAdapterModels(existing, discovered, 'codex');
  assert.deepEqual(merged.map((m) => m.id), ['auto', 'my-custom-id', 'gpt-6.2-sol', 'gpt-6.2-astra']);
  assert.equal(merged.find((m) => m.id === 'gpt-6.2-sol')?.verified, true);
});

test('Legacy SQLite DB upgrades cleanly without losing old session model or custom models', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'wb-legacy-db-'));
  const dbPath = path.join(tmpDir, 'workbench.db');
  // Create a legacy DB without catalog_* columns and without auto in claude
  const rawDb = new DatabaseSync(dbPath);
  rawDb.exec(`
    CREATE TABLE cli_adapters (
      engine_id TEXT PRIMARY KEY, display_name TEXT NOT NULL, enabled INTEGER NOT NULL DEFAULT 1,
      executable_path TEXT NOT NULL DEFAULT '', invocation_type TEXT NOT NULL, default_model TEXT NOT NULL,
      available_models_json TEXT NOT NULL, extra_args_json TEXT NOT NULL DEFAULT '[]',
      timeout_ms INTEGER NOT NULL DEFAULT 600000, detected_version TEXT,
      auth_status TEXT NOT NULL DEFAULT 'missing', sandbox_supported INTEGER, last_health_check_at TEXT
    );
    INSERT INTO cli_adapters (engine_id, display_name, enabled, executable_path, invocation_type, default_model, available_models_json, auth_status)
    VALUES ('claude', 'Claude Code', 1, '', 'native_exe', 'claude-opus-5-5', '[{"id":"claude-opus-5-5","label":"Opus 5.5","contextLimitTokens":200000}]', 'ready');
    INSERT INTO cli_adapters (engine_id, display_name, enabled, executable_path, invocation_type, default_model, available_models_json, auth_status)
    VALUES ('codex', 'Codex', 1, '', 'node_script', 'gpt-5.4', '[{"id":"gpt-5.4","label":"GPT-5.4","contextLimitTokens":200000}]', 'ready');
    INSERT INTO cli_adapters (engine_id, display_name, enabled, executable_path, invocation_type, default_model, available_models_json, auth_status)
    VALUES ('mock', 'Mock', 1, 'builtin://mock', 'mock', 'mock-fast', '[{"id":"mock-fast","label":"Mock Fast","contextLimitTokens":128000}]', 'ready');
  `);
  rawDb.close();

  const { app, repo } = createWorkbenchApp({ dataDir: tmpDir, fixedToken: 'tok' });
  const claude = repo.getAdapter('claude')!;
  assert.equal(claude.availableModels[0].id, 'auto');
  assert.ok(claude.availableModels.some((m) => m.id === 'claude-opus-5-5'));

  const headers = { host: '127.0.0.1:4311', 'content-type': 'application/json', 'x-workbench-token': 'tok' };
  const customRes = await app.request('/api/adapters/claude/models/custom', {
    method: 'POST', headers, body: JSON.stringify({ action: 'add', id: 'claude-custom-test' })
  });
  assert.equal(customRes.status, 200);
  assert.ok(repo.getAdapter('claude')!.availableModels.some((m) => m.id === 'claude-custom-test' && m.source === 'custom'));

  // Refresh on mock-like missing claude does not wipe custom models
  const verifyRes = await app.request('/api/adapters/mock/models/verify', {
    method: 'POST', headers, body: JSON.stringify({ model: 'mock-fast' })
  });
  assert.equal(verifyRes.status, 200);
  const vData = await verifyRes.json();
  assert.equal(vData.ok, true);
  assert.equal(repo.getAdapter('mock')!.availableModels.find((m) => m.id === 'mock-fast')?.verified, true);
});
