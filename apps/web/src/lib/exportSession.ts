import type { AgentRun, Message, Session, TeamHandoff } from '@workbench/shared';

export function buildSessionMarkdown(
  session: Session,
  messages: Message[],
  runs: AgentRun[],
  handoffs: TeamHandoff[]
): string {
  const lines: string[] = [
    `# ${session.title}`,
    '',
    `- **项目目录**: \`${session.projectPath || '未绑定'}\``,
    `- **主控引擎 / 模型**: \`${session.primaryCliEngine}\` / \`${session.primaryModel}\``,
    `- **导出时间**: ${new Date().toISOString()}`,
    ''
  ];

  for (const m of messages) {
    if (m.role === 'system_divider') {
      lines.push('---', `_${m.content}_`, '');
      continue;
    }
    if (m.role === 'user') {
      lines.push('## 用户', '', m.content, '');
      continue;
    }

    lines.push('## 主控', '');
    if (m.content) {
      lines.push(m.content, '');
    }

    const turnHandoffs = handoffs.filter((h) => h.turnId === m.turnId);
    if (turnHandoffs.length > 0) {
      lines.push('### 团队交接链', '');
      for (const h of turnHandoffs) {
        lines.push(`- **#${h.round} ${h.fromRole} → ${h.toRole}** (${h.status})${h.sourceRunId ? ` \`${h.sourceRunId}\`` : ''}`);
        if (h.summary) {
          lines.push(`  > ${h.summary.replace(/\r?\n/g, '\n  > ')}`);
        }
      }
      lines.push('');
    }

    const linkedRuns = m.linkedRunIds
      .map((rid) => runs.find((r) => r.id === rid))
      .filter((r): r is AgentRun => Boolean(r));
    for (const run of linkedRuns) {
      lines.push(`### 子任务 · ${run.roleNameSnapshot} (\`${run.cliEngine}/${run.model}\` · ${run.status})`, '');
      if (run.finalSummary) lines.push(run.finalSummary, '');
      if (run.errorMessage) lines.push(`> 错误: ${run.errorMessage}`, '');
    }
  }

  return lines.join('\n');
}

export function downloadSessionMarkdown(
  session: Session,
  messages: Message[],
  runs: AgentRun[],
  handoffs: TeamHandoff[]
): void {
  const md = buildSessionMarkdown(session, messages, runs, handoffs);
  const safeTitle = (session.title || '').replace(/[\\/:*?"<>|]/g, '_').trim().replace(/\.+$/, '').slice(0, 60) || 'session';
  const blob = new Blob([md], { type: 'text/markdown;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${safeTitle}.md`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}
