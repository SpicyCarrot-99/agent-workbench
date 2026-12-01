import { useEffect, useState } from 'react';
import type { CommandApproval } from '@workbench/shared';
import { useWorkbenchStore } from '../../stores/workbenchStore.js';
import { apiFetch } from '../../lib/api.js';

export function CommandApprovalDialog() {
  const { activeSessionId, activeTurn, runs } = useWorkbenchStore();
  const running = Boolean(activeTurn || runs.some((run) => run.sessionId === activeSessionId && run.status === 'running'));
  const [pending, setPending] = useState<{ sessionId: string; approval: CommandApproval } | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!activeSessionId || !running) return;
    const sessionId = activeSessionId;
    let active = true;
    async function refresh() {
      try {
        const { approvals } = await apiFetch<{ approvals: CommandApproval[] }>('/api/sessions/' + sessionId + '/approvals');
        if (active) setPending(approvals[0] ? { sessionId, approval: approvals[0] } : null);
      } catch { /* The next poll will retry. */ }
    }
    void refresh();
    const timer = setInterval(() => void refresh(), 800);
    return () => { active = false; clearInterval(timer); setPending(null); setError(''); };
  }, [activeSessionId, running]);

  if (!pending || pending.sessionId !== activeSessionId) return null;
  const { sessionId, approval } = pending;

  async function decide(decision: 'accept' | 'decline') {
    setBusy(true);
    setError('');
    try {
      await apiFetch('/api/sessions/' + sessionId + '/approvals/' + approval.id, {
        method: 'POST', body: JSON.stringify({ decision })
      });
      setPending(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-zinc-900/25 p-4">
      <section role="alertdialog" aria-modal="true" aria-labelledby="workbench-approval-title" className="w-full max-w-lg space-y-4 rounded-xl border border-zinc-200 bg-white p-5 shadow-lg">
        <h2 id="workbench-approval-title" className="text-lg font-semibold">命令需要审批</h2>
        <p className="break-all text-sm text-zinc-600">{approval.cwd}</p>
        {approval.reason && <p className="text-sm text-zinc-600">{approval.reason}</p>}
        <pre className="max-h-64 overflow-auto whitespace-pre-wrap break-all rounded-lg bg-zinc-50 p-3 text-xs">{approval.command}</pre>
        {error && <p role="alert" className="text-sm text-rose-700">{error}</p>}
        <div className="flex justify-end gap-2">
          <button autoFocus disabled={busy} onClick={() => void decide('decline')} className="rounded-lg border border-zinc-200 px-3 py-2 text-sm">拒绝</button>
          <button disabled={busy} onClick={() => void decide('accept')} className="rounded-xl bg-[#2563EB] px-3.5 py-2 text-sm font-medium text-white hover:bg-[#1D4ED8]">仅批准这一次</button>
        </div>
      </section>
    </div>
  );
}
