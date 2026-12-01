import React, { useEffect, useState } from 'react';
import { Search, X } from 'lucide-react';
import { apiFetch } from '../../lib/api.js';
import { useWorkbenchStore } from '../../stores/workbenchStore.js';

export const SearchModal: React.FC = () => {
  const { searchOpen, setSearchOpen, selectSession } = useWorkbenchStore();
  const [q, setQ] = useState('');
  const [results, setResults] = useState<Array<{ sessionId: string; sessionTitle: string; sourceType: string; snippet: string }>>([]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setSearchOpen(!searchOpen);
      }
      if (e.key === 'Escape' && searchOpen) setSearchOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [searchOpen, setSearchOpen]);

  useEffect(() => {
    if (!searchOpen) return;
    const t = setTimeout(() => {
      if (!q.trim()) {
        setResults([]);
        return;
      }
      apiFetch<{ results: any[] }>(`/api/search?q=${encodeURIComponent(q)}`)
        .then((res) => setResults(res.results))
        .catch(() => setResults([]));
    }, 180);
    return () => clearTimeout(t);
  }, [q, searchOpen]);

  if (!searchOpen) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center bg-black/25 pt-24" onClick={() => setSearchOpen(false)}>
      <div className="w-[540px] max-w-[92vw] overflow-hidden rounded-2xl border border-zinc-200 bg-white shadow-2xl" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center gap-2.5 border-b border-zinc-100 px-4 py-3">
          <Search className="h-4 w-4 text-zinc-400" />
          <input
            autoFocus
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="搜索历史任务、对话正文与子 Agent 结论..."
            className="flex-1 text-sm outline-none"
          />
          <button onClick={() => setSearchOpen(false)} className="text-zinc-400 hover:text-zinc-700">
            <X className="h-4 w-4" />
          </button>
        </div>
        <div className="max-h-80 overflow-y-auto p-2">
          {results.length === 0 ? (
            <div className="py-8 text-center text-xs text-zinc-400">{q.trim() ? '未找到匹配内容' : '输入关键词开始全文检索'}</div>
          ) : (
            results.map((r, i) => (
              <button
                key={i}
                onClick={() => {
                  setSearchOpen(false);
                  void selectSession(r.sessionId);
                }}
                className="w-full rounded-xl px-3 py-2 text-left hover:bg-zinc-50"
              >
                <div className="text-xs font-medium text-zinc-800">{r.sessionTitle}</div>
                <div className="mt-0.5 line-clamp-2 text-[11px] text-zinc-500" dangerouslySetInnerHTML={{ __html: r.snippet }} />
              </button>
            ))
          )}
        </div>
      </div>
    </div>
  );
};
