# 任务群按任务截止时间与失败重试编辑（CHAT-P2-01）

日期：2026-12-31  
分支：`dev`（本地提交，未 push / 未建 PR）  
前置切片：`docs/iteration/2026-12-31-chat-org-task-workspace.md`（CHAT-WS-01，本地提交 `8fbe28d9`..`26248e9b`）

## 1. 背景与目标

M3 体验闭环后，组织任务截止时间只由环境变量 `ZEUS_ORG_TASK_DEADLINE_MS`（默认 600000ms，10 分钟）统一控制，按任务调整必须修改 `.env` 并重启服务；失败任务的「重新派发」只能 `{ retry: true }` 原样重开，宽泛旧任务（如超时 failed 的 `task-my8zv9r4-0wt2p`）原样重跑容易再次超时。本切片实现两个可独立验收的小能力：

1. Execution 升级表单按任务选择截止时间，持久化到 `task.payload.deadlineMs` 并覆盖任务执行预算。
2. `failed` 任务重试前可修改标题、目标、约束、验收标准与截止时间后再派发，不要求重开 `.env`。

## 2. 实现设计

### 2.1 任务级截止时间（存储在 `task.payload.deadlineMs`）

- 选择 `payload` 而非 `OrgTask` 顶层列：`payload` 是 JSON 列，`store.putTask` 整体持久化，0 数据库迁移；旧任务无 `deadlineMs` 字段时自然回落到 `this.taskDeadlineMs`（`ZEUS_ORG_TASK_DEADLINE_MS`）。
- 校验函数 `validateTaskDeadlineMs(value)` 定义在 `src/core/org/execution/backoff.ts`：合法值 `undefined` / `null` / `''`（不设置）或整数 `1000 <= v <= MAX_ORG_TASK_DEADLINE_MS`（86400000ms，24h），导出 `MIN_TASK_DEADLINE_MS = 1000`。合法返回 `null`，非法返回错误说明字符串。
- `OrgService.createTask`：
  - 从 `input.deadlineMs !== undefined ? input.deadlineMs : payloadObj?.deadlineMs` 取值并校验；非法抛 `OrgServiceError(EC.VALIDATION_FAILED, ...)`。
  - 不修改调用方 `payload` 原对象引用，写入新的 `normalizedPayload = { ...payloadObj, deadlineMs }`。
  - 显式传 `input.deadlineMs` 但 `payload` 非非数组对象时抛 `VALIDATION_FAILED`。
- 执行预算：`runClaimed` 调 `runTask` 时传 `deadlineMs: this.effectiveTaskDeadlineMs(task)`（`effectiveTaskDeadlineMs` 校验 `payload.deadlineMs` 合法则用之，否则回落 `this.taskDeadlineMs`）。由于 `runner.ts` 的 `ctx.remainingMs` 由该 `deadlineMs` 计算，且 `ChatOrgTaskExecutor` 子进程超时取 `Math.max(1, Math.min(this.options.timeoutMs ?? ctx.remainingMs, ctx.remainingMs))`，所以修改 `runTask` 的 `deadlineMs` 一处即可同时约束 runner 总预算与 chat spawn 超时，无需改动 `chat-executor.ts`。

### 2.2 Execution 表单 `deadlineMinutes` 透传链

- `ChatUpgradeExecutionForm`（`chat-store.ts`）新增 `deadlineMs?: number`；`sqlite-chat-store.ts` 3 处与 `chat-store.ts` 2 处序列化/反序列化白名单同步透传（紧邻 `workspaceRepo`）。
- `chat-upgrades.ts`：`parseChatExecutionConfirmation` 接受 `number` 或非空数字字符串（`Number()` 后走 `validateTaskDeadlineMs`），空串/`null`/`undefined` 视为不设，非法返回 `{ ok: false, message }`（HTTP 层返回 400 `CHAT_UPGRADE_EXECUTION_INVALID`，不会落入 `createTask` 的 500 包装）；`sameChatExecutionForm` 按 `(a.deadlineMs ?? 0) === (b.deadlineMs ?? 0)` 比较，保证二次 confirm 同表单幂等、改表单 409；`buildChatExecutionTaskPayload` 非空写入 `payload.deadlineMs`。
- `chat-v1.ts` `materializeExecutionUpgrade` 调 `createTask` 时显式传 `deadlineMs`。
- 前端 `supervisor.js`：helper `renderDeadlineMinutesOptions(selectedMs)`（预设 `[5, 10, 15, 20, 30, 60, 120, 240]` 分钟 + 首项「默认（使用服务配置）」；自定义非预设分钟自动插入排序并选中），定义在 `renderChatUpgradeSection` 与 `openChatGroupDialog` 之间，确保前端 VM 测试切片区间可访问。创建面板与 Execution 详情卡片表单各增加 `data-upgrade-field="deadlineMinutes"` 下拉，提交时 `Number(minutes) * 60000` 写入 `form.deadlineMs`（默认项不发送该字段）。

### 2.3 失败任务带补丁重试

- 类型 `RetryOrgTaskPatch`（`types.ts`）：`{ title?: string; goal?: string; constraints?: string; acceptance?: string; deadlineMs?: number | null }`。
- `OrgService.retryTask(taskId: string, patch?: RetryOrgTaskPatch)`：
  - 非 `failed` 抛 `EC.TASK_CONFLICT`；`patch === undefined` 走原 `reopenForPipeline`（note `'pipeline retry'`），完全保持旧调用方行为。
  - 文本字段校验：`title` trim 非空且 ≤200；`goal/constraints/acceptance` trim 非空且 ≤2000（与 `CHAT_UPGRADE_EXECUTION_TEXT_MAX_CHARS` 对齐）。`goal/constraints/acceptance/deadlineMs` 任一存在要求 `task.payload` 为非数组对象。
  - `deadlineMs: null` 删除 `payload.deadlineMs`（回落服务默认）；`deadlineMs` 为数字则校验后写入。
  - `patch.title` 同时更新 `task.title` 与 `payload.title`（`parseChatOrgTaskPayload` 每次从 `payload` 读取字段，二者需同步）。
  - 先完成全部校验再调 `reopenForPipeline(task, note, { title, payload })`，非法补丁抛出异常时任务保持 `failed` 不变（原子性）；重开时清空 actionStore、result/error/failedKind/outcome/runId/decisionId；worktree 字段 `workspacePath` 仅对非 chat 任务且目录仍存在时保留，chat 任务重开前先经 `settleWorkspace` 尝试释放残留目录且不继承旧 `workspacePath`（避免下次派发复用脏 worktree）。
- HTTP `dispatchTaskRoute`（`src/http/org-v1.ts`）：body 扩展为 `{ retry?: boolean; patch?: RetryOrgTaskPatch }`。`retry && patch` 非非数组对象时直接回 400 `{ code: 'VALIDATION_FAILED', retryable: false }`；`reopenFailed()` 在同步与 worker 两条路径中均调用 `org.retryTask(id, retryPatch)`，`sendOrgError` 把 `VALIDATION_FAILED` 映射为 400、`TASK_CONFLICT` 映射为 409。仅 `retry === true` 且当前任务为 `failed` 时才触发重开（与非重试 `dispatch` 对非 pending 幂等返回的原行为一致）。
- 前端「修改后重试」弹窗：
  - failed 任务详情在「重新派发」旁新增 `data-org-task-retry-edit` 按钮；详情卡有任务级 `deadlineMs` 时显示 meta「截止时间：{m} 分钟（任务级）」。
  - 点击后先 `GET /api/v1/org/tasks/:id` 拉最新任务，非 `failed` 则 toast 不弹窗。
  - 独立弹窗 `.dlg-mask.retry-edit-mask` append 到 `document.body`（避免群信息弹层 `updateChatOrgTaskHost` 重绘 `innerHTML` 时丢失用户输入）；z-index 设为 88（高于群信息弹层 60/80，低于 confirm 弹窗 90），群信息弹层 `close()` 同步清理未关闭的重试弹窗，支持 Escape（无 confirm 弹层时）与点击遮罩关闭。
  - 预填 `task.title`、`payload.goal/constraints/acceptance`（仅 `typeof payload.goal === 'string'` 时显示三项，普通非 chat 任务只显示标题与截止时间）与 `payload.deadlineMs` 对应下拉。
  - 必填校验使用专用 i18n `chat.orgTask.retryNeedFields`（真实截图走查时发现原复用 `chat.upgrade.needExecution` 提示含「负责人」，而重试弹窗无负责人字段，已修正）；前端本地校验或后端 400 失败均在 `[data-retry-error]` 内显示并恢复提交按钮，保留用户输入。
  - 提交 `POST /api/v1/org/tasks/:id/dispatch` `{ retry: true, patch }`（默认截止时间项发送 `deadlineMs: null` 以清除旧覆盖），成功后关弹窗、`updateChatOrgTaskHost` + toast + 恢复轮询。
  - 新增 zh/en i18n 共 11 键（`chat.upgrade.deadline*` 3 键 + `chat.orgTask.*` 8 键）。

## 3. 测试与质量闸门

- 新增测试 8 项（不新增测试文件，文件数保持 394）：
  - `src/core/org/org-service.test.ts`（+3）：`validateTaskDeadlineMs` 边界；`createTask` 写入 `deadlineMs` 且 `dispatch` 时 `ctx.remainingMs` 受任务级预算约束（≤20000ms 而非默认 60000ms）、不改原 payload 引用、非法值抛错；`retryTask` 带 patch 修改与持久化、`null` 清除覆盖、无 patch 原行为、非 failed 冲突、8 类非法 patch 原子拒绝。
  - `src/core/org/chat-upgrades.test.ts`（+1）：`deadlineMs` parse（number/字符串/空值/非法）、`sameChatExecutionForm` 比较、`buildChatExecutionTaskPayload` 序列化。
  - `tests/http-chat-task-group.test.ts`（Memory/SQLite 各 +1，计 2）：Execution confirm 非法 `deadlineMs` 400 `CHAT_UPGRADE_EXECUTION_INVALID` 且不建任务、合法 300000ms 建 pending 任务、同表单二次 confirm 200 duplicate 幂等、改 deadline 409、直建任务非法 deadline 400。
  - `tests/http-org-worker.test.ts`（+1）：真实 TaskWorker + HTTP 下 failed 任务 4 类非法 patch 请求 400 且任务保持 failed 原标题不变，随后 `{ retry:true, patch }` 修改标题/目标/25s 截止时间返回 202 并真实重跑至 `done`。
  - `tests/web-supervisor-chat-org-task.test.ts`（+1，另扩展既有 i18n 键数组）：`renderDeadlineMinutesOptions` 默认/预设/自定义 45 分钟插入选中、`renderChatOrgTaskDetail` 重试编辑按钮与截止时间 meta、表单下拉存在、弹窗 DOM/事件/API 接线与中英 i18n 11 键完整。
- 全量验证（Node v22.23.4）：
  - `npm run typecheck`：通过（0 error）。
  - `npm test`：`394` 文件 / `4349` 项全部通过（P1 基线 `394` / `4341` + 8）。
  - `npm run lint`（`eslint .`）：`0 errors, 1425 warnings`。逐文件用 `eslint --stdin` 对比 HEAD 与工作区的 warning 数完全一致（本轮净增 0；1424 为 P1 历史文档记录值，与 HEAD 实测 `eslint .` 差 1，此处如实记录实测值）。
  - `npm run build`（Node v22.23.4）：通过，`dist` 与前端 bundle 已更新并部署到本机 launchd 服务。
  - 文档活基线（README、checklist 两处、handoff 三处）已从 4341 同步至 4349（文件数 394 不变）；`docs/feature-inventory.md` 升 v1.65（路由数仍 264，`operator-surface-coverage` 通过），无新迁移、无新 env。

## 4. 真实 8787 验收

- 备份：重启前 `VACUUM INTO` 在线备份至 `~/000mycodes-backups/zeus/zeus-pre-chatp2-20261231-102707.sqlite`（`PRAGMA integrity_check` = `ok`），并备份 `.env`（0600）。
- 重启：Node v22.23.4 执行 `npm run build` 后 `launchctl kickstart -k gui/$(id -u)/com.bayjf.zeus.tier0.serve`；`/healthz`、`/`、`/supervisor`、`/board`、`/scheduled` 全部 200，served `/supervisor` 含新前端标记。
- 登录方式：未修改 owner 密码，使用 `newChatSession()` 为已有 `local_owner`（`michael`）签发临时 session 写入 `chat_sessions`，Playwright 注入 `zeus_chat_session` / `zeus_chat_csrf` cookie 与 `zeus-supervisor-conn` localStorage。验收完成后已执行删除（`deleted temp sessions: 1`）并清理临时凭证文件与脚本。
- 桌面 1280×960（场景 A：按任务截止时间）：
  - 群信息升级表单选 Execution、截止时间 `5 分钟`、负责人 `doubao (tst3)`，提交自动 confirm 创建 `task-myay3673-083oo`：初始 `pending`，`payload.deadlineMs = 300000`（未改 `.env`，服务默认仍为 10 分钟）。
  - 详情卡正确显示「截止时间 5 分钟（任务级）」；UI 点击「派发」后真实 doubao 执行 `64.33s` 完成，`status = done`，`payload.deadlineMs` 保持 `300000`，UI 卡片状态 `done`，`pageerror = 0`。
- 移动视口 390×844（Playwright `isMobile:true, hasTouch:true` 模拟，非物理手机真机）（场景 B：修改后重试旧超时任务）：
  - 对真实库历史超时 failed 任务 `task-my8zv9r4-0wt2p`（原「M3 任务群真实使用验收与双端体验记录」，600s 超时 failed）点击「修改后重试」（按钮实测高 `44px`、宽 `86px`）。
  - 弹窗正确预填原 title 与 goal；弹窗位置 left 16 / right 374，完整落在 390px 视口内，页面横向溢出 0。
  - 先验证输入保留：填好新 goal 后清空 title 点「保存并重新派发」，弹窗显示红色必填提示且不关闭、goal 输入保留；随后填写新标题 `M3 清单输出（修改后重试验收）`、收窄后的 goal、约束、验收标准与截止时间 `15 分钟` 后提交。
  - 弹窗关闭，任务立即重跑并进入 `done`；持久化字段验证：`title` 为新标题、`payload.goal` 为新目标、`payload.deadlineMs = 900000`（15 分钟），旧 error 清空，UI 详情卡 `done` 且显示 15 分钟截止时间；页面横向溢出 0，`pageerror = 0`。
  - 该历史超时任务经本次「修改后重试」已收敛为 `done`。
- 截图素材（git 忽略目录 `materials/`）：
  - `materials/zh/org-task-deadline-retry-2026-12-31/desktop-01-deadline-form.png`
  - `materials/zh/org-task-deadline-retry-2026-12-31/desktop-02-deadline-task-done.png`
  - `materials/zh/org-task-deadline-retry-2026-12-31/mobile-01-retry-dialog.png`
  - `materials/zh/org-task-deadline-retry-2026-12-31/mobile-02-retried-done.png`

## 5. 边界与后续

- 截止时间预设粒度为分钟（最小 5 分钟预设，后端最小允许 1 秒 = 1000ms；API 可直接传秒级毫秒数）。非预设的自定义分钟在重试弹窗下拉中会动态保留为选项。
- 非 chat 任务（无 `payload.goal`）「修改后重试」弹窗只编辑标题与截止时间；如后续需要编辑非 chat payload 其他字段，需按任务类型扩展表单 schema。
- 本机移动视口验收使用 Playwright 设备模拟，未在物理 iPhone/Android 真机上复测。
- 本地 `dev` 提交未 push、未建 PR；`dev → main` 合并发布仍需用户明确授权并遵守 `../bayjf/docs/GIT-CONVENTION.md` §9 发布流程（见本仓 `AGENTS.md` 全局 Git 规范节）。

## 6. 交叉加固：chat 代码任务重试的 worktree 残留隔离（2026-12-31 追加）

发布后交叉走查 P1（worktree）× P2（重试）组合时发现一个边缘但真实的状态残留问题：

- `settleWorkspace` 对清理失败做了 `try/catch` 容错（注释「leave the directory for manual inspection」），当 `git worktree remove` 与兜底删除均失败时，磁盘目录仍在、`task.workspacePath` 也未清除。
- 原 `reopenForPipeline` 只检查 `workspacePath && existsSync(workspacePath)` 就把路径写回新任务；下一次 `dispatch` 看到 `existing.workspacePath` 存在便直接复用该目录而不重新 `acquire`。
- 该「保留旧 worktree」语义原本面向多步 DAG 流水线（重跑会重置到已完成前缀 commit），但 chat 代码任务为单次执行、重跑不做 git reset，会直接在残留未提交改动/半截文件上继续修改，导致二次产物混入旧改动。

修复（仅改动 `org-service.ts` 的 `reopenForPipeline`）：

- 以与 `RoutingOrgTaskExecutor` 完全相同的条件识别 chat 任务（`payload.system === 'chat'` 或 `payload.source === 'chat_task_group'`）。
- chat 任务重开（含 `retryTask` 带补丁重试、无补丁重试及 `reopenTask`）前，先调用 `this.settleWorkspace(task)` 再尝试释放一次残留目录，并在新任务对象中**不写回旧 `workspacePath`**。下次 `dispatch` 自然走 `workspaces.acquire` 从基线 HEAD 签出干净 worktree。
- 非 chat 任务完全保留原 `existsSync(workspacePath)` 继承逻辑，DAG 前缀续跑行为不变。
- 同步修正上文把字段 `workspacePath` 误写为 `worktreePath` 的笔误。

验证：

- `src/core/org/org-service.test.ts` 新增 1 项确定性测试（fake `release` 对残留目录始终抛错，确保测试不依赖目录恰好被删掉）：chat 任务带残留脏目录失败后重试，重开结果不含 `workspacePath`，随后 `dispatch` 触发新的 `acquire` 且 executor 拿到新目录；同用例对照非 chat 任务重试仍保留原 `workspacePath`。
- 全量测试更新为 **394 文件 / 4350 项**（+1），文件数不变；`npm run doc:anchors` 161 个锚点 0 漂移。

**8787 真实交叉实测（2026-12-31）**：

- 任务 `task-myb0hjzn-0w2om` 绑定 `git-e2e-test` 并通过 confirm API 设 `deadlineMs: 1000`，UI 派发后真实超时 failed（`execution exceeded the 1000ms task deadline (elapsed 1002ms)`）。
- UI 打开「修改后重试」弹窗：截止时间预填为默认项（不沿用 1000ms 自定义值），改为标题/目标/约束/验收并选 15 分钟（`deadlineMs` 变为 900000）后保存重跑，真实到 `review`，`aheadCount: 1`。
- UI 点「验收合并」后任务进 `done`，基线 `git-e2e-test` `main` 新增 merge commit `a7ad5da`（含子提交 `9b25112`），`docs/cross-retry-check.md` 内容 `cross retry ok` 已入库且基线工作区干净，0 pageerror。截图在 `materials/zh/org-task-deadline-retry-2026-12-31/cross-01..03-*.png`。
