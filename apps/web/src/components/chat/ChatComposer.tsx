import React, { useEffect, useRef, useState } from 'react';
import Mention from '@tiptap/extension-mention';
import Placeholder from '@tiptap/extension-placeholder';
import { EditorContent, useEditor } from '@tiptap/react';
import StarterKit from '@tiptap/starter-kit';
import { Paperclip, SendHorizontal, Square, X } from 'lucide-react';
import type { AttachmentRef, CliEngineId, MentionRef, Role } from '@workbench/shared';
import { apiFetch } from '../../lib/api.js';
import { downloadSessionMarkdown } from '../../lib/exportSession.js';
import { useWorkbenchStore } from '../../stores/workbenchStore.js';
import { formatModelOptionLabel, resolveModelOptions } from '../ModelSelector.js';
import { RoleAvatarSvg } from '../RoleAvatarSvg.js';

interface SlashCommandDef {
  name: string;
  desc: string;
}

const SLASH_COMMANDS: SlashCommandDef[] = [
  { name: '/compact', desc: '压缩当前会话上下文' },
  { name: '/new', desc: '新建任务会话' },
  { name: '/export', desc: '导出当前会话为 Markdown' },
  { name: '/clear-role', desc: '切回通用主控' }
];

export const ChatComposer: React.FC = () => {
  const {
    roles,
    adapters,
    activeSession,
    messages,
    runs,
    handoffs,
    activeTurn,
    tokensPerSec,
    sendMessage,
    cancelActiveTurn,
    compactSession,
    createNewSession
  } = useWorkbenchStore();
  const [attachments, setAttachments] = useState<AttachmentRef[]>([]);
  const [pastedBlocks, setPastedBlocks] = useState<Array<{ id: string; lines: number; text: string }>>([]);
  const [mentionQuery, setMentionQuery] = useState<string | null>(null);
  const [mentionIndex, setMentionIndex] = useState(0);
  const [mentionCmd, setMentionCmd] = useState<((attrs: { id: string; label: string }) => void) | null>(null);
  const [slashQuery, setSlashQuery] = useState<string | null>(null);
  const [slashIndex, setSlashIndex] = useState(0);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const rolesRef = useRef<Role[]>(roles);
  rolesRef.current = roles;

  const filteredRoles = mentionQuery === null
    ? []
    : roles.filter((r) => r.name.toLowerCase().includes(mentionQuery.toLowerCase()));

  const filteredSlash = slashQuery === null || mentionQuery !== null
    ? []
    : SLASH_COMMANDS.filter((c) => c.name.startsWith(slashQuery.toLowerCase()));

  const mentionOpenRef = useRef(false);
  const slashOpenRef = useRef(false);
  const filteredRolesRef = useRef<Role[]>([]);
  const filteredSlashRef = useRef<SlashCommandDef[]>([]);
  const mentionIndexRef = useRef(0);
  const slashIndexRef = useRef(0);
  const mentionCmdRef = useRef<((attrs: { id: string; label: string }) => void) | null>(null);
  const handleSendRef = useRef<() => Promise<void>>(async () => {});
  const runSlashRef = useRef<(cmd: SlashCommandDef) => Promise<void>>(async () => {});

  mentionOpenRef.current = mentionQuery !== null && filteredRoles.length > 0;
  slashOpenRef.current = slashQuery !== null && filteredSlash.length > 0 && !mentionOpenRef.current;
  filteredRolesRef.current = filteredRoles;
  filteredSlashRef.current = filteredSlash;
  mentionIndexRef.current = mentionIndex;
  slashIndexRef.current = slashIndex;
  mentionCmdRef.current = mentionCmd;

  const editor = useEditor({
    extensions: [
      StarterKit.configure({
        heading: false,
        bulletList: false,
        orderedList: false,
        blockquote: false,
        codeBlock: false,
        horizontalRule: false
      }),
      Placeholder.configure({
        placeholder: '输入指令，按 @ 调度职位（如 @点子王 出方案，@后端大师 写接口，@审查官 把关）...'
      }),
      Mention.configure({
        HTMLAttributes: { class: 'mention-chip' },
        renderText({ node }) {
          return `@${node.attrs.label ?? node.attrs.id}`;
        },
        suggestion: {
          char: '@',
          items: ({ query }) =>
            rolesRef.current.filter((r) => r.name.toLowerCase().includes(query.toLowerCase())),
          render: () => ({
            onStart: (props) => {
              setMentionQuery(props.query);
              setMentionIndex(0);
              setMentionCmd(() => (attrs: { id: string; label: string }) => props.command(attrs));
            },
            onUpdate: (props) => {
              setMentionQuery(props.query);
              setMentionIndex(0);
              setMentionCmd(() => (attrs: { id: string; label: string }) => props.command(attrs));
            },
            onKeyDown: (props) => {
              if (props.event.key === 'ArrowDown') {
                setMentionIndex((i) => i + 1);
                return true;
              }
              if (props.event.key === 'ArrowUp') {
                setMentionIndex((i) => Math.max(0, i - 1));
                return true;
              }
              if (props.event.key === 'Enter' || props.event.key === 'Tab') {
                const list = filteredRolesRef.current;
                if (list.length > 0) {
                  const picked = list[mentionIndexRef.current] || list[0];
                  mentionCmdRef.current?.({ id: picked.id, label: picked.name });
                  return true;
                }
              }
              if (props.event.key === 'Escape') {
                setMentionQuery(null);
                return true;
              }
              return false;
            },
            onExit: () => {
              setMentionQuery(null);
              setMentionCmd(null);
            }
          })
        }
      })
    ],
    editorProps: {
      attributes: {
        class: 'min-h-[48px] max-h-[180px] overflow-y-auto px-3.5 py-2.5 text-sm text-zinc-800 outline-none'
      },
      handlePaste: (_view, event) => {
        const items = event.clipboardData?.items;
        if (items) {
          for (const item of items) {
            if (item.type.startsWith('image/')) {
              const file = item.getAsFile();
              if (file) void uploadFile(file);
              return true;
            }
          }
        }
        const text = event.clipboardData?.getData('text/plain') || '';
        const lines = text.split(/\r?\n/);
        if (lines.length > 15) {
          event.preventDefault();
          setPastedBlocks((prev) => [
            ...prev,
            { id: `paste-${Date.now()}`, lines: lines.length, text }
          ]);
          return true;
        }
        return false;
      },
      handleKeyDown: (_view, event) => {
        if (event.isComposing || event.keyCode === 229) return false;
        if (slashOpenRef.current) {
          if (event.key === 'ArrowDown') {
            event.preventDefault();
            setSlashIndex((i) => (i + 1) % filteredSlashRef.current.length);
            return true;
          }
          if (event.key === 'ArrowUp') {
            event.preventDefault();
            setSlashIndex((i) => (i - 1 + filteredSlashRef.current.length) % filteredSlashRef.current.length);
            return true;
          }
          if (event.key === 'Enter' || event.key === 'Tab') {
            event.preventDefault();
            const picked = filteredSlashRef.current[slashIndexRef.current] || filteredSlashRef.current[0];
            if (picked) void runSlashRef.current(picked);
            return true;
          }
          if (event.key === 'Escape') {
            event.preventDefault();
            setSlashQuery(null);
            return true;
          }
        }
        if (event.key === 'Enter' && !event.shiftKey && !mentionOpenRef.current) {
          event.preventDefault();
          void handleSendRef.current();
          return true;
        }
        return false;
      }
    },
    onUpdate: ({ editor: ed }) => {
      const text = ed.getText().trim();
      if (text.startsWith('/') && !text.includes(' ') && !text.includes('\n')) {
        setSlashQuery(text);
        setSlashIndex(0);
      } else {
        setSlashQuery(null);
      }
    }
  });

  useEffect(() => {
    if (filteredRoles.length > 0 && mentionIndex >= filteredRoles.length) {
      setMentionIndex(0);
    }
  }, [filteredRoles.length, mentionIndex]);

  const uploadFile = async (file: File) => {
    const form = new FormData();
    form.append('file', file);
    form.append('sessionId', activeSession?.id || 'common');
    const res = await apiFetch<{ attachment: AttachmentRef }>('/api/attachments', {
      method: 'POST',
      body: form
    });
    const previewUrl = file.type.startsWith('image/') ? URL.createObjectURL(file) : undefined;
    setAttachments((prev) => [...prev, { ...res.attachment, previewUrl }]);
  };

  const handleSend = async () => {
    if (!editor || activeTurn) return;
    const rawText = editor.getText().trim();
    const extraPaste = pastedBlocks.map((b) => b.text).join('\n\n');
    const content = [rawText, extraPaste].filter(Boolean).join('\n\n');
    if (!content && attachments.length === 0) return;

    if (attachments.length === 0 && pastedBlocks.length === 0) {
      const matchedSlash = SLASH_COMMANDS.find((c) => c.name === rawText.toLowerCase());
      if (matchedSlash) {
        await runSlashCommand(matchedSlash);
        return;
      }
    }

    const mentions: MentionRef[] = [];
    editor.state.doc.descendants((node, pos) => {
      if (node.type.name === 'mention') {
        mentions.push({
          roleId: node.attrs.id,
          roleName: node.attrs.label,
          startOffset: Math.max(0, pos - 1),
          endOffset: pos + String(node.attrs.label || '').length
        });
      }
    });

    editor.commands.clearContent();
    setPastedBlocks([]);
    const sentAtts = attachments;
    setAttachments([]);

    await sendMessage({ content, mentions, attachments: sentAtts });
  };
  handleSendRef.current = handleSend;

  const runSlashCommand = async (cmd: SlashCommandDef) => {
    editor?.commands.clearContent();
    setSlashQuery(null);
    if (cmd.name === '/compact') {
      if (activeTurn) return;
      await compactSession();
    } else if (cmd.name === '/new') {
      await createNewSession();
    } else if (cmd.name === '/export' && activeSession) {
      downloadSessionMarkdown(activeSession, messages, runs, handoffs);
    } else if (cmd.name === '/clear-role' && activeSession) {
      const res = await apiFetch(`/api/sessions/${activeSession.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ primaryRoleId: null })
      });
      useWorkbenchStore.setState({ activeSession: res.session });
    }
  };
  runSlashRef.current = runSlashCommand;

  const handleModelChange = async (engineId: CliEngineId, model: string) => {
    if (!activeSession) return;
    const res = await apiFetch(`/api/sessions/${activeSession.id}`, {
      method: 'PATCH',
      body: JSON.stringify({ primaryCliEngine: engineId, primaryModel: model })
    });
    useWorkbenchStore.setState({ activeSession: res.session });
  };

  const handleApprovalToggle = async () => {
    if (!activeSession) return;
    const next = activeSession.approvalMode === 'standard'
      ? activeSession.primaryCliEngine === 'codex' ? 'interactive' : 'bypass'
      : activeSession.approvalMode === 'interactive' ? 'bypass' : 'standard';
    const res = await apiFetch(`/api/sessions/${activeSession.id}`, {
      method: 'PATCH',
      body: JSON.stringify({ approvalMode: next })
    });
    useWorkbenchStore.setState({ activeSession: res.session });
  };

  return (
    <div className="relative mx-auto w-full max-w-[780px] shrink-0 px-4 pt-1 pb-4 sm:px-6">
      {/* Slash Command Popup */}
      {slashQuery !== null && filteredSlash.length > 0 && mentionQuery === null && (
        <div className="absolute bottom-full left-4 z-30 mb-2 w-[min(22rem,calc(100%_-_2rem))] overflow-hidden rounded-xl border border-[#E7E5E0] bg-white p-1.5 shadow-xl sm:left-6">
          {filteredSlash.map((cmd, idx) => (
            <button
              key={cmd.name}
              type="button"
              onClick={() => void runSlashCommand(cmd)}
              className={`flex w-full items-center justify-between rounded-lg px-3 py-2 text-left text-xs transition ${
                idx === slashIndex ? 'bg-[#EFF6FF] text-[#1D4ED8]' : 'hover:bg-[#FAF9F6]'
              }`}
            >
              <span className="font-mono font-medium text-[#1C1917]">{cmd.name}</span>
              <span className="text-[#78716C]">{cmd.desc}</span>
            </button>
          ))}
        </div>
      )}

      {/* @Role Popup */}
      {mentionQuery !== null && filteredRoles.length > 0 && (
        <div className="absolute bottom-full left-4 z-30 mb-2 max-h-72 w-[min(25rem,calc(100%_-_2rem))] overflow-y-auto rounded-xl border border-[#E7E5E0] bg-white p-1.5 shadow-xl sm:left-6">
          {filteredRoles.map((r, idx) => (
            <button
              key={r.id}
              onClick={() => mentionCmd?.({ id: r.id, label: r.name })}
              className={`flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-left text-xs transition ${
                idx === mentionIndex ? 'bg-[#EFF6FF] text-[#1D4ED8]' : 'hover:bg-[#FAF9F6]'
              }`}
            >
              <RoleAvatarSvg avatar={r.avatar} themeColor={r.themeColor} size={24} />
              <span className="font-medium text-[#1C1917]">{r.name}</span>
              <span className="text-[#78716C]">{r.model} · {r.cliEngine}</span>
            </button>
          ))}
        </div>
      )}

      {/* Input Box */}
      <div className="rounded-2xl border border-[#D6D3CC] bg-white shadow-[0_4px_18px_rgba(28,25,23,0.05)] transition focus-within:border-[#2563EB] focus-within:ring-2 focus-within:ring-[#2563EB]/12">
        {/* Attachments & Long Paste Chips */}
        {(attachments.length > 0 || pastedBlocks.length > 0) && (
          <div className="flex flex-wrap gap-2 px-3.5 pt-2.5">
            {attachments.map((a) => (
              <div key={a.id} className="relative flex items-center gap-1.5 rounded-lg border border-zinc-200 bg-zinc-50 px-2 py-1 text-[11px]">
                {a.previewUrl && <img src={a.previewUrl} alt={a.name} className="h-6 w-6 rounded object-cover" />}
                <span className="max-w-[120px] truncate text-zinc-700">{a.name}</span>
                <button onClick={() => setAttachments((p) => p.filter((x) => x.id !== a.id))} className="text-zinc-400 hover:text-zinc-700">
                  <X className="h-3 w-3" />
                </button>
              </div>
            ))}
            {pastedBlocks.map((b) => (
              <div key={b.id} className="flex items-center gap-1.5 rounded-lg border border-blue-200 bg-blue-50 px-2.5 py-1 text-[11px] text-blue-700">
                <span>粘贴文本 · {b.lines} 行</span>
                <button onClick={() => setPastedBlocks((p) => p.filter((x) => x.id !== b.id))} className="hover:text-blue-900">
                  <X className="h-3 w-3" />
                </button>
              </div>
            ))}
          </div>
        )}

        <EditorContent editor={editor} />

        <div className="flex items-center justify-between px-3 pb-2.5">
          <div className="flex items-center gap-1">
            <input
              ref={fileInputRef}
              type="file"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) void uploadFile(f);
                e.target.value = '';
              }}
            />
            <button
              onClick={() => fileInputRef.current?.click()}
              className="rounded-lg p-1.5 text-zinc-400 hover:bg-zinc-100 hover:text-zinc-700"
              title="添加文件或图片"
            >
              <Paperclip className="h-4 w-4" />
            </button>
          </div>

          {activeTurn ? (
            <button
              onClick={() => void cancelActiveTurn()}
              className="flex h-8 items-center gap-1.5 rounded-xl bg-[#1C1917] px-3.5 text-xs font-medium text-white transition hover:bg-[#292524]"
              title="中止当前任务"
            >
              <Square className="h-3.5 w-3.5 fill-current" />
              停止
            </button>
          ) : (
            <button
              onClick={() => void handleSend()}
              className="flex h-8 items-center gap-1.5 rounded-xl bg-[#2563EB] px-3.5 text-xs font-medium text-white shadow-2xs transition hover:bg-[#1D4ED8]"
              title="发送 (Enter)"
            >
              <SendHorizontal className="h-4 w-4" />发送
            </button>
          )}
        </div>
      </div>

      {/* Bottom Status Bar */}
      <div className="mt-2 flex flex-wrap items-center justify-between gap-1 px-1 text-[11px] text-[#78716C]">
        <div>{tokensPerSec > 0 ? `${tokensPerSec} Token/s` : '就绪'}</div>
        {activeSession && (
          <div className="flex min-w-0 flex-wrap items-center gap-1.5 sm:gap-3">
            <select
              value={`${activeSession.primaryCliEngine}::${activeSession.primaryModel}`}
              onChange={(e) => {
                const [eng, mod] = e.target.value.split('::');
                void handleModelChange(eng as CliEngineId, mod);
              }}
              className="bg-transparent text-zinc-500 outline-none hover:text-zinc-800"
            >
              {adapters.filter((a) => a.enabled).map((a) => {
                const opts = a.engineId === activeSession.primaryCliEngine
                  ? resolveModelOptions(a, activeSession.primaryModel)
                  : a.availableModels;
                return opts.map((m) => (
                  <option key={`${a.engineId}::${m.id}`} value={`${a.engineId}::${m.id}`}>
                    {formatModelOptionLabel(m)} · {a.displayName}
                  </option>
                ));
              })}
            </select>

            <button
              onClick={() => void handleApprovalToggle()}
              className={`rounded px-1.5 py-0.5 ${
                activeSession.approvalMode === 'bypass' ? 'bg-amber-50 text-amber-600' : 'text-zinc-500 hover:bg-zinc-100'
              }`}
            >
              {activeSession.approvalMode === 'bypass' ? '跳过权限确认' : activeSession.approvalMode === 'interactive' ? '单步审批' : '常规确认'}
            </button>
          </div>
        )}
      </div>
    </div>
  );
};
