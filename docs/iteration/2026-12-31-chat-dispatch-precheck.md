# CHAT-DISPATCH-PRECHECK-01：任务群 pending 任务派发前预检与内联配置

日期：2026-12-31
状态：已实现、本地门禁与真实 8787 端到端验收通过（PR / Actions 编号见会话交付记录）

## 1. 背景与缺口

任务群（chat `task_group`）里的 `org_task` 在 CHAT-WS-01/CHAT-P2-01/CHAT-REVIEW-01/CHAT-TASK-STRIP-01/CHAT-STRIP-REVIEW-01 之后已经能「建 pending → 派发 → 失败重试/编辑 → 执行 → 人审 diff → 验收合并/驳回重跑」，且关弹窗也能通过常驻状态条看进度。但派发前仍有两个缺口：

1. **没有预检**：`pending` 任务直接点「派发」（或 `POST /api/v1/org/tasks/:id/dispatch`）才在 `claim()` 之后发现仓库不在白名单、员工停用/是 human、runtime 缺失、SOP 不匹配、chat payload 三字段缺失等错误，任务已离开 `pending` 进入失败态，修正配置还得重试或取消重建。
2. **不能内联配置**：`pending` 任务在状态条上只有「派发」按钮，要改目标/约束/验收/截止时间/执行员工/工作区仓库只能另建任务或进详情弹窗，而详情弹窗本身也没有针对 pending 的编辑入口。

## 2. 方案与关键决策

### 2.1 无副作用预检镜像 `claim()` 的校验顺序

- `OrgService.preflightTask(taskId, patch?)` 复用与 `claim()` 相同的校验顺序，但不产生任何副作用、不 acquire worktree：
  1. `status`：只允许 `pending`（非 pending 报 `TASK_NOT_PENDING`）；
  2. `dependencies`：`dependsOn` 未全部 `done` 则 `TASK_BLOCKED`，否则 `DEPENDENCIES_OK`；
  3. `assignee`：`employeeId` 必填、同组织存在、`active`、非 human、profile runtime 存在、技能可解析；错误分别报 `EMPLOYEE_REQUIRED` / `EMPLOYEE_NOT_FOUND` / `EMPLOYEE_ORG_MISMATCH` / `EMPLOYEE_INACTIVE` / `EMPLOYEE_HUMAN` / `RUNTIME_MISSING` / `SKILL_UNRESOLVED`，通过为 `ASSIGNEE_OK`；
  4. `sop`：把原 `assertSopFits` 拆为纯函数 `evaluateSopFit`，给出 `SOP_OK` / `SOP_MISSING` / `SOP_INCOMPATIBLE`；
  5. `workspace`：无 `workspaceBaseRepo` 的 chat 任务给非阻塞 `warning` `NO_WORKSPACE_CHAT_ONLY`；有仓库时经 `WorkspaceManager.validate?` 校验（`GitWorktreeManager.validate` 做 realpath、白名单前缀包含、`git rev-parse --git-dir` 可执行、可选 `baseRef` 合法），错误码为 `WORKSPACE_MANAGER_UNAVAILABLE` / `WORKSPACE_REPO_MISSING` / `WORKSPACE_REPO_NOT_ALLOWED` / `WORKSPACE_REPO_NOT_GIT` / `WORKSPACE_BASE_REF_INVALID`，通过为 `WORKSPACE_OK`；
  6. `payload`：chat 任务要求 `goal/constraints/acceptance` 非空且 `payload.runtimeId`（如有）与当前员工 runtime 一致（`PAYLOAD_FIELDS_MISSING` 400 / `RUNTIME_MISMATCH` / `PAYLOAD_OK`）；
  7. `deadline`：只报告生效预算（`DEADLINE_OVERRIDE{m}` / `DEADLINE_DEFAULT{m}`），不阻断。
- 返回结构 `OrgTaskPreflightResult` 含 `taskId/status/ready/mode/effective/checks/blockers/warnings`；`effective` 是应用 patch 后的候选配置（title/employeeId/employeeName/staffId/runtimeId/workspaceBaseRepo/deadlineMs/effectiveDeadlineMs/defaultDeadlineMs/goal/constraints/acceptance）。
- `POST /api/v1/org/tasks/:id/preflight` 接受 `{ patch?: PendingOrgTaskPatch }` 做预览，不落库；`GET /api/v1/org/tasks/:id/preflight` 对当前配置只读预检。

### 2.2 pending 任务可内联改配置，patch 归一化与 claim 共用

- 新增 `PendingOrgTaskPatch`：`title`（≤200）、`goal`/`constraints`/`acceptance`（非空 ≤2000）、`deadlineMs`（1000..86400000 整数，`null` 清除任务覆盖）、`workspaceBaseRepo`（非空 ≤500，`null`/空串清除）、`employeeId`（存在且同组织）。
- `applyPendingTaskPatch(task, patch)` 做纯归一化：
  - 所有字段同步写入 `payload`（`title` 也写 `payload.title`，`deadlineMs` 写 `payload.deadlineMs`，`workspaceBaseRepo` 自动开启 `reviewRequired=true` 并同步 `payload.workspaceRepo`，缺 `workspacePolicy` 时补 `discard`）；
  - 改 `employeeId` 时同步 `payload.runtimeId` 为新员工 profile runtime（没有则删除）并清 `assignedAgentId`；
  - 保存清 `unmatchedReason` 并刷新 `updatedAt`。
- `OrgService.updatePendingTask(taskId, patch)` 仅允许 `pending`（非 pending 抛 409 `TASK_CONFLICT`）；`PATCH /api/v1/org/tasks/:id` 返回 `{ task, preflight }`。
- `POST /api/v1/org/tasks/:id/dispatch` 对非 retry 的 `pending` 任务支持可选 `body.patch`：先 `applyPendingTaskPatch` 再 `preflightTask`，阻断时按主 blocker 的 `preflightBlockerStatus` 返回 400/409 且 `details.preflight` 带完整逐项结果，**任务保持 `pending` 且不 acquire worktree**；通过后才继续 claim / worker 派发。`retry: true` 路径（failed/review 重开）保持原逻辑不变。

### 2.3 前端：状态条预检 chip + 独立内联面板 `#chatOrgTaskInlinePrecheck`

- `web/supervisor/index.html` 在 `#chatOrgTaskInlineReview` 之后新增兄弟容器 `#chatOrgTaskInlinePrecheck`（`role="region"`，`hidden`），不进 `#chatLog`，与状态条按钮栏分离。
- `pending` 胶囊新增预检 chip（基于 `state.chatOrgTaskPrecheckCache`：`ready` → 绿色「预检通过」/仅警告时黄色「仅警告」；有 blockers → 红色「N 项阻断」）与「预检/配置」按钮（带 `aria-expanded`）；`#chatOrgTaskInlinePrecheck` 打开时胶囊带 `data-inline-open="true"`。
- 纯函数 `renderChatOrgTaskPrecheckResultHtml(preflight)` 渲染 verdict 徽章（`data-precheck-verdict="ready|blocked"`）、模式 chip（工作区改码/仅对话）与逐项 `checks`（`data-check-id` / `data-check-severity="ok|warning|error"` / `data-check-code`，error 用 `✕`、warning 用 `!`、ok 用 `✓`）；文案按 `chat.orgTask.precheck.msg.<code>` 本地化，缺 key 时回退服务端 `check.message`。
- 纯函数 `renderChatOrgTaskPrecheckHtml(task, id, preflight, employees, repos)` 渲染编辑表单：
  - 宽行：任务标题；chat 任务的 goal / constraints / acceptance 三个 textarea；
  - 两列：执行员工 select（同组织，active agent 排前，缺失当前值回退 option）、工作区仓库 select（允许仓库来自 `/api/v1/apollo/repos` 缓存，当前值不在列表也追加）、截止时间 select（复用 `renderDeadlineMinutesOptions`，支持默认/任务自定义）；
  - 错误区 `[data-precheck-error]` 与三按钮：「保存并派发」（primary）、「保存」、「仅预览当前填写」。
- 动作由顶层 `handleChatOrgTaskPrecheckAction(action, taskId, panel, preflightOpt)` 处理：
  - `toggle`/`open`：打开时先渲染 `checking` 态并并行拉取仓库列表与预检结果，再按渲染键 `id:status:updatedAt:chatOrgTaskPrecheckVersion` 决定是否重写面板——只要用户没保存/切任务/后端返回更新后的 `updatedAt` 变化，轮询期间草稿与滚动位置不被覆盖；
  - `preview`：`POST /preflight { patch }` 原地更新 `[data-precheck-result]`，不 bump 版本、不重绘表单；
  - `save`：`PATCH /org/tasks/:id { patch }` 成功后更新 `state.chatOrgTaskDetails[id]` 与预检缓存、bump 版本重绘、toast「已保存任务配置」；
  - `save-dispatch`：`POST /org/tasks/:id/dispatch { patch }`，成功则清空 `chatOrgTaskPrecheckOpenId`、把胶囊状态切到 `running`、toast「已派发任务」；若被 409/400 预检拦截，从 `e.body.details.preflight` 回填缓存与结果区、同步状态条 chip、toast「预检未通过，已定位阻断项」并恢复按钮。
- `renderChatOrgTaskDetail` 的 pending 行也加了「预检/配置」按钮（点击先关弹窗再打开内联面板）；旧版弹窗内 dispatch 的 409 预检结果也写入缓存，保持两处入口一致。
- 窄屏（≤760px）媒体查询把表单收成单列，`select`/`input`/`textarea` 与内联面板按钮 `min-height: 44px`，chip `white-space: nowrap`。

### 2.4 i18n 与路由

- `src/http/client/supervisor.js` zh/en 各新增 52 个 `chat.orgTask.*` 预检键（`web-supervisor-i18n.test.ts` 校验 zh/en 键集一致、占位符一致、无空值）。
- `src/http/server.ts` 注册 3 条 bearer 路由：`GET /api/v1/org/tasks/:id/preflight`（`zeus:org:read`）、`POST /api/v1/org/tasks/:id/preflight`（`zeus:org:write`）、`PATCH /api/v1/org/tasks/:id`（`zeus:org:write`）；路由普查 264 → **267（11 公开 + 256 bearer/session）**，组织 API v1 分组 28 → **31**。

## 3. 开发过程中的小迭代记录

1. 前端测试首轮 5 failed / 18 passed：mock `t()` 返回 `key:{...}`，渲染时 `esc()` 会把参数 JSON 中的 `"` 转成 `&quot;`，断言写成了未转义形式；按实际转义后的 HTML 字符串修正断言后通过（行为本身正确）。
2. `chatOrgTaskPrecheckCheckText` 的缺 key 回退依赖真实 `t()` 返回 key 本身，mock `t` 永不返回 key；测试里为回退用例单独使用 `sbRawKey.t = key => key` 的沙箱后再通过。
3. 运行时 VM 测试最初忘记给 `fields.title.value` / `fields.workspaceRepo.value` 赋值就直接断言编辑后的 patch，补上赋值后通过。
4. `npm run typecheck` 报 `fields.title` 等 `possibly undefined`（`noUncheckedIndexedAccess`）：把测试里 `fields` 的 `Record<string, ...>` 改为具体字面量键类型，查询索引处显式断言为 `Record`，typecheck 通过。
5. 真实 8787 首轮脚本 A 断言面板内 `.chat-org-task-precheck-chip.bad` 失败：面板阻断态实际是 verdict 徽章 `.st.bad[data-precheck-verdict="blocked"]`，红色 chip 位于状态条胶囊；修正断言并清理失败产生的临时任务（取消 + 移除 link）后重跑通过。

## 4. 自动化测试与本地门禁

- 新增测试 10 项（4363 → **4373**，文件数 394 不变）：
  - `src/core/org/org-service.test.ts` +3：`pending` 任务预检（坏仓库、员工缺失、chat-only 警告、payload 缺失等）、`updatePendingTask` 归一化与 `TASK_CONFLICT`、dispatch patch 预检拦截不改任务状态；
  - `tests/http-org-worker.test.ts` +1：GET/POST preflight、PATCH task、dispatch 带 patch 成功与带坏 patch 409 的 HTTP 全链路（mock 执行器每次写不同内容避免空提交，轮询失败诊断保留 `.catch`）；
  - `tests/web-supervisor-chat-org-task.test.ts` +6：本地化/verdict 渲染与缺 key 回退、表单字段与转义、strip chip 与 endpoint wiring、运行时 open/preview/save/save-dispatch、409 回填与按钮恢复、必填校验。
- 本地门禁实测：`npm run typecheck` 0 错；`npm run lint` 0 error；`npm test` **394 文件 / 4373 项全绿**；`npm run build` 成功；`tests/doc-consistency.test.ts`、`tests/operator-surface-coverage.test.ts`、`tests/web-supervisor-i18n.test.ts` 全绿；`npm run doc:anchors` 0 drift。无迁移、无新环境变量。

## 5. 真实 8787 端到端验收（桌面 1280×1000 + 窄屏视口 390×844，Playwright 模拟，非物理手机真机）

- 数据备份：实测前备份 SQLite 至 `/Users/jiangfeng/000mycodes-backups/zeus/zeus-pre-dispatch-precheck-20261231.sqlite`（`PRAGMA integrity_check` = `ok`），再构建并 `launchctl kickstart` 重启 8787（`/healthz` 200）。
- 任务群：`cv_545774be-cd59-4964-8a8d-f5f10ffa925a`（「M3 任务群真实使用验收」）；靶仓：`/Users/jiangfeng/000mycodes/git-e2e-test`；白名单外已存在 git 目录用 `/Users/jiangfeng/000mycodes/zeus-landing`。
- 预检接口实测：
  - 新建绑定 `/Users/jiangfeng/000mycodes/zeus-landing` 的 pending 任务 `task-mybcte42-2xxrg`，`GET /preflight` 返回 `ready=false`、blocker `WORKSPACE_REPO_NOT_ALLOWED`；
  - 直接 `POST /dispatch` 返回 **409** `WORKSPACE_REPO_NOT_ALLOWED` 且 `details.preflight` 完整，随后 GET 任务仍是 `pending`；
  - 另建不绑仓库的 chat-only pending 任务，`GET /preflight` 返回 `ready=true`、`mode=chat` 且 warnings 含 `NO_WORKSPACE_CHAT_ONLY`，验证后经 `/cancel` 取消（未挂链接）。
- 页面实测（全程 `.chat-group-mask` 数量恒为 **0**，`pageErrors` 为空）：
  1. 状态条 pending 胶囊显示「预检/配置」与「派发」；点「预检/配置」在状态条下展开 `#chatOrgTaskInlinePrecheck`，显示红色「有阻塞项」verdict 与 `WORKSPACE_REPO_NOT_ALLOWED` 检查行（`基线仓库不在服务端白名单内：/Users/jiangfeng/000mycodes/zeus-landing`），胶囊同步出现红色「1 项阻断」chip（截图 `precheck-01-blocked-panel.png`）。
  2. 内联把工作区改选 `git-e2e-test`、截止时间选 15 分钟、重写 goal/constraints/acceptance，点「仅预览当前填写」：面板转「预检通过」绿色 verdict，各项全部 `✓`（含「工作区仓库可用（/Users/jiangfeng/000mycodes/git-e2e-test）」「截止时间：15 分钟（按任务自定义）」）；DOM 草稿值全部保留，任务状态仍 `pending` 且 `workspaceBaseRepo` 仍为坏仓库（证明预览不落库，截图 `precheck-02-preview-ready.png`）。
  3. 390×844 窄屏下预检面板：4 个可见按钮高度均 44px、`scrollWidth = 390 = innerWidth`、chip `white-space: nowrap`、面板可见（截图 `precheck-06-narrow-390-precheck.png`）。
  4. 点「保存并派发」：内联面板收起，任务状态转 `running`，`workspaceBaseRepo` 已持久化为 `git-e2e-test`、`payload.deadlineMs=900000`，状态条胶囊转「执行中」并弹 toast「已派发任务」（截图 `precheck-03-dispatched-running.png`）。
  5. 真实 doubao 执行约 **70 秒**（outcome 记录 86.6s、exitCode 0）进入 `review`：点击胶囊「查看 diff」，内联验收面板展示变更文件 1 个、提交 1 个、`+precheck = alpha` 与 `+verified via inline dispatch precheck`（截图 `precheck-04-review-inline-diff.png`）；390×844 窄屏复核按钮均 44px、徽章 nowrap、无横向溢出（截图 `precheck-07-narrow-390-review.png`）。
  6. 点「验收合并」并经确认弹窗确认：任务转 `done`，状态条收起为「显示已完成 (11)」，右下角 toast「已验收合并到基线，任务已完成」（截图 `precheck-05-done-merged.png`）。
- 闭环证据：靶仓 `/Users/jiangfeng/000mycodes/git-e2e-test` HEAD 为新 merge commit `cde5d9cc74c956ecffa72dc69edf9d25ab03468f`（合并子提交 `10f6cfcc51c99fe9907741c98c0e77c927d73c01`），`docs/precheck-check.md` 内容实测为 `precheck = alpha\n\nverified via inline dispatch precheck\n`，`git status --short` 为空；数据库 `task-mybcte42-2xxrg` transitions 为 `pending → dispatched/running (09:21:06Z) → review (09:22:32Z) → done (09:22:35Z)`，attempts=1、`workspace_base_repo=/Users/jiangfeng/000mycodes/git-e2e-test`、`review_required=1`。
- 清理：临时 `chat_sessions` 行按 `id_hash` 删除（rowcount=1）；失败探测任务 `task-mybct5y6-0m6q6` 已取消并移除测试 link；`task-myb7of18-046i1` 仍保留在 `review` 供用户亲手验收；临时脚本与临时结果文件已删。
