# M3 体验闭环：Meeting 全流程写面与组织任务派发回链（2026-12-30）

状态：dev 已落码并完成本地验证，待创建 dev→main PR
关联：`handoff.md` M3-UX-01；`docs/feature-inventory.md` v1.58；`docs/22-collaboration-chat-v2-plan.md` M3 体验闭环补齐节

## 1. 起点

- PR #321 已完成 CHAT-UP-05 真实 8787 使用验收，但留下两个体验缺口：
  1. 监督台 Meeting 视图只读，新建会议、发言/提案/反驳、推进轮次、形成决策仍需 bearer API 或 CLI；
  2. 任务群 Execution 升级创建的组织任务停在 `pending`，群信息回链只能看到 id，缺少手动派发入口与执行状态/失败原因/结果展示。

## 2. Meeting 全流程写面

- `web/supervisor/index.html`：`#view-meetings` 提示改为写面说明，新增 `#meetingCreatePanel`（topic、maxRounds 1–5 默认 2、错误提示），补充 `.meeting-*` 表单/网格/错误/关闭提示与 ≤760px 单列、16px 输入、44px 触控样式。
- `src/http/client/supervisor.js`：
  - `meetingErrorText()` 将协议错误码（`invalid-state`/`invalid-round`/`claim-required`/`evidence-required`/`rebuttal-required`/`unknown-claim`/`duplicate-id`/`human-decision-required`/`empty-decision`/`MEETING_NOT_FOUND`）映射为 `meet.err.*` 文案。
  - `renderMeetingActionPanel()` 按会议状态渲染：open/proposing/challenging 显示发言表单（speakerId、kind、stance、claim、evidenceKind/ref/note、第 2 轮起 rebuts）与推进按钮（当前轮有发言才启用）；converging 显示 claims 列表、逐 claim chosen/rejected 选择、人类 `by` 与 rationale 及决策提交；decided/archived/abandoned 只显示关闭提示；统一 inline error。
  - `createMeetingFromForm()` 校验 topic 非空与 maxRounds 1–5，`POST /api/v1/meetings` → 刷新列表并打开详情；事件委托处理 `POST .../utterances`、`POST .../advance`、`POST .../decision`，成功后重渲染并刷新列表，失败保留输入并展示映射错误；纪要下载保留；`/proposals` 未在 UI 调用。
- i18n zh-CN/en 新增约 50 个 `meet.*` 键；`tests/operator-surface-coverage.test.ts` 将 4 条 Meeting 写路由移出 `HTTP_ONLY`。

## 3. 组织任务派发与结果回链

- `src/http/client/supervisor.js`：
  - `renderChatUpgradeSection(conv, { orgTasks })` 的 `org_task` 链接保留来源跳转属性并嵌入详情宿主；新增 `renderChatOrgTaskDetail()` 展示状态徽标（pending warn、running info、done ok、failed/cancelled bad 等）、负责人、更新时间、进度（最后 stage/percent）、错误、可折叠结果 JSON（全部 `esc` 转义），pending 提供 `data-org-task-dispatch`，所有状态提供 `data-org-task-refresh`。
  - `openChatGroupDialog()` 按会话 link 拉取 `GET /api/v1/org/tasks/:id`；`running`/`dispatched`/`claimed` 每 1.5s 轮询至终态，弹层关闭时清理 timer；手动派发 `POST /api/v1/org/tasks/:id/dispatch` 后更新详情并开始轮询；`ORG_EXECUTOR_UNCONFIGURED` 与其他错误显示可读文案，失败时保持 pending 按钮可重试。
  - i18n zh-CN/en 新增 21 个 `chat.orgTask.*` 键；CSS 新增任务详情/结果折叠/移动端 44px 触控样式；`tests/operator-surface-coverage.test.ts` 将 `POST /api/v1/org/tasks/:id/dispatch` 移出 `HTTP_ONLY`。

## 4. 测试与验证

- `tests/web-supervisor-meetings.test.ts` 重写并扩展为 5 例：HTML 表单/绑定、读写 API call site、i18n 完整性、VM 面板（open / 第 2 轮 challenge / converging / decided / 错误映射）、真实 HTTP 读取形状。
- 新增 `tests/web-supervisor-chat-org-task.test.ts` 3 例：pending/running/done/failed/空/错误渲染与 XSS 转义、dispatch/get/refresh/轮询/加载接线、样式守卫与 i18n 键。
- `tests/web-supervisor-chat-upgrades.test.ts` 更新调用串；`tests/web-supervisor-memory-erase.test.ts` slice 边界改为 `// 6.22` 避开新增会议写调用。
- 全量 `npm test`：**393 文件 / 4318 项全部通过**；`npm run typecheck`、`npm run lint`（0 error / 1424 warning 基线）、`npm run build` 通过。
- 隔离冒烟（临时 SQLite，`dist/http/serve.js`，端口 8789）：`/supervisor` 200 且含新 UI；`POST /api/v1/meetings` 返回 200 新会议；Playwright 在 1280×900 与 390×844 走通「新建会议 → 提案发言 → 推进第 2 轮 → challenge 反驳（rebuts=c1）→ 推进 → converging 决策」，结束后显示关闭提示，0 pageerror、无横向溢出。
- 未对真实 8787 重启（待 PR 合入 main 后按发布流程备份、重建 dist、重启并探测）。

## 5. 已知限制

- chat-origin Execution 任务 payload 没有 `templateRef`/受支持 `system`/`workflow` 等执行臂声明时，手动派发可能进入 `failed` 并返回业务错误；本轮不改后端执行臂映射，UI 会如实展示状态、错误与结果并支持重试。
- 真实浏览器冒烟覆盖 Meeting 全流程；组织任务派发/轮询/回链以 VM + HTTP 单测覆盖，未在真实任务群点派发（避免改动真实库任务状态）。
