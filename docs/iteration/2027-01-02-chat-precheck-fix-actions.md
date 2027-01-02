# CHAT-PRECHECK-FIX-01：预检阻塞项直达修复指引（依赖任务 + 员工技能）

- 日期：2027-01-02
- 状态：已实现并发布；本地门禁、隔离 8789 桌面/手机 UI 验收通过，PR #357 已合入 `main`（合并提交 `5b6d8e02`），真实 8787 已重建重启。

## 1. 背景与缺口

- 任务群预检已能展示 `TASK_BLOCKED` / `SKILL_UNRESOLVED` 等阻断码与 i18n 文案，但只显示文本：`TASK_BLOCKED` details 仅带 `blockedBy` ID 列表，无法告诉用户依赖任务标题、状态，也没有入口打开依赖任务；`SKILL_UNRESOLVED` 仅带参数 `msg` / `name`，无法定位到具体员工配置。
- 本轮按 deferred **#54「预检阻塞项直达修复指引」** 把高价值阻断项从“只读提示”补成“可执行修复入口”，同时保持原始阻断码、i18n 文案与权限/对象存在性降级。

## 2. 改动

- 后端 `src/core/org/org-service.ts` `evaluatePreflight`：
  - `TASK_BLOCKED` 的 `details` 从 `{ blockedBy }` 扩展为 `{ blockedBy, blockedTasks }`；`blockedTasks` 仅包含同组织、当前用户可读取的依赖任务 `{ id, title: title || id, status }`，缺失或跨组织依赖只保留在 `blockedBy` ID 列表，不泄露标题/状态。
  - `SKILL_UNRESOLVED` 的 `assigneeCheck.details` 增加 `{ employeeId, organizationId, employeeName }`，原有 `params: { msg, name }`、message、orgCode、retryable 均保留。
- 监督台 `src/http/client/supervisor.js`：
  - zh/en 各新增 10 个 i18n 键：`chat.orgTask.precheck.fixTaskLabel`、`fixTaskAria`、`fixDependency`、`fixDependencyMissing`、`fixDependencyStatusMissing`、`fixOpenTaskUnavailable`、`fixEmployee`、`fixEmployeeHint`、`fixEmployeeUnavailable`、`availableAgents`。
  - 新增 `chatOrgTaskLinkedInConversation(conversation, taskId)`，判断当前会话 `links` 是否存在 `kind === 'org_task' && objectId === taskId`。
  - 新增 `chatOrgTaskPrecheckCheckFixHtml(check)`：仅处理 `severity === 'error'` 的阻断项，所有标题/状态/文本安全转义。`TASK_BLOCKED` 从 `details.blockedBy`（兼容 `params.ids` 逗号拆分）取依赖 ID，优先使用 `details.blockedTasks`、回退 `state.chatOrgTaskDetails`；依赖在当前会话已链接时渲染带 `data-precheck-fix-task` 的按钮（`aria-label`/`title` 用 `fixTaskAria`），缺失或无权限时渲染 `fixDependencyMissing` 文本且无按钮；`SKILL_UNRESOLVED` 有 `details.employeeId` 时渲染 `data-precheck-fix-employee` + `data-precheck-fix-employee-org` 按钮，并从 `state.chatEmployees` / `state.orgEmployees` 收集同组织 `type === 'agent'`、未 disabled 的候选（排除当前员工，最多 3 个）展示 `availableAgents` 建议；缺少 `employeeId` 时渲染 `fixEmployeeUnavailable` 且无按钮。
  - `renderChatOrgTaskPrecheckResultHtml` 的 check 文本容器改为 `<span class="chat-org-task-precheck-text">原文本 + fixHtml</span>`，保留 `data-check-id` / `data-check-severity` / `data-check-code`；修复条使用 `<span class="chat-org-task-precheck-fix">` 避免 span 内嵌块级元素。
  - 新增 `openChatOrgTaskPrecheckFixTask(taskId)`：空 ID 或未链接时 toast `fixOpenTaskUnavailable` 并返回 `false`；已链接时 `await openChatGroupDialog({ taskId })`，异常同样 toast 返回 `false`。
  - 新增 `openChatOrgTaskPrecheckFixEmployee(employeeId, organizationId)`：空 ID 直接 toast 降级；设置 `state.orgEmployeeFixTarget = { id, orgId }`；不在 org 视图时，若 `location.hash === '#/org'` 或 `location` 未定义则返回 `loadOrg()` 的布尔结果，否则设置 `location.hash = '#/org'` 并返回 `true`；已在 org 视图直接 `return loadOrg()`。
  - 新增 `consumeOrgEmployeeFixTarget()`：取出并清空 target，在 `state.orgEmployees` 与 `state.orgOrgs` 中校验员工与组织存在，找不到则 toast `fixEmployeeUnavailable` 返回 `false`；找到后启动 `openOrgEmployeeDialog(emp.organizationId, emp)`（不 await 弹窗 Promise，避免阻塞 `loadOrg`/`loadRoster`，异常降级 toast）并返回 `true`。
  - `state` 新增 `orgEmployeeFixTarget: null`；`loadOrg()` 成功末尾 `await consumeOrgEmployeeFixTarget(); return true;`，catch 若存在 target 则清空并 toast `fixEmployeeUnavailable` 返回 `false`，成功路径返回 `true`。
  - 三处事件委托接入：`#chatOrgTaskInlinePrecheck` click 优先处理 `data-precheck-fix-task` / `data-precheck-fix-employee`；`openChatOrgTaskRetryDialog` 的 `retryMask` click 先关闭弹窗再执行入口；`openChatGroupDialog` 的 mask click 参照 `sourceJump` 先 `close()` 再执行入口。
- 样式 `web/supervisor/index.html`：新增 `.chat-org-task-precheck-text`、`.chat-org-task-precheck-fix`、`.chat-org-task-precheck-fix-item`、`.chat-org-task-precheck-fix-text`、`.chat-org-task-precheck-fix-hint` / `.missing`；`@media (max-width: 760px)` 将 `.chat-org-task-precheck-fix .btn` 的 `min-height` 提到 `44px`。
- 无新路由（268 不变）、无迁移、无新环境变量。

## 3. 测试

- `src/core/org/org-service.test.ts`：扩展 `makePreflightService` 支持 `withWorkspace` 与自定义 skills，新增 `emp-skill` 员工（profile runtime codex、skills `['missing-skill']`）；断言 `blockedTasks` 带同组织依赖标题/状态、依赖缺失仅 `blockedBy` 留 ID 且 `blockedTasks=[]`、跨组织依赖不进入 `blockedTasks`、`SKILL_UNRESOLVED.details` 命中 `{ employeeId, organizationId, employeeName }`。
- `tests/web-supervisor-chat-org-task.test.ts`：为 VM sandbox 注入默认 state 并导出新函数；新增 `CHAT-PRECHECK-FIX-01 actionable preflight blockers` 2 个用例（文件 32 项），覆盖渲染与转义、已链接按钮、未链接无按钮、缓存回退、缺失依赖降级、技能入口与同组织 active agent 过滤、legacy 降级、zh/en i18n 非空、静态 HTML 三处接线与 44px CSS；VM 路由覆盖已链接打开、未链接/空/异常 toast、员工 target + `#/org`、consume 打开编辑弹窗、缺失/org 不匹配/空 id 降级 toast、已在 org 直接 `loadOrg`。
- 全量：**394 文件 / 4389 项**（4387 → 4389，+2）。

## 4. 本地门禁

- `npm run typecheck` 通过。
- `npm run lint` **0 error / 1434 warning**（与基线一致）。
- `npm test` **394 文件 / 4389 项全绿**。
- `npm run build` 通过。
- `npm run doc:anchors` 0 drift。

## 5. 隔离 8789 UI 验收

- 从真实库备份复制隔离副本到 `/tmp/zeus54-accept/zeus.sqlite`，仅在副本把员工 `emp-mxmmeq80-3fuw`（doubao）的 `skills_json` 改为 `["ghost-54"]`，并往会话 `cv_545774be-cd59-4964-8a8d-f5f10ffa925a` 新增临时任务：`task-54-accept-dep`（pending，标题 `#54 依赖 <b>任务</b>`，负责人 `emp-mxmmeq80-ovwk`）、`task-54-accept-blocked`（pending，dependsOn dep）、`task-54-accept-skill`（pending，负责人 `emp-mxmmeq80-3fuw`）、`task-54-accept-missing`（pending，dependsOn `task-ghost-54`）、`task-54-accept-fail`（failed，dependsOn dep，用于重试弹窗入口）；真实库未写入临时任务。
- 桌面 1280×1000（Playwright 登录隔离服务）：
  - 内联预检原始码 `TASK_BLOCKED` 保留，文案显示 `依赖任务：#54 依赖 <b>任务</b>（待派发）` 为纯文本、未生成 `<b>` 注入元素；`查看依赖任务` 按钮 aria 正确；点击后关闭预检并打开 `.chat-group-dlg`，聚焦/渲染 `[data-org-task-host="task-54-accept-dep"]` 任务详情。
  - 缺失依赖显示 `依赖任务不可用：task-ghost-54（不存在或无权查看）` 且无修复按钮。
  - 技能任务保留 `SKILL_UNRESOLVED` 并显示 `去修改员工技能`；点击后跳转 `#/org` 并打开 `.org-dlg`（标题 `编辑员工 doubao`，正文含失效技能 `ghost-54`），取消关闭正常。
  - 重试弹窗路由：`data-org-task-strip-retry-edit` 打开编辑重试弹窗并自动预检，显示 `TASK_BLOCKED` 与修复按钮；点击修复按钮后 `.retry-edit-mask` detached，出现聚焦 `task-54-accept-dep` 的 `.chat-group-dlg`。
  - 群弹层路由：`[data-org-task-precheck]` 点击后关闭群弹层并打开内联预检，再点修复按钮打开聚焦依赖任务弹层；桌面 0 pageerror。
- 手机 390×844（`hasTouch`、`deviceScaleFactor=2`）：依赖按钮与员工按钮高度均实测 `44px`、均在视口内，`scrollWidth == clientWidth == 390` 无横向溢出；依赖任务弹层与员工编辑弹层（约 358×820）均在视口内；手机 0 pageerror。
- 清理：隔离 8789 已停止，`/tmp/zeus54-accept` 已删除。

## 6. 发布收口

- 原子提交：`e53ad2b9 feat(chat): surface preflight blocker fixes`（3 文件）、`260974fc test(chat): cover preflight blocker fix entries`（2 文件）；已推送 `dev`。
- PR #357（`feat(chat): add preflight blocker fix actions`）检查 18/18 SUCCESS / CLEAN，已用 merge commit 合入 `main`（`5b6d8e020b17cf42588923422f475ab676a9364b`）；`main` push CI 运行 `53286760202` 9/9 成功。
- 合并后备份：`/Users/jiangfeng/000mycodes-backups/zeus/zeus-post-precheck-fix-main-20270102-185151.sqlite` 与同名 `.env`（0600；`PRAGMA integrity_check=ok`；`org_tasks` 84 / `chat_sessions` 9 / `conversations` 10 / `chat_upgrade_requests` 10 / `chat_conversation_links` 15 不变；保护任务 `task-myb7of18-046i1` 保持 `review`）；integrity check 产生的伴生 `.sqlite-wal` / `.sqlite-shm` 已清理。
- 收口重建与探测：从 `main` 用 Node v22.23.4 重建 `dist`，`launchctl kickstart -k` 重启 8787（PID 21710 → 28730）；首次启动竞态后复测 `/healthz` `/` `/supervisor` `/board` `/scheduled` 均 200，下发 `/supervisor` HTML 含 `data-precheck-fix-employee` 与 `.chat-org-task-precheck-fix .btn { min-height: 44px; }` 标记。
