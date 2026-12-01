import React, { useEffect, useState } from 'react';
import { ChevronRight, Copy, Plus, RotateCcw, Trash2, X } from 'lucide-react';
import { AVATAR_PRESETS, type CliEngineId, type Role } from '@workbench/shared';
import { apiFetch } from '../../lib/api.js';
import { useWorkbenchStore } from '../../stores/workbenchStore.js';
import { ModelSelector } from '../ModelSelector.js';
import { RoleAvatarSvg } from '../RoleAvatarSvg.js';

const engines: Record<CliEngineId, string> = {
  claude: 'Claude Code', codex: 'Codex', agy: 'Antigravity', gemini: 'Gemini CLI', mock: 'Mock'
};

export const RolesView: React.FC = () => {
  const { roles, setEditingRoleId } = useWorkbenchStore();
  const [filter, setFilter] = useState<'all' | Role['permission']>('all');
  const [query, setQuery] = useState('');
  const [error, setError] = useState('');
  const search = query.trim().toLowerCase();
  const visible = roles.filter((role) => (filter === 'all' || role.permission === filter) &&
    (!search || [role.name, role.summary, role.model, engines[role.cliEngine]].some((value) => value.toLowerCase().includes(search))));

  async function handleReset() {
    try {
      const res = await apiFetch<{ roles: Role[] }>('/api/roles/reset', { method: 'POST', body: '{}' });
      useWorkbenchStore.setState({ roles: res.roles });
      setError('');
    } catch (err) { setError(err instanceof Error ? err.message : String(err)); }
  }

  return (
    <main className="min-w-0 flex-1 overflow-y-auto bg-[#FCFBF9] px-4 py-7 sm:px-8">
      <div className="mx-auto max-w-5xl">
        <header className="mb-6 flex flex-wrap items-end justify-between gap-4">
          <div>
            <h1 className="text-2xl font-semibold tracking-tight text-[#1C1917] sm:text-3xl">职位团队</h1>
            <p className="mt-1 text-sm text-[#57534E]">共 {roles.length} 个可调度职位，支持在指令中通过 @ 调用</p>
          </div>
          <button
            onClick={() => setEditingRoleId('__new__')}
            className="flex items-center gap-2 rounded-xl bg-[#2563EB] px-4 py-2 text-sm font-medium text-white shadow-xs transition hover:bg-[#1D4ED8]"
          >
            <Plus className="h-4 w-4" />
            新建职位
          </button>
        </header>

        <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
          <div className="inline-flex rounded-xl border border-[#E7E5E0] bg-[#F4F3EF] p-1">
            {([['all', '全部'], ['readonly', '只读'], ['readwrite', '可写']] as const).map(([value, label]) => (
              <button
                key={value}
                aria-pressed={filter === value}
                onClick={() => setFilter(value)}
                className="rounded-lg px-3 py-1 text-xs text-[#57534E] transition hover:text-[#1C1917] aria-pressed:bg-white aria-pressed:font-semibold aria-pressed:text-[#1C1917] aria-pressed:shadow-2xs"
              >
                {label}
              </button>
            ))}
          </div>
          <input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="搜索职位、职责或模型..."
            aria-label="搜索职位或模型"
            className="min-w-44 flex-1 rounded-xl border border-[#E7E5E0] bg-white px-3 py-1.5 text-sm text-[#1C1917] outline-none transition placeholder:text-[#A8A29E] focus:border-[#2563EB] sm:max-w-64"
          />
        </div>

        {error && <p role="alert" className="mb-3 rounded-xl border border-[#FECDD3] bg-[#FFF1F2] p-3 text-sm text-[#BE123C]">{error}</p>}

        {visible.length === 0 ? (
          <div className="rounded-2xl border border-[#E7E5E0] bg-white p-8 text-center text-sm text-[#57534E]">
            没有符合条件的职位。
          </div>
        ) : (
          <section aria-label="职位清单" className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
            {visible.map((role) => (
              <button
                key={role.id}
                onClick={() => setEditingRoleId(role.id)}
                aria-label={'编辑 ' + role.name}
                className="group relative flex flex-col overflow-hidden rounded-2xl border border-[#E7E5E0] bg-white p-4 text-left transition hover:border-[#D6D3CC] hover:shadow-[0_4px_14px_rgba(28,25,23,0.05)]"
              >
                <div
                  className="absolute inset-x-0 top-0 h-[3px]"
                  style={{ backgroundColor: role.themeColor || '#2563EB' }}
                />
                <div className="flex items-start justify-between gap-2.5 pt-0.5">
                  <div className="flex min-w-0 items-center gap-3">
                    <RoleAvatarSvg avatar={role.avatar} themeColor={role.themeColor} size={38} />
                    <div className="min-w-0">
                      <span className="block truncate text-sm font-semibold text-[#1C1917]">{role.name}</span>
                      <span className="mt-0.5 block text-[11px] text-[#78716C]">{engines[role.cliEngine]}</span>
                    </div>
                  </div>
                  <span
                    className={`shrink-0 rounded-md px-2 py-0.5 text-[11px] font-medium ${
                      role.permission === 'readonly'
                        ? 'bg-[#F4F3EF] text-[#57534E]'
                        : 'bg-[#EFF6FF] text-[#1D4ED8]'
                    }`}
                  >
                    {role.permission === 'readonly' ? '只读' : '可写'}
                  </span>
                </div>

                <p className="mt-3 line-clamp-2 min-h-[2.5rem] text-xs leading-relaxed text-[#57534E]" title={role.summary}>
                  {role.summary || '暂无职责描述'}
                </p>

                <div className="mt-3.5 flex items-center justify-between border-t border-[#EFECE6] pt-3 text-[11px] text-[#78716C]">
                  <span className="max-w-[200px] truncate rounded-md border border-[#E7E5E0] bg-[#FAF9F6] px-2 py-0.5 font-mono text-[10.5px] text-[#44403C]">
                    {role.model === 'auto' ? 'CLI 默认 (auto)' : role.model}
                  </span>
                  <ChevronRight className="h-4 w-4 text-[#A8A29E] transition-transform group-hover:translate-x-0.5 group-hover:text-[#1C1917]" />
                </div>
              </button>
            ))}
          </section>
        )}

        <button
          onClick={() => void handleReset()}
          className="mt-5 flex items-center gap-1.5 rounded-xl border border-transparent px-2.5 py-1.5 text-xs text-[#57534E] transition hover:border-[#E7E5E0] hover:bg-white hover:text-[#1C1917]"
        >
          <RotateCcw className="h-3.5 w-3.5" />
          恢复默认职位
        </button>
      </div>
      <RoleEditorDrawer />
    </main>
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
          <h2 className="text-sm font-semibold text-zinc-900">{existing ? `编辑职位 · ${existing.name}` : '新建职位'}</h2>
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
              <ModelSelector
                adapter={currentAdapter}
                value={model}
                onChange={setModel}
                allowCustomManage
              />
            </div>
          </div>

          <div>
            <label className="mb-1 block font-medium text-zinc-600">职责摘要</label>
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
          <button onClick={() => void handleSave()} className="rounded-xl bg-[#2563EB] px-4 py-1.5 text-xs font-medium text-white hover:bg-[#1D4ED8]">
            保存职位
          </button>
        </div>
      </div>
    </div>
  );
};
