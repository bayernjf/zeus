# CHAT-EXEC-PRECHECK-01：Execution 升级确认前无副作用预检

日期：2026-12-31
状态：已实现，本地门禁与真实 8787 验收通过（PR #348 已合入 dev）

## 1. 背景与缺口

任务群把讨论升级为 Execution（`kind=execution`）时，此前只在 confirm 阶段校验表单必填、负责人与仓库白名单，随后直接 `materializeExecutionUpgrade` 创建 `pending` 组织任务。派发预检（`OrgService.preflightTask` / `dispatch` 硬门禁）要等到用户之后手动派发才执行；因此人类员工、坏仓库、缺 payload 等阻塞项会等到确认建单并点派发后才暴露，confirm 记录也会落入升级台账。

## 2. 改动

- `src/core/org/org-service.ts`：
  - 从 `createTask` 抽出私有 `normalizeTaskCreateInput(input)`，保持创建行为与校验/归一化语义不变（必填、organization/assignee、workspace 形状、deadlineMs、dependsOn、requiredSkill 等）。
  - 新增 `preflightDraftTask(input)`：复用 `normalizeTaskCreateInput` 构造 `id: 'draft'`、`status: 'pending'` 候选 `OrgTask`，调用与 pending 预检相同的 `evaluatePreflight(candidate, candidate, false)` 返回 `OrgTaskPreflightResult`；零写入、不 acquire worktree、不增任务。
- `src/core/org/chat-upgrades.ts`：
  - `buildChatExecutionTaskPayload` 的 `upgrade` 入参放宽为 `Pick<ChatUpgrade, 'id' | 'conversationId' | 'rationale' | 'messageIds'>`，允许草案预检复用同一 payload 构造器而不伪造完整 upgrade 行。
- `src/http/chat-v1.ts` / `src/http/server.ts` / `src/http/org-v1.ts`：
  - 新增会话级只读路由 `POST /api/v1/chat/conversations/:id/execution-preflight`（`preHandler: requireChatPrincipal`，task_group owner + principal/CSRF）：复用 `validateChatExecutionForm`（同 confirm 字段/负责人/仓库校验），通过 `deps.org.preflightDraftTask(draftExecutionTaskInput(...))` 预检，返回 `{ preflight, form }`；不创建 upgrade、task、link，不写审计；非法表单 400 `CHAT_UPGRADE_EXECUTION_INVALID`，无权限 401/403，组织服务未装配 503。
  - `confirmChatExecutionUpgradeRoute` 在所有幂等/状态/冲突检查之后、`materializeExecutionUpgrade` 之前调用 `preflightDraftTask(executionUpgradeTaskInput(...))`；不通过时用共享 `sendPreflightBlocked` 返回 4xx + `details.preflight`，upgrade 保持 `requested`/`failed`，不创建 task/link；通过后才 materialize。
  - 导出 `sendPreflightBlocked` 供 chat HTTP 层复用，保持 `org-v1.ts` 与 chat 拒绝响应结构一致。
- `src/http/client/supervisor.js` / `web/supervisor/index.html`：
  - 新增升级表单预检状态：`chatUpgradeExecutionFormFromFields` / `chatUpgradeExecutionFormFrom`、按表单签名缓存 `chatUpgradePrecheckKey` / `chatUpgradePrecheckEntry`、渲染 `renderChatUpgradePrecheckHtml`（复用 `renderChatOrgTaskPrecheckResultHtml` 展示逐项 checks）。
  - 创建 Execution 升级：提交前强制调用预检（`preflightUpgradeForm('create', ..., { force: true })`）；阻断或请求失败时完全不 POST `/upgrades`，保留表单并展示错误与结构化阻塞项。字段 `change` 时自动预检。
  - 已有 `requested`/`failed` Execution 卡片：弹层打开时 `ensureUpgradePrechecks()` 自动预检，字段 `change` 自动重拉，提供「预检」按钮（`data-upgrade-preflight`）；点击确认/重试确认时强制重新预检，未通过不 confirm；confirm 若因竞态仍返回 `details.preflight` 则缓存为 blocked 并刷新展示。
  - 预检缓存按表单签名失效，切会话清空；zh/en i18n 各 +5 键（`chat.upgrade.precheck` / `precheckHint` / `precheckReady` / `precheckBlocked` / `precheckFailed`）；窄屏预检盒与 verdict 样式适配。
- 无迁移、无新环境变量；路由 267 → **268（11 公开 + 257 bearer/session）**，办公室对话分组 26 → **27**，zh/en i18n 各 +5 键。
- 测试 +4（4377 → **4381**，文件 394 不变）：
  - `src/core/org/org-service.test.ts` +1：`preflightDraftTask` 有效草稿 ready 且 deadline 生效 / chat-only warning / 不增任务；human 员工触发 `EMPLOYEE_HUMAN`；坏仓库触发 `WORKSPACE_REPO_NOT_ALLOWED` 且不 acquire；非法 deadline 抛 `VALIDATION_FAILED`；全程任务数不变。
  - `tests/http-chat-task-group.test.ts` +2（memory/sqlite `describe.each`）：owner 预检 200 返回 `taskId='draft'` 与 deadline 回显且不落 upgrade/task；human owner 预检 ready=false 含 `EMPLOYEE_HUMAN`，confirm 返回 400 `VALIDATION_FAILED` + `details.preflight.blockers[EMPLOYEE_HUMAN]` 且 upgrade 仍 requested、无 task/link；非法表单 400 `CHAT_UPGRADE_EXECUTION_INVALID`；participant 403；无会话 401；随后有效 confirm 201 创建任务。
  - `tests/web-supervisor-chat-upgrades.test.ts` +1：预检各状态渲染、过期表单缓存隐藏；并扩展 markup/契约断言（预检盒、预检按钮、新路由、自动预检与字段 change 监听）。
  - `tests/web-supervisor-chat-org-task.test.ts`：仅将两条旧断言从已移除的 `upgradeFieldValue(...)` 字面串更新为 `chatUpgradeExecutionFormFrom(...)` / 新字段抽取 helper，不含新增测试数。

## 3. 本地门禁

- `npm run typecheck` 通过；`npm run lint` 0 error / **1437 warning**（与基线一致）；`npm test` **394 文件 / 4381 项全绿**；`npm run build` 通过。
- `tests/doc-consistency.test.ts`、`tests/operator-surface-coverage.test.ts`、`tests/web-supervisor-i18n.test.ts` 全绿；`npm run doc:anchors` 0 drift。

## 4. 真实 8787 验收（只读，未写入任务/升级/链接）

- 备份真实库：`/Users/jiangfeng/000mycodes-backups/zeus/zeus-pre-exec-preflight-20261231-201214.sqlite` 与 `.env`（0600，`PRAGMA integrity_check=ok`）；验收前计数 conversations 10 / chat_upgrade_requests 10 / chat_conversation_links 15 / org_tasks 82（cancelled 6 / done 33 / failed 20 / pending 10 / review 13）。
- 用 feature 分支 `npm run build` 后 `launchctl kickstart -k` 重启 8787，PID `47186 → 86837`，`/healthz` 200。
- API 只读实测（owner 登录后，任务群 `cv_545774be-cd59-4964-8a8d-f5f10ffa925a`）：
  - `POST /api/v1/chat/conversations/:id/execution-preflight` 选人类 owner `emp-mxn2asat-n94o` → 200，`ready=false`、blockers `EMPLOYEE_HUMAN`、warnings `NO_WORKSPACE_CHAT_ONLY`、`taskId=draft`、`form.deadlineMs=300000`；
  - 选 active agent `emp-mxmmeq80-3fuw` → 200，`ready=true`、仅 warning `NO_WORKSPACE_CHAT_ONLY`；
  - 无 cookie → 401；空 goal → 400 `CHAT_UPGRADE_EXECUTION_INVALID`；
  - 全程数据库四表计数不变（10 / 10 / 15 / 82）。
- Playwright 真实页面实测（桌面 1280×1000 + 窄屏 390×844；登录账号见本机备份目录，不进文档）：
  - 打开任务群升级弹层 → 选择 Execution → 填写标题/目标/约束/验收、勾选来源消息、填理由并选人类 owner：字段 change 自动触发预检，预检盒显示 blocked verdict 与 `EMPLOYEE_HUMAN:error`（其余 `DEPENDENCIES_OK` / `PAYLOAD_OK` / `DEADLINE_DEFAULT` ok、`NO_WORKSPACE_CHAT_ONLY` warning）；
  - 点「提交升级」被硬拦截：错误区与 toast 均显示「预检未通过，已阻止提交；请修正阻塞项后再确认。」，弹层保持打开、表单保留，全程 **0 次** `POST /upgrades` 请求（网络监听），真实库无新增 upgrade/task/link；
  - 切换为 active agent `emp-mxmmeq80-3fuw` 自动重新预检：显示 ready verdict，checks 含 `ASSIGNEE_OK`、`SOP_OK`、`NO_WORKSPACE_CHAT_ONLY`（warning）；
  - 桌面与窄屏 0 pageerror；窄屏 `documentElement.scrollWidth = body.scrollWidth = innerWidth = 390`、对话框 `scrollWidth == clientWidth`（0 横向溢出）、预检盒可见宽 316px、提交按钮高 44px；桌面预检盒宽 566px、按钮高 44px。
- 清理与保护：删除本次验收产生的 3 条临时 `chat_sessions` 登录会话；全程未触碰 `task-myb7of18-046i1`（保持 `review`）；临时脚本与截图已删除；真实库四表计数恢复为 10 / 10 / 15 / 82。
- 说明：真实库现有 7 条 Execution 升级均为 `completed`，没有 `requested`/`failed` 卡片可供页面自动预检；该分支由 `tests/web-supervisor-chat-upgrades.test.ts` VM 用例覆盖打开自动预检、字段变更重拉与「预检」按钮强制刷新。
