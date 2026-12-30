# 失败组织任务重新派发入口（2026-12-30）

状态：已随 PR [#324](https://github.com/bayernjf/zeus/pull/324) 合入 main 并完成发布验证（2026-12-30）
关联：`handoff.md` M3-UX-03；`docs/feature-inventory.md` v1.60；`docs/22-collaboration-chat-v2-plan.md` 失败任务重试节

## 1. 起点

- PR #323 部署后，真实 8787 点击派发 `task-my8zv9r4-0wt2p` 实际启动 doubao，但该任务目标宽泛在 600s 任务截止超时，最终状态 `failed` / `failedKind=timeout`；群信息回链如实显示失败错误，但 `failed` 状态没有操作按钮，用户无法重新派发。
- 目标：给失败的组织任务提供显式重新派发入口，复用既有 `OrgService.retryTask` 状态机能力，不新增路由、迁移或环境变量，并保持 dispatch 原有的非 pending 幂等语义。

## 2. 实现

- `src/http/org-v1.ts` `dispatchTaskRoute`：读取可选 body `{ retry?: boolean }`；仅当 `retry === true` 且任务当前 `status === 'failed'` 时调用 `org.retryTask(id)` 将任务重开为 `pending`（清除失败结算/结果/报错与 action 缓存）；随后走原 claim/enqueue 或同步 dispatch 路径。未带 retry 或非 failed 任务行为不变。
- `src/http/client/supervisor.js`：
  - `renderChatOrgTaskDetail` 在 `status === 'failed'` 时渲染主按钮 `data-org-task-retry="<taskId>"`（文案 `chat.orgTask.retry`），保留刷新按钮；pending 仍为派发按钮。
  - 群信息事件委托把派发/重试合并处理：重试发送 `POST /api/v1/org/tasks/:id/dispatch` body `{ retry: true }`，成功后更新宿主详情、toast `chat.orgTask.retried` 并 `scheduleChatOrgTaskPoll` 恢复轮询；失败显示可读错误并保留按钮可重试。
  - zh-CN/en 新增 `chat.orgTask.retry`（重新派发 / Retry）与 `chat.orgTask.retried`（已重新派发任务 / Task retried）。
- 无新 HTTP 路由、无迁移、无新 env；mobile 样式沿用 `.chat-org-task-row .btn` 44px 触控规则。

## 3. 测试与验证

- `tests/http-org-worker.test.ts` 新增 1 例：真实 HTTP 栈 + TaskWorker，任务首次派发按重试策略 settle `failed`；普通 `POST /dispatch`（无 retry）返回 202 且任务仍 `failed`、执行器不再被调用；`POST /dispatch` body `{retry:true}` 重开并最终 `done`，结果含新 attempt 编号。
- `tests/web-supervisor-chat-org-task.test.ts` 扩展：failed 渲染 `data-org-task-retry` 与 `chat.orgTask.retry`；HTML 含 retry 事件委托、`{ retry: true }` payload 与 `chat.orgTask.retried`；i18n 键双表齐全。
- 全量 `npm test`：**394 文件 / 4325 项全部通过**；`npm run typecheck`、`npm run lint`（0 error / 1424 warning 基线）、`npm run build` 通过。
- 隔离页面冒烟（真实库 sqlite 副本 + fake doubao）：Playwright 390×844 打开任务群群信息，failed 任务显示 1 个「重新派发」按钮；点击后任务重开并执行至「已完成」，展示结果 `{arm:"chat",runtime:"doubao",output:"重试完成：M3 验收清单已输出"}`，0 pageerror、无横向溢出。
- 真实 8787 页面验收（发布后）：Playwright 390×844 登录打开任务群群信息，`task-my8zv9r4-0wt2p` 显示「失败」与 1 个「重新派发」按钮（dispatch 按钮 0 个），无横向溢出、0 pageerror；未点击真实重试，避免宽泛任务再次触发 10 分钟超时。

## 4. 已知限制

- 重试执行的是原任务 payload；若原任务目标本身过宽/超时，重试仍可能再次超时，需要拆分任务或另开更小 Execution 升级。
- 当前只允许重开 `failed`；`cancelled` / `done` / 运行中状态不会因 `{retry:true}` 改变。

## 5. 提交与发布

- 提交：`ee1f7d17 feat(org): allow retrying failed org tasks`、`2d7ae8b1 test(org): cover failed task retry flow`、`3ef70666 docs(chat): record failed org task retry`。
- 合并：`dev → main` PR [#324](https://github.com/bayernjf/zeus/pull/324) 以 merge commit `6e33c449`（2026-12-30T03:35:34Z）合入；PR CI 18/18 success、`mergeStateStatus=CLEAN`；main CI run [52672194299](https://github.com/bayernjf/zeus/actions/runs/52672194299) 9/9 success。
- 发布：备份 `~/000mycodes-backups/zeus/zeus-pre-pr324-merge-20261230-130130.sqlite`（integrity ok；53 迁移 / 10 会话 / 51 消息 / 3 升级；备份时 `task-my8zv9r4-0wt2p` 为 failed）+ 同名前缀 `.env`（0600）；Node v22.23.4 `npm run build` exit 0；`launchctl kickstart -k gui/$(id -u)/com.bayjf.zeus.tier0.serve`，PID 28573 → 6817。
- 8787 探测：`/healthz` `/` `/supervisor` `/board` `/scheduled` 全 200；响应 HTML 含 3 处 `data-org-task-retry`（渲染模板+事件委托接线）。
- 真实页面核对：Playwright 390×844 打开真实任务群群信息，failed 任务卡片显示「失败」「重新派发」「刷新」与超时错误文案；`data-org-task-retry` 1 个、`data-org-task-dispatch` 0 个，0 pageerror、无横向溢出；未点击真实重试，真实库状态保持 failed。
