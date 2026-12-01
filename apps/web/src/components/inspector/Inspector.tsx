import { useState } from 'react';
import { Folder, FolderOpen, GitBranch, Layers, Terminal } from 'lucide-react';
import { apiFetch } from '../../lib/api.js';
import { useWorkbenchStore } from '../../stores/workbenchStore.js';

export function Inspector() {
  const { activeSession, runs, handoffs, setNav, inspectorOpen, compactSession, tokensEstimated } = useWorkbenchStore();
  const [compacting, setCompacting] = useState(false);
  const [error, setError] = useState('');
  if (!inspectorOpen || !activeSession) return null;

  const {
    projectPath,
    primaryCliEngine,
    primaryModel,
    approvalMode,
    gitBranch,
    contextUsedTokens,
    contextLimitTokens
  } = activeSession;
  const pct = contextLimitTokens ? Math.min(100, Math.round((contextUsedTokens / contextLimitTokens) * 100)) : 0;
  const format = (n: number) => (n >= 1000 ? (n / 1000).toFixed(1) + 'k' : String(n));

  async function compact() {
    setCompacting(true);
    setError('');
    try {
      await compactSession();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setCompacting(false);
    }
  }

  async function openFolder() {
    try {
      await apiFetch('/api/fs/open-explorer', { method: 'POST', body: JSON.stringify({ path: projectPath }) });
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }

  const approvalLabel =
    approvalMode === 'bypass' ? '跳过权限确认' : approvalMode === 'interactive' ? '单步审批' : '常规确认';

  return (
    <aside
      aria-label="任务环境检查器"
      className="hidden w-[296px] shrink-0 flex-col gap-3 overflow-y-auto border-l border-[#E7E5E0] bg-[#F4F3EF]/60 p-3.5 lg:flex"
    >
      <div className="px-0.5 text-[11px] font-semibold tracking-wider text-[#78716C] uppercase">
        任务环境
      </div>

      {/* Workspace Card */}
      <section className="space-y-2.5 rounded-xl border border-[#E7E5E0] bg-white p-3.5 shadow-[0_1px_2px_rgba(28,25,23,0.03)]">
        <div className="flex items-center justify-between">
          <span className="text-[11px] font-medium text-[#78716C]">工作区目录</span>
          <button
            onClick={() => void openFolder()}
            aria-label="在资源管理器中打开"
            title="在资源管理器中打开"
            className="rounded-lg p-1 text-[#57534E] hover:bg-[#F4F3EF] hover:text-[#1C1917]"
          >
            <FolderOpen className="h-3.5 w-3.5" />
          </button>
        </div>
        <button
          onClick={() => setNav('projects')}
          title={projectPath}
          className="flex w-full items-center gap-2 rounded-lg border border-[#EFECE6] bg-[#FAF9F6] px-2.5 py-2 text-left text-xs text-[#1C1917] transition hover:border-[#D6D3CC]"
        >
          <Folder className="h-3.5 w-3.5 shrink-0 text-[#2563EB]" />
          <span className="truncate font-mono text-[11px]">{projectPath || '未选择项目'}</span>
        </button>
        <div className="flex items-center gap-1.5 text-xs text-[#57534E]">
          <GitBranch className="h-3.5 w-3.5 shrink-0 text-[#78716C]" />
          <span className="truncate">{gitBranch || '非 Git 目录'}</span>
        </div>
      </section>

      {/* Engine & Mode Card */}
      <section className="space-y-2 rounded-xl border border-[#E7E5E0] bg-white p-3.5 shadow-[0_1px_2px_rgba(28,25,23,0.03)]">
        <span className="block text-[11px] font-medium text-[#78716C]">当前主控配置</span>
        <div className="flex items-center justify-between text-xs">
          <span className="flex items-center gap-1.5 text-[#57534E]">
            <Terminal className="h-3.5 w-3.5 text-[#78716C]" />
            引擎
          </span>
          <span className="font-medium text-[#1C1917] capitalize">{primaryCliEngine}</span>
        </div>
        <div className="flex items-center justify-between text-xs">
          <span className="text-[#57534E]">模型</span>
          <span className="max-w-[160px] truncate rounded-md border border-[#E7E5E0] bg-[#FAF9F6] px-1.5 py-0.5 font-mono text-[11px] text-[#1C1917]">
            {primaryModel === 'auto' ? 'CLI 默认 (auto)' : primaryModel}
          </span>
        </div>
        <div className="flex items-center justify-between text-xs">
          <span className="text-[#57534E]">审批模式</span>
          <span
            className={`rounded-md px-1.5 py-0.5 text-[11px] font-medium ${
              approvalMode === 'bypass'
                ? 'bg-[#FFFBEB] text-[#B45309]'
                : 'bg-[#F4F3EF] text-[#57534E]'
            }`}
          >
            {approvalLabel}
          </span>
        </div>
      </section>

      {/* Context Usage Card */}
      <section className="space-y-2.5 rounded-xl border border-[#E7E5E0] bg-white p-3.5 shadow-[0_1px_2px_rgba(28,25,23,0.03)]">
        <div className="flex items-center justify-between text-xs">
          <span className="text-[11px] font-medium text-[#78716C]">上下文用量</span>
          <span className="font-mono text-[11px] font-medium text-[#1C1917]">{pct}%</span>
        </div>
        <div className="h-1.5 w-full overflow-hidden rounded-full bg-[#EFECE6]">
          <div
            className={`h-full rounded-full transition-all ${pct >= 80 ? 'bg-[#D97706]' : 'bg-[#2563EB]'}`}
            style={{ width: `${pct}%` }}
          />
        </div>
        <div className="flex items-center justify-between text-[11px] text-[#78716C]">
          <span>
            {(tokensEstimated ? '~' : '') + format(contextUsedTokens)} / {format(contextLimitTokens)}
          </span>
          <button
            disabled={compacting}
            onClick={() => void compact()}
            className="rounded-lg border border-[#E7E5E0] bg-[#FAF9F6] px-2 py-1 text-[11px] font-medium text-[#1C1917] transition hover:border-[#D6D3CC] hover:bg-[#EFECE6] disabled:opacity-50"
          >
            {compacting ? '压缩中…' : '压缩上下文'}
          </button>
        </div>
      </section>

      {/* Team Collaboration Stats */}
      <section className="space-y-2 rounded-xl border border-[#E7E5E0] bg-white p-3.5 shadow-[0_1px_2px_rgba(28,25,23,0.03)]">
        <div className="flex items-center gap-1.5 text-[11px] font-medium text-[#78716C]">
          <Layers className="h-3.5 w-3.5" />
          <span>团队协作追踪</span>
        </div>
        <div className="grid grid-cols-2 gap-2">
          <div className="rounded-lg border border-[#EFECE6] bg-[#FAF9F6] px-2.5 py-2">
            <div className="text-[10.5px] text-[#78716C]">子任务执行</div>
            <div className="mt-0.5 text-sm font-semibold text-[#1C1917]">{runs.length}</div>
          </div>
          <div className="rounded-lg border border-[#EFECE6] bg-[#FAF9F6] px-2.5 py-2">
            <div className="text-[10.5px] text-[#78716C]">交接次数</div>
            <div className="mt-0.5 text-sm font-semibold text-[#1C1917]">{handoffs.length}</div>
          </div>
        </div>
      </section>

      {error && (
        <p role="alert" className="rounded-xl border border-[#FECDD3] bg-[#FFF1F2] p-2.5 text-xs text-[#BE123C]">
          {error}
        </p>
      )}
    </aside>
  );
}
