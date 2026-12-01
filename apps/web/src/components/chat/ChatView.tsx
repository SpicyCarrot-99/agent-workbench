import React from 'react';
import { Download, PanelLeftOpen, PanelRight, Plus, Terminal } from 'lucide-react';
import { apiFetch } from '../../lib/api.js';
import { downloadSessionMarkdown } from '../../lib/exportSession.js';
import { useWorkbenchStore } from '../../stores/workbenchStore.js';
import { AgentRunCard } from './AgentRunCard.js';
import { ChatComposer } from './ChatComposer.js';
import { MarkdownContent } from './MarkdownContent.js';
import { Inspector } from '../inspector/Inspector.js';

function pathBasename(p?: string) {
  if (!p) return '';
  const parts = p.replace(/[\\/]+$/, '').split(/[\\/]/);
  return parts[parts.length - 1] || p;
}

export const ChatView: React.FC = () => {
  const {
    activeSession,
    messages,
    runs,
    handoffs,
    roles,
    inspectorOpen,
    setInspectorOpen,
    taskDrawerOpen,
    setTaskDrawerOpen,
    createNewSession
  } = useWorkbenchStore();

  if (!activeSession) {
    return (
      <div className="flex flex-1 items-start justify-center bg-[#FCFBF9] px-5 pt-[14vh] md:px-10">
        <section className="w-full max-w-xl rounded-2xl border border-[#E7E5E0] bg-white p-8 shadow-[0_2px_12px_rgba(28,25,23,0.04)] sm:p-10">
          <div className="mb-5 grid h-11 w-11 place-items-center rounded-xl border border-[#DBEAFE] bg-[#EFF6FF] text-[#2563EB]">
            <Terminal className="h-5 w-5" />
          </div>
          <h1 className="text-2xl font-semibold tracking-tight text-[#1C1917]">从一个任务开始</h1>
          <p className="mt-2 text-sm leading-relaxed text-[#57534E]">
            选择项目目录与 CLI 引擎，在指令中用 <code className="rounded bg-[#EFECE6] px-1.5 py-0.5 text-xs text-[#1C1917]">@</code> 调度团队成员协同完成任务。
          </p>
          <button
            onClick={() => void createNewSession()}
            className="mt-6 inline-flex items-center gap-2 rounded-xl bg-[#2563EB] px-4 py-2.5 text-sm font-medium text-white shadow-xs transition hover:bg-[#1D4ED8]"
          >
            <Plus className="h-4 w-4" />
            新建任务
          </button>
        </section>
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

  const activePrimaryRole = roles.find((r) => r.id === activeSession.primaryRoleId);
  const folderName = pathBasename(activeSession.projectPath);

  return (
    <div className="flex h-full min-w-0 flex-1 bg-[#FCFBF9]">
      {/* Center Chat Column */}
      <div className="flex min-w-0 flex-1 flex-col">
        {/* Minimal Top Header */}
        <header className="flex h-13 shrink-0 items-center justify-between gap-3 border-b border-[#E7E5E0] bg-[#FCFBF9]/95 px-4 sm:px-6">
          <div className="flex min-w-0 items-center gap-2.5">
            {!taskDrawerOpen && (
              <button
                onClick={() => setTaskDrawerOpen(true)}
                title="展开任务栏"
                aria-label="展开任务栏"
                className="rounded-lg p-1.5 text-[#57534E] hover:bg-[#EFECE6] hover:text-[#1C1917]"
              >
                <PanelLeftOpen className="h-4 w-4" />
              </button>
            )}
            <h1 className="min-w-0 truncate text-[15px] font-semibold tracking-tight text-[#1C1917]">
              {activeSession.title}
            </h1>
            {folderName && (
              <span className="hidden rounded-md border border-[#E7E5E0] bg-[#F4F3EF] px-2 py-0.5 text-[11px] text-[#57534E] md:inline-flex">
                {folderName}
              </span>
            )}
          </div>

          <div className="flex shrink-0 items-center gap-2">
            <select
              value={activeSession.primaryRoleId || ''}
              onChange={(e) => void handlePrimaryRoleChange(e.target.value)}
              className="max-w-40 rounded-lg border border-[#E7E5E0] bg-white px-2.5 py-1.5 text-xs text-[#1C1917] outline-none transition focus:border-[#2563EB]"
              aria-label="选择主控职位"
            >
              <option value="">通用主控</option>
              {roles.map((r) => (
                <option key={r.id} value={r.id}>主控: {r.name}</option>
              ))}
            </select>
            <button
              onClick={() => downloadSessionMarkdown(activeSession, messages, runs, handoffs)}
              title="导出为 Markdown"
              aria-label="导出为 Markdown"
              className="rounded-lg p-1.5 text-[#57534E] transition hover:bg-[#EFECE6] hover:text-[#1C1917]"
            >
              <Download className="h-4 w-4" />
            </button>
            <button
              onClick={() => setInspectorOpen(!inspectorOpen)}
              title={inspectorOpen ? '收起右侧检查器' : '展开右侧检查器'}
              aria-label="任务环境"
              aria-expanded={inspectorOpen}
              className={`rounded-lg p-1.5 transition ${
                inspectorOpen
                  ? 'bg-[#EFECE6] text-[#1C1917]'
                  : 'text-[#57534E] hover:bg-[#EFECE6] hover:text-[#1C1917]'
              }`}
            >
              <PanelRight className="h-4 w-4" />
            </button>
          </div>
        </header>

        {/* Timeline */}
        <main className="min-h-0 flex-1 overflow-y-auto px-4 py-6 sm:px-6">
          <div className="mx-auto max-w-[780px] space-y-6">
            {messages.map((m) => {
              if (m.role === 'system_divider') {
                return (
                  <div key={m.id} className="flex items-center gap-3 py-1 text-[11px] text-[#78716C]">
                    <div className="h-px flex-1 bg-[#E7E5E0]" />
                    <span className="rounded-full border border-[#E7E5E0] bg-[#F4F3EF] px-2.5 py-0.5">
                      {m.content}
                    </span>
                    <div className="h-px flex-1 bg-[#E7E5E0]" />
                  </div>
                );
              }

              if (m.role === 'user') {
                return (
                  <div key={m.id} className="flex justify-end">
                    <article className="max-w-[82%] rounded-2xl rounded-br-md bg-[#EFECE6] px-4 py-2.5 text-sm leading-relaxed text-[#1C1917]">
                      <div className="whitespace-pre-wrap break-words">{m.content}</div>
                    </article>
                  </div>
                );
              }

              const linkedRuns = m.linkedRunIds
                .map((rid) => runs.find((r) => r.id === rid))
                .filter((r): r is NonNullable<typeof r> => Boolean(r));
              const turnHandoffs = handoffs.filter((h) => h.turnId === m.turnId);

              return (
                <article key={m.id} className="space-y-3">
                  <div className="flex items-center gap-2 text-[11px] font-medium text-[#78716C]">
                    <span className="h-1.5 w-1.5 rounded-full bg-[#2563EB]" />
                    <span>{activePrimaryRole ? `主控 · ${activePrimaryRole.name}` : '主控'}</span>
                  </div>

                  {m.content && (
                    <MarkdownContent content={m.content} className="text-[14.5px]" />
                  )}

                  {turnHandoffs.length > 0 && (
                    <div className="ml-1.5 space-y-2 border-l-[1.5px] border-[#D6D3CC] pl-3.5">
                      {turnHandoffs.map((h) => (
                        <details
                          key={h.id}
                          className="group rounded-xl border border-[#E7E5E0] bg-white px-3 py-2 text-xs shadow-[0_1px_2px_rgba(28,25,23,0.02)]"
                        >
                          <summary className="flex cursor-pointer list-none items-center justify-between gap-2">
                            <span className="flex flex-wrap items-center gap-1.5">
                              <span className="rounded-md bg-[#EFF6FF] px-1.5 py-0.5 text-[10px] font-medium text-[#1D4ED8]">
                                #{h.round}
                              </span>
                              <span className="font-medium text-[#1C1917]">
                                {h.fromRole} → {h.toRole}
                              </span>
                              {h.sourceRunId && (
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.preventDefault();
                                    const el = document.getElementById(`run-card-${h.sourceRunId}`);
                                    if (el) {
                                      el.scrollIntoView({ behavior: 'smooth', block: 'center' });
                                      el.classList.add('ring-2', 'ring-[#2563EB]');
                                      setTimeout(() => el.classList.remove('ring-2', 'ring-[#2563EB]'), 1600);
                                    }
                                  }}
                                  className="font-mono text-[10px] text-[#2563EB] underline decoration-[#BFDBFE] underline-offset-2 hover:text-[#1D4ED8]"
                                >
                                  来源 {h.sourceRunId}
                                </button>
                              )}
                            </span>
                            <span
                              className={`rounded-md px-1.5 py-0.5 text-[10px] font-medium ${
                                h.status === 'consumed'
                                  ? 'bg-[#F0FDF4] text-[#15803D]'
                                  : h.status === 'failed'
                                  ? 'bg-[#FFF1F2] text-[#BE123C]'
                                  : h.status === 'cancelled'
                                  ? 'bg-[#F4F3EF] text-[#78716C]'
                                  : 'bg-[#EFF6FF] text-[#1D4ED8]'
                              }`}
                            >
                              {h.status === 'consumed'
                                ? '已消费'
                                : h.status === 'cancelled'
                                ? '已取消'
                                : h.status === 'failed'
                                ? '失败'
                                : '已传递'}
                            </span>
                          </summary>
                          {h.summary && (
                            <div className="mt-2 whitespace-pre-wrap rounded-lg border border-[#EFECE6] bg-[#FAF9F6] p-2.5 text-[11px] leading-relaxed text-[#57534E]">
                              {h.summary}
                            </div>
                          )}
                        </details>
                      ))}
                    </div>
                  )}

                  {linkedRuns.length > 0 && (
                    <div className="space-y-2.5">
                      {linkedRuns.map((run) => (
                        <AgentRunCard key={run.id} run={run} />
                      ))}
                    </div>
                  )}
                </article>
              );
            })}
          </div>
        </main>

        <ChatComposer />
      </div>

      {/* Right Collapsible Inspector */}
      <Inspector />
    </div>
  );
};
