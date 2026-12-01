import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import type { CliAdapter } from './types.js';
import { formatPosixShellArgs, createWorkbenchApp, resolvePlatformInstallCommand } from '../index.js';
import { RunWorktrees } from '../orchestrator/worktrees.js';
import { mergeCrossPlatformPath } from './win-proc.js';

function fakeAdapter(engineId: CliAdapter['engineId']): CliAdapter {
  return {
    engineId,
    async probe() {
      return { engineId, executablePath: `/mock/${engineId}`, invocationType: 'native_exe', detectedVersion: '1.0.0', authStatus: 'ready' };
    },
    async listModels() {
      return [{ id: `${engineId}-test`, label: `${engineId} Test`, contextLimitTokens: 200000, source: 'cli' }];
    },
    async run() {
      return { exitCode: 0, finalText: 'OK', inputTokens: 1, outputTokens: 1, changedFiles: [] };
    }
  };
}

test('mergeCrossPlatformPath merges posix directories without duplicates', () => {
  const tmpHome = fs.mkdtempSync(path.join(os.tmpdir(), 'wb-path-'));
  const localBin = path.join(tmpHome, '.local', 'bin');
  fs.mkdirSync(localBin, { recursive: true });
  const merged = mergeCrossPlatformPath('/usr/bin:/bin', tmpHome, 'darwin');
  assert.ok(merged.includes('/usr/bin'));
  assert.ok(merged.includes(localBin));
  assert.equal(merged.indexOf(localBin), merged.lastIndexOf(localBin));
  fs.rmSync(tmpHome, { recursive: true, force: true });
});

test('formatPosixShellArgs escapes single quotes safely', () => {
  const formatted = formatPosixShellArgs(['claude', 'auth', "it's ok", '/tmp/a b']);
  assert.equal(formatted, `'claude' 'auth' 'it'\\''s ok' '/tmp/a b'`);
});

test('resolvePlatformInstallCommand switches between win32 and posix', () => {
  assert.equal(resolvePlatformInstallCommand('win32'), 'npm.cmd');
  assert.equal(resolvePlatformInstallCommand('darwin'), 'npm');
  assert.equal(resolvePlatformInstallCommand('linux'), 'npm');
});

test('RunWorktrees normalizes temp root via realpathSync', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'wb-wt-'));
  const wt = new RunWorktrees(tmp) as unknown as { root: string };
  const expectedPrefix = fs.realpathSync.native(os.tmpdir());
  assert.ok(wt.root.startsWith(expectedPrefix));
  fs.rmSync(tmp, { recursive: true, force: true });
});

test('POST /api/adapters/connect-all, /connect, and /api/fs/open-explorer guards', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'wb-conn-test-'));
  try {
    const { app } = createWorkbenchApp({
      dataDir: tmp,
      fixedToken: 't1',
      adapters: {
        claude: fakeAdapter('claude'),
        codex: fakeAdapter('codex'),
        agy: fakeAdapter('agy'),
        gemini: fakeAdapter('gemini')
      }
    });
    const headers = { host: '127.0.0.1:4311', 'content-type': 'application/json', 'x-workbench-token': 't1' };

    const allRes = await app.request('/api/adapters/connect-all', { method: 'POST', headers, body: '{}' });
    assert.equal(allRes.status, 200);
    const allData = (await allRes.json()) as { adapters: any[] };
    assert.ok(Array.isArray(allData.adapters) && allData.adapters.length >= 4);

    const oneRes = await app.request('/api/adapters/mock/connect', {
      method: 'POST',
      headers,
      body: JSON.stringify({ action: 'auto' })
    });
    assert.equal(oneRes.status, 200);
    const oneData = (await oneRes.json()) as { ok: boolean; adapter: { engineId: string } };
    assert.equal(oneData.ok, true);
    assert.equal(oneData.adapter.engineId, 'mock');

    const filePath = path.join(tmp, 'sample.txt');
    fs.writeFileSync(filePath, 'hello', 'utf8');
    const badExplorer = await app.request('/api/fs/open-explorer', {
      method: 'POST',
      headers,
      body: JSON.stringify({ path: filePath })
    });
    assert.equal(badExplorer.status, 400);
  } finally {
    try { fs.rmSync(tmp, { recursive: true, force: true }); } catch { /* ignore */ }
  }
});
