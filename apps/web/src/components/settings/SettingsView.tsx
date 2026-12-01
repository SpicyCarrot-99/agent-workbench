import React, { useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Download,
  LogIn,
  PlugZap,
  RefreshCw,
  ShieldCheck,
  XCircle
} from 'lucide-react';
import type { CLIAdapterConfig } from '@workbench/shared';
import { apiFetch } from '../../lib/api.js';
import { useWorkbenchStore } from '../../stores/workbenchStore.js';
import { ModelSelector } from '../ModelSelector.js';

export const SettingsView: React.FC = () => {
  const { adapters } = useWorkbenchStore();
  const [connectingAll, setConnectingAll] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [verifyingId, setVerifyingId] = useState<string | null>(null);
  const [openAdvanced, setOpenAdvanced] = useState<Record<string, boolean>>({});
  const [statusMsg, setStatusMsg] = useState<Record<string, string>>({});

  const handleConnectAll = async () => {
    setConnectingAll(true);
    try {
      const res = await apiFetch<{ adapters: CLIAdapterConfig[] }>('/api/adapters/connect-all', {
        method: 'POST',
        body: '{}'
      });
      useWorkbenchStore.setState({ adapters: res.adapters });
    } finally {
      setConnectingAll(false);
    }
  };

  const handleConnectAction = async (
    engineId: string,
    action: 'auto' | 'login' | 'install',
    resetPath = false
  ) => {
    setBusyId(engineId);
    try {
      const res = await apiFetch<{ ok: boolean; launched?: boolean; message?: string; adapter?: CLIAdapterConfig }>(
        `/api/adapters/${engineId}/connect`,
        {
          method: 'POST',
          body: JSON.stringify({ action, resetPath })
        }
      );
      if (res.adapter) {
        useWorkbenchStore.setState((s) => ({
          adapters: s.adapters.map((a) => (a.engineId === engineId ? res.adapter! : a))
        }));
      }
      if (res.message) {
        setStatusMsg((prev) => ({ ...prev, [engineId]: res.message! }));
      } else if (action === 'auto') {
        setStatusMsg((prev) => ({
          ...prev,
          [engineId]: res.ok ? '✓ 已自动连接并同步模型目录' : '请先完成登录授权后刷新状态'
        }));
      }
    } catch (err) {
      setStatusMsg((prev) => ({
        ...prev,
        [engineId]: `✗ ${err instanceof Error ? err.message : String(err)}`
      }));
    } finally {
      setBusyId(null);
    }
  };

  const handleVerifyModel = async (engineId: string, model: string) => {
    setVerifyingId(engineId);
    try {
      const res = await apiFetch<{ ok: boolean; error?: string; adapter: CLIAdapterConfig }>(
        `/api/adapters/${engineId}/models/verify`,
        {
          method: 'POST',
          body: JSON.stringify({ model })
        }
      );
      useWorkbenchStore.setState((s) => ({
        adapters: s.adapters.map((a) => (a.engineId === engineId ? res.adapter : a))
      }));
      setStatusMsg((prev) => ({
        ...prev,
        [engineId]: res.ok ? `✓ ${model} 连通正常` : `✗ ${model}: ${res.error || '不可用'}`
      }));
    } finally {
      setVerifyingId(null);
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

  const sortedAdapters = [...adapters].sort((a, b) => (a.engineId === 'mock' ? 1 : b.engineId === 'mock' ? -1 : 0));

  return (
    <div className="flex h-full flex-1 flex-col overflow-hidden bg-[#FCFBF9]">
      <header className="flex flex-wrap items-center justify-between gap-3 border-b border-[#E7E5E0] bg-[#FCFBF9] px-6 py-4">
        <div>
          <h1 className="text-base font-semibold text-[#1C1917]">Agent 连接中心</h1>
          <p className="mt-0.5 text-xs text-[#78716C]">
            自动识别本机已安装的 Coding Agent，一键完成连接、登录授权与模型目录同步
          </p>
        </div>
        <button
          onClick={() => void handleConnectAll()}
          disabled={connectingAll}
          className="flex items-center gap-1.5 rounded-xl bg-[#2563EB] px-3.5 py-2 text-xs font-medium text-white shadow-xs transition hover:bg-[#1D4ED8] disabled:opacity-50"
        >
          <PlugZap className={`h-3.5 w-3.5 ${connectingAll ? 'animate-pulse' : ''}`} />
          <span>{connectingAll ? '自动连接中...' : '一键连接全部'}</span>
        </button>
      </header>

      <div className="flex-1 space-y-3.5 overflow-y-auto p-6">
        <div className="mx-auto max-w-4xl space-y-3.5">
          {sortedAdapters.map((a) => {
            const isMock = a.engineId === 'mock';
            const isBusy = busyId === a.engineId;
            const isVerifying = verifyingId === a.engineId;
            const advOpen = Boolean(openAdvanced[a.engineId]);
            const canNpmInstall = a.engineId === 'claude' || a.engineId === 'codex' || a.engineId === 'gemini';

            return (
              <div
                key={a.engineId}
                className="rounded-2xl border border-[#E7E5E0] bg-white p-5 text-xs shadow-[0_1px_2px_rgba(28,25,23,0.03)]"
              >
                {/* Header Row */}
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex flex-wrap items-center gap-2.5">
                    <span className="text-sm font-semibold text-[#1C1917]">{a.displayName}</span>
                    {a.detectedVersion && (
                      <span className="rounded-md border border-[#E7E5E0] bg-[#FAF9F6] px-1.5 py-0.5 font-mono text-[11px] text-[#57534E]">
                        {a.detectedVersion}
                      </span>
                    )}
                    {a.authStatus === 'ready' ? (
                      <span className="inline-flex items-center gap-1 rounded-md bg-[#F0FDF4] px-2 py-0.5 font-medium text-[#15803D]">
                        <CheckCircle2 className="h-3.5 w-3.5" />
                        已连接
                      </span>
                    ) : a.authStatus === 'unauthenticated' ? (
                      <span className="inline-flex items-center gap-1 rounded-md bg-[#FFFBEB] px-2 py-0.5 font-medium text-[#B45309]">
                        <AlertTriangle className="h-3.5 w-3.5" />
                        需登录授权
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1 rounded-md bg-[#F4F3EF] px-2 py-0.5 font-medium text-[#78716C]">
                        <XCircle className="h-3.5 w-3.5" />
                        未检测到本机 CLI
                      </span>
                    )}
                  </div>

                  <div className="flex items-center gap-2">
                    {!isMock && a.authStatus === 'unauthenticated' && (
                      <>
                        <button
                          type="button"
                          onClick={() => void handleConnectAction(a.engineId, 'login')}
                          disabled={isBusy}
                          className="flex items-center gap-1 rounded-xl bg-[#2563EB] px-3 py-1.5 font-medium text-white transition hover:bg-[#1D4ED8] disabled:opacity-50"
                        >
                          <LogIn className="h-3.5 w-3.5" />
                          一键登录连接
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleConnectAction(a.engineId, 'auto')}
                          disabled={isBusy}
                          className="flex items-center gap-1 rounded-xl border border-[#E7E5E0] bg-white px-2.5 py-1.5 text-[#57534E] hover:bg-[#F4F3EF] disabled:opacity-50"
                        >
                          <RefreshCw className={`h-3.5 w-3.5 ${isBusy ? 'animate-spin' : ''}`} />
                          刷新状态
                        </button>
                      </>
                    )}

                    {!isMock && a.authStatus === 'missing' && (
                      <>
                        {canNpmInstall && (
                          <button
                            type="button"
                            onClick={() => void handleConnectAction(a.engineId, 'install')}
                            disabled={isBusy}
                            className="flex items-center gap-1 rounded-xl bg-[#2563EB] px-3 py-1.5 font-medium text-white transition hover:bg-[#1D4ED8] disabled:opacity-50"
                          >
                            <Download className="h-3.5 w-3.5" />
                            一键安装
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => void handleConnectAction(a.engineId, 'auto', true)}
                          disabled={isBusy}
                          className="flex items-center gap-1 rounded-xl border border-[#E7E5E0] bg-white px-2.5 py-1.5 text-[#57534E] hover:bg-[#F4F3EF] disabled:opacity-50"
                        >
                          <RefreshCw className={`h-3.5 w-3.5 ${isBusy ? 'animate-spin' : ''}`} />
                          重新扫描
                        </button>
                      </>
                    )}

                    {!isMock && a.authStatus === 'ready' && (
                      <>
                        <button
                          type="button"
                          onClick={() => void handleConnectAction(a.engineId, 'auto')}
                          disabled={isBusy}
                          className="flex items-center gap-1 rounded-xl border border-[#E7E5E0] bg-white px-2.5 py-1.5 text-[#57534E] hover:bg-[#F4F3EF] disabled:opacity-50"
                        >
                          <RefreshCw className={`h-3 w-3 ${isBusy ? 'animate-spin' : ''}`} />
                          {isBusy ? '同步中...' : '刷新模型'}
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleVerifyModel(a.engineId, a.defaultModel)}
                          disabled={isVerifying}
                          className="flex items-center gap-1 rounded-xl border border-[#BFDBFE] bg-[#EFF6FF] px-2.5 py-1.5 font-medium text-[#1D4ED8] hover:bg-[#DBEAFE] disabled:opacity-50"
                        >
                          <ShieldCheck className="h-3.5 w-3.5" />
                          {isVerifying ? '测试中...' : '测试连通'}
                        </button>
                      </>
                    )}

                    <label className="ml-1 flex cursor-pointer items-center gap-1.5 rounded-lg border border-[#E7E5E0] bg-[#FAF9F6] px-2.5 py-1.5 text-[#57534E]">
                      <input
                        type="checkbox"
                        checked={a.enabled}
                        onChange={(e) => void handleUpdate(a.engineId, { enabled: e.target.checked })}
                        className="accent-[#2563EB]"
                      />
                      启用
                    </label>
                  </div>
                </div>

                {/* Default Model Row */}
                <div className="mt-3.5 flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                  <div className="min-w-0 flex-1 sm:max-w-md">
                    <div className="mb-1 text-[11px] text-[#78716C]">默认调度模型</div>
                    <ModelSelector
                      adapter={a}
                      value={a.defaultModel}
                      onChange={(m) => void handleUpdate(a.engineId, { defaultModel: m })}
                      allowCustomManage
                    />
                  </div>

                  {!isMock && (
                    <button
                      type="button"
                      onClick={() => setOpenAdvanced((prev) => ({ ...prev, [a.engineId]: !advOpen }))}
                      className="inline-flex items-center gap-1 self-start text-[11px] text-[#78716C] hover:text-[#1C1917] sm:self-end sm:pb-1.5"
                    >
                      {advOpen ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
                      高级设置（路径与超时）
                    </button>
                  )}
                </div>

                {(statusMsg[a.engineId] || a.catalogError) && (
                  <div className="mt-2.5 rounded-xl border border-[#EFECE6] bg-[#FAF9F6] px-3 py-2 text-[11px] text-[#57534E]">
                    {statusMsg[a.engineId] || `目录同步提示: ${a.catalogError}`}
                  </div>
                )}

                {/* Collapsible Advanced Settings */}
                {advOpen && !isMock && (
                  <div className="mt-3 grid grid-cols-1 gap-3 border-t border-[#EFECE6] pt-3 md:grid-cols-3">
                    <div className="md:col-span-2">
                      <div className="mb-1 flex items-center justify-between text-[11px] text-[#78716C]">
                        <span>本机可执行路径（自动识别，无需手动填写）</span>
                        <button
                          type="button"
                          onClick={() => void handleConnectAction(a.engineId, 'auto', true)}
                          className="text-[#2563EB] hover:underline"
                        >
                          自动重扫
                        </button>
                      </div>
                      <input
                        value={a.executablePath}
                        onChange={(e) =>
                          useWorkbenchStore.setState((s) => ({
                            adapters: s.adapters.map((item) =>
                              item.engineId === a.engineId ? { ...item, executablePath: e.target.value } : item
                            )
                          }))
                        }
                        onBlur={(e) => void handleUpdate(a.engineId, { executablePath: e.target.value })}
                        placeholder="留空则自动探测"
                        className="w-full rounded-lg border border-[#E7E5E0] bg-[#FAF9F6] px-2.5 py-1.5 font-mono text-[11px] text-[#44403C] outline-none focus:border-[#2563EB] focus:bg-white"
                      />
                    </div>
                    <div>
                      <div className="mb-1 text-[11px] text-[#78716C]">单次超时 (ms)</div>
                      <input
                        type="number"
                        defaultValue={a.timeoutMs}
                        onBlur={(e) => void handleUpdate(a.engineId, { timeoutMs: Number(e.target.value) || 600000 })}
                        className="w-full rounded-lg border border-[#E7E5E0] bg-[#FAF9F6] px-2.5 py-1.5 text-[#44403C] outline-none focus:border-[#2563EB] focus:bg-white"
                      />
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
};
