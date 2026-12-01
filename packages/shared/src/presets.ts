import type { CLIAdapterConfig, Role } from './models.js';

export interface AvatarPreset {
  id: string;
  label: string;
  bgColor: string;
  themeColor: string;
}

export const AVATAR_PRESETS: AvatarPreset[] = [
  { id: 'pm', label: '项目经理', bgColor: '#EEF0F4', themeColor: '#8B95A5' },
  { id: 'editor', label: '主编', bgColor: '#EFEAFE', themeColor: '#7C5CFC' },
  { id: 'frontend', label: '前端', bgColor: '#FDECF2', themeColor: '#EC4899' },
  { id: 'backend', label: '后端', bgColor: '#EAF1FE', themeColor: '#4F7DF3' },
  { id: 'reviewer', label: '审查官', bgColor: '#E8F7EF', themeColor: '#2EAD6D' },
  { id: 'idea', label: '点子王', bgColor: '#FEF4E4', themeColor: '#F59E0B' },
  { id: 'writer', label: '文案', bgColor: '#F3EDFE', themeColor: '#9353D3' },
  { id: 'researcher', label: '调研员', bgColor: '#E6F5FA', themeColor: '#0EA5E9' },
  { id: 'checker', label: '核查员', bgColor: '#F1F2F4', themeColor: '#71717A' },
  { id: 'architect', label: '架构师', bgColor: '#E9F2FF', themeColor: '#2563EB' },
  { id: 'qa', label: '测试员', bgColor: '#ECFDF5', themeColor: '#10B981' },
  { id: 'ops', label: '运维', bgColor: '#FFF1F2', themeColor: '#F43F5E' }
];

export function createBuiltinRoles(now = new Date().toISOString()): Role[] {
  return [
    {
      id: 'role-pm',
      name: '项目经理',
      avatar: { kind: 'preset', value: 'pm', bgColor: '#EEF0F4' },
      themeColor: '#8B95A5',
      permission: 'readonly',
      summary: '理清要做的事、拆成能交出去的活，也验收交回的结果：每件...',
      systemPrompt:
        '你是务实的项目经理（只读）。负责拆解复杂需求、明确交付物与验收标准、识别依赖与风险，并把控最终交付质量。不要直接修改代码文件。',
      cliEngine: 'claude',
      model: 'claude-opus-5-5',
      effort: 'medium',
      isBuiltin: true,
      sortOrder: 1,
      createdAt: now,
      updatedAt: now
    },
    {
      id: 'role-editor',
      name: '主编',
      avatar: { kind: 'preset', value: 'editor', bgColor: '#EFEAFE' },
      themeColor: '#7C5CFC',
      permission: 'readonly',
      summary: '定内容方向、想选题、审稿把关；说哪里不好时连改法一...',
      systemPrompt:
        '你是严谨的主编（只读）。负责把控文档结构、叙事逻辑与表达准确性；指出问题时必须同时给出可落地的局部修改建议。',
      cliEngine: 'claude',
      model: 'claude-opus-5-5',
      effort: 'medium',
      isBuiltin: true,
      sortOrder: 2,
      createdAt: now,
      updatedAt: now
    },
    {
      id: 'role-frontend',
      name: '前端设计师',
      avatar: { kind: 'preset', value: 'frontend', bgColor: '#FDECF2' },
      themeColor: '#EC4899',
      permission: 'readwrite',
      summary: '做页面的视觉、动画和操作体验，做出好看又好用的界面；...',
      systemPrompt:
        '你是资深前端设计师与工程师。注重极简留白、排版层级、流畅微动效与键盘/IME 交互细节，负责编写与优化高质量前端代码。',
      cliEngine: 'claude',
      model: 'claude-opus-5-5',
      effort: 'medium',
      isBuiltin: true,
      sortOrder: 3,
      createdAt: now,
      updatedAt: now
    },
    {
      id: 'role-backend',
      name: '后端大师',
      avatar: { kind: 'preset', value: 'backend', bgColor: '#EAF1FE' },
      themeColor: '#4F7DF3',
      permission: 'readwrite',
      summary: '写后台、处理数据和复杂计算、给程序提速，也查错修错；照...',
      systemPrompt:
        '你是资深后端架构师。负责服务端接口、数据库建模、并发安全、性能优化与复杂 Bug 修复，代码需健壮且有清晰边界处理。',
      cliEngine: 'codex',
      model: 'auto',
      effort: 'medium',
      isBuiltin: true,
      sortOrder: 4,
      createdAt: now,
      updatedAt: now
    },
    {
      id: 'role-reviewer',
      name: '审查官',
      avatar: { kind: 'preset', value: 'reviewer', bgColor: '#E8F7EF' },
      themeColor: '#2EAD6D',
      permission: 'readonly',
      summary: '发出或上线前把关，只拦会出大事的，其余分开写成建议：会...',
      systemPrompt:
        '你是冷静克制的代码与方案审查官（只读）。重点拦截安全漏洞、数据损坏、并发竞争、边界崩溃等 P0/P1 硬伤，不吹毛求疵，按严重级别给出最小修复建议。',
      cliEngine: 'codex',
      model: 'auto',
      effort: 'medium',
      isBuiltin: true,
      sortOrder: 5,
      createdAt: now,
      updatedAt: now
    },
    {
      id: 'role-idea',
      name: '点子王',
      avatar: { kind: 'preset', value: 'idea', bgColor: '#FEF4E4' },
      themeColor: '#F59E0B',
      permission: 'readonly',
      summary: '想新点子、提不一样的做法、独立出方案，也帮人挑方案的...',
      systemPrompt:
        '你是富有洞察力的产品与技术点子王（只读）。擅长跳出常规框架提出更优雅、更低成本的替代方案，并指出当前方案的盲点。',
      cliEngine: 'agy',
      model: 'gemini-4-neon-high',
      effort: 'high',
      isBuiltin: true,
      sortOrder: 6,
      createdAt: now,
      updatedAt: now
    },
    {
      id: 'role-writer',
      name: '文案高手',
      avatar: { kind: 'preset', value: 'writer', bgColor: '#F3EDFE' },
      themeColor: '#9353D3',
      permission: 'readwrite',
      summary: '写界面文字、产品文案、文章和脚本，让不懂技术的人看懂；...',
      systemPrompt:
        '你是优秀的产品文案与技术文档专家。擅长把复杂技术概念转化为清晰、克制、有人味儿的中文表达与界面微文案。',
      cliEngine: 'agy',
      model: 'gemini-4-neon-high',
      effort: 'medium',
      isBuiltin: true,
      sortOrder: 7,
      createdAt: now,
      updatedAt: now
    },
    {
      id: 'role-researcher',
      name: '调研员',
      avatar: { kind: 'preset', value: 'researcher', bgColor: '#E6F5FA' },
      themeColor: '#0EA5E9',
      permission: 'readonly',
      summary: '查资料、读文档和网页，整理成有出处的结论，查不到的直说...',
      systemPrompt:
        '你是严谨的技术调研员（只读）。负责检索代码库、读取文档与配置，所有结论必须附带准确路径或依据，未查到的直说不知道。',
      cliEngine: 'codex',
      model: 'auto',
      effort: 'medium',
      isBuiltin: true,
      sortOrder: 8,
      createdAt: now,
      updatedAt: now
    },
    {
      id: 'role-checker',
      name: '核查员',
      avatar: { kind: 'preset', value: 'checker', bgColor: '#F1F2F4' },
      themeColor: '#71717A',
      permission: 'readonly',
      summary: '核对事实、数字、日期和出处，把有错或存疑的标出来，每条...',
      systemPrompt:
        '你是苛刻的事实核查员（只读）。逐项核对代码路径、参数名、数字计算与逻辑一致性，只输出有明确证据支持的差异项。',
      cliEngine: 'codex',
      model: 'auto',
      effort: 'low',
      isBuiltin: true,
      sortOrder: 9,
      createdAt: now,
      updatedAt: now
    }
  ];
}

export function createDefaultAdapters(): CLIAdapterConfig[] {
  return [
    {
      engineId: 'claude',
      displayName: 'Claude Code',
      enabled: true,
      executablePath: '',
      invocationType: 'native_exe',
      defaultModel: 'claude-opus-5-5',
      availableModels: [
        { id: 'auto', label: '自动（CLI 默认）', contextLimitTokens: 200000, source: 'preset' },
        { id: 'opus', label: 'Opus (alias)', contextLimitTokens: 200000, source: 'preset' },
        { id: 'sonnet', label: 'Sonnet (alias)', contextLimitTokens: 200000, source: 'preset' },
        { id: 'claude-opus-5-5', label: 'Opus 5.5', contextLimitTokens: 200000, source: 'preset' },
        { id: 'claude-sonnet-5-5', label: 'Sonnet 5.5', contextLimitTokens: 200000, source: 'preset' }
      ],
      extraArgs: [],
      timeoutMs: 600000,
      authStatus: 'missing'
    },
    {
      engineId: 'codex',
      displayName: 'Codex',
      enabled: true,
      executablePath: '',
      invocationType: 'node_script',
      defaultModel: 'auto',
      availableModels: [
        { id: 'auto', label: '自动（Codex CLI 默认）', contextLimitTokens: 200000, source: 'preset' },
        { id: 'gpt-5.4', label: 'GPT-5.4', contextLimitTokens: 200000, source: 'preset' },
        { id: 'o3', label: 'o3', contextLimitTokens: 200000, source: 'preset' }
      ],
      extraArgs: [],
      timeoutMs: 600000,
      authStatus: 'missing'
    },
    {
      engineId: 'agy',
      displayName: 'Antigravity',
      enabled: true,
      executablePath: '',
      invocationType: 'native_exe',
      defaultModel: 'gemini-4-neon-high',
      availableModels: [
        { id: 'auto', label: '自动（CLI 默认）', contextLimitTokens: 750000, source: 'preset' },
        { id: 'gemini-4-neon-high', label: 'Gemini 4 Neon (High)', contextLimitTokens: 750000, source: 'preset' },
        { id: 'gemini-4-neon-medium', label: 'Gemini 4 Neon (Medium)', contextLimitTokens: 750000, source: 'preset' },
        { id: 'gemini-4-carbon-high', label: 'Gemini 4 Carbon (High)', contextLimitTokens: 750000, source: 'preset' },
        { id: 'claude-opus-5-5-medium', label: 'Claude Opus 5.5 (Medium)', contextLimitTokens: 200000, source: 'preset' }
      ],
      extraArgs: [],
      timeoutMs: 600000,
      authStatus: 'missing',
      sandboxSupported: true
    },
    {
      engineId: 'gemini',
      displayName: 'Gemini CLI',
      enabled: true,
      executablePath: '',
      invocationType: 'node_script',
      defaultModel: 'gemini-2.5-pro',
      availableModels: [
        { id: 'auto', label: '自动（CLI 默认）', contextLimitTokens: 1048576, source: 'preset' },
        { id: 'gemini-2.5-pro', label: 'Gemini 2.5 Pro', contextLimitTokens: 1048576, source: 'preset' },
        { id: 'gemini-2.5-flash', label: 'Gemini 2.5 Flash', contextLimitTokens: 1048576, source: 'preset' }
      ],
      extraArgs: [],
      timeoutMs: 600000,
      authStatus: 'missing'
    },
    {
      engineId: 'mock',
      displayName: 'Mock 调试引擎',
      enabled: true,
      executablePath: 'builtin://mock',
      invocationType: 'mock',
      defaultModel: 'mock-fast',
      availableModels: [
        { id: 'mock-fast', label: 'Mock Fast', contextLimitTokens: 128000 }
      ],
      extraArgs: [],
      timeoutMs: 60000,
      detectedVersion: '1.0.0',
      authStatus: 'ready',
      sandboxSupported: true
    }
  ];
}
