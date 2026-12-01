import React, { useState } from 'react';
import { ChevronDown, ChevronRight, FileCode2, GitMerge, RefreshCw, Square } from 'lucide-react';
import type { AgentRun, CliEngineId } from '@workbench/shared';
import { apiFetch } from '../../lib/api.js';
import { useWorkbenchStore } from '../../stores/workbenchStore.js';
import { RoleAvatarSvg } from '../RoleAvatarSvg.js';
import { MarkdownContent } from './MarkdownContent.js';

export const AgentRunCard: React.FC<{ run: AgentRun }> = ({ run }) => {
  const { roles, adapters, runLogs, setEditingRoleId, setDiffTarget } = useWorkbenchStore();
  const [expanded, setExpanded] = useState(false);
  const [retrying, setRetrying] = useState(false);
  const [applying, setApplying] = useState(false);
  const [applyError, setApplyError] = useState('');
  const [switchEngine, setSwitchEngine] = useState<CliEngineId>(run.cliEngine);

  const role = roles.find((r) => r.id === run.roleId || r.name === run.roleNameSnapshot);
  const logText = runLogs[run.id] || '';

  const handleCancel = async () => {
    await apiFetch(`/api/runs/${run.id}/cancel`, { method: 'POST', body: '{}' });
  };

  const handleRetry = async (overrideEngine?: CliEngineId) => {
    setRetrying(true);
    try {
      const targetEngine = overrideEngine || run.cliEngine;
      const adapter = adapters.find((a) => a.engineId === targetEngine);
      const res = await apiFetch<{ run: AgentRun }>(`/api/runs/${run.id}/retry`, {
        method: 'POST',
        body: JSON.stringify({ cliEngine: targetEngine, model: adapter?.defaultModel || run.model })
      });
      useWorkbenchStore.setState((s) => ({
        runs: [...s.runs.filter((r) => r.id !== res.run.id), res.run]
      }));
    } finally {
      setRetrying(false);
    }
  };

  const worktreeState = run.worktree?.state;
  const handleApply = async () => {
    setApplying(true);
    setApplyError('');
    try {
      const res = await apiFetch<{ run: AgentRun; cleanupError?: string }>('/api/runs/' + run.id + '/apply', {
        method: 'POST',
        body: '{}'
      });
      useWorkbenchStore.setState((s) => ({
        runs: s.runs.map((existing) => existing.id === res.run.id ? res.run : existing)
      }));
      setApplyError(res.cleanupError || '');
    } catch (err) {
      setApplyError(err instanceof Error ? err.message : String(err));
    } finally {
      setApplying(false);
    }
  };

  const statusBadge =
    run.status === 'running'
      ? { label: '执行中', cls: 'bg-[#EFF6FF] text-[#1D4ED8]' }
      : run.status === 'completed'
      ? { label: '已完成', cls: 'bg-[#F0FDF4] text-[#15803D]' }
      : run.status === 'cancelled'
      ? { label: '已中止', cls: 'bg-[#F4F3EF] text-[#78716C]' }
      : { label: '失败', cls: 'bg-[#FFF1F2] text-[#BE123C]' };

  return (
    <div id={`run-card-${run.id}`} className="overflow-hidden rounded-xl border border-[#E7E5E0] bg-white shadow-[0_1px_2px_rgba(28,25,23,0.03)] transition-all">
      {/* Header */}
      <div className="flex items-center justify-between gap-3 px-3.5 py-2.5">
        <div className="flex min-w-0 items-center gap-2.5">
          <button
            onClick={() => role && setEditingRoleId(role.id)}
            title="编辑职位"
            className="shrink-0 transition-transform hover:scale-105"
          >
            <RoleAvatarSvg
              avatar={role?.avatar || { kind: 'preset', value: 'reviewer', bgColor: '#EEF0F4' }}
              size={30}
            />
          </button>
          <div className="min-w-0">
            <div className="flex items-center gap-1.5">
              <span className="text-xs font-semibold text-zinc-900">{run.roleNameSnapshot}</span>
              {run.permissionSnapshot === 'readonly' && (
                <span className="rounded bg-zinc-100 px-1.5 py-0.5 text-[10px] text-zinc-500">只读</span>
              )}
              <span className={`rounded px-1.5 py-0.5 text-[10px] font-medium ${statusBadge.cls}`}>
                {statusBadge.label}
              </span>
              <span className="text-[11px] text-zinc-400">
                {run.model} · {run.cliEngine}
              </span>
            </div>
            {run.liveActivity && run.status === 'running' && (
              <div className="mt-0.5 truncate text-[11px] text-zinc-500">{run.liveActivity}</div>
            )}
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          {run.status === 'running' && (
            <button
              onClick={() => void handleCancel()}
              className="flex items-center gap-1 rounded-md border border-zinc-200 px-2 py-1 text-[11px] text-zinc-600 hover:bg-zinc-50"
            >
              <Square className="h-3 w-3 fill-current" /> 停止
            </button>
          )}
          {(run.status === 'failed' || run.status === 'cancelled') && (
            <div className="flex items-center gap-1">
              <select
                value={switchEngine}
                onChange={(e) => setSwitchEngine(e.target.value as CliEngineId)}
                className="rounded border border-zinc-200 bg-white px-1.5 py-1 text-[11px] text-zinc-600 outline-none"
              >
                {adapters.map((a) => (
                  <option key={a.engineId} value={a.engineId}>{a.displayName}</option>
                ))}
              </select>
              <button
                onClick={() => void handleRetry(switchEngine)}
                disabled={retrying}
                className="flex items-center gap-1 rounded-md bg-[#2563EB] px-2 py-1 text-[11px] text-white hover:bg-[#1D4ED8] disabled:opacity-50"
              >
                <RefreshCw className={`h-3 w-3 ${retrying ? 'animate-spin' : ''}`} />
                {switchEngine === run.cliEngine ? '重试' : '换引擎补跑'}
              </button>
            </div>
          )}
          <button
            onClick={() => setExpanded(!expanded)}
            className="rounded p-1 text-zinc-400 hover:bg-zinc-100 hover:text-zinc-700"
          >
            {expanded ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
          </button>
        </div>
      </div>

      {/* Final Summary */}
      {(run.finalSummary || run.errorMessage) && (
        <div className="border-t border-[#EFECE6] bg-[#FAF9F6] px-3.5 py-2.5 text-xs leading-relaxed text-[#44403C]">
          {run.errorMessage ? (
            <span className="whitespace-pre-wrap text-rose-600">{run.errorMessage}</span>
          ) : (
            <MarkdownContent content={run.finalSummary} />
          )}
        </div>
      )}

      {/* Changed Files Pills */}
      {run.changedFiles.length > 0 && (
        <div className="flex flex-wrap gap-1.5 border-t border-zinc-100 px-3.5 py-2">
          {run.changedFiles.map((f) => (
            <button
              key={f.path}
              onClick={() => setDiffTarget({ runId: run.id, filePath: f.path })}
              className="flex items-center gap-1.5 rounded-md border border-zinc-200 bg-white px-2 py-0.5 text-[11px] text-zinc-700 hover:bg-zinc-50"
            >
              <FileCode2 className="h-3 w-3 text-zinc-400" />
              <span>{f.path}</span>
              {(f.additions > 0 || f.deletions > 0) && (
                <span className="text-[10px]">
                  <span className="text-emerald-600">+{f.additions}</span>{' '}
                  <span className="text-rose-500">-{f.deletions}</span>
                </span>
              )}
            </button>
          ))}
        </div>
      )}

      {(worktreeState === 'ready' || worktreeState === 'cleanup_pending' || worktreeState === 'applied') && (
        <div className="flex flex-wrap items-center gap-2 border-t border-zinc-100 px-3.5 py-2">
          {worktreeState === 'applied' ? (
            <span className="text-[11px] text-emerald-600">已应用 · 临时 worktree 已清理</span>
          ) : (
            <button
              onClick={() => void handleApply()}
              disabled={applying}
              title="应用到当前分支的工作区并清理临时 worktree"
              className="flex items-center gap-1.5 rounded-md border border-zinc-200 bg-white px-2 py-1 text-[11px] text-zinc-700 hover:bg-zinc-50 disabled:opacity-50"
            >
              <GitMerge className="h-3 w-3" />
              {applying ? '处理中…' : worktreeState === 'cleanup_pending' ? '重试清理 worktree' : '应用到当前分支'}
            </button>
          )}
          {applyError && <div role="alert" className="basis-full whitespace-pre-wrap break-words text-[11px] text-rose-600">{applyError}</div>}
        </div>
      )}

      {/* Collapsible Process Logs */}
      {expanded && (
        <div className="max-h-56 overflow-y-auto border-t border-[#E7E5E0] bg-[#1C1917] p-3 font-mono text-[11px] leading-relaxed whitespace-pre-wrap text-[#E7E5E0]">
          {logText || '（暂无增量过程日志）'}
        </div>
      )}
    </div>
  );
};
