import { useEffect, useState, type FormEvent } from 'react';
import { apiFetch } from '../../lib/api.js';
import { useWorkbenchStore } from '../../stores/workbenchStore.js';

interface Automation {
  id: string;
  name: string;
  sessionId: string;
  steps: string[];
  minutes: number | null;
  nextAt: number | null;
  status: string;
}

const statusLabels: Record<string, string> = {
  idle: '待运行', running: '运行中', completed: '已完成', failed: '失败', interrupted: '已中断'
};
const button = 'rounded-lg border border-zinc-200 px-3 py-2 text-sm hover:bg-zinc-50 disabled:opacity-50';
const field = 'w-full rounded-lg border border-zinc-200 px-3 py-2 text-sm';

export function AutomationsView() {
  const { activeSessionId, sessions, selectSession } = useWorkbenchStore();
  const [items, setItems] = useState<Automation[]>([]);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let active = true;
    async function refresh() {
      try {
        const { automations } = await apiFetch<{ automations: Automation[] }>('/api/automations');
        if (active) setItems(automations);
      } catch (err) {
        if (active) setError(err instanceof Error ? err.message : String(err));
      }
    }
    void refresh();
    const timer = setInterval(() => void refresh(), 2500);
    return () => { active = false; clearInterval(timer); };
  }, []);

  async function request(url: string, init: RequestInit) {
    setBusy(true);
    setError('');
    try {
      const { automations } = await apiFetch<{ automations: Automation[] }>(url, init);
      setItems(automations);
      return true;
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function create(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    const saved = await request('/api/automations', { method: 'POST', body: JSON.stringify({
      name: data.get('name'), sessionId: data.get('sessionId'),
      steps: String(data.get('steps')).split(/\r?\n/).map((step) => step.trim()).filter(Boolean),
      minutes: data.get('minutes') ? Number(data.get('minutes')) : null
    }) });
    if (saved) form.reset();
  }

  return (
    <main className="min-w-0 flex-1 overflow-auto px-4 py-8 sm:px-8">
      <div className="mx-auto max-w-3xl space-y-6">
        <h1 className="text-2xl font-semibold">自动化</h1>
        {sessions.length > 0 ? (
          <form onSubmit={(event) => void create(event)} className="space-y-3 rounded-xl border border-zinc-200 p-4">
            <div className="grid gap-3 sm:grid-cols-2">
              <input name="name" aria-label="流水线名称" placeholder="流水线名称" required maxLength={100} className={field} />
              <select name="sessionId" aria-label="执行任务" defaultValue={activeSessionId || sessions[0]?.id} className={field}>
                {sessions.map((session) => <option value={session.id} key={session.id}>{session.title} · {session.projectPath}</option>)}
              </select>
            </div>
            <textarea name="steps" aria-label="流水线步骤" placeholder="每行一个步骤，按顺序执行" required rows={3} className={field} />
            <div className="flex flex-wrap items-center gap-2">
              <input name="minutes" aria-label="运行间隔（分钟）" placeholder="间隔分钟数，留空为手动" type="number" min={1} max={525600} className={field + ' max-w-64'} />
              <button type="submit" disabled={busy} className="rounded-xl bg-[#2563EB] px-3.5 py-2 text-sm font-medium text-white shadow-xs hover:bg-[#1D4ED8] disabled:opacity-50">保存流水线</button>
            </div>
          </form>
        ) : <p className="text-sm text-zinc-600">创建任务后即可配置流水线。</p>}
        {error && <p role="alert" className="text-sm text-rose-700">{error}</p>}
        {items.map((item) => (
          <article key={item.id} className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-zinc-200 p-4">
            <div>
              <h2 className="font-medium">{item.name}</h2>
              <p className="text-sm text-zinc-600">{item.steps.length} 步 · {item.minutes ? '每 ' + item.minutes + ' 分钟' : '手动'} · {statusLabels[item.status]}</p>
            </div>
            <div className="flex flex-wrap gap-2">
              <button className={button} disabled={busy || item.status === 'running'} onClick={() => void request('/api/automations/' + item.id + '/run', { method: 'POST', body: '{}' })}>立即运行</button>
              <button className={button} onClick={() => void selectSession(item.sessionId)}>查看任务</button>
              <button className={button} disabled={busy || item.status === 'running'} onClick={() => void request('/api/automations/' + item.id, { method: 'DELETE' })}>删除</button>
            </div>
          </article>
        ))}
      </div>
    </main>
  );
}
