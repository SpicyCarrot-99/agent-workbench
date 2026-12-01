import React, { useEffect, useState } from 'react';
import { Copy, Plus, RotateCcw, Trash2, X } from 'lucide-react';
import { AVATAR_PRESETS, type CliEngineId, type Role } from '@workbench/shared';
import { apiFetch } from '../../lib/api.js';
import { useWorkbenchStore } from '../../stores/workbenchStore.js';
import { RoleAvatarSvg } from '../RoleAvatarSvg.js';

export const RolesView: React.FC = () => {
  const { roles, editingRoleId, setEditingRoleId } = useWorkbenchStore();

  const handleReset = async () => {
    const res = await apiFetch<{ roles: Role[] }>('/api/roles/reset', { method: 'POST', body: '{}' });
    useWorkbenchStore.setState({ roles: res.roles });
  };

  return (
    <div className="flex h-full flex-1 flex-col overflow-hidden bg-white">
      <header className="flex items-center justify-between border-b border-zinc-100 px-6 py-4">
        <div className="flex items-center gap-3">
          <h1 className="text-base font-semibold text-zinc-900">职位</h1>
          <span className="text-xs text-zinc-400">{roles.length} 位</span>
        </div>
        <div className="flex items-center gap-2">
          <button
            onClick={() => void handleReset()}
            className="flex items-center gap-1.5 rounded-lg border border-zinc-200 px-3 py-1.5 text-xs text-zinc-600 hover:bg-zinc-50"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            <span>恢复默认</span>
          </button>
          <button
            onClick={() => setEditingRoleId('__new__')}
            className="flex items-center gap-1.5 rounded-lg border border-zinc-200 bg-white px-3 py-1.5 text-xs font-medium text-zinc-800 shadow-2xs hover:bg-zinc-50"
          >
            <Plus className="h-3.5 w-3.5" />
            <span>新建职位</span>
          </button>
        </div>
      </header>

      <div className="flex-1 overflow-y-auto p-6">
        <div className="grid grid-cols-1 gap-6 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">
          {roles.map((role) => (
            <div
              key={role.id}
              onClick={() => setEditingRoleId(role.id)}
              className="group relative flex cursor-pointer flex-col items-center pt-5 transition-transform hover:-translate-y-0.5"
            >
              {/* Top Lanyard & Clip */}
              <div className="absolute top-0 left-1/2 flex -translate-x-1/2 flex-col items-center">
                <div className="h-4 w-2.5 rounded-t-xs" style={{ backgroundColor: role.themeColor }} />
                <div className="h-2.5 w-4 rounded-xs border border-zinc-300 bg-zinc-200 shadow-2xs" />
              </div>

              {/* Badge Card */}
              <div className="flex w-full flex-col overflow-hidden rounded-2xl border border-zinc-200/90 bg-white shadow-xs transition-shadow group-hover:shadow-md">
                <div className="flex flex-1 flex-col items-center px-4 pt-6 pb-4 text-center">
                  <RoleAvatarSvg avatar={role.avatar} size={76} />
                  <div className="mt-3.5 flex items-center gap-1.5">
                    <span className="text-sm font-semibold text-zinc-900">{role.name}</span>
                    {role.permission === 'readonly' && (
                      <span className="rounded bg-zinc-100 px-1.5 py-0.5 text-[10px] font-medium text-zinc-500">
                        只读
                      </span>
                    )}
                  </div>
                  <p className="mt-1.5 line-clamp-3 min-h-[3.2em] text-left text-[11px] leading-relaxed text-zinc-500">
                    {role.summary}
                  </p>
                </div>

                {/* Theme Divider & Footer */}
                <div className="h-[2px] w-full" style={{ backgroundColor: role.themeColor }} />
                <div
                  className="px-3 py-2 text-center text-[11px] font-medium text-zinc-600"
                  style={{ backgroundColor: `${role.themeColor}14` }}
                >
                  {role.model} · {role.cliEngine === 'claude' ? 'Claude Code' : role.cliEngine === 'codex' ? 'Codex' : role.cliEngine === 'agy' ? 'Antigravity' : role.cliEngine === 'gemini' ? 'Gemini CLI' : 'Mock'}
                </div>
              </div>
            </div>
          ))}
        </div>
      </div>

      {editingRoleId && <RoleEditorDrawer />}
    </div>
  );
};

export const RoleEditorDrawer: React.FC = () => {
  const { roles, adapters, editingRoleId, setEditingRoleId } = useWorkbenchStore();
  const existing = editingRoleId && editingRoleId !== '__new__' ? roles.find((r) => r.id === editingRoleId) : null;

  const [name, setName] = useState('');
  const [summary, setSummary] = useState('');
  const [systemPrompt, setSystemPrompt] = useState('');
  const [permission, setPermission] = useState<'readonly' | 'readwrite'>('readonly');
  const [cliEngine, setCliEngine] = useState<CliEngineId>('claude');
  const [model, setModel] = useState('claude-opus-5-5');
  const [avatarVal, setAvatarVal] = useState('pm');
  const [themeColor, setThemeColor] = useState('#4F7DF3');
  const [bgColor, setBgColor] = useState('#EAF1FE');

  useEffect(() => {
    if (existing) {
      setName(existing.name);
      setSummary(existing.summary);
      setSystemPrompt(existing.systemPrompt);
      setPermission(existing.permission);
      setCliEngine(existing.cliEngine);
      setModel(existing.model);
      setAvatarVal(existing.avatar.value);
      setThemeColor(existing.themeColor);
      setBgColor(existing.avatar.bgColor);
    } else {
      setName('');
      setSummary('');
      setSystemPrompt('');
      setPermission('readonly');
      setCliEngine('claude');
      setModel('claude-opus-5-5');
      setAvatarVal('pm');
      setThemeColor('#4F7DF3');
      setBgColor('#EAF1FE');
    }
  }, [existing, editingRoleId]);

  if (!editingRoleId) return null;

  const currentAdapter = adapters.find((a) => a.engineId === cliEngine);

  const handleSave = async () => {
    if (!name.trim()) return;
    const payload = {
      name: name.trim(),
      summary: summary.trim() || systemPrompt.slice(0, 48),
      systemPrompt,
      permission,
      cliEngine,
      model,
      avatar: { kind: 'preset' as const, value: avatarVal, bgColor },
      themeColor,
      isBuiltin: existing?.isBuiltin ?? false,
      sortOrder: existing?.sortOrder ?? roles.length + 1
    };

    if (existing) {
      const res = await apiFetch<{ role: Role }>(`/api/roles/${existing.id}`, {
        method: 'PATCH',
        body: JSON.stringify(payload)
      });
      useWorkbenchStore.setState((s) => ({
        roles: s.roles.map((r) => (r.id === existing.id ? res.role : r))
      }));
    } else {
      const res = await apiFetch<{ role: Role }>('/api/roles', {
        method: 'POST',
        body: JSON.stringify(payload)
      });
      useWorkbenchStore.setState((s) => ({ roles: [...s.roles, res.role] }));
    }
    setEditingRoleId(null);
  };

  const handleDuplicate = async () => {
    if (!existing) return;
    const res = await apiFetch<{ role: Role }>('/api/roles', {
      method: 'POST',
      body: JSON.stringify({
        ...existing,
        name: `${existing.name} 副本`,
        isBuiltin: false,
        sortOrder: roles.length + 1
      })
    });
    useWorkbenchStore.setState((s) => ({ roles: [...s.roles, res.role] }));
    setEditingRoleId(res.role.id);
  };

  const handleDelete = async () => {
    if (!existing) return;
    await apiFetch(`/api/roles/${existing.id}`, { method: 'DELETE' });
    useWorkbenchStore.setState((s) => ({ roles: s.roles.filter((r) => r.id !== existing.id) }));
    setEditingRoleId(null);
  };

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-black/20" onClick={() => setEditingRoleId(null)}>
      <div className="flex h-full w-[420px] max-w-full flex-col bg-white shadow-2xl" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between border-b border-zinc-200 px-5 py-3.5">
          <h2 className="text-sm font-semibold text-zinc-900">{existing ? `编辑工牌 · ${existing.name}` : '新建工牌职位'}</h2>
          <button onClick={() => setEditingRoleId(null)} className="rounded p-1 text-zinc-400 hover:bg-zinc-100">
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex-1 space-y-4 overflow-y-auto p-5 text-xs">
          <div>
            <label className="mb-1.5 block font-medium text-zinc-600">头像与主题色</label>
            <div className="flex flex-wrap gap-2">
              {AVATAR_PRESETS.map((p) => (
                <button
                  key={p.id}
                  onClick={() => {
                    setAvatarVal(p.id);
                    setThemeColor(p.themeColor);
                    setBgColor(p.bgColor);
                  }}
                  className={`rounded-xl p-0.5 ${avatarVal === p.id ? 'ring-2 ring-zinc-900' : 'opacity-70 hover:opacity-100'}`}
                >
                  <RoleAvatarSvg avatar={{ kind: 'preset', value: p.id, bgColor: p.bgColor }} size={36} />
                </button>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="mb-1 block font-medium text-zinc-600">职位名称（@ 引用名）</label>
              <input
                value={name}
                onChange={(e) => setName(e.target.value)}
                className="w-full rounded-lg border border-zinc-200 px-2.5 py-1.5 outline-none focus:border-zinc-400"
                placeholder="如：安全审计师"
              />
            </div>
            <div>
              <label className="mb-1 block font-medium text-zinc-600">权限隔离</label>
              <select
                value={permission}
                onChange={(e) => setPermission(e.target.value as any)}
                className="w-full rounded-lg border border-zinc-200 px-2.5 py-1.5 outline-none focus:border-zinc-400"
              >
                <option value="readonly">只读（CLI 沙箱强隔离）</option>
                <option value="readwrite">可读写（允许改代码）</option>
              </select>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="mb-1 block font-medium text-zinc-600">CLI 引擎</label>
              <select
                value={cliEngine}
                onChange={(e) => {
                  const next = e.target.value as CliEngineId;
                  setCliEngine(next);
                  const found = adapters.find((a) => a.engineId === next);
                  if (found) setModel(found.defaultModel);
                }}
                className="w-full rounded-lg border border-zinc-200 px-2.5 py-1.5 outline-none focus:border-zinc-400"
              >
                {adapters.map((a) => (
                  <option key={a.engineId} value={a.engineId}>{a.displayName}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="mb-1 block font-medium text-zinc-600">绑定模型</label>
              <select
                value={model}
                onChange={(e) => setModel(e.target.value)}
                className="w-full rounded-lg border border-zinc-200 px-2.5 py-1.5 outline-none focus:border-zinc-400"
              >
                {(currentAdapter?.availableModels || []).map((m) => (
                  <option key={m.id} value={m.id}>{m.label}</option>
                ))}
              </select>
            </div>
          </div>

          <div>
            <label className="mb-1 block font-medium text-zinc-600">职责摘要（工牌展示）</label>
            <input
              value={summary}
              onChange={(e) => setSummary(e.target.value)}
              className="w-full rounded-lg border border-zinc-200 px-2.5 py-1.5 outline-none focus:border-zinc-400"
              placeholder="简述该职位负责什么..."
            />
          </div>

          <div>
            <label className="mb-1 block font-medium text-zinc-600">System Prompt（角色系统指令）</label>
            <textarea
              rows={6}
              value={systemPrompt}
              onChange={(e) => setSystemPrompt(e.target.value)}
              className="w-full rounded-lg border border-zinc-200 p-2.5 leading-relaxed outline-none focus:border-zinc-400"
              placeholder="输入该职位的行为规范、输出风格与边界..."
            />
          </div>
        </div>

        <div className="flex items-center justify-between border-t border-zinc-200 px-5 py-3">
          <div className="flex items-center gap-2">
            {existing && (
              <>
                <button onClick={() => void handleDuplicate()} className="flex items-center gap-1 rounded-lg border border-zinc-200 px-2.5 py-1.5 text-xs text-zinc-600 hover:bg-zinc-50">
                  <Copy className="h-3.5 w-3.5" /> 复制
                </button>
                <button onClick={() => void handleDelete()} className="flex items-center gap-1 rounded-lg border border-rose-200 px-2.5 py-1.5 text-xs text-rose-600 hover:bg-rose-50">
                  <Trash2 className="h-3.5 w-3.5" /> 删除
                </button>
              </>
            )}
          </div>
          <button onClick={() => void handleSave()} className="rounded-lg bg-zinc-900 px-4 py-1.5 text-xs font-medium text-white hover:bg-zinc-800">
            保存工牌
          </button>
        </div>
      </div>
    </div>
  );
};
