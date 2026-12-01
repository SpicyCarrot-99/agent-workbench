import { createInterface } from 'node:readline';

const apiUrl = process.env.WORKBENCH_API_URL || 'http://127.0.0.1:4311';
const internalToken = process.env.WORKBENCH_INTERNAL_TOKEN || '';
const sessionId = process.env.WORKBENCH_SESSION_ID || '';
const turnId = process.env.WORKBENCH_TURN_ID || '';
const parentRunId = process.env.WORKBENCH_PARENT_RUN_ID || '';

const rl = createInterface({ input: process.stdin, crlfDelay: Infinity });

function send(msg) {
  process.stdout.write(JSON.stringify(msg) + '\n');
}

const roleSchema = {
  type: 'object',
  properties: {
    role: { type: 'string', description: 'Exact Workbench role name' },
    instruction: { type: 'string', description: 'Clear, self-contained task instruction' },
    from_role: { type: 'string', description: 'Optional sender role name when forwarding prior output' },
    source_run_id: { type: 'string', description: 'Optional runId of the prior role whose output is being forwarded' },
    handoff_summary: { type: 'string', description: 'Optional concise handoff summary from source role' }
  },
  required: ['role', 'instruction']
};
const maxBatchSize = 12;

async function delegate(args) {
  if (typeof args?.role !== 'string' || typeof args?.instruction !== 'string' || !args.role.trim() || !args.instruction.trim()) {
    return { error: true, text: 'Each task requires a role and an instruction.' };
  }
  try {
    const res = await fetch(`${apiUrl}/api/internal/delegate`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Workbench-Token': internalToken
      },
      body: JSON.stringify({
        sessionId,
        turnId,
        parentRunId,
        role: args.role,
        instruction: args.instruction,
        fromRole: typeof args.from_role === 'string' ? args.from_role : undefined,
        sourceRunId: typeof args.source_run_id === 'string' ? args.source_run_id : undefined,
        handoffSummary: typeof args.handoff_summary === 'string' ? args.handoff_summary : undefined
      })
    });
    const data = await res.json();
    if (!res.ok) return { error: true, text: args.role + '：' + (data.error || res.statusText) };

    if (data.limitReached) {
      return { text: data.summary || '已达到本轮团队协作上限，请基于已有结果直接汇总答复。' };
    }

    const text = [
      `[${data.role}] runId: ${data.runId} | 状态: ${data.status}`,
      data.changedFiles?.length ? `改动文件: ${data.changedFiles.map((f) => f.path).join(', ')}` : '',
      data.pendingWorktree ? '改动位于独立 worktree，等待用户在卡片上应用。' : '',
      data.errorMessage ? `执行错误: ${data.errorMessage}` : '',
      `结论:\n${data.summary || '(无输出)'}`
    ].filter(Boolean).join('\n\n');
    return { text };
  } catch (err) {
    return { error: true, text: args.role + '：' + (err instanceof Error ? err.message : String(err)) };
  }
}

rl.on('line', async (line) => {
  const trimmed = line.trim();
  if (!trimmed) return;
  let req;
  try {
    req = JSON.parse(trimmed);
  } catch {
    return;
  }

  const { id, method, params } = req;

  if (method === 'initialize') {
    send({
      jsonrpc: '2.0',
      id,
      result: {
        protocolVersion: '2024-11-05',
        capabilities: { tools: {} },
        serverInfo: { name: 'workbench-mcp-bridge', version: '0.1.0' }
      }
    });
    return;
  }

  if (method === 'notifications/initialized') {
    return;
  }

  if (method === 'ping') {
    send({ jsonrpc: '2.0', id, result: {} });
    return;
  }

  if (method === 'tools/list') {
    send({
      jsonrpc: '2.0',
      id,
      result: {
        tools: [
          {
            name: 'call_role',
            description: 'Delegate one task to a Workbench role and await its summary. Use call_roles for multiple independent tasks.',
            inputSchema: roleSchema
          },
          {
            name: 'call_roles',
            description: 'Run independent Workbench roles concurrently in one batch and await their summaries.',
            inputSchema: {
              type: 'object',
              properties: {
                tasks: { type: 'array', minItems: 2, maxItems: maxBatchSize, items: roleSchema }
              },
              required: ['tasks']
            }
          }
        ]
      }
    });
    return;
  }

  if (method === 'tools/call') {
    const toolName = params?.name;
    const args = params?.arguments;
    if (toolName !== 'call_role' && toolName !== 'call_roles') {
      send({ jsonrpc: '2.0', id, error: { code: -32601, message: `Unknown tool: ${toolName}` } });
      return;
    }

    const tasks = toolName === 'call_roles' ? args?.tasks : [args];
    const results = !Array.isArray(tasks) || tasks.length === 0 || tasks.length > maxBatchSize || (toolName === 'call_roles' && tasks.length < 2)
      ? [{ error: true, text: 'Provide 2 to ' + maxBatchSize + ' independent tasks.' }]
      : await Promise.all(tasks.map(delegate));
    send({
      jsonrpc: '2.0',
      id,
      result: {
        isError: results.every((result) => result.error),
        content: results.map(({ text }) => ({ type: 'text', text }))
      }
    });
    return;
  }

  if (id !== undefined) {
    send({ jsonrpc: '2.0', id, error: { code: -32601, message: `Method not found: ${method}` } });
  }
});
