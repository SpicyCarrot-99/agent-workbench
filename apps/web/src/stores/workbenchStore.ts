import type {
  AgentRun,
  CLIAdapterConfig,
  GlobalSseEvent,
  Message,
  RecentProject,
  Role,
  Session,
  SessionSseEvent,
  SessionStateHydration,
  TeamHandoff,
  Turn
} from '@workbench/shared';
import { create } from 'zustand';
import { apiFetch, openSseStream } from '../lib/api.js';

export type ActiveNav = 'chat' | 'roles' | 'settings' | 'projects' | 'preview' | 'automations';

interface WorkbenchState {
  nav: ActiveNav;
  roles: Role[];
  sessions: Session[];
  adapters: CLIAdapterConfig[];
  recentProjects: RecentProject[];
  activeSessionId: string | null;
  activeSession: Session | null;
  messages: Message[];
  runs: AgentRun[];
  handoffs: TeamHandoff[];
  runLogs: Record<string, string>;
  activeTurn: Turn | null;
  runningSessions: Record<string, boolean>;
  errorSessions: Record<string, boolean>;
  tokensPerSec: number;
  tokensEstimated: boolean;
  inspectorOpen: boolean;
  taskDrawerOpen: boolean;
  searchOpen: boolean;
  editingRoleId: string | null;
  diffTarget: { runId: string; filePath: string } | null;

  setNav: (nav: ActiveNav) => void;
  setInspectorOpen: (open: boolean) => void;
  setTaskDrawerOpen: (open: boolean) => void;
  setSearchOpen: (open: boolean) => void;
  setEditingRoleId: (id: string | null) => void;
  setDiffTarget: (target: { runId: string; filePath: string } | null) => void;

  bootstrap: () => Promise<void>;
  refreshHealth: () => Promise<void>;
  selectSession: (id: string) => Promise<void>;
  createNewSession: (projectPath?: string) => Promise<Session>;
  sendMessage: (payload: { content: string; mentions: any[]; attachments: any[] }) => Promise<void>;
  cancelActiveTurn: () => Promise<void>;
  compactSession: () => Promise<void>;
  handleSessionEvent: (ev: SessionSseEvent) => void;
  handleGlobalEvent: (ev: GlobalSseEvent) => void;
}

let sessionSse: EventSource | null = null;
let globalSse: EventSource | null = null;
let sessionSelection = 0;

export const useWorkbenchStore = create<WorkbenchState>((set, get) => ({
  nav: 'chat',
  roles: [],
  sessions: [],
  adapters: [],
  recentProjects: [],
  activeSessionId: null,
  activeSession: null,
  messages: [],
  runs: [],
  handoffs: [],
  runLogs: {},
  activeTurn: null,
  runningSessions: {},
  errorSessions: {},
  tokensPerSec: 0,
  tokensEstimated: false,
  inspectorOpen: true,
  taskDrawerOpen: true,
  searchOpen: false,
  editingRoleId: null,
  diffTarget: null,

  setNav: (nav) => set({ nav }),
  setInspectorOpen: (inspectorOpen) => set({ inspectorOpen }),
  setTaskDrawerOpen: (taskDrawerOpen) => set({ taskDrawerOpen }),
  setSearchOpen: (searchOpen) => set({ searchOpen }),
  setEditingRoleId: (editingRoleId) => set({ editingRoleId }),
  setDiffTarget: (diffTarget) => set({ diffTarget }),

  bootstrap: async () => {
    const [rolesRes, sessRes, adaptersRes, recentRes] = await Promise.all([
      apiFetch<{ roles: Role[] }>('/api/roles'),
      apiFetch<{ sessions: Session[] }>('/api/sessions'),
      apiFetch<{ adapters: CLIAdapterConfig[] }>('/api/adapters'),
      apiFetch<{ projects: RecentProject[] }>('/api/fs/recent')
    ]);
    set({
      roles: rolesRes.roles,
      sessions: sessRes.sessions,
      adapters: adaptersRes.adapters,
      recentProjects: recentRes.projects
    });

    if (!globalSse) {
      const stream = await openSseStream('/api/events/global');
      if (globalSse) {
        stream.close();
      } else {
        globalSse = stream;
        const onGlobal = (e: MessageEvent) => {
          try {
            get().handleGlobalEvent(JSON.parse(e.data));
          } catch { /* ignore */ }
        };
        globalSse.addEventListener('session.updated', onGlobal);
        globalSse.addEventListener('turn.status', onGlobal);
      }
    }

    if (sessRes.sessions.length > 0) {
      await get().selectSession(sessRes.sessions[0].id);
    }
  },

  refreshHealth: async () => {
    const res = await apiFetch<{ adapters: CLIAdapterConfig[] }>('/api/adapters/health');
    set({ adapters: res.adapters });
  },

  selectSession: async (id) => {
    const selection = ++sessionSelection;
    if (sessionSse) {
      sessionSse.close();
      sessionSse = null;
    }
    const state = await apiFetch<SessionStateHydration>(`/api/sessions/${id}/state`);
    if (selection !== sessionSelection) return;
    set({
      nav: 'chat',
      activeSessionId: id,
      activeSession: state.session,
      messages: state.messages,
      runs: state.runs,
      handoffs: state.handoffs || [],
      activeTurn: state.activeTurn,
      tokensPerSec: 0
    });

    const es = await openSseStream(`/api/sessions/${id}/events`);
    if (selection !== sessionSelection) {
      es.close();
      return;
    }
    sessionSse = es;
    const types = [
      'turn.started', 'turn.completed', 'turn.failed', 'turn.cancelled',
      'run.started', 'run.status', 'run.completed', 'run.failed', 'run.cancelled', 'run.worktree.updated',
      'message.created', 'message.delta', 'run.log.delta', 'run.result.delta',
      'metrics.usage', 'permission.denied', 'handoff.created', 'handoff.updated'
    ];
    for (const t of types) {
      es.addEventListener(t, (e: MessageEvent) => {
        if (selection !== sessionSelection) return;
        try {
          get().handleSessionEvent(JSON.parse(e.data));
        } catch { /* ignore */ }
      });
    }
  },

  createNewSession: async (projectPath) => {
    const last = get().activeSession || get().sessions[0];
    const targetPath = projectPath || last?.projectPath || '';
    const res = await apiFetch<{ session: Session }>('/api/sessions', {
      method: 'POST',
      body: JSON.stringify({
        projectPath: targetPath,
        primaryCliEngine: last?.primaryCliEngine || 'claude',
        primaryModel: last?.primaryModel || 'claude-opus-5-5'
      })
    });
    set((s) => ({ sessions: [res.session, ...s.sessions] }));
    await get().selectSession(res.session.id);
    return res.session;
  },

  sendMessage: async (payload) => {
    let sid = get().activeSessionId;
    if (!sid) {
      const created = await get().createNewSession();
      sid = created.id;
    }
    const res = await apiFetch<{ turn: Turn; userMessage: Message }>(`/api/sessions/${sid}/messages`, {
      method: 'POST',
      body: JSON.stringify(payload)
    });
    set((s) => ({
      activeTurn: res.turn,
      messages: [...s.messages, res.userMessage]
    }));
  },

  cancelActiveTurn: async () => {
    const turn = get().activeTurn;
    if (!turn) return;
    await apiFetch(`/api/turns/${turn.id}/cancel`, { method: 'POST', body: '{}' });
  },

  compactSession: async () => {
    const sid = get().activeSessionId;
    if (!sid) return;
    await apiFetch(`/api/sessions/${sid}/compact`, { method: 'POST', body: '{}' });
    await get().selectSession(sid);
  },

  handleSessionEvent: (ev) => {
    if (ev.sessionId !== get().activeSessionId) return;
    switch (ev.type) {
      case 'turn.started':
        set({
          activeTurn: {
            id: ev.turnId,
            sessionId: ev.sessionId,
            userMessageId: ev.userMessageId,
            status: 'running',
            activeWave: 1,
            startedAt: ev.startedAt
          }
        });
        break;
      case 'turn.completed':
      case 'turn.failed':
      case 'turn.cancelled':
        set({ activeTurn: null, tokensPerSec: 0 });
        document.title = ev.type === 'turn.completed' ? '✓ 完成 · Agent Workbench' : 'Agent Workbench';
        if (typeof Notification !== 'undefined' && Notification.permission === 'granted' && document.hidden) {
          new Notification('Agent Workbench', {
            body: ev.type === 'turn.completed' ? '当前任务已执行完成' : '任务执行已结束'
          });
        }
        break;
      case 'message.created':
        set((s) => ({
          messages: s.messages.some((m) => m.id === ev.messageId)
            ? s.messages
            : [
                ...s.messages,
                {
                  id: ev.messageId,
                  sessionId: ev.sessionId,
                  turnId: ev.turnId,
                  role: ev.role,
                  content: ev.content,
                  mentions: [],
                  attachments: [],
                  linkedRunIds: ev.linkedRunIds || [],
                  isCompacted: false,
                  createdAt: new Date().toISOString()
                }
              ]
        }));
        break;
      case 'message.delta':
        set((s) => ({
          messages: s.messages.map((m) => (m.id === ev.messageId ? { ...m, content: m.content + ev.delta } : m))
        }));
        break;
      case 'run.started':
        set((s) => ({
          runs: [...s.runs.filter((r) => r.id !== ev.run.id), ev.run],
          messages: s.messages.map((m) =>
            m.turnId === ev.turnId && m.role === 'assistant' && !m.linkedRunIds.includes(ev.run.id)
              ? { ...m, linkedRunIds: [...m.linkedRunIds, ev.run.id] }
              : m
          )
        }));
        break;
      case 'run.status':
        set((s) => ({
          runs: s.runs.map((r) => (r.id === ev.runId ? { ...r, status: ev.status, liveActivity: ev.liveActivity } : r))
        }));
        break;
      case 'run.result.delta':
        set((s) => ({
          runs: s.runs.map((r) => (r.id === ev.runId ? { ...r, finalSummary: r.finalSummary + ev.delta } : r))
        }));
        break;
      case 'run.log.delta':
        set((s) => ({
          runLogs: { ...s.runLogs, [ev.runId]: (s.runLogs[ev.runId] || '') + ev.delta }
        }));
        break;
      case 'run.completed':
      case 'run.failed':
      case 'run.cancelled':
      case 'run.worktree.updated':
        set((s) => ({
          runs: s.runs.map((r) => (r.id === ev.run.id ? ev.run : r))
        }));
        break;
      case 'metrics.usage':
        set((s) => ({
          tokensPerSec: ev.tokensPerSec > 0 ? ev.tokensPerSec : s.tokensPerSec,
          tokensEstimated: Boolean(ev.estimated),
          activeSession: s.activeSession
            ? { ...s.activeSession, contextUsedTokens: ev.contextUsedTokens, contextLimitTokens: ev.contextLimitTokens }
            : null
        }));
        break;
      case 'handoff.created':
        set((s) => ({
          handoffs: [...s.handoffs.filter((h) => h.id !== ev.handoff.id), ev.handoff].sort((a, b) => a.sequence - b.sequence)
        }));
        break;
      case 'handoff.updated':
        set((s) => ({
          handoffs: s.handoffs.map((h) => (h.id === ev.handoff.id ? ev.handoff : h))
        }));
        break;
    }
  },

  handleGlobalEvent: (ev) => {
    if (ev.type === 'session.updated') {
      set((s) => ({
        runningSessions: { ...s.runningSessions, [ev.sessionId]: ev.hasRunningTurn },
        errorSessions: { ...s.errorSessions, [ev.sessionId]: Boolean(ev.hasError) },
        sessions: s.sessions.map((sess) =>
          sess.id === ev.sessionId
            ? { ...sess, title: ev.title || sess.title, status: ev.status, updatedAt: ev.updatedAt }
            : sess
        )
      }));
    }
  }
}));
