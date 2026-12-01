import React, { useState } from 'react';
import { CheckCircle2, AlertTriangle, XCircle, RefreshCw } from 'lucide-react';
import type { CLIAdapterConfig } from '@workbench/shared';
import { apiFetch } from '../../lib/api.js';
import { useWorkbenchStore } from '../../stores/workbenchStore.js';

export const SettingsView: React.FC = () => {
  const { adapters, refreshHealth } = useWorkbenchStore();
  const [probing, setProbing] = useState(false);

  const handleProbe = async () => {
    setProbing(true);
    try {
      await refreshHealth();
    } finally {
      setProbing(false);
    }
  };

  const handleUpdate = async (engineId: string, patch: Partial<CLIAdapterConfig>) => {
    const res = await apiFetch<{ adapter: CLIAdapterConfig }>(`/api/adapters/${engineId}`, {
      method: 'PATCH',
      body: JSON.stringify(patch)
    });
    useWorkbenchStore.setState((s) => ({
      adapters: s.adapters.map((a) => (a.engineId === engineId ? res.adapter : a))
    }));
  };

  return (
    <div className="flex h-full flex-1 flex-col overflow-hidden bg-white">
      <header className="flex items-center justify-between border-b border-zinc-100 px-6 py-4">
        <div>
          <h1 className="text-base font-semibold text-zinc-900">设置 · 本地 CLI 引擎适配</h1>
          <p className="mt-0.5 text-xs text-zinc-400">探测本机已安装的 Coding CLI 入口、认证状态与默认超时</p>
        </div>
        <button
          onClick={() => void handleProbe()}
          disabled={probing}
          className="flex items-center gap-1.5 rounded-lg border border-zinc-200 px-3 py-1.5 text-xs font-medium text-zinc-700 hover:bg-zinc-50 disabled:opacity-50"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${probing ? 'animate-spin' : ''}`} />
          <span>{probing ? '探测中...' : '刷新探活'}</span>
        </button>
      </header>

      <div className="flex-1 space-y-4 overflow-y-auto p-6">
        {adapters.map((a) => (
          <div key={a.engineId} className="rounded-2xl border border-zinc-200/90 p-4 text-xs">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2.5">
                <span className="text-sm font-semibold text-zinc-900">{a.displayName}</span>
                {a.detectedVersion && <span className="rounded bg-zinc-100 px-1.5 py-0.5 text-[11px] text-zinc-500">{a.detectedVersion}</span>}
                {a.authStatus === 'ready' ? (
                  <span className="flex items-center gap-1 text-emerald-600"><CheckCircle2 className="h-3.5 w-3.5" /> 已就绪</span>
                ) : a.authStatus === 'unauthenticated' ? (
                  <span className="flex items-center gap-1 text-amber-600"><AlertTriangle className="h-3.5 w-3.5" /> 未登录（请在终端登录）</span>
                ) : (
                  <span className="flex items-center gap-1 text-zinc-400"><XCircle className="h-3.5 w-3.5" /> 未检测到</span>
                )}
              </div>
              <label className="flex items-center gap-1.5 text-zinc-600">
                <input
                  type="checkbox"
                  checked={a.enabled}
                  onChange={(e) => void handleUpdate(a.engineId, { enabled: e.target.checked })}
                />
                启用
              </label>
            </div>

            <div className="mt-3 grid grid-cols-1 gap-3 md:grid-cols-3">
              <div>
                <div className="mb-1 text-[11px] text-zinc-400">真实可执行路径</div>
                <input
                  defaultValue={a.executablePath}
                  onBlur={(e) => e.target.value !== a.executablePath && void handleUpdate(a.engineId, { executablePath: e.target.value })}
                  className="w-full rounded-lg border border-zinc-200 px-2.5 py-1.5 font-mono text-[11px] text-zinc-700 outline-none focus:border-zinc-400"
                />
              </div>
              <div>
                <div className="mb-1 text-[11px] text-zinc-400">默认模型</div>
                <select
                  value={a.defaultModel}
                  onChange={(e) => void handleUpdate(a.engineId, { defaultModel: e.target.value })}
                  className="w-full rounded-lg border border-zinc-200 px-2.5 py-1.5 outline-none focus:border-zinc-400"
                >
                  {a.availableModels.map((m) => (
                    <option key={m.id} value={m.id}>{m.label}</option>
                  ))}
                </select>
              </div>
              <div>
                <div className="mb-1 text-[11px] text-zinc-400">单次超时 (ms)</div>
                <input
                  type="number"
                  defaultValue={a.timeoutMs}
                  onBlur={(e) => void handleUpdate(a.engineId, { timeoutMs: Number(e.target.value) || 600000 })}
                  className="w-full rounded-lg border border-zinc-200 px-2.5 py-1.5 outline-none focus:border-zinc-400"
                />
              </div>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
};
