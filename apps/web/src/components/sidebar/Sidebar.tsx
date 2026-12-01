import React, { useState } from 'react';
import { Clock, FolderPlus, Plus, Puzzle, Search, Settings, Trash2, Users } from 'lucide-react';
import { apiFetch } from '../../lib/api.js';
import { useWorkbenchStore } from '../../stores/workbenchStore.js';
import { RoleAvatarSvg } from '../RoleAvatarSvg.js';

export const Sidebar: React.FC = () => {
  const {
    nav, setNav, sessions, roles, activeSessionId,
    runningSessions, errorSessions,
    selectSession, createNewSession, setSearchOpen, setEditingRoleId
  } = useWorkbenchStore();
  const [toast, setToast] = useState<string | null>(null);

  const showPlaceholder = (label: string) => {
    setToast(`${label}将在 P1/P2 阶段开放`);
    setTimeout(() => setToast(null), 2200);
  };

  const handleDeleteSession = async (e: React.MouseEvent, id: string) => {
    e.stopPropagation();
    await apiFetch(`/api/sessions/${id}`, { method: 'DELETE' });
    useWorkbenchStore.setState((s) => ({
      sessions: s.sessions.filter((x) => x.id !== id),
      activeSessionId: s.activeSessionId === id ? null : s.activeSessionId,
      activeSession: s.activeSessionId === id ? null : s.activeSession
    }));
  };

  const activeList = sessions.filter((s) => s.status === 'active' || runningSessions[s.id]);
  const endedList = sessions.filter((s) => s.status !== 'active' && !runningSessions[s.id]);

  return (
    <aside className="flex h-full w-[260px] shrink-0 flex-col border-r border-zinc-200/80 bg-[#F7F7F8] select-none">
      {/* Top Navigation */}
      <div className="space-y-0.5 px-2.5 pt-3 pb-2">
        <button
          onClick={() => void createNewSession()}
          className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-sm font-medium text-zinc-700 hover:bg-zinc-200/60"
        >
          <Plus className="h-4 w-4 text-zinc-500" />
          <span>新任务</span>
        </button>
        <button
          onClick={() => setSearchOpen(true)}
          className="flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-sm text-zinc-700 hover:bg-zinc-200/60"
        >
          <span className="flex items-center gap-2.5">
            <Search className="h-4 w-4 text-zinc-500" />
            <span>搜索</span>
          </span>
          <kbd className="rounded border border-zinc-200 bg-white px-1.5 py-0.5 text-[10px] text-zinc-400">Ctrl K</kbd>
        </button>
        <button
          onClick={() => setNav(nav === 'roles' ? 'chat' : 'roles')}
          className={`flex w-full items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-sm ${
            nav === 'roles' ? 'bg-white font-medium text-zinc-900 shadow-xs' : 'text-zinc-700 hover:bg-zinc-200/60'
          }`}
        >
          <Users className="h-4 w-4 text-zinc-500" />
          <span>职位</span>
        </button>
        <button
          onClick={() => showPlaceholder('自动化')}
          className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-sm text-zinc-500 hover:bg-zinc-200/60"
        >
          <Clock className="h-4 w-4 text-zinc-400" />
          <span>自动化</span>
        </button>
        <button
          onClick={() => showPlaceholder('插件')}
          className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-sm text-zinc-500 hover:bg-zinc-200/60"
        >
          <Puzzle className="h-4 w-4 text-zinc-400" />
          <span>插件</span>
        </button>
      </div>

      {toast && (
        <div className="mx-3 mb-2 rounded-md bg-zinc-800 px-2.5 py-1.5 text-xs text-white shadow-sm">
          {toast}
        </div>
      )}

      {/* Middle Scroll Area */}
      <div className="flex-1 overflow-y-auto px-2.5 py-2">
        {nav === 'roles' ? (
          <div>
            <div className="mb-2 flex items-center justify-between px-2 text-xs font-medium text-zinc-400">
              <span>职位</span>
              <button onClick={() => setEditingRoleId('__new__')} className="hover:text-zinc-700">
                <FolderPlus className="h-3.5 w-3.5" />
              </button>
            </div>
            <div className="space-y-1">
              {roles.map((r) => (
                <button
                  key={r.id}
                  onClick={() => setEditingRoleId(r.id)}
                  className="flex w-full items-center gap-2.5 rounded-lg px-2 py-1.5 text-left hover:bg-zinc-200/60"
                >
                  <RoleAvatarSvg avatar={r.avatar} size={28} />
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-xs font-medium text-zinc-800">{r.name}</div>
                    <div className="truncate text-[11px] text-zinc-400">{r.summary}</div>
                  </div>
                </button>
              ))}
            </div>
          </div>
        ) : (
          <div className="space-y-4">
            {activeList.length > 0 && (
              <div>
                <div className="mb-1 px-2 text-[11px] font-medium text-zinc-400">进行中</div>
                <div className="space-y-0.5">
                  {activeList.map((s) => (
                    <div
                      key={s.id}
                      onClick={() => void selectSession(s.id)}
                      className={`group flex cursor-pointer items-center justify-between rounded-lg px-2.5 py-1.5 text-xs ${
                        activeSessionId === s.id
                          ? 'bg-white font-medium text-zinc-900 shadow-xs'
                          : 'text-zinc-600 hover:bg-zinc-200/60'
                      }`}
                    >
                      <span className="flex min-w-0 items-center gap-1.5">
                        {runningSessions[s.id] && <span className="h-1.5 w-1.5 shrink-0 animate-pulse rounded-full bg-emerald-500" />}
                        {errorSessions[s.id] && !runningSessions[s.id] && <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-rose-500" />}
                        <span className="truncate">{s.title}</span>
                      </span>
                      <button
                        onClick={(e) => void handleDeleteSession(e, s.id)}
                        className="hidden shrink-0 text-zinc-400 hover:text-rose-500 group-hover:block"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {endedList.length > 0 && (
              <div>
                <div className="mb-1 px-2 text-[11px] font-medium text-zinc-400">已结束</div>
                <div className="space-y-0.5">
                  {endedList.map((s) => (
                    <div
                      key={s.id}
                      onClick={() => void selectSession(s.id)}
                      className={`group flex cursor-pointer items-center justify-between rounded-lg px-2.5 py-1.5 text-xs ${
                        activeSessionId === s.id
                          ? 'bg-white font-medium text-zinc-900 shadow-xs'
                          : 'text-zinc-600 hover:bg-zinc-200/60'
                      }`}
                    >
                      <span className="truncate">{s.title}</span>
                      <button
                        onClick={(e) => void handleDeleteSession(e, s.id)}
                        className="hidden shrink-0 text-zinc-400 hover:text-rose-500 group-hover:block"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Bottom Settings */}
      <div className="border-t border-zinc-200/70 p-2.5">
        <button
          onClick={() => setNav(nav === 'settings' ? 'chat' : 'settings')}
          className={`flex w-full items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-sm ${
            nav === 'settings' ? 'bg-white font-medium text-zinc-900 shadow-xs' : 'text-zinc-600 hover:bg-zinc-200/60'
          }`}
        >
          <Settings className="h-4 w-4 text-zinc-500" />
          <span>设置</span>
        </button>
      </div>
    </aside>
  );
};
