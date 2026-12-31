# CHAT-STRIP-REVIEW-01：任务群状态条内联 diff 快速验收

日期：2026-12-31
状态：已实现、本地门禁与真实 8787 端到端验收通过（PR / Actions 编号见会话交付记录）

## 1. 背景与缺口

上一轮 CHAT-TASK-STRIP-01 把组织任务常驻状态条（`#chatOrgTaskStrip`）挂到主聊天流上方，解决了「关弹窗即盲跑、状态跃迁无提醒、不能一键派发」的问题，但人审本身仍必须打开「群信息」弹窗：

1. `review` 胶囊上「去验收」调用 `openChatGroupDialog({ taskId })` 打开弹窗并滚动定位到任务卡，看完 diff 再点「验收合并」或「驳回重跑」。对于文件少、改动小的任务，开弹窗、等详情轮询、关弹窗属于多余跳转。
2. 弹窗内「驳回重跑」弹出的编辑框（`openChatOrgTaskRetryDialog`）是 `openChatGroupDialog` 内部闭包，直接调用会连带打开整层群信息弹窗，无法独立供横条复用。
3. 若在横条内直接渲染输入框且不加保护，现有状态条轮询（3s / 6s）每次刷新调用 `renderChatOrgTaskStrip()` 时可能重写 `innerHTML`，把用户正在输入的驳回反馈清空或重置滚动位置。

## 2. 方案与关键决策

### 2.1 兄弟节点独立承载内联面板，不进聊天流也不进弹窗

- 在 `web/supervisor/index.html` 的 `#chatOrgTaskStrip` 正下方新增同级容器 `#chatOrgTaskInlineReview`（`role="region"`）。
  - 放在 `#chatLog` 外：不受 `renderChatThread()` 重绘影响，也不会随消息滚动滚走。
  - 与状态条按钮栏 `#chatOrgTaskStrip` 分离为两个兄弟节点：状态条胶囊按钮文字（「查看 diff」/「收起 diff」切换）变化重绘横条时，绝不触碰内联面板 DOM。
- `review` 胶囊改为双入口：主按钮「查看 diff」（`data-org-task-strip-review-diff`，带 `aria-expanded` 与高亮 `data-inline-open="true"`）展开内联面板；保留「去验收」次要按钮（`data-org-task-strip-open`）打开完整详情弹窗，兼容原有复杂操作路径。`awaiting_decision` 不属于 worktree 人审合并流，保持原「去验收」单按钮。

### 2.2 以 `${taskId}:${status}` 为渲染键，轮询绝不覆盖正在输入的内容

- `state.chatOrgTaskStripReviewId` 记录当前展开的任务 id；`renderChatOrgTaskStrip()` 末尾统一调用 `renderChatOrgTaskInlineReview()`。
- `renderChatOrgTaskInlineReview()` 计算 `renderKey = taskId + ':' + status`：
  - 只有目标 id 或状态改变（或面板当前隐藏）时才重写 `panel.innerHTML`；任务停留在同一 `review` 状态时无论轮询多少次都原样保留 DOM、textarea 输入值与 `<details>` 展开状态。
  - 任务离开 `review`（无论本端点了驳回重跑，还是另一窗口/端处理了该任务）或切到非任务群、切会话时，自动收起并清空面板与 `chatOrgTaskStripReviewId`。

### 2.3 面板内容：验收所需信息一屏可见，复用既有纯函数与接口

- 纯函数 `renderChatOrgTaskInlineReviewHtml(task, id)` 放在 `renderChatUpgradeSection` 与 `openChatGroupDialog` 之间的既有沙箱区间内，复用 `chatOrgTaskStatusLabel` / `chatOrgTaskStatusClass` / `renderWorkspaceDiffPatch` / `renderDeadlineMinutesOptions`：
  - 头部：状态徽章、完整标题（`title` 悬浮提示）、关闭按钮（带 `aria-label`）。
  - 变更概览：文件数、提交数、基线仓库路径；`wsChanges.error` / `uncommitted` / `untracked` 风险显式提示。
  - 操作行：「验收合并」（主按钮）、「驳回重跑」（切换驳回区）、「完整详情」（打开群信息弹窗定位到该卡）。
  - 驳回区（默认 `hidden`，点「驳回重跑」展开并把焦点放进反馈框）：补充反馈 textarea（`maxlength=2000`）；可折叠 `<details>` 展开标题 / 目标 / 约束 / 验收 / 截止时间编辑（预填当前值）；底部「保存修改并重跑」「原样重跑」与 `role="alert"` 错误区。
  - 折叠的「执行要求与验收标准」块、最多前 12 个文件胶囊（超出显示 `+N`）、逐行 `esc()` 着色的 diff 区（外层限高 380px 滚动，内部 `<pre>` 解除 max-height）。无文本 `diffPatch` 时给出明确提示并附可展开的执行结果输出，保证纯文本产出也可内联查看。
  - 所有插入文本均经 `esc()`，diff 行走既有 `renderWorkspaceDiffPatch`（逐行转义），有单元测试覆盖 XSS 字符串。

### 2.4 动作处理器独立成顶层函数，便于直接单测且行为与弹窗完全一致

- `handleChatOrgTaskInlineReviewAction(action, taskId, panel)` 处理 `toggle` / `close` / `reject-toggle` / `accept` / `reject-submit` / `reject-original`，位于状态条运行时函数区间内（`renderChatOrgTaskStrip` 到 `openChatTaskGroupDialog` 之间），事件监听只做 `closest('button')` 委托转发。
- `accept`：先经既有 `confirmDialog` 确认，调 `POST /api/v1/org/tasks/:id/review/accept` `{}`；成功更新 `state.chatOrgTaskDetails`、写 `chatOrgTaskStripSeen`（把当前任务已见状态同步为返回状态，避免下一轮轮询重复弹一次「已完成」toast），收起内联面板、重排状态条轮询并 toast `reviewAccepted`。失败恢复按钮可用并 toast 错误，面板保持打开便于重试。
- `reject-submit`：与弹窗完全一致的 `patch` 结构 `{ title, goal?, constraints?, acceptance?, deadlineMs, feedback? }`（`deadlineMinutes` 为空时传 `null` 清除任务级覆盖，`feedback` 非空时截断到 2000）。必填校验失败时在错误区显示 `retryNeedFields` 并自动展开高级字段 `<details>` 便于定位。提交调 `/dispatch` `{ retry: true, patch }`，成功后任务回 `running`、面板收起、横条立即转执行中并按 3s 节奏轮询，toast `rejectedRerunning`。
- `reject-original`：确认后调 `/dispatch` `{ retry: true }`，其余收敛逻辑相同。

### 2.5 窄屏可读性：防断字与 44px 触控目标

- 首轮 390×844 窄屏截图发现胶囊内状态徽章「待复核」与按钮「收起 diff / 去验收」在窄宽度下被挤成逐字竖排。
- 处理：给 `.chat-org-task-strip-pill .st` 及高优先级 `.chat-org-task-strip .chat-org-task-strip-pill .btn` 设置 `white-space: nowrap; flex-shrink: 0`（第二轮发现单纯 `.chat-org-task-strip .btn` 优先级不足以覆盖基础 `.btn` 规则，遂提升优先级后复测通过）。
- 移动端媒体查询下 `#chatOrgTaskInlineReview` 内 `.btn` 与关闭按钮 `min-height: 44px`，diff 区高度上限降至 300px，文件胶囊最大宽度收窄防撑破。

## 3. 开发过程中的小迭代记录

1. 首次写模板字符串时漏了 `${...}` 三元表达式的闭合单引号导致 `tsc` 报 TS1002，补齐后消除。
2. `setErr` 的 JSDoc `@param` 写在了箭头函数形参括号内，TS 不识别并报隐式 `any`（TS7006）；改为 `const setErr = /** @param {string} msg */ (msg) => ...`（JSDoc 放在参数列表前）后 `npm run typecheck` 通过。此后每次本地检查都把 `npm run typecheck` 作为必跑门禁。
3. 新增测试首轮一个局部变量未使用触发 TS6133、一处 mock `t()` 返回值带 `: {}` 后缀导致精确字符串断言失败；清理未用变量并按 mock 实际返回断言后通过。
4. 首次真实 E2E 脚本中，页面内裸 `fetch('/api/v1/org/tasks/:id')` 未带 `Authorization: Bearer` 头，被服务端按 401 拒绝（`principalApi` 会话 cookie 只用于 `/api/v1/chat/*`，`/api/v1/org/*` 走 bearer 鉴权），导致脚本轮询 401 响应 300 秒超时；数据库里任务其实早已正常进 `review`。后续脚本改为**只等待状态条 DOM `data-status` 变化**（由前端自身轮询驱动状态更新），既避开脚本鉴权干扰，又直接验证了前端后台轮询本身。

## 4. 自动化测试与本地门禁

- 测试文件：`tests/web-supervisor-chat-org-task.test.ts` 新增 1 个 `describe` 下 3 个 `it`（净增 3 个测试，文件数 394 不变）：
  1. 纯函数渲染：横条「查看 diff / 收起 diff」与 `aria-expanded` / `data-inline-open` 切换；内联面板按钮、字段、文件列表、diff 着色、XSS 转义（`<script>` / `<img onerror>` 均被转义）、非 review 状态不显示合并/驳回按钮、无 diff 回退显示执行结果。
  2. 运行时面板生命周期：利用 `Object.defineProperty` getter/setter 统计 `innerHTML` 写入次数——连续执行两次后台刷新 `refreshChatOrgTaskStrip(true)` 且任务仍为 `review` 时写入次数保持 `1`（证明输入框和滚动位置不会被重绘覆盖）；再次 toggle 清空收起；状态变为 `running` 后自动收起。
  3. 动作处理 VM 测试：`reject-toggle` 展开并聚焦输入框；空 goal 校验拦截不发请求且自动展开高级字段；`reject-submit` 精确发送 `{ retry: true, patch: { title, goal, constraints, acceptance, deadlineMs: 1800000, feedback } }` 并更新缓存/`seen`/3s 轮询；`reject-original` 发送 `{ retry: true }`；`accept` 调 `/review/accept` 后转 `done` 并停止终态轮询；`accept` 接口抛错时恢复按钮可用、保留 `review` 与打开的面板。
- 全量门禁实测：`npm run typecheck` 0 错；`npm run lint` 0 error（warning 为既有基线）；`npm test` **394 文件 / 4363 项全绿**；`npm run build` 成功；`tests/doc-consistency.test.ts` 18/18 绿；`npm run doc:anchors` 0 drift。零新路由（264 不变）、无迁移、无新环境变量；zh/en i18n 各新增 9 键。

## 5. 真实 8787 端到端验收（桌面视口 + 窄屏视口，Playwright 模拟，非物理手机真机）

- 数据备份：实测前备份 SQLite 至 `/Users/jiangfeng/000mycodes-backups/zeus/zeus-pre-strip-inline-review-20261231.sqlite`（`PRAGMA integrity_check` = `ok`）。
- 靶仓：`/Users/jiangfeng/000mycodes/git-e2e-test`（`git-e2e-test` 本地基线合并属既有验收惯例，未 push）。任务群：`cv_545774be-cd59-4964-8a8d-f5f10ffa925a`（「M3 任务群真实使用验收」）。
- 实测任务：`task-myb9764m-04hlv`（标题 `CHAT-STRIP-REVIEW-01 内联快速验收实测`，`reviewRequired: true`，doubao runtime，`employeeId: emp-mxmmeq80-3fuw`）。
- 全程 `.chat-group-mask`（群信息弹窗）数量恒为 `0`：
  1. 任务首轮执行约 77s 进 `review`（首轮 doubao 提交 `2ca0940`，diff `+inline = alpha`）。在横条点击「查看 diff」→ 内联面板直接展示 `docs/inline-review-check.md` 与 `inline = alpha` 的 diff（截图 `inline-01-diff-open.png`）。
  2. 点击「驳回重跑」展开驳回区，填入反馈「请把 docs/inline-review-check.md 的内容改为一行 inline = beta，保留原文件并重新 git add 和 git commit，不要新建其他文件。」后静置 **8.2 秒**：期间网络监听到状态条自身发起的 **1 次真实 `GET /api/v1/org/tasks/<id>` 轮询**，反馈文本 100% 原样保留（截图 `inline-02-reject-feedback-poll.png`）。
  3. 点击「保存修改并重跑」→ 内联面板立即收起、横条胶囊变 `running`（截图 `inline-03-rejected-rerunning.png`）；期间完全不调用脚本侧 HTTP GET，纯靠前端状态条轮询把胶囊驱动回 `review`。
  4. 再次点「查看 diff」→ 面板内 diff 已变为 `+inline = beta`（截图 `inline-04-rerun-review-diff.png`）。
  5. 点击「验收合并」并在确认弹窗点确认 → 面板自动收起、任务转入已完成收纳（横条显示「显示已完成 (10)」）、右下角弹出「已验收合并到基线，任务已完成」toast（截图 `inline-05-accepted-done.png`）。数据库任务状态 = `done`，靶仓工作区文件 `docs/inline-review-check.md` 内容实测为 `"inline = beta"`，靶仓基线出现 merge commit `55a056c`（包含子提交 `6135f9d docs: set inline review check to beta`）。
  6. 窄屏视口 390×844（对仍在 `review` 的上一轮保留任务 `task-myb7of18-046i1` 只读展开面板）：可见按钮最小高度 `44px`、胶囊徽章单行高 `22px`、`scrollWidth = 390 = innerWidth` 无横向溢出（截图 `inline-06-narrow-390-review.png`）。
  7. 全流程 `pageErrors` 为空；三次临时插入的登录 session 均按 `id_hash` 删除（每次 `rowcount=1`）。上轮保留任务 `task-myb7of18-046i1` 仍保留在 `review`，供用户亲手在横条上体验内联验收。
