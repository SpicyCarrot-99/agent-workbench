import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { StringDecoder } from 'node:string_decoder';
import type { ChangedFileStat } from '@workbench/shared';

export interface ResolvedBinary {
  command: string;
  prefixArgs: string[];
  invocationType: 'native_exe' | 'node_script' | 'cmd_shim';
  rawPath: string;
}

export function mergeCrossPlatformPath(
  currentPath: string | undefined,
  homeDir = os.homedir(),
  platform: NodeJS.Platform = process.platform
): string {
  const sep = platform === 'win32' ? ';' : ':';
  const existing = (currentPath || '').split(sep).map((s) => s.trim()).filter(Boolean);
  if (platform === 'win32') return existing.join(sep);

  const extra = [
    '/opt/homebrew/bin',
    '/opt/homebrew/sbin',
    '/usr/local/bin',
    path.join(homeDir, '.local', 'bin'),
    path.join(homeDir, '.npm-global', 'bin'),
    path.join(homeDir, '.volta', 'bin'),
    path.join(homeDir, '.cargo', 'bin')
  ];

  const nvmDir = path.join(homeDir, '.nvm', 'versions', 'node');
  if (fs.existsSync(nvmDir)) {
    try {
      const versions = fs
        .readdirSync(nvmDir)
        .sort()
        .reverse()
        .map((v) => path.join(nvmDir, v, 'bin'));
      extra.push(...versions);
    } catch {
      // ignore
    }
  }

  const seen = new Set(existing);
  for (const dir of extra) {
    if (!seen.has(dir) && fs.existsSync(dir)) {
      existing.push(dir);
      seen.add(dir);
    }
  }
  return existing.join(sep);
}

export function ensureCrossPlatformPath(): string {
  const merged = mergeCrossPlatformPath(process.env.PATH);
  process.env.PATH = merged;
  return merged;
}

ensureCrossPlatformPath();

export function resolveWindowsCli(cmdName: string, overridePath?: string): ResolvedBinary | null {
  if (process.platform !== 'win32') {
    ensureCrossPlatformPath();
    if (overridePath && overridePath.trim() && fs.existsSync(overridePath.trim())) {
      return unwrapCmdShim(overridePath.trim());
    }
    const whichRes = spawnSync('which', [cmdName], { encoding: 'utf8' });
    if (whichRes.status === 0 && whichRes.stdout) {
      const hit = whichRes.stdout.split(/\r?\n/).map((l) => l.trim()).find(Boolean);
      if (hit && fs.existsSync(hit)) return unwrapCmdShim(hit);
    }
    return null;
  }

  const candidates: string[] = [];
  if (overridePath && overridePath.trim()) {
    candidates.push(overridePath.trim());
  }
  const appData = process.env.APPDATA || '';
  if (appData) {
    candidates.push(path.join(appData, 'npm', `${cmdName}.cmd`));
  }
  const localAppData = process.env.LOCALAPPDATA || '';
  if (localAppData) {
    candidates.push(path.join(localAppData, cmdName, 'bin', `${cmdName}.exe`));
  }

  for (const p of candidates) {
    if (fs.existsSync(p)) {
      return unwrapCmdShim(p);
    }
  }

  // Fallback to where.exe
  const whereExe = findViaWhere(cmdName);
  if (whereExe) {
    return unwrapCmdShim(whereExe);
  }
  return null;
}

function findViaWhere(cmdName: string): string | null {
  try {
    const res = spawnSync('where.exe', [cmdName], {
      encoding: 'utf8',
      windowsHide: true
    });
    if (res.status === 0 && res.stdout) {
      const lines = res.stdout.split(/\r?\n/).map((l: string) => l.trim()).filter(Boolean);
      const cmdLine = lines.find((l: string) => l.toLowerCase().endsWith('.exe') || l.toLowerCase().endsWith('.cmd'));
      return cmdLine || lines[0] || null;
    }
  } catch {
    // ignore
  }
  return null;
}

function unwrapCmdShim(filePath: string): ResolvedBinary {
  const lower = filePath.toLowerCase();
  if (lower.endsWith('.exe')) {
    return { command: filePath, prefixArgs: [], invocationType: 'native_exe', rawPath: filePath };
  }
  if (lower.endsWith('.js') || lower.endsWith('.mjs')) {
    return { command: process.execPath, prefixArgs: [filePath], invocationType: 'node_script', rawPath: filePath };
  }
  if (lower.endsWith('.cmd')) {
    try {
      const content = fs.readFileSync(filePath, 'utf8');
      const dp0 = path.dirname(filePath);
      const exeMatch = content.match(/"%dp0%\\([^"]+\.exe)"/i);
      if (exeMatch) {
        const resolved = path.join(dp0, exeMatch[1]);
        if (fs.existsSync(resolved)) {
          return { command: resolved, prefixArgs: [], invocationType: 'native_exe', rawPath: resolved };
        }
      }
      const jsMatch = content.match(/"%dp0%\\([^"]+\.(?:js|mjs))"/i);
      if (jsMatch) {
        const resolved = path.join(dp0, jsMatch[1]);
        if (fs.existsSync(resolved)) {
          return { command: process.execPath, prefixArgs: [resolved], invocationType: 'node_script', rawPath: resolved };
        }
      }
    } catch {
      // ignore parse failure
    }
  }
  return { command: filePath, prefixArgs: [], invocationType: 'cmd_shim', rawPath: filePath };
}

export const resolveCli = resolveWindowsCli;

export function killProcessTree(pid: number | undefined): void {
  if (!pid) return;
  try {
    if (process.platform === 'win32') {
      spawn('taskkill', ['/PID', String(pid), '/T', '/F'], {
        shell: false,
        windowsHide: true,
        stdio: 'ignore'
      });
    } else {
      try {
        process.kill(-pid, 'SIGKILL');
      } catch (err: any) {
        if (err?.code === 'ESRCH') {
          process.kill(pid, 'SIGKILL');
        }
      }
    }
  } catch {
    // ignore
  }
}

export interface SpawnLinesOptions {
  command: string;
  args: string[];
  cwd: string;
  stdinText?: string;
  keepStdinOpen?: boolean;
  env?: NodeJS.ProcessEnv;
  timeoutMs: number;
  abortSignal: AbortSignal;
  onStdoutLine: (line: string) => void;
  onStderrLine: (line: string) => void;
}

export function spawnLineProcess(opts: SpawnLinesOptions): {
  child: ChildProcess;
  done: Promise<number>;
} {
  const child = spawn(opts.command, opts.args, {
    cwd: opts.cwd,
    shell: false,
    windowsHide: true,
    detached: process.platform !== 'win32',
    env: {
      ...process.env,
      ...opts.env,
      LANG: 'C.UTF-8',
      PYTHONUTF8: '1',
      NO_COLOR: '1',
      FORCE_COLOR: '0'
    }
  });

  const outDec = new StringDecoder('utf8');
  const errDec = new StringDecoder('utf8');
  let outBuf = '';
  let errBuf = '';

  child.stdout?.on('data', (chunk: Buffer) => {
    outBuf += outDec.write(chunk);
    const lines = outBuf.split(/\r?\n/);
    outBuf = lines.pop() ?? '';
    for (const line of lines) {
      if (line.trim()) opts.onStdoutLine(line);
    }
  });

  child.stderr?.on('data', (chunk: Buffer) => {
    errBuf += errDec.write(chunk);
    const lines = errBuf.split(/\r?\n/);
    errBuf = lines.pop() ?? '';
    for (const line of lines) {
      if (line.trim()) opts.onStderrLine(line);
    }
  });

  // A child can exit during startup before consuming the prompt.
  child.stdin?.on('error', () => {});
  if (opts.stdinText !== undefined) {
    child.stdin?.write(opts.stdinText, 'utf8');
  }
  if (!opts.keepStdinOpen) child.stdin?.end();

  const onAbort = () => killProcessTree(child.pid);
  opts.abortSignal.addEventListener('abort', onAbort, { once: true });
  if (opts.abortSignal.aborted) onAbort();

  const timer = setTimeout(() => {
    killProcessTree(child.pid);
  }, opts.timeoutMs);

  const done = new Promise<number>((resolve) => {
    child.on('close', (code) => {
      clearTimeout(timer);
      opts.abortSignal.removeEventListener('abort', onAbort);
      const tailOut = outBuf + outDec.end();
      if (tailOut.trim()) opts.onStdoutLine(tailOut);
      const tailErr = errBuf + errDec.end();
      if (tailErr.trim()) opts.onStderrLine(tailErr);
      resolve(code ?? 1);
    });
    child.on('error', () => {
      clearTimeout(timer);
      opts.abortSignal.removeEventListener('abort', onAbort);
      resolve(1);
    });
  });

  return { child, done };
}

export async function runQuickCommand(
  command: string, args: string[], cwd?: string, timeoutMs = 6000, env?: NodeJS.ProcessEnv
): Promise<{ code: number; stdout: string; stderr: string }> {
  return new Promise((resolve) => {
    const child = spawn(command, args, {
      cwd,
      shell: false,
      windowsHide: true,
      detached: process.platform !== 'win32',
      env: { ...process.env, ...env, LANG: 'C.UTF-8', NO_COLOR: '1', FORCE_COLOR: '0' }
    });
    const outDecoder = new StringDecoder('utf8');
    const errDecoder = new StringDecoder('utf8');
    let stdout = '';
    let stderr = '';
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      killProcessTree(child.pid);
    }, timeoutMs);
    child.stdout?.on('data', (d) => (stdout += outDecoder.write(d)));
    child.stderr?.on('data', (d) => (stderr += errDecoder.write(d)));
    child.on('close', (code) => {
      clearTimeout(timer);
      resolve({ code: timedOut ? 124 : code ?? 1, stdout: stdout + outDecoder.end(), stderr: stderr + errDecoder.end() });
    });
    child.on('error', () => {
      clearTimeout(timer);
      resolve({ code: 1, stdout, stderr });
    });
  });
}

export async function getGitBranch(cwd: string): Promise<string | undefined> {
  if (!cwd || !fs.existsSync(cwd)) return undefined;
  const res = await runQuickCommand('git', ['rev-parse', '--abbrev-ref', 'HEAD'], cwd, 3000);
  if (res.code === 0) {
    const b = res.stdout.trim();
    return b || undefined;
  }
  return undefined;
}

export async function captureGitStatusMap(cwd: string): Promise<Map<string, string>> {
  const map = new Map<string, string>();
  if (!cwd || !fs.existsSync(cwd)) return map;
  const res = await runQuickCommand('git', ['status', '--porcelain'], cwd, 4000);
  if (res.code !== 0) return map;
  for (const line of res.stdout.split(/\r?\n/)) {
    if (line.length < 4) continue;
    const status = line.slice(0, 2);
    const file = line.slice(3).trim();
    if (file) map.set(file, status);
  }
  return map;
}

export async function collectChangedFiles(cwd: string, before: Map<string, string>): Promise<ChangedFileStat[]> {
  if (!cwd || !fs.existsSync(cwd)) return [];
  const after = await captureGitStatusMap(cwd);
  const changedPaths = new Set<string>();
  for (const [f, st] of after) {
    if (!before.has(f) || before.get(f) !== st) {
      changedPaths.add(f);
    }
  }
  if (changedPaths.size === 0) return [];

  const numstat = await runQuickCommand('git', ['diff', '--numstat'], cwd, 4000);
  const statsMap = new Map<string, { additions: number; deletions: number }>();
  if (numstat.code === 0) {
    for (const line of numstat.stdout.split(/\r?\n/)) {
      const parts = line.split('\t');
      if (parts.length >= 3) {
        const add = Number.parseInt(parts[0], 10) || 0;
        const del = Number.parseInt(parts[1], 10) || 0;
        statsMap.set(parts[2].trim(), { additions: add, deletions: del });
      }
    }
  }

  return Array.from(changedPaths).map((p) => ({
    path: p,
    additions: statsMap.get(p)?.additions ?? 0,
    deletions: statsMap.get(p)?.deletions ?? 0
  }));
}

export async function readGitDiffForFile(cwd: string, filePath: string): Promise<string> {
  if (!cwd || !fs.existsSync(cwd)) return '';
  const res = await runQuickCommand('git', ['diff', '--', filePath], cwd, 4000);
  if (res.code === 0 && res.stdout.trim()) return res.stdout;
  const untracked = path.join(cwd, filePath);
  if (fs.existsSync(untracked) && fs.statSync(untracked).isFile()) {
    const content = fs.readFileSync(untracked, 'utf8').slice(0, 12000);
    return `--- /dev/null\n+++ b/${filePath}\n@@ -0,0 +1 @@\n` + content.split(/\r?\n/).map((l) => `+${l}`).join('\n');
  }
  return '';
}
