import React, { useState } from 'react';
import { Folder, FolderOpen, GitBranch, Laptop, Terminal } from 'lucide-react';
import { apiFetch } from '../../lib/api.js';
import { useWorkbenchStore } from '../../stores/workbenchStore.js';

export const Inspector: React.FC = () => {
  const { activeSession, recentProjects, inspectorOpen, compactSession, tokensEstimated } = useWorkbenchStore();
  const [editingPath, setEditingPath] = useState(false);
  const [pathInput, setPathInput] = useState('');
  const [compacting, setCompacting] = useState(false);

  if (!inspectorOpen || !activeSession) return null;

  const pct = activeSession.contextLimitTokens > 0
    ? Math.min(100, Math.round((activeSession.contextUsedTokens / activeSession.contextLimitTokens) * 100))
    : 0;

  const formatK = (n: number) => (n >= 1000 ? `${(n / 1000).toFixed(1)}k` : String(n));

  const handleSavePath = async (nextPath: string) => {
    if (!nextPath.trim()) return;
    const res = await apiFetch('/api/sessions/' + activeSession.id, {
      method: 'PATCH',
      body: JSON.stringify({ projectPath: nextPath.trim() })
    });
    useWorkbenchStore.setState({ activeSession: res.session });
    setEditingPath(false);
  };

  const handleOpenExplorer = async () => {
    await apiFetch('/api/fs/open-explorer', {
      method: 'POST',
      body: JSON.stringify({ path: activeSession.projectPath })
    });
  };

  const handleCompact = async () => {
    setCompacting(true);
    try {
      await compactSession();
    } finally {
      setCompacting(false);
    }
  };

  return (
    <aside className="flex h-full w-[280px] shrink-0 flex-col gap-5 border-l border-zinc-200/80 bg-white p-4 text-xs">
      {/* Environment Card */}
      <div>
        <div className="mb-3 font-medium text-zinc-400">环境</div>
        <div className="space-y-2.5 text-zinc-700">
          <div className="flex items-center gap-2.5">
            <Terminal className="h-4 w-4 text-orange-500" />
            <span className="font-medium capitalize">{activeSession.primaryCliEngine}</span>
          </div>
          <div className="flex items-center gap-2.5">
            <Laptop className="h-4 w-4 text-zinc-400" />
            <span>本机</span>
          </div>
          <div className="space-y-1">
            <div className="flex items-center justify-between gap-2">
              <button
                onClick={() => {
                  setPathInput(activeSession.projectPath);
                  setEditingPath(!editingPath);
                }}
                className="flex min-w-0 items-center gap-2 text-left hover:text-zinc-900"
                title="点击切换项目目录"
              >
                <Folder className="h-4 w-4 shrink-0 text-zinc-400" />
                <span className="truncate text-zinc-600">{activeSession.projectPath}</span>
              </button>
              <button
                onClick={() => void handleOpenExplorer()}
                className="shrink-0 rounded p-1 text-zinc-400 hover:bg-zinc-100 hover:text-zinc-700"
                title="在资源管理器中打开"
              >
                <FolderOpen className="h-3.5 w-3.5" />
              </button>
            </div>
            {editingPath && (
              <div className="mt-1.5 space-y-1.5 rounded-lg border border-zinc-200 bg-zinc-50 p-2">
                <input
                  value={pathInput}
                  onChange={(e) => setPathInput(e.target.value)}
                  onKeyDown={(e) => e.key === 'Enter' && void handleSavePath(pathInput)}
                  className="w-full rounded border border-zinc-200 bg-white px-2 py-1 text-xs outline-none focus:border-zinc-400"
                  placeholder="输入本机项目绝对路径..."
                />
                {recentProjects.length > 0 && (
                  <div className="space-y-0.5">
                    <div className="text-[10px] text-zinc-400">最近使用</div>
                    {recentProjects.map((p) => (
                      <button
                        key={p.path}
                        onClick={() => void handleSavePath(p.path)}
                        className="block w-full truncate rounded px-1.5 py-0.5 text-left text-[11px] text-zinc-600 hover:bg-zinc-200/70"
                      >
                        {p.name} · {p.path}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>
          <div className="flex items-center justify-between">
            <span className="flex items-center gap-2.5 text-zinc-600">
              <GitBranch className="h-4 w-4 text-zinc-400" />
              <span className="truncate">{activeSession.gitBranch || '非 Git 目录'}</span>
            </span>
            <span className="rounded bg-zinc-100 px-1.5 py-0.5 text-[10px] text-zinc-400" title="Git Worktree 隔离将在 P1 开放">
              工作树
            </span>
          </div>
        </div>
      </div>

      <div className="h-px bg-zinc-100" />

      {/* Context Card */}
      <div>
        <div className="mb-3 flex items-center justify-between">
          <span className="font-medium text-zinc-400">上下文</span>
          <button
            onClick={() => void handleCompact()}
            disabled={compacting}
            className="rounded-md border border-zinc-200 bg-white px-2.5 py-1 text-[11px] font-medium text-zinc-700 hover:bg-zinc-50 disabled:opacity-50"
          >
            {compacting ? '压缩中...' : '压缩'}
          </button>
        </div>
        <div className="mb-1.5 flex items-center justify-between text-zinc-600">
          <span>已使用 {pct}%</span>
          <span className="tabular-nums text-zinc-400">
            {tokensEstimated ? '~' : ''}
            {formatK(activeSession.contextUsedTokens)} / {formatK(activeSession.contextLimitTokens)}
          </span>
        </div>
        <div className="h-1.5 w-full overflow-hidden rounded-full bg-zinc-100">
          <div
            className={`h-full rounded-full transition-all ${pct > 80 ? 'bg-amber-500' : 'bg-zinc-800'}`}
            style={{ width: `${pct}%` }}
          />
        </div>
      </div>
    </aside>
  );
};
