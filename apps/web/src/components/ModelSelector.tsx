import React, { useState } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import type { CLIAdapterConfig, ModelOption } from '@workbench/shared';
import { apiFetch } from '../lib/api.js';
import { useWorkbenchStore } from '../stores/workbenchStore.js';

export interface ResolvedModelOption extends ModelOption {
  isLegacy?: boolean;
}

export function resolveModelOptions(adapter: CLIAdapterConfig | undefined, currentValue?: string): ResolvedModelOption[] {
  const base: ResolvedModelOption[] = [...(adapter?.availableModels || [])];
  if (currentValue && !base.some((m) => m.id === currentValue)) {
    base.unshift({
      id: currentValue,
      label: `${currentValue}（旧会话/未收录）`,
      contextLimitTokens: 200000,
      isLegacy: true
    });
  }
  return base;
}

export function formatModelOptionLabel(m: ResolvedModelOption): string {
  const tags: string[] = [];
  if (m.source === 'cli') tags.push('CLI');
  else if (m.source === 'custom') tags.push('自定义');
  if (m.verified === true) tags.push('✓');
  else if (m.verified === false) tags.push('✗');
  return tags.length > 0 ? `${m.label} [${tags.join(' ')}]` : m.label;
}

interface Props {
  adapter: CLIAdapterConfig | undefined;
  value: string;
  onChange: (modelId: string) => void;
  allowCustomManage?: boolean;
  className?: string;
}

export const ModelSelector: React.FC<Props> = ({ adapter, value, onChange, allowCustomManage = false, className }) => {
  const [adding, setAdding] = useState(false);
  const [customId, setCustomId] = useState('');
  const [busy, setBusy] = useState(false);
  const options = resolveModelOptions(adapter, value);
  const currentOpt = options.find((m) => m.id === value);

  const handleCustom = async (action: 'add' | 'remove', id: string) => {
    if (!adapter || !id.trim()) return;
    setBusy(true);
    try {
      const res = await apiFetch<{ adapter: CLIAdapterConfig }>(`/api/adapters/${adapter.engineId}/models/custom`, {
        method: 'POST',
        body: JSON.stringify({ action, id: id.trim() })
      });
      useWorkbenchStore.setState((s) => ({
        adapters: s.adapters.map((a) => (a.engineId === adapter.engineId ? res.adapter : a))
      }));
      if (action === 'add') {
        onChange(id.trim());
        setCustomId('');
        setAdding(false);
      } else if (value === id.trim()) {
        onChange(res.adapter.defaultModel);
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-1.5">
      <div className="flex items-center gap-1.5">
        <select
          value={value}
          onChange={(e) => onChange(e.target.value)}
          className={className || 'w-full rounded-lg border border-zinc-200 px-2.5 py-1.5 outline-none focus:border-zinc-400'}
        >
          {options.map((m) => (
            <option key={m.id} value={m.id}>{formatModelOptionLabel(m)}</option>
          ))}
        </select>
        {allowCustomManage && adapter && (
          <button
            type="button"
            onClick={() => setAdding(!adding)}
            className="shrink-0 rounded-lg border border-zinc-200 p-1.5 text-zinc-500 hover:bg-zinc-50 hover:text-zinc-800"
            title="添加自定义模型 ID"
          >
            <Plus className="h-3.5 w-3.5" />
          </button>
        )}
        {allowCustomManage && adapter && currentOpt?.source === 'custom' && (
          <button
            type="button"
            disabled={busy}
            onClick={() => void handleCustom('remove', currentOpt.id)}
            className="shrink-0 rounded-lg border border-rose-200 p-1.5 text-rose-500 hover:bg-rose-50"
            title="删除该自定义模型"
          >
            <Trash2 className="h-3.5 w-3.5" />
          </button>
        )}
      </div>

      {adding && (
        <div className="flex items-center gap-1.5">
          <input
            value={customId}
            onChange={(e) => setCustomId(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && (e.preventDefault(), void handleCustom('add', customId))}
            placeholder="输入模型 ID，如 claude-sonnet-4-5"
            className="flex-1 rounded-lg border border-zinc-200 px-2.5 py-1 text-xs outline-none focus:border-zinc-400"
          />
          <button
            type="button"
            disabled={busy || !customId.trim()}
            onClick={() => void handleCustom('add', customId)}
            className="rounded-lg bg-[#2563EB] px-2.5 py-1 text-[11px] font-medium text-white hover:bg-[#1D4ED8] disabled:opacity-50"
          >
            添加
          </button>
        </div>
      )}
    </div>
  );
};
