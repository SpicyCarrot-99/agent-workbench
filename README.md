# Agent Workbench · 多 CLI Agent 统一调度工作台

一个本地运行的极简浅色 **多 CLI Coding Agent 统一调度工作台（Web 本地客户端形态）**。
通过**「预设工牌职位 + 对话框直接 `@职位` 调度」**，把本机已安装的多个命令行 Coding Agent（**Claude Code**、**Codex CLI**、**Antigravity (`agy`)**、**Gemini CLI** + 内置 **Mock 调试引擎**）整合到同一个界面中协同工作，无需在多个桌面端与终端间来回切换。

---

## 核心特性

- **三栏极简浅色工作台**：
  - **左栏**：`+ 新任务`、`搜索 (Ctrl+K)`、`职位`、`进行中 / 已结束` 任务分组实时同步、底部 `设置` 探活面板。
  - **中栏**：支持指定主控工牌连续深聊、Tiptap `@职位` 键盘浮层（兼容中文输入法）、`Ctrl+V` 贴图与长粘贴自动折叠、子 Agent 独立折叠卡片（单行实时动作、改动文件胶囊滑出只读 Git Diff 抽屉、单卡失败原地重试/换引擎补跑）、底栏实时 `Token/s` 与权限模式切换。
  - **右栏（可折叠）**：环境卡片（最近项目速切、一键打开资源管理器、Git 分支读取）与上下文占用进度条（支持一键增量滚动 `压缩`）。
- **实体工牌式职位管理**：
  - 顶部同色挂绳夹扣装饰、12 款内置矢量头像、`只读` 徽章、主题分割线与引擎绑定；内置 9 个开箱即用默认职位模板，支持增删改查、复制与恢复默认。
- **混合双模 `@` 调度与只读硬隔离**：
  - 支持本地单工具 MCP Bridge（`call_role`）与通用 `delegate` 协议块兜底，兼容串行依赖与并行派发。
  - `只读` 职位在适配层强制注入只读工具白名单 / OS 沙箱参数（绝对覆盖全局 `bypass` 开关），子 Agent 默认无落盘，不污染本机 CLI 历史。
- **轻量本机安全防线**：
  - 仅监听 `127.0.0.1`，校验 `Host`、`Origin`、`Content-Type` 与启动随机 `X-Workbench-Token`，防止跨站请求触发本地命令执行。

---

## 环境要求

- **操作系统**：Windows 10 / 11（已针对 Windows `.cmd` shim 解析、UTF-8 编码与 `taskkill /T /F` 进程树清理优化）
- **Node.js**：`v22.5+` 或 `v26+`（使用原生内置 `node:sqlite`，零 C++ 编译依赖）
- **pnpm**：`v10+` / `v11+`
- **本机 CLI（按需安装并登录）**：`claude`、`codex`、`agy`、`gemini`（亦可使用内置 `Mock` 引擎零费用体验）

---

## 快速启动

```bash
# 1. 安装依赖
pnpm install

# 2. 启动本地前后端（前端 127.0.0.1:4310，后端 127.0.0.1:4311）
pnpm dev
```

或在 Windows 下直接双击根目录 **`start-workbench.cmd`**，将自动检测端口并以 Edge/Chrome `--app` 独立桌面窗口模式打开。

---

## 目录结构

```text
agent-workbench/
├── start-workbench.cmd          # Windows 一键启动器（支持 --app 独立窗口）
├── packages/shared/             # 前后端共享数据模型、SSE 事件协议与预设工牌
├── apps/server/                 # Node.js + Hono 本地调度服务、node:sqlite、CLI 适配器与 MCP Bridge
└── apps/web/                    # React 19 + Vite + Tailwind CSS v4 + Tiptap 前端
```

---

## Roadmap

- **P0（已实现）**：三栏工作台、工牌职位 CRUD、5 引擎适配与只读硬隔离、MCP + `delegate` 双模调度、滚动上下文压缩、只读 Diff 抽屉、`Ctrl+K` FTS5 全文搜索。
- **P1（规划中）**：Git Worktree 自动并行写隔离与一键合并、单步高危命令交互审批弹窗、`自动化` 定时/触发流水线、内置网页预览。
- **P2（规划中）**：`插件` 页面（统一管理各 CLI 的 MCP Server 与 Skills）。

---

## License

[MIT](./LICENSE)
