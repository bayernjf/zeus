# CHAT-PRECHECK-FAIL-01：任务群 pending 自动预检失败可见化与手动重试

日期：2027-01-02
状态：已实现，本地门禁、隔离 8789 桌面/手机 UI 验收通过（PR #353 已合入 main，合并提交 `7dd72377`）

## 1. 背景与缺口

`ensureChatOrgTaskPreflights` 在任务群 pending 任务自动预检请求失败时，只把任务签名写入 `state.chatOrgTaskPrecheckFailed[id] = key`。`renderChatOrgTaskStripHtml` 仅在缓存有 `preflight.ready` 时渲染预检 chip，失败态没有 chip、错误摘要或重试入口；同一签名在自动轮询中还会被直接跳过。操作者只能看到 pending 任务没有预检结果，无法区分「尚未预检」「接口失败」与「页面未请求」，只能打开内联配置弹层重新触发一次请求。

## 2. 改动

- `src/http/client/supervisor.js`：
  - zh/en 各新增 3 个 i18n 键：`chat.orgTask.stripPrecheckChipFailed`（`预检失败：{msg}` / `Preflight failed: {msg}`）、`chat.orgTask.stripPrecheckRetry`（`重试预检` / `Retry preflight`）、`chat.orgTask.stripPrecheckFailedUnknown`（`接口响应异常` / `invalid response`）。
  - 新增 `chatOrgTaskPrecheckErrorMessage(e)`：优先将 `ORG_EXECUTOR_UNCONFIGURED` 本地化，否则提取 `body.message` 或 `error.message`，压缩连续空白并截断到 160 字符；空值回退 `stripPrecheckFailedUnknown`。函数放在 `chatOrgTaskPrecheckKey` 前，确保 VM 运行时切片覆盖。
  - `renderChatOrgTaskStripHtml` 增加第 7 个可选参数 `precheckFailedById`：pending 分支按任务签名匹配失败记录（兼容旧字符串 key），匹配时渲染 `role="status"` 的失败 chip（`.chat-org-task-precheck-chip-fail`，带完整 `title`）与「重试预检」按钮，否则走原有 preflight chip 逻辑；`renderChatOrgTaskStrip` 传入 `state.chatOrgTaskPrecheckFailed || {}`。
  - `ensureChatOrgTaskPreflights` 兼容对象/旧字符串跳过判断；非 ready 响应与 catch 写入 `{ key, message }`，且设置 `changed = true` 触发状态条重渲染（自动轮询仍保留失败签名记忆，不重复请求）。
  - 新增 `retryChatOrgTaskPreflight(taskId)`：仅对当前任务群 pending 任务生效；清除该任务 failed/cache/meta/inflight 后直接 `GET /api/v1/org/tasks/:id/preflight`；成功写回缓存并重渲染返回 true，失败重新写入 `{key,message}` 并重渲染返回 false；每次写回前校验会话 ID 未变且任务仍 pending/同签名，`finally` 仅在会话未变时清理 inflight，切会话或签名变化丢弃迟到结果。
  - 状态条点击监听新增 `[data-org-task-strip-precheck-retry]` 分支：禁用按钮后 `await retryChatOrgTaskPreflight`。
- `web/supervisor/index.html`：
  - 新增 `.chat-org-task-precheck-chip-fail { max-width: min(260px, 60vw); overflow: hidden; text-overflow: ellipsis; }`。
  - 窄屏媒体查询增加 `.chat-org-task-strip-pill { flex-wrap: wrap; }`，修复 390×844 失败态胶囊与重试按钮导致的横向溢出。
- 无新路由（268 不变）、无迁移、无新环境变量。

## 3. 测试

- `tests/web-supervisor-chat-org-task.test.ts`：
  - i18n 断言加入 3 个新键；VM 切片起点调整到 `chatOrgTaskPrecheckErrorMessage`，`sandboxForOrgTasks` 补充预检函数切片与 `chatOrgTaskPrecheckKey` 暴露，`makePrecheckRuntime` 暴露 `retryChatOrgTaskPreflight`。
  - 状态条渲染测试覆盖失败态 chip class、`role=status`、转义文案、重试按钮、不渲染原始 `<img`，以及旧签名不显示失败 chip。
  - 静态接线断言覆盖重试按钮 selector、`retryChatOrgTaskPreflight`、失败 chip class/role、CSS 失败截断与窄屏胶囊换行规则。
  - 原自动预检失败记忆测试加强为对象失败记录 + 失败 chip/按钮断言；新增 VM 正反例：
    - `shows auto-preflight failure summary and recovers through explicit retry`：自动失败→错误摘要/XSS 转义→重复 ensure 不请求→显式重试恢复 ready chip；
    - `hides stale failure chips after signature changes and drops late retry results after conversation switches`：改 `updatedAt` 后旧失败隐藏→ensure 重拉成功→挂起重试请求后切会话再 resolve，断言返回 false 且 cache/failed 不落。
- 净增 2 测试（4383 → **4385**，文件 394 不变）。

## 4. 本地门禁

- `npm run typecheck` 通过。
- `npm run lint`：0 error / **1434 warning**（与基线一致）。
- `npm test`：**394 文件 / 4385 项全绿**。
- `npm run build` 通过；`npm run doc:anchors` 0 drift；`tests/doc-consistency.test.ts`、`tests/operator-surface-coverage.test.ts`、`tests/web-supervisor-i18n.test.ts` 通过。

## 5. 隔离 8789 UI 验收

- 备份真实库后复制隔离副本 `/tmp/zeus52-accept/zeus.sqlite`，仅在副本中新增临时 pending 任务并链接到任务群 `cv_545774be-cd59-4964-8a8d-f5f10ffa925a`；隔离服务监听 8789，独立 audit/workspace/chat-runs/meetings 目录；真实库未写入临时任务。
- Playwright 通过隔离服务本地账号登录，拦截临时任务 `GET /api/v1/org/tasks/:id/preflight`，首次返回 500 `{ message: "上游预检服务暂不可用 <boom>" }`，显式重试时放行真实请求：
  - 桌面 1280×1000 与手机 390×844 均出现失败 chip：文本 `预检失败：上游预检服务暂不可用 <boom>`、按钮「重试预检」、`role=status`、`title` 含完整错误；DOM 中无 `<boom>` 元素（XSS 文本转义），页面 0 pageerror。
  - 桌面等待 3.5s 后自动轮询期间 preflight 调用仍为 1 次（失败签名记忆生效）；点击「重试预检」后调用变为 2 次，失败 chip 与按钮消失并恢复预检 chip。
  - 手机 390×844 修复前失败态横向溢出 168px，增加胶囊换行规则后失败态与重试后均 0 溢出；失败态截图确认文案、按钮与任务标题完整可见。
- 保护：未触碰 `task-myb7of18-046i1`；临时 8789 服务与副本验收后关闭清理。

## 6. 发布收口

- PR #353（`feat(chat): show precheck failures and retry`）已用 merge commit 合入 `main`（`7dd72377`），PR 检查 18/18 SUCCESS / CLEAN；`main` push CI 运行 `53169852518` 9/9 成功。
- 合并后备份：`/Users/jiangfeng/000mycodes-backups/zeus/zeus-post-precheck-fail-main-20270102-010518.sqlite` 与 `.env`（0600，`PRAGMA integrity_check=ok`；org_tasks 83 / chat_sessions 9 / conversations 10 / chat_upgrade_requests 10 / chat_conversation_links 15）。
- 收口重建与探测：从 `main` 用 Node v22.23.4 重建 `dist`，`launchctl kickstart -k` 重启 8787（PID 47599 → 51802）；`/healthz` `/` `/supervisor` `/board` `/scheduled` 均 200，下发的 `/supervisor` HTML 含 `retryChatOrgTaskPreflight`、失败 chip 与窄屏胶囊换行规则标记；`task-myb7of18-046i1` 保持 `review`，真实库计数不变。
