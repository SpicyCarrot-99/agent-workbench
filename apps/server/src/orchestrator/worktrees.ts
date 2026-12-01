import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createInterface } from 'node:readline';
import type { ChangedFileStat, RunWorktree } from '@workbench/shared';
import { runQuickCommand } from '../adapters/win-proc.js';

const gitEnvironment = {
  GIT_DIR: undefined,
  GIT_COMMON_DIR: undefined,
  GIT_WORK_TREE: undefined,
  GIT_INDEX_FILE: undefined,
  GIT_OBJECT_DIRECTORY: undefined,
  GIT_ALTERNATE_OBJECT_DIRECTORIES: undefined,
  GIT_TERMINAL_PROMPT: '0'
};

function gitError(label: string, result: Awaited<ReturnType<typeof runQuickCommand>>): Error {
  return new Error(label + '：' + (result.stderr.trim() || 'Git 退出码 ' + result.code));
}

function realpath(target: string): string {
  return fs.realpathSync.native(target);
}

export class RunWorktrees {
  private readonly root: string;
  private readonly patches: string;

  constructor(dataDir: string) {
    const workspace = crypto.createHash('sha256').update(path.resolve(dataDir)).digest('hex').slice(0, 16);
    const baseTmp = fs.existsSync(os.tmpdir()) ? realpath(os.tmpdir()) : os.tmpdir();
    this.root = path.resolve(baseTmp, 'agent-workbench-worktrees', workspace);
    this.patches = path.resolve(dataDir, 'worktree-patches');
  }

  async plan(projectPath: string): Promise<RunWorktree | undefined> {
    const repo = await this.git(projectPath, ['rev-parse', '--show-toplevel']);
    if (repo.code !== 0) return undefined;
    const head = await this.git(projectPath, ['rev-parse', '--verify', 'HEAD^{commit}']);
    if (head.code !== 0) return undefined;

    const repoRoot = realpath(repo.stdout.trimEnd());
    const relativeProjectPath = path.relative(repoRoot, realpath(projectPath));
    return { repoRoot, baseCommit: head.stdout.trim(), relativeProjectPath, state: 'pending' };
  }

  async create(runId: string, worktree: RunWorktree): Promise<string> {
    fs.mkdirSync(this.root, { recursive: true });
    const dir = this.directory(runId);
    const result = await this.git(worktree.repoRoot, ['worktree', 'add', '--detach', '--', dir, worktree.baseCommit], 120000);
    if (result.code !== 0) throw gitError('创建临时 worktree 失败', result);
    return path.resolve(dir, worktree.relativeProjectPath);
  }

  async capture(runId: string, worktree: RunWorktree): Promise<{ worktree?: RunWorktree; changedFiles: ChangedFileStat[] }> {
    const dir = this.directory(runId);
    if (!fs.existsSync(dir)) {
      await this.remove(runId, worktree);
      return { changedFiles: [] };
    }
    this.verifyDirectory(dir);
    const localRoot = await this.git(dir, ['rev-parse', '--show-toplevel']);
    if (localRoot.code !== 0 || path.relative(dir, realpath(localRoot.stdout.trimEnd()))) {
      throw new Error('临时 worktree 不可用，已保留现场');
    }
    // The temporary index captures tracked, staged, committed and new non-ignored files.
    await this.mustGit(dir, ['add', '-A', '--', '.'], '暂存子任务改动失败', 120000);
    const tree = (await this.mustGit(dir, ['write-tree'], '生成子任务快照失败')).trim();
    const range = [worktree.baseCommit, tree, '--'];
    const stats = await this.mustGit(dir, ['diff', '--no-renames', '--no-ext-diff', '--no-textconv', '--numstat', '-z', ...range], '读取改动文件失败');
    const changedFiles = stats.split('\0').filter(Boolean).map((record) => {
      const match = /^(\d+|-)\t(\d+|-)\t([\s\S]+)$/.exec(record);
      if (!match) throw new Error('无法解析 Git 改动文件');
      return { path: match[3], additions: Number(match[1]) || 0, deletions: Number(match[2]) || 0 };
    });
    if (changedFiles.length === 0) {
      await this.remove(runId, worktree);
      return { changedFiles };
    }

    fs.mkdirSync(this.patches, { recursive: true });
    await this.mustGit(dir, [
      'diff', '--binary', '--full-index', '--no-renames', '--no-ext-diff', '--no-textconv', '--no-color',
      '--submodule=short', '--src-prefix=a/', '--dst-prefix=b/', '--output=' + this.patchPath(runId), ...range
    ], '保存子任务差异失败', 120000);
    return { worktree: { ...worktree, state: 'ready' }, changedFiles };
  }

  async preview(runId: string, fileIndex: number): Promise<string> {
    if (fileIndex < 0 || !fs.existsSync(this.patchPath(runId))) return '';
    const input = fs.createReadStream(this.patchPath(runId), { encoding: 'utf8' });
    const lines = createInterface({ input, crlfDelay: Infinity });
    let section = -1;
    let preview = '';
    try {
      // Both the numstat and patch are generated from the same trees with rename detection disabled.
      for await (const line of lines) {
        if (line.startsWith('diff --git ')) section++;
        if (section > fileIndex) break;
        if (section === fileIndex) {
          const remaining = 64000 - preview.length;
          if (line.length + 1 > remaining) return preview + line.slice(0, remaining) + '\n… 差异预览已截断';
          preview += line + '\n';
        }
      }
      return preview;
    } finally {
      lines.close();
      input.destroy();
    }
  }

  async apply(runId: string, worktree: RunWorktree): Promise<void> {
    const root = await this.git(worktree.repoRoot, ['rev-parse', '--show-toplevel']);
    if (root.code !== 0 || path.relative(worktree.repoRoot, realpath(root.stdout.trimEnd()))) {
      throw new Error('找不到启动子任务时的 Git 工作目录');
    }
    const patch = this.patchPath(runId);
    const args = ['--binary', '--whitespace=nowarn', '--', patch];
    const result = await this.git(worktree.repoRoot, ['apply', ...args], 120000);
    if (result.code === 0) return;
    // The patch may already be present if the app stopped between Git and the database update.
    const applied = await this.git(worktree.repoRoot, ['apply', '--reverse', '--check', ...args], 30000);
    if (applied.code !== 0) throw gitError('无法应用差异，临时 worktree 已保留', result);
  }

  async remove(runId: string, worktree: RunWorktree): Promise<void> {
    const dir = this.directory(runId);
    this.verifyDirectory(dir);
    const result = await this.git(worktree.repoRoot, ['worktree', 'remove', '--force', '--', dir], 120000);
    if (result.code !== 0 && (fs.existsSync(dir) || !/not a working tree/i.test(result.stderr))) {
      throw gitError('清理临时 worktree 失败', result);
    }
  }

  private directory(runId: string): string {
    if (!/^run-[0-9a-f-]+$/.test(runId)) throw new Error('Invalid worktree run ID');
    return path.join(this.root, runId);
  }

  private verifyDirectory(dir: string): void {
    if (!fs.existsSync(dir)) return;
    const root = realpath(this.root);
    if (path.relative(path.join(root, path.basename(dir)), realpath(dir)) || path.relative(this.root, root)) {
      throw new Error('临时 worktree 路径已变更');
    }
  }

  private patchPath(runId: string): string {
    return path.join(this.patches, path.basename(this.directory(runId)) + '.diff');
  }

  private git(cwd: string, args: string[], timeoutMs = 10000) {
    return runQuickCommand('git', [
      '-c', 'core.hooksPath=' + path.join(this.root, 'hooks-disabled'),
      '-c', 'core.fsmonitor=false', ...args
    ], cwd, timeoutMs, gitEnvironment);
  }

  private async mustGit(cwd: string, args: string[], label: string, timeoutMs?: number): Promise<string> {
    const result = await this.git(cwd, args, timeoutMs);
    if (result.code !== 0) throw gitError(label, result);
    return result.stdout;
  }
}
