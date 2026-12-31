# CHAT-PRECHECK-AUTO-01：任务群 pending 任务加载即自动预检

日期：2026-12-31
状态：已实现，本地门禁与真实 8787 验收通过（PR #344 已合入 dev）

## 1. 背景与缺口

CHAT-DISPATCH-PRECHECK-01 已具备 `GET/POST /api/v1/org/tasks/:id/preflight` 与状态条预检 chip，但 chip 数据只在用户点击「预检/配置」或派发被 409 拦截后写入 `state.chatOrgTaskPrecheckCache`；刷新页面或首次进入任务群时缓存为空，pending 胶囊不显示任何预检状态，仍可能盲派发。

## 2. 改动

- `src/http/client/supervisor.js`：
  - 新增 `chatOrgTaskPrecheckKey(task)`，以 `status|updatedAt|employeeId|workspaceBaseRepo` 作为预检缓存签名；
  - 新增 `rememberChatOrgTaskPreflight(taskId, preflight, task)` 统一写入缓存与签名，并清理失败/在途记录；
  - 新增 `ensureChatOrgTaskPreflights(convId)`：进入任务群（`renderChatGroupBanner`）或状态条刷新（`refreshChatOrgTaskStrip`）时自动收集当前任务群所有 `pending` 任务，按最多 3 路并发调用只读 `GET /api/v1/org/tasks/:id/preflight`；命中同签名缓存则跳过，失败签名记住避免轮询反复重试；正在打开编辑面板的任务跳过，非 pending 任务清理缓存；结果写入 `chatOrgTaskPrecheckCache` 后重绘状态条；
  - state 新增 `chatOrgTaskPrecheckMeta` / `chatOrgTaskPrecheckFailed` / `chatOrgTaskPrecheckInflight`，切会话重置；打开/保存/预览/阻断/保存并派发路径同步维护缓存签名，预览草稿无效化签名，派发成功清理 pending 预检缓存。
- 纯前端改动：无新 HTTP 路由（保持 267 条）、无迁移、无新环境变量、无新 i18n 键。
- `tests/web-supervisor-chat-org-task.test.ts` +2 例：多 pending 任务自动预检与按签名缓存/失效/非 pending 清理；编辑中任务跳过、失败签名记忆与任务更新后重试。同步扩展 VM 切片与 wiring 断言，并在 `tests/web-supervisor-chat-task-group.test.ts` 的 banner 沙箱补 `ensureChatOrgTaskPreflights` stub。

## 3. 本地门禁

- `npm run typecheck` 通过；`npm run lint` 0 error / **1437 warning**（与基线一致，0 新增）；`npm test` **394 文件 / 4375 项全绿**（4373 → 4375，+2）；`npm run build` 通过。
- `tests/doc-consistency.test.ts` 18/18、`tests/operator-surface-coverage.test.ts` 11/11、`tests/web-supervisor-i18n.test.ts` 40/40、`npm run doc:anchors` 0 drift。

## 4. 真实 8787 验收（Playwright 1280×1000 与 390×844 视口模拟）

- 备份真实库：`/Users/jiangfeng/000mycodes-backups/zeus/zeus-pre-auto-preflight-20261231-175535.sqlite` 与 `.env`（0600，`PRAGMA integrity_check=ok`），任务状态分布 cancelled 4 / done 33 / failed 20 / pending 10 / review 13；以 feature 分支构建并 `launchctl kickstart` 重启 8787，PID `94991 → 99212`，`/healthz` 200。
- 临时挂载两条 pending 演示任务到真实任务群「M3 任务群真实使用验收」：`task-mybe2lxj-0oco4`（正常仓库 `git-e2e-test`）与 `task-mybe2lxm-1ujao`（白名单外 `zeus-landing`）。
- 桌面 1280×1000：进入任务群、未点击任何「预检/配置」按钮，自动发出恰好 2 次 `GET /api/v1/org/tasks/:id/preflight`；两个 pending 胶囊分别显示绿色「可派发」与红色「1 项阻塞」chip；`#chatOrgTaskInlinePrecheck` 保持 hidden，所有 `[data-org-task-strip-precheck]` 的 `aria-expanded="false"`。
- 轮询缓存：等待 7 秒跨过一个 6s 轮询周期，任务详情轮询继续（`GET /api/v1/org/tasks/:id` 增加 14 次）而 preflight 请求增量 0。
- 刷新页面：内存缓存清空后重进任务群，无需点击再次自动发出 2 次 preflight 并显示同样 chip。
- 窄屏 390×844：两枚 chip 可见且 `white-space: nowrap`，`document.documentElement.scrollWidth = 390 = window.innerWidth`，`.chat-group-mask` 计数 0，`pageErrors` 为空。
- 清理：两任务经 `POST /api/v1/org/tasks/:id/cancel` 变为 `cancelled` 并删除 2 条临时 `chat_conversation_links`；`task-myb7of18-046i1` 保持 `review` 未触碰；真实库最终 cancelled 6 / done 33 / failed 20 / pending 10 / review 13。
