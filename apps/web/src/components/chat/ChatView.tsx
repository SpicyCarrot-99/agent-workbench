import React from 'react';
import { PanelRight, Sparkles } from 'lucide-react';
import { apiFetch } from '../../lib/api.js';
import { useWorkbenchStore } from '../../stores/workbenchStore.js';
import { AgentRunCard } from './AgentRunCard.js';
import { ChatComposer } from './ChatComposer.js';

export const ChatView: React.FC = () => {
  const { activeSession, messages, runs, roles, inspectorOpen, setInspectorOpen, createNewSession } = useWorkbenchStore();

  if (!activeSession) {
    return (
      <div className="flex flex-1 flex-col items-center justify-center bg-white text-center">
        <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-2xl bg-zinc-100 text-zinc-700">
          <Sparkles className="h-6 w-6" />
        </div>
        <h2 className="text-base font-semibold text-zinc-900">多 CLI Agent 统一调度工作台</h2>
        <p className="mt-1 text-xs text-zinc-400">通过工牌职位与 @ 调度，让 Claude Code、Codex、Antigravity 协同工作</p>
        <button
          onClick={() => void createNewSession()}
          className="mt-5 rounded-xl bg-zinc-900 px-4 py-2 text-xs font-medium text-white hover:bg-zinc-800"
        >
          + 新建任务
        </button>
      </div>
    );
  }

  const handlePrimaryRoleChange = async (roleId: string) => {
    const role = roles.find((r) => r.id === roleId);
    const res = await apiFetch(`/api/sessions/${activeSession.id}`, {
      method: 'PATCH',
      body: JSON.stringify({
        primaryRoleId: roleId || null,
        ...(role ? { primaryCliEngine: role.cliEngine, primaryModel: role.model } : {})
      })
    });
    useWorkbenchStore.setState({ activeSession: res.session });
  };

  return (
    <div className="flex h-full min-w-0 flex-1 flex-col bg-white">
      {/* Top Bar */}
      <header className="flex items-center justify-between border-b border-zinc-100 px-5 py-3">
        <div className="flex min-w-0 items-center gap-3">
          <h1 className="truncate text-sm font-medium text-zinc-900">{activeSession.title}</h1>
          <select
            value={activeSession.primaryRoleId || ''}
            onChange={(e) => void handlePrimaryRoleChange(e.target.value)}
            className="rounded-lg border border-zinc-200 bg-zinc-50 px-2 py-0.5 text-[11px] text-zinc-600 outline-none"
            title="指定本会话主控工牌（连续深聊无需句句 @）"
          >
            <option value="">通用主控</option>
            {roles.map((r) => (
              <option key={r.id} value={r.id}>主控: {r.name}</option>
            ))}
          </select>
        </div>

        <button
          onClick={() => setInspectorOpen(!inspectorOpen)}
          className="rounded-lg p-1.5 text-zinc-400 hover:bg-zinc-100 hover:text-zinc-700"
          title="折叠/展开环境栏"
        >
          <PanelRight className="h-4 w-4" />
        </button>
      </header>

      {/* Timeline */}
      <div className="flex-1 overflow-y-auto px-4 py-6">
        <div className="mx-auto max-w-3xl space-y-5">
          {messages.map((m) => {
            if (m.role === 'system_divider') {
              return (
                <div key={m.id} className="flex items-center gap-3 py-2 text-[11px] text-zinc-400">
                  <div className="h-px flex-1 bg-zinc-200" />
                  <span>{m.content}</span>
                  <div className="h-px flex-1 bg-zinc-200" />
                </div>
              );
            }

            if (m.role === 'user') {
              return (
                <div key={m.id} className="flex justify-end">
                  <div className="max-w-[80%] rounded-2xl bg-zinc-100 px-4 py-2.5 text-sm leading-relaxed whitespace-pre-wrap text-zinc-800">
                    {m.content}
                  </div>
                </div>
              );
            }

            const linkedRuns = m.linkedRunIds
              .map((rid) => runs.find((r) => r.id === rid))
              .filter((r): r is NonNullable<typeof r> => Boolean(r));

            return (
              <div key={m.id} className="space-y-2">
                {m.content && (
                  <div className="text-sm leading-relaxed whitespace-pre-wrap text-zinc-800">
                    {m.content}
                  </div>
                )}
                {linkedRuns.map((run) => (
                  <AgentRunCard key={run.id} run={run} />
                ))}
              </div>
            );
          })}
        </div>
      </div>

      <ChatComposer />
    </div>
  );
};
