import { useEffect, useState } from 'react';
import { Folder, FolderOpen } from 'lucide-react';
import type { RecentProject, Session } from '@workbench/shared';
import { apiFetch } from '../../lib/api.js';
import { useWorkbenchStore } from '../../stores/workbenchStore.js';

interface DirectoryListing {
  current: string;
  parent: string | null;
  directories: { name: string; path: string }[];
  roots: string[];
}

export function ProjectsView() {
  const { activeSession, recentProjects, createNewSession, setNav } = useWorkbenchStore();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [listing, setListing] = useState<DirectoryListing | null>(null);

  useEffect(() => {
    let active = true;
    void apiFetch<{ projects: RecentProject[] }>('/api/fs/recent').then(({ projects }) => {
      if (active) useWorkbenchStore.setState({ recentProjects: projects });
    }).catch((err: Error) => { if (active) setError(err.message); });
    return () => { active = false; };
  }, []);

  async function browse(target?: string) {
    setBusy(true);
    setError('');
    try {
      const query = target ? '?path=' + encodeURIComponent(target) : '';
      setListing(await apiFetch<DirectoryListing>('/api/fs/directories' + query));
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  async function choose(selected: string) {
    setBusy(true);
    setError('');
    try {
      if (!activeSession) {
        await createNewSession(selected);
        return;
      }
      const { session } = await apiFetch<{ session: Session }>('/api/sessions/' + activeSession.id, {
        method: 'PATCH', body: JSON.stringify({ projectPath: selected })
      });
      useWorkbenchStore.setState((state) => ({
        activeSession: state.activeSessionId === session.id ? session : state.activeSession,
        sessions: state.sessions.map((item) => item.id === session.id ? session : item)
      }));
      setNav('chat');
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="min-w-0 flex-1 overflow-auto px-4 py-8 sm:px-8">
      <div className="mx-auto max-w-3xl space-y-8">
        <header className="flex flex-wrap items-center justify-between gap-4">
          <div className="min-w-0">
            <h1 className="text-2xl font-semibold text-zinc-900">项目</h1>
            <p className="mt-2 truncate text-sm text-zinc-600" title={activeSession?.projectPath}>
              {activeSession ? activeSession.projectPath : '选择项目后创建新任务'}
            </p>
          </div>
          <button onClick={() => void browse(activeSession?.projectPath || recentProjects[0]?.path)} disabled={busy} className="flex items-center gap-2 rounded-xl bg-[#2563EB] px-4 py-2 text-sm font-medium text-white shadow-xs hover:bg-[#1D4ED8] disabled:opacity-50">
            <FolderOpen className="h-4 w-4" />选择本机文件夹
          </button>
        </header>
        {error && <p role="alert" className="text-sm text-rose-700">{error}</p>}
        {listing && (
          <section aria-label="本机文件夹" className="space-y-3 rounded-xl border border-zinc-200 p-4">
            <div className="flex flex-wrap items-center gap-2 text-sm">
              <span className="min-w-0 flex-1 break-all">{listing.current}</span>
              <button onClick={() => void choose(listing.current)} disabled={busy} className="rounded-lg bg-zinc-900 px-3 py-2 text-white">使用此目录</button>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {listing.parent && <button disabled={busy} onClick={() => void browse(listing.parent!)} className="rounded border border-zinc-200 px-2 py-1 text-xs">上一级</button>}
              {listing.roots.map((root) => <button key={root} disabled={busy} onClick={() => void browse(root)} className="rounded border border-zinc-200 px-2 py-1 text-xs">{root}</button>)}
            </div>
            <div className="max-h-72 divide-y divide-zinc-100 overflow-auto">
              {listing.directories.map((directory) => (
                <div key={directory.path} className="flex items-center gap-2 py-1 text-sm">
                  <button disabled={busy} onClick={() => void browse(directory.path)} className="flex min-w-0 flex-1 items-center gap-2 rounded px-2 py-2 text-left hover:bg-zinc-50">
                    <Folder className="h-4 w-4 shrink-0 text-zinc-500" /><span className="truncate">{directory.name}</span>
                  </button>
                  <button disabled={busy} onClick={() => void choose(directory.path)} aria-label={'使用 ' + directory.name} className="rounded border border-zinc-200 px-2 py-1 text-xs">使用</button>
                </div>
              ))}
            </div>
          </section>
        )}
        <section aria-label="最近使用">
          <h2 className="mb-3 text-sm font-medium text-zinc-700">最近使用</h2>
          {recentProjects.length === 0 ? <p className="text-sm text-zinc-500">选择后的项目会显示在这里。</p> :
            <div className="divide-y divide-zinc-100 rounded-xl border border-zinc-200">
              {recentProjects.map((project) => (
                <button key={project.path} onClick={() => void choose(project.path)} disabled={busy}
                  className="flex w-full items-center gap-3 px-4 py-3 text-left hover:bg-zinc-50 disabled:opacity-50">
                  <Folder className="h-4 w-4 shrink-0 text-zinc-500" />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-medium">{project.name}</span>
                    <span className="block truncate text-xs text-zinc-600">{project.path}</span>
                  </span>
                  <span className="text-xs text-zinc-500">{project.path === activeSession?.projectPath ? '当前项目' : '使用'}</span>
                </button>
              ))}
            </div>}
        </section>
      </div>
    </main>
  );
}
