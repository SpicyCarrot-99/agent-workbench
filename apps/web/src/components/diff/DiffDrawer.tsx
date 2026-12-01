import React, { useEffect, useState } from 'react';
import { X } from 'lucide-react';
import { apiFetch } from '../../lib/api.js';
import { useWorkbenchStore } from '../../stores/workbenchStore.js';

export const DiffDrawer: React.FC = () => {
  const { diffTarget, setDiffTarget } = useWorkbenchStore();
  const [diff, setDiff] = useState('');
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!diffTarget) return;
    setLoading(true);
    apiFetch<{ diff: string }>(`/api/runs/${diffTarget.runId}/diff?file=${encodeURIComponent(diffTarget.filePath)}`)
      .then((res) => setDiff(res.diff || '暂无差异内容'))
      .catch(() => setDiff('读取 Diff 失败'))
      .finally(() => setLoading(false));
  }, [diffTarget]);

  if (!diffTarget) return null;

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-black/20 backdrop-blur-[1px]" onClick={() => setDiffTarget(null)}>
      <div className="flex h-full w-[560px] max-w-full flex-col bg-white shadow-2xl" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between border-b border-zinc-200 px-4 py-3">
          <div className="truncate text-sm font-medium text-zinc-800">{diffTarget.filePath}</div>
          <button onClick={() => setDiffTarget(null)} className="rounded p-1 text-zinc-400 hover:bg-zinc-100 hover:text-zinc-700">
            <X className="h-4 w-4" />
          </button>
        </div>
        <div className="flex-1 overflow-auto bg-zinc-950 p-4 font-mono text-xs leading-relaxed text-zinc-200">
          {loading ? (
            <div className="text-zinc-400">正在加载 Git Diff...</div>
          ) : (
            diff.split('\n').map((line, i) => (
              <div
                key={i}
                className={
                  line.startsWith('+') && !line.startsWith('+++')
                    ? 'bg-emerald-950/60 text-emerald-300'
                    : line.startsWith('-') && !line.startsWith('---')
                    ? 'bg-rose-950/60 text-rose-300'
                    : 'text-zinc-300'
                }
              >
                {line || ' '}
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
};
