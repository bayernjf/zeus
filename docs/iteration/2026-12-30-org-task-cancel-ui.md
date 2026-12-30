# 监督台任务群组织任务取消入口（2026-12-30）

## 1. 背景

后端早已提供 `POST /api/v1/org/tasks/:id/cancel`（`OrgService.cancel` 可将 pending/dispatched/running/review/awaiting_decision 等非终态任务置为 cancelled 并中止运行中的 controller），但监督台任务群的 `org_task` 结果回链只有派发/重新派发/刷新，长任务一旦启动无法在聊天任务群界面取消。

## 2. 改动

- `src/http/client/supervisor.js`：
  - `renderChatOrgTaskDetail` 对 active 状态（`pending`、`dispatched`、`running`、`review`、`awaiting_decision`）渲染 `data-org-task-cancel` 危险样式按钮「取消任务」；`done`/`failed`/`cancelled` 不渲染。
  - 事件委托处理 `[data-org-task-cancel]`：先 `confirmDialog({ body: t('chat.orgTask.cancelConfirm'), danger: true })` 确认，再 `POST /api/v1/org/tasks/:id/cancel`，用返回 `task` 更新宿主、toast「任务已取消」；失败按 `chat.orgTask.cancelFailed` 文案展示错误并更新宿主错误态。
  - 中英文 i18n 新增 `chat.orgTask.cancel`、`chat.orgTask.cancelConfirm`、`chat.orgTask.cancelled`、`chat.orgTask.cancelFailed`。
- `tests/web-supervisor-chat-org-task.test.ts` 新增 1 例覆盖 active 状态显示与终态隐藏取消按钮，扩展 HTML 接线与 i18n 键断言。
- `tests/operator-surface-coverage.test.ts` 将 `POST /api/v1/org/tasks/:id/cancel` 从 HTTP-only 表移出（已有 Web operator 入口）。

## 3. 验证

- 全量 `npm test`：**394 文件 / 4329 项通过**；`npm run typecheck`、`npm run lint`（0 error / 1424 warning 基线）、`npm run build` 通过。
- 后端取消语义由既有 `src/core/org/org-service.test.ts`、`tests/org-contract-v1.test.ts`、`tests/http-chat-task-group.test.ts` 覆盖；本次仅补前端入口与覆盖表登记。

## 4. 边界

- 取消操作需要确认对话框，防止误触中止运行中的 Agent。
- 该入口只在任务群 `org_task` 回链展示；其他组织任务页面沿用既有 API/CLI 入口。
