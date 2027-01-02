# CHAT-STRIP-FAIL-01：任务群状态条补齐 failed 任务操作面与失败摘要

日期：2027-01-02
状态：已实现，本地门禁、隔离 8789 桌面/手机 UI 验收通过（PR #355 已合入 main，合并提交 `1d36a9d0`）

## 1. 背景与缺口

`#chatOrgTaskStrip` 对 `pending` 提供预检配置/派发、对 `review` 提供内联 diff/去验收、对 `awaiting_decision` 提供去验收，但 `failed` pill 只渲染状态徽标与标题，没有失败原因摘要、重试或修改入口；操作者必须打开群信息弹层才能看到失败任务并操作。真实库 2026-12-31 只读统计：83 个组织任务中 failed 20 个、pending 10 个、review 13 个。

## 2. 改动

- `src/http/client/supervisor.js`：
  - zh/en 各新增 3 个 i18n 键：`chat.orgTask.stripFailSummary`（`失败摘要：{msg}` / `Failure: {msg}`）、`chat.orgTask.stripFailSummaryUnknown`（`暂无错误详情` / `No error details`）、`chat.orgTask.ownerOnly`（`只有任务群 Owner 可以操作失败任务；其他成员只读。` / `Only a task-group owner can manage failed tasks; other members are read-only.`）。
  - 新增 `chatOrgTaskFailureSummary(task, maxLen)`：从 `task.error` / `task.result.error` / `task.result.message` / `task.failedKind` 提取原始失败摘要，去控制字符、压缩空白；脱敏 `Bearer <token>`、`token|access_token|api_key|apikey|password|secret=` 参数、`sk-/ghp_/gho_/github_pat_/xox[baprs]-` 形式密钥、`/Users/<name>` 与 `/home/<name>` 路径为 `~`、邮箱为 `[email]`；空值回退未知文案；按 Unicode code point 截断并追加 `…`（默认 160）。
  - `renderChatOrgTaskStripHtml` 增加第 8 个可选参数 `viewerIsOwner`（默认 `undefined` 兼容旧调用）：`failed` 分支渲染 `role="status"` 的 `.chat-org-task-precheck-chip.bad.chat-org-task-fail-summary`，文本截断 160、`title`/`aria-label` 保留 300 字符完整摘要；仅 `viewerIsOwner !== false` 时渲染「修改后重试」`data-org-task-strip-retry-edit` 与「重新派发」`data-org-task-strip-retry` 按钮；`renderChatOrgTaskStrip` 传入 `chatTaskGroupOwner(state.chatConversation)`。
  - 将嵌套在 `openChatGroupDialog` 内的 `openChatOrgTaskRetryDialog` 提升到顶层供状态条直接复用，内部改调顶层快照 helper（`applyChatOrgTaskSnapshot` / `loadChatOrgTaskSnapshot` / `scheduleChatOrgTaskSnapshotPoll`）；`openChatOrgTaskRetryDialog` 行为与预检阻塞渲染保持原样。
  - 新增 `retryChatOrgTaskFromStrip(taskId, button)`：校验任务群 Owner，否则 toast `ownerOnly` 并返回 false；Owner 走 `POST /api/v1/org/tasks/:id/dispatch {retry:true}`，成功后写回快照与 `chatOrgTaskStripSeen`、即时重渲染状态条并重启轮询；命中 `details.preflight` 阻断时缓存阻断结果并打开编辑重试弹窗展示阻塞项；`finally` 恢复按钮。
  - 新增 `openChatOrgTaskRetryEditFromStrip(taskId, button)`：同样校验 Owner 后复用 `openChatOrgTaskRetryDialog(taskId, 'failed')`。
  - `#chatOrgTaskStrip` 点击监听新增 `data-org-task-strip-retry-edit` 与 `data-org-task-strip-retry` 路由分支。
- `web/supervisor/index.html`：
  - 新增 `.chat-org-task-fail-summary { max-width: min(300px, 60vw); overflow: hidden; text-overflow: ellipsis; }`。
  - 既有窄屏规则 `.chat-org-task-strip-pill { flex-wrap: wrap; }` 与 `.chat-org-task-strip .btn, .chat-org-task-strip-toggle { min-height: 44px; }` 覆盖新增按钮换行与触控高度。
- 无新路由（268 不变）、无迁移、无新环境变量。

## 3. 测试

- `tests/web-supervisor-chat-org-task.test.ts`：
  - `sandboxForOrgTasks` 暴露 `chatOrgTaskFailureSummary`；i18n 断言加入 3 个新键；`makePrecheckRuntime` / `runtimeSandbox` 等 VM 夹具补充 `chatTaskGroupOwner: () => true`。
  - 新增 `describe('CHAT-STRIP-FAIL-01 failed task strip summary and actions')` 2 个用例：
    - 渲染与安全：failed pill 渲染脱敏摘要（`sk-`、`token=`、用户目录、邮箱均不可见且出现 `[redacted]` / `[email]` / `~/private/file.txt`）、HTML 转义无 `<img>`、`role=status`、`title === aria-label`（300 字符完整摘要）、Owner 显示两个按钮、非 Owner 不渲染操作面、无错误时回退未知摘要、Unicode 截断、静态接线与 CSS/44px 规则断言。
    - VM 路由：非 Owner 拒绝且不发请求/不开弹窗；Owner 重试调用 `/dispatch {retry:true}`、写回快照与 seen、重渲染与重启轮询；阻断预检时缓存并打开编辑重试弹窗；「修改后重试」复用同一弹窗。
  - 净增 2 测试（4385 → **4387**，文件 394 不变）。

## 4. 本地门禁

- `npm run typecheck` 通过。
- `npm run lint`：0 error / **1434 warning**（与基线一致）。
- `npm test`：**394 文件 / 4387 项全绿**。
- `npm run build` 通过；`npm run doc:anchors` 0 drift；`tests/doc-consistency.test.ts`、`tests/operator-surface-coverage.test.ts`、`tests/web-supervisor-i18n.test.ts` 通过。

## 5. 隔离 8789 UI 验收

- 备份真实库后复制隔离副本 `/tmp/zeus53-accept/zeus.sqlite`，仅在副本中新增临时 failed 任务 `task-mxqa0053-fail`（错误文本包含 `Bearer sk-`、`token=`、`/Users/jiangfeng/...`、邮箱与 `<img onerror>`）并链接到任务群 `cv_545774be-cd59-4964-8a8d-f5f10ffa925a`；隔离服务监听 8789，独立 audit/workspace/chat-runs/meetings 目录；真实库未写入临时任务。
- Playwright 通过隔离服务本地账号登录，拦截临时任务 `dispatch` / `preflight` 模拟阻断与成功：
  - 桌面 1280×1000：failed pill 显示「失败摘要：模拟失败：workspace ~/private/repo not allowed; Authorization: Bearer [redacted]; token=[redacted] contact [email] <img src=x onerror="window.__xss=1"> X」，无原始密钥/路径/邮箱，无 `<img>` 子节点且 `window.__xss` 未置位；`title` 与 `aria-label` 一致；「修改后重试」「重新派发」按钮可见。
  - 点击「修改后重试」打开 `data-retry-dialog="task-mxqa0053-fail"` / `data-retry-mode="failed"` 弹窗；关闭后点击「重新派发」，dispatch 返回 409 `details.preflight` 时 toast「派发被预检拦截，请在下方处理阻塞项」并打开编辑重试弹窗，自动预检显示 `data-retry-precheck-verdict="blocked"` 与阻塞项；关闭后放行 dispatch 成功返回 running，状态条 pill 即时刷新为 `data-status="running"` 且失败操作按钮消失。
  - 手机 390×844（`hasTouch`、`deviceScaleFactor=2`）：「重新派发」「修改后重试」按钮实测高度均 44px，摘要与按钮 bounding box 均在 0–390px 视口内，`scrollWidth == clientWidth == 390`；点击「修改后重试」弹窗边界不超出视口；桌面/手机均 0 pageerror。
- 保护：未触碰 `task-myb7of18-046i1`；临时 8789 服务与副本验收后关闭清理（临时文件清理见发布收口）。

## 6. 发布收口

- PR #355（`feat(chat): add failed task strip actions`）已用 merge commit 合入 `main`（`1d36a9d0`），PR 检查 18/18 SUCCESS / CLEAN；`main` push CI 运行 `53280842980` 9/9 成功。
- 合并后备份：`/Users/jiangfeng/000mycodes-backups/zeus/zeus-post-strip-fail-main-20270102-175525.sqlite` 与 `.env`（0600，`PRAGMA integrity_check=ok`；org_tasks 84 / chat_sessions 9 / conversations 10 / chat_upgrade_requests 10 / chat_conversation_links 15）。
- 收口重建与探测：从 `main` 用 Node v22.23.4 重建 `dist`，`launchctl kickstart -k` 重启 8787（PID 51802 → 21710）；`/healthz` `/` `/supervisor` `/board` `/scheduled` 均 200，下发的 `/supervisor` HTML 含 `chatOrgTaskFailureSummary`、`chat-org-task-fail-summary`、`data-org-task-strip-retry-edit`、`retryChatOrgTaskFromStrip`、`openChatOrgTaskRetryEditFromStrip` 标记；`task-myb7of18-046i1` 保持 `review`，真实库计数不变；临时 8789 服务、`/tmp/zeus53-accept` 副本与构建/探测临时文件已清理。
