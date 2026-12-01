import { useState } from 'react';
import {
  Clock3,
  Folder,
  Globe2,
  Layers3,
  PanelLeft,
  PanelLeftClose,
  Plus,
  Search,
  Settings,
  Terminal,
  Trash2,
  Users
} from 'lucide-react';
import { apiFetch } from '../../lib/api.js';
import { useWorkbenchStore, type ActiveNav } from '../../stores/workbenchStore.js';

const navigation = [
  { id: 'chat', name: '工作台', icon: Layers3 },
  { id: 'projects', name: '项目', icon: Folder },
  { id: 'roles', name: '职位团队', icon: Users },
  { id: 'automations', name: '自动化', icon: Clock3 },
  { id: 'preview', name: '网页预览', icon: Globe2 }
] as const;

function pathBasename(p?: string) {
  if (!p) return '未绑定目录';
  const parts = p.replace(/[\\/]+$/, '').split(/[\\/]/);
  return parts[parts.length - 1] || p;
}

export function WorkbenchNavigation() {
  const {
    nav,
    setNav,
    sessions,
    activeSessionId,
    runningSessions,
    errorSessions,
    selectSession,
    createNewSession,
    setSearchOpen,
    taskDrawerOpen,
    setTaskDrawerOpen
  } = useWorkbenchStore();
  const [error, setError] = useState('');

  async function openSession(id: string) {
    try {
      await selectSession(id);
      setError('');
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }

  async function newSession() {
    try {
      await createNewSession();
      setError('');
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }

  async function remove(id: string) {
    try {
      await apiFetch('/api/sessions/' + id, { method: 'DELETE' });
      useWorkbenchStore.setState((state) => ({
        sessions: state.sessions.filter((session) => session.id !== id),
        activeSessionId: state.activeSessionId === id ? null : state.activeSessionId,
        activeSession: state.activeSessionId === id ? null : state.activeSession
      }));
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }

  function go(page: ActiveNav) {
    setNav(page);
  }

  return (
    <div className="relative z-20 flex h-full shrink-0">
      {/* Left Icon Rail */}
      <aside
        aria-label="主导航栏"
        className="flex w-[56px] shrink-0 flex-col items-center justify-between border-r border-[#E7E5E0] bg-[#F4F3EF] py-3"
      >
        <div className="flex flex-col items-center gap-2.5">
          <button
            onClick={() => go('chat')}
            title="Agent Workbench"
            aria-label="Agent Workbench 首页"
            className="grid h-9 w-9 place-items-center rounded-xl bg-[#1C1917] text-[#FCFBF9] shadow-2xs transition hover:bg-[#292524]"
          >
            <Terminal className="h-4 w-4" />
          </button>

          <button
            onClick={() => void newSession()}
            title="新建任务"
            aria-label="新建任务"
            className="grid h-9 w-9 place-items-center rounded-xl bg-[#2563EB] text-white shadow-xs transition hover:bg-[#1D4ED8]"
          >
            <Plus className="h-4 w-4" />
          </button>

          <div className="my-1 h-px w-6 bg-[#E7E5E0]" />

          <nav aria-label="主导航" className="flex flex-col items-center gap-1.5">
            {navigation.map(({ id, name, icon: Icon }) => {
              const active = nav === id;
              return (
                <button
                  key={id}
                  onClick={() => go(id)}
                  title={name}
                  aria-label={name}
                  aria-current={active ? 'page' : undefined}
                  className={`relative grid h-10 w-10 place-items-center rounded-xl transition ${
                    active
                      ? 'border border-[#E7E5E0] bg-white text-[#2563EB] shadow-2xs'
                      : 'text-[#57534E] hover:bg-[#EFECE6] hover:text-[#1C1917]'
                  }`}
                >
                  {active && (
                    <span className="absolute -left-[9px] h-5 w-[3px] rounded-r-full bg-[#2563EB]" />
                  )}
                  <Icon className="h-[18px] w-[18px]" />
                </button>
              );
            })}
          </nav>
        </div>

        <div className="flex flex-col items-center gap-1.5">
          {nav === 'chat' && (
            <button
              onClick={() => setTaskDrawerOpen(!taskDrawerOpen)}
              title={taskDrawerOpen ? '收起任务栏' : '展开任务栏'}
              aria-label={taskDrawerOpen ? '收起任务栏' : '展开任务栏'}
              aria-expanded={taskDrawerOpen}
              className={`grid h-9 w-9 place-items-center rounded-xl transition ${
                taskDrawerOpen
                  ? 'bg-[#EFECE6] text-[#1C1917]'
                  : 'text-[#57534E] hover:bg-[#EFECE6] hover:text-[#1C1917]'
              }`}
            >
              <PanelLeft className="h-4 w-4" />
            </button>
          )}
          <button
            onClick={() => setSearchOpen(true)}
            title="搜索 (Ctrl+K)"
            aria-label="搜索"
            className="grid h-9 w-9 place-items-center rounded-xl text-[#57534E] transition hover:bg-[#EFECE6] hover:text-[#1C1917]"
          >
            <Search className="h-4 w-4" />
          </button>
          <button
            onClick={() => go('settings')}
            title="设置"
            aria-label="设置"
            aria-current={nav === 'settings' ? 'page' : undefined}
            className={`relative grid h-9 w-9 place-items-center rounded-xl transition ${
              nav === 'settings'
                ? 'border border-[#E7E5E0] bg-white text-[#2563EB] shadow-2xs'
                : 'text-[#57534E] hover:bg-[#EFECE6] hover:text-[#1C1917]'
            }`}
          >
            <Settings className="h-4 w-4" />
          </button>
        </div>
      </aside>

      {/* Collapsible Task Drawer */}
      {nav === 'chat' && taskDrawerOpen && (
        <aside
          aria-label="任务列表"
          className="flex w-[260px] shrink-0 flex-col border-r border-[#E7E5E0] bg-[#F4F3EF]/70"
        >
          <div className="flex h-13 shrink-0 items-center justify-between border-b border-[#E7E5E0]/80 px-3.5">
            <div className="flex items-center gap-2">
              <span className="text-xs font-semibold tracking-wide text-[#1C1917]">任务</span>
              <span className="rounded-md bg-[#EFECE6] px-1.5 py-0.5 text-[10px] font-medium text-[#57534E]">
                {sessions.length}
              </span>
            </div>
            <div className="flex items-center gap-1">
              <button
                onClick={() => void newSession()}
                title="新建任务"
                aria-label="新建任务"
                className="rounded-lg p-1.5 text-[#57534E] hover:bg-[#EFECE6] hover:text-[#1C1917]"
              >
                <Plus className="h-3.5 w-3.5" />
              </button>
              <button
                onClick={() => setTaskDrawerOpen(false)}
                title="收起任务栏"
                aria-label="收起任务栏"
                className="rounded-lg p-1.5 text-[#57534E] hover:bg-[#EFECE6] hover:text-[#1C1917]"
              >
                <PanelLeftClose className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>

          <button
            onClick={() => setSearchOpen(true)}
            className="mx-3 mt-2.5 flex items-center justify-between rounded-xl border border-[#E7E5E0] bg-white/80 px-3 py-1.5 text-xs text-[#78716C] transition hover:border-[#D6D3CC] hover:text-[#1C1917]"
          >
            <span className="flex items-center gap-1.5">
              <Search className="h-3.5 w-3.5" />
              <span>搜索任务…</span>
            </span>
            <kbd className="rounded border border-[#E7E5E0] bg-[#FAF9F6] px-1.5 py-0.5 text-[10px] text-[#78716C]">
              Ctrl K
            </kbd>
          </button>

          <div className="flex-1 space-y-1 overflow-y-auto px-2.5 py-2.5">
            {sessions.length === 0 && (
              <p className="px-2 py-6 text-center text-xs text-[#78716C]">暂无任务，点击左上角 + 开始</p>
            )}
            {sessions.map((task) => {
              const isActive = task.id === activeSessionId;
              const isRunning = Boolean(runningSessions[task.id]);
              const isError = Boolean(errorSessions[task.id]) && !isRunning;
              return (
                <div
                  key={task.id}
                  className={`group flex items-center gap-1.5 rounded-xl border px-2.5 py-2 transition ${
                    isActive
                      ? 'border-[#E7E5E0] bg-white text-[#1C1917] shadow-[0_1px_2px_rgba(28,25,23,0.04)]'
                      : 'border-transparent text-[#57534E] hover:bg-[#EFECE6]/80 hover:text-[#1C1917]'
                  }`}
                >
                  <button
                    onClick={() => void openSession(task.id)}
                    title={task.title}
                    aria-current={isActive ? 'true' : undefined}
                    className="flex min-w-0 flex-1 items-start gap-2 text-left"
                  >
                    <span
                      className={`mt-1.5 h-2 w-2 shrink-0 rounded-full ${
                        isRunning
                          ? 'animate-pulse bg-[#2563EB]'
                          : isError
                          ? 'bg-[#BE123C]'
                          : isActive
                          ? 'bg-[#1C1917]'
                          : 'bg-[#D6D3CC]'
                      }`}
                    />
                    <span className="min-w-0 flex-1">
                      <span className={`block truncate text-xs ${isActive ? 'font-semibold text-[#1C1917]' : 'font-medium'}`}>
                        {task.title}
                      </span>
                      <span className="mt-0.5 block truncate text-[10.5px] text-[#78716C]">
                        {pathBasename(task.projectPath)}
                      </span>
                    </span>
                  </button>
                  <button
                    disabled={isRunning}
                    onClick={() => void remove(task.id)}
                    aria-label={'删除 ' + task.title}
                    className="shrink-0 rounded-lg p-1 text-[#A8A29E] opacity-0 transition hover:bg-[#FAF9F6] hover:text-[#BE123C] group-hover:opacity-100 disabled:pointer-events-none disabled:opacity-20"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              );
            })}
          </div>

          {error && (
            <div role="alert" className="mx-3 mb-3 rounded-xl border border-[#FECDD3] bg-[#FFF1F2] p-2.5 text-xs text-[#BE123C]">
              {error}
            </div>
          )}
        </aside>
      )}
    </div>
  );
}
