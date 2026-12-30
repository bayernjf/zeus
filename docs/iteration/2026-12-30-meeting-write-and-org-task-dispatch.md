# M3 体验闭环：Meeting 全流程写面与组织任务派发回链（2026-12-30）

状态：已随 PR [#322](https://github.com/bayernjf/zeus/pull/322) 合入 main 并完成发布验证（2026-12-30）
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
- 真实 8787 重启、探测与真实页面验收见第 6 节。

## 5. 已知限制

- chat-origin Execution 任务 payload 没有 `templateRef`/受支持 `system`/`workflow` 等执行臂声明时，手动派发可能进入 `failed` 并返回业务错误；本轮不改后端执行臂映射，UI 会如实展示状态、错误与结果并支持重试。
- 真实浏览器冒烟覆盖 Meeting 全流程；组织任务派发/轮询/回链以 VM + HTTP 单测覆盖，未在真实任务群点派发（避免改动真实库任务状态）。


## 6. 提交与发布

- 提交：`d5e1dff5 feat(web): add meeting writes and task dispatch`、`3db68f66 test(web): cover meeting writes and task dispatch`、`739c9393 docs(chat): record M3 experience loop closure`。
- 合并：`dev → main` PR [#322](https://github.com/bayernjf/zeus/pull/322) 以 merge commit `8162cc1c`（2026-12-29T19:15:34Z）合入；PR CI 18/18 success、`mergeStateStatus=CLEAN`；main CI run [52594347574](https://github.com/bayernjf/zeus/actions/runs/52594347574) 9/9 success。
- 发布：备份 `~/000mycodes-backups/zeus/zeus-pre-pr322-merge-20261230-034202.sqlite`（integrity ok；53 迁移 / 10 会话 / 51 消息 / 3 升级 / 4 links / 64 org tasks）+ 同名前缀 `.env`（0600）+ 真实会议快照 `.meeting.json`；Node v22.23.4 `npm run build` exit 0；`launchctl kickstart -k gui/$(id -u)/com.bayjf.zeus.tier0.serve`，PID 4943 → 42066。
- 8787 探测：`/healthz` `/` `/supervisor` `/board` `/scheduled` 全 200；`/supervisor` 含 `meetingCreatePanel`；匿名 `POST /api/v1/meetings` 返回 401。
- 真实页面验收：Playwright 以本地账号登录后在 1280×960 与 390×844 视口检查——Meeting 页新建会议表单可见且无横向溢出；任务群「M3 任务群真实使用验收」群信息中 `task-my8zv9r4-0wt2p` 显示「待派发」与 1 个派发按钮，0 pageerror；未实际点击派发，任务保持 `pending`，真实库与会议文件无损。
- 清理：隔离 8789 冒烟未隔离 `ZEUS_MEETING_DIR` 时误写入 `data/meetings/m-1798571*.json` 的 7 个测试会议文件已删除，仅保留真实 `mtg-upg-4dbf1df6-324f-49cb-938a-f7e0c33f06d5.json`。
