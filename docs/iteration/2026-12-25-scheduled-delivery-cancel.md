# Scheduled 6.5 取消排队投递迭代记录（2026-12-25）

状态：已完成并已随 PR #276 合入 main（2026-12-25）
关联：`handoff.md` P4-38；设计稿 `docs/design-scheduled-triggers.md` §9.8；前置 6.4 见 `docs/iteration/2026-12-25-event-delivery-visibility.md`

## 1. 起点与选题

- 6.3（P4-36）把事件放进 SQLite 持久队列，6.4（P4-37）给队列补了读面（runs 响应带 `deliveries` / `pendingDeliveries`，控制台渲染事件投递区）。
- 读面之后暴露的下一件事：**看见队列却只能干等**。事件爆发（例如一批卡同时进待评审）会把某任务排到几十条 `queued`，操作者只有两个选择——等它慢慢跑完，或把任务停用（连以后的新事件一起停）。
- 6.4 的「明确不做」把「从界面取消 / 重放投递」记为不做项；6.5 只补**取消排队**这一条写操作，不动正在跑的 runtime，也不改 §9.4 的投递状态机与入队/去重语义。重放/重试仍不做（重跑仍走手动运行入口）。

## 2. 改动

- **终态 `cancelled`（无迁移）**：`src/core/persistence/sqlite-scheduled-prompt-store.ts` 的 `SCHEDULED_EVENT_DELIVERY_STATUSES` 加 `cancelled`；`isDeliveryStatus` 认它（老库读回不被误判成 `queued`）；`updateEventDelivery` 的终态集合抽成 `isTerminalDeliveryStatus`（`done | failed | dropped | cancelled`）。`status` 是 TEXT 无 CHECK，取消写 `settled_at`，24h 终态清理照常生效。
- **Store（SQLite + Memory 双实现）**：
  - `cancelEventDelivery(promptId, deliveryId, nowIso): CancelEventDeliveryOutcome` → `{ kind: 'cancelled' | 'not-cancellable' | 'not-found', delivery? }`：只把属于该任务的 `queued` 行改成 `cancelled`（SQLite `UPDATE ... WHERE id=? AND prompt_id=? AND status='queued'` 兜底），`running` / 终态行返回 `not-cancellable`，id 不存在或属于别的任务返回 `not-found`。
  - `cancelQueuedEventDeliveries(promptId, nowIso): number`：批量只取消 `queued`，返回移动行数。
  - `countPendingEventDeliveries`（只数 `queued`+`running`）随之下降——取消腾出队列容量；`listDueEventDeliveries` / `drainPrompt` 只看 `queued`，被取消的行永不被执行；`UNIQUE(prompt_id, event_key)` 不变，同一事件发生仍被去重、不会重新入队。
- **HTTP（新增 2 条路由，路由普查 238 → 240：11 公开 + 229 bearer）** `src/http/scheduled-prompts-v1.ts` + `src/http/server.ts`（`zeus:scheduled:write`）：
  - `POST /api/v1/scheduled-prompts/:id/deliveries/:deliveryId/cancel` → 200 `{ delivery }`（与 6.4 投递视图同形，不下发原始 `event`）；未知任务 404 `SCHEDULED_PROMPT_NOT_FOUND`；未知投递/不属于该任务 404 `SCHEDULED_DELIVERY_NOT_FOUND`；非 `queued` 409 `SCHEDULED_DELIVERY_NOT_CANCELLABLE`（消息带当前状态）。
  - `POST /api/v1/scheduled-prompts/:id/deliveries/cancel` → 一次取消该任务全部 `queued` 投递，200 `{ cancelled: number }`；未知任务 404。
- **触发结果**：`src/core/org/scheduled-event-trigger.ts` `handle()` 等待 drain 期间若投递已被取消，不再归入 `queued`（fired / failed / skipped / queued / dropped 都不计）；重投同一 `eventKey` 走既有 `skipped` 去重。
- **控制台 `/scheduled`**（`src/http/client/scheduled.js` + `src/http/scheduled-page.ts`）：
  - `deliveryStatusLabel` 加 `cancelled` → 已取消 / Cancelled；徽标 `.d-cancelled` 用虚线 muted，不当错误渲染。
  - 投递区：`queued` 行尾「取消」按钮（`data-cancel-delivery`）；有排队项时区头「取消全部排队」按钮（`data-cancel-all`）；`running` 行没有按钮。
  - `loadHistory(id)` 从 `openHistory` 拆出作为抽屉刷新路径：取消成功后 toast 并原地重画（重画把焦点按钮删掉时焦点交回抽屉关闭按钮）；失败也 toast 并重画以反映真实状态。
  - `h-body` 点击代理新增两条取消分支（点击后按钮先禁用，防双击重发）。

## 3. 验证读数（Node v22.23.4）

- 定向：`src/core/org/scheduled-event-queue.test.ts`（+2：双 store 取消语义、取消队头不执行且后一条照常按原 not_before 轮到）、`tests/scheduled-prompts-http.test.ts`（+3：单条取消视图/计数、409+404、批量计数）、`tests/scheduled-trigger-console.test.ts`（+2 + 状态标签清单加 cancelled）、`tests/operator-surface-coverage.test.ts`、`tests/client-script-inline.test.ts`、`tests/ui-ux-refresh.test.ts` 全绿。
- 全量门禁：见下节（提交前实跑）。

## 4. 提交前门禁（实跑，Node v22.23.4）

- [x] `npm run build` ✅
- [x] `npm run typecheck` ✅
- [x] `npm run lint` ✅ 0 errors / 1394 warnings（基线持平；新测试的 `expect.any` 警告已改为 `typeof`）
- [x] `npm test` ✅ 366 文件 / 3988 项全绿（+8：store 双实现 +2、trigger +1、HTTP +3、console +2）
- [x] `tests/doc-consistency.test.ts` 18/18
- [x] `npm run doc:anchors` 163 锚点 0 漂移

## 5. 本机验证与发布记录

- **备份**：`~/000mycodes-backups/zeus/zeus-pre-6.5-p4-38-20261225.sqlite`（`PRAGMA integrity_check` = ok）与同名前缀 `.env`（chmod 600）。
- **重建与重启**：Node v22.23.4 `npm run build`；`launchctl kickstart -k gui/$(id -u)/com.bayjf.zeus.tier0.serve`，PID 1779 → 85872。`/healthz` `/supervisor` `/board` `/scheduled` 均 200；`/scheduled` 下发 HTML 含 `data-cancel-delivery` / `data-cancel-all` /「取消全部排队」。
- **路由挂载**：两条新 POST 无 token 均 401；带 operator bearer、未知任务 404 `SCHEDULED_PROMPT_NOT_FOUND`；未知投递 404 `SCHEDULED_DELIVERY_NOT_FOUND`。
- **真机端到端**（临时事件任务 `sp-my2twrc1-0001`，`eventName: board.task.review`、`runtime: no-such-runtime` 让首次触发秒败不耗模型；测后已删任务；临时卡 b-069…b-073 已 blocked → DELETE，库表残留计数 0/0/0/0）：
  - 卡进 `in_review` 立刻触发（delivery + run 落 `failed` / `runtime_missing`）；10s 节流窗内的第二张卡入队：`deliveries` 出现 `queued` 且 `notBefore` = 上次触发 +10s，`pendingDeliveries: 1`。
  - `POST /api/v1/scheduled-prompts/:id/deliveries/sed-my2txf4d-0005/cancel` → 200 `{delivery.status: "cancelled", settledAt: "2026-12-25T10:10:15.832Z"}`；重复取消 → 409 `SCHEDULED_DELIVERY_NOT_CANCELLABLE`（当前状态 cancelled）；等过 `notBefore`（+9s）后该投递没有生成 run（runs 仍 2 条）、`pendingDeliveries: 0`。
  - 再造一轮排队后 `POST /api/v1/scheduled-prompts/:id/deliveries/cancel` → `{"cancelled":1}`，`pendingDeliveries: 0`，runs 3 条（只有立即触发的 3 张卡，排队卡 b-073 无 run）。
  - `serve.log` 仅 3 条预期的 `scheduled-event fire failed`（`no-such-runtime`），无其他异常。
- **提交**：`437bcdc feat(scheduled): cancel queued event deliveries`（feat 代码+测试）；本记录与 handoff 回填走 docs 提交 `87df271`。
- **合并**：`dev → main` PR [#276](https://github.com/bayernjf/zeus/pull/276) 用 merge commit `670703a` 合入（2026-12-25T10:46:47Z）；PR CI run `51769107555` / `51769131749` 均 success（18/18 pass）；main CI run `51772803801` **9/9 success**。
- **合并后重启**：备份 `~/000mycodes-backups/zeus/zeus-pre-6.5-merge-20261225.sqlite`（integrity ok）+ `.env` → Node v22.23.4 重建 dist → `launchctl kickstart -k`（PID 85872 → 76820）→ 四页 200、`/scheduled` 含 `data-cancel-delivery`/`data-cancel-all`；两条新 POST 无 token 401、带 bearer + 未知任务 404 `SCHEDULED_PROMPT_NOT_FOUND`。本次发布后回填为本地提交（未 push）。