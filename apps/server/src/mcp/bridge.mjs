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

  if (method === 'tools/list') {
    send({
      jsonrpc: '2.0',
      id,
      result: {
        tools: [
          {
            name: 'call_role',
            description: 'Delegate a focused task to a specialized workbench role (@职位) and wait for its summarized result.',
            inputSchema: {
              type: 'object',
              properties: {
                role: { type: 'string', description: 'Exact role name, e.g. 审查官, 后端大师, 点子王' },
                instruction: { type: 'string', description: 'Clear, self-contained task instruction for the role' }
              },
              required: ['role', 'instruction']
            }
          }
        ]
      }
    });
    return;
  }

  if (method === 'tools/call') {
    const toolName = params?.name;
    const args = params?.arguments || {};
    if (toolName !== 'call_role') {
      send({ jsonrpc: '2.0', id, error: { code: -32601, message: `Unknown tool: ${toolName}` } });
      return;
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
          role: String(args.role || ''),
          instruction: String(args.instruction || '')
        })
      });
      const data = await res.json();
      if (!res.ok) {
        send({
          jsonrpc: '2.0',
          id,
          result: {
            isError: true,
            content: [{ type: 'text', text: `Delegation failed: ${data.error || res.statusText}` }]
          }
        });
        return;
      }

      const text = [
        `[${data.role}] 状态: ${data.status}`,
        data.changedFiles?.length ? `改动文件: ${data.changedFiles.map((f) => f.path).join(', ')}` : '',
        `结论:\n${data.summary || '(无输出)'}`
      ].filter(Boolean).join('\n\n');

      send({
        jsonrpc: '2.0',
        id,
        result: {
          content: [{ type: 'text', text }]
        }
      });
    } catch (err) {
      send({
        jsonrpc: '2.0',
        id,
        result: {
          isError: true,
          content: [{ type: 'text', text: `Bridge error: ${err instanceof Error ? err.message : String(err)}` }]
        }
      });
    }
    return;
  }

  if (id !== undefined) {
    send({ jsonrpc: '2.0', id, error: { code: -32601, message: `Method not found: ${method}` } });
  }
});
