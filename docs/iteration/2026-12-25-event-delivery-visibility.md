# Scheduled 6.4 事件投递可见性迭代记录（2026-12-25）

状态：已完成（PR #275 已合入 main `c057f2d`，本机 8787 已重启验证）
关联：`handoff.md` P4-37；设计稿 `docs/design-scheduled-triggers.md` §9.7；前置 6.3 见 `docs/iteration/2026-12-25-inline-client-scripts-and-6-3.md`

## 1. 起点与选题

- 上一班（PR #274，merge commit `1d9f797`）把 6.3 事件持久队列合入 main，本机 8787 已应用迁移 `0042_scheduled_event_queue`。
- 待办登记里只剩 blocked / 冻结项（Z-06、E2.5、P3-06），6.3 留下的可见性缺口成了下一刀：
  - 队列只在 SQLite 里，`/scheduled` 的运行历史只有 runs，看不见投递（queued / running / failed / dropped）；
  - `serve.ts` 的 `onBoardStatusChange` 调 `eventTrigger.handle(event)` 时丢弃了返回值，`result.dropped`（超队列上限 / 停用任务）没有日志，操作者无法解释「事件怎么没触发」。
- 选题：**6.4 只做队列「读面」**——runs 响应带 `deliveries` + `pendingDeliveries`、控制台渲染事件投递区、dropped 写 warn 日志；不改 §9.4 的投递状态机、不加迁移、不加 HTTP 路由（路由普查保持 238）。

## 2. 改动

- `src/http/scheduled-prompts-v1.ts`：新增 `ScheduledEventDeliveryView` 与 `deliveryView()`；`GET /api/v1/scheduled-prompts/:id/runs` 响应新增：
  - `deliveries`：`listEventDeliveries(promptId)` 的插入序取尾部（与 `limit` 同窗：默认 20、最大 100）后反转，最新在前；字段 `id/eventKey/eventName/summary?/status/attempts/enqueuedAt/notBefore/settledAt?/lastError?`；原始 `event` 对象（`details`/`organizationId`）不下发。
  - `pendingDeliveries`：`countPendingEventDeliveries(promptId)`（`queued` + `running`）。
- `src/http/client/scheduled.js`：新增 `ScheduledDelivery` typedef、`deliveryStatusLabel()`、`renderDeliveries()`；`openHistory` 在 runs 列表上方渲染「事件投递」区（有投递才出现）：状态徽标（queued 排队中 / running 运行中 / done 已完成 / failed 失败 / dropped 已丢弃）、事件标签 + 摘要 + 入队时间；`queued` 行显示 `notBefore`（最早可执行时间，即节流 / 忙退避）；`attempts > 0` 显示尝试次数；有 `lastError` 显示原因（dropped 上限原因、failed 错误）；标题带「未完成 N」。
- `src/http/scheduled-page.ts`：投递行样式（只用 token；无 raw 颜色；字号 ≥ 12px，符合 ui-ux-refresh 门禁）。
- `src/http/serve.ts`：`onBoardStatusChange` 的 `eventTrigger.handle(event)` 改为 `.then(result => ...)`，`result.dropped.length > 0` 时写 `log.warn('scheduled-event', 'deliveries dropped', { event, card, dropped: [{ promptId, eventKey, reason }] })`。
- 锚点：`serve.ts` 插行使 `docs/deferred-items.md` 的 `src/http/serve.ts:1337` 漂移 14 行，经 `node scripts/repin-doc-anchors.mjs --write` 重钉为 `1351`。

## 3. 验证读数（Node v22.23.4）

- 定向：`tests/scheduled-prompts-http.test.ts`（+3 条 6.4 用例）、`tests/scheduled-trigger-console.test.ts`（+3 条）、`tests/client-script-inline.test.ts`、`tests/ui-ux-refresh.test.ts`、`tests/operator-surface-coverage.test.ts` 全绿。
- 全量门禁：`npm run build` ✅、`npm run typecheck` ✅、`npm run lint` ✅（0 errors / 1394 warnings，与基线持平）、`npm test` ✅ **366 文件 / 3980 项**（6.3 基线 3974，净增 6）。
- 文档门禁：`tests/doc-consistency.test.ts` 18/18、`npm run doc:anchors` 163 锚点 0 漂移。

## 4. 本机验证（已完成，2026-12-25）

- [x] `npm run build`（Node v22.23.4）→ dist 含 6.4 代码（`dist/http/scheduled-prompts-v1.js`、`dist/http/client/scheduled.js` 均搜到 `deliveries`）。
- [x] 备份 `~/000mycodes-backups/zeus/zeus-pre-6.4-p4-37-20261225.sqlite`（`integrity_check` = ok）→ `launchctl kickstart -k gui/$(id -u)/com.bayjf.zeus.tier0.serve`（PID 97928 → 68984）。
- [x] 探测：`/healthz`、`/supervisor`、`/board`、`/scheduled` 均 200；`/scheduled` HTML 含 `事件投递` / `renderDeliveries`；`GET /api/v1/scheduled-prompts/sp-mxnizbj5-0001/runs` 响应键 = `['deliveries','pendingDeliveries','runs']`（runs 15、deliveries 0、pendingDeliveries 0；库中 `scheduled_event_deliveries` 0 行，符合当前无事件任务）。

## 5. 发布记录（已完成）

- [x] 推 `origin/dev`（`19819ab` + `6d0f8f1` + `ee742fb`）→ 开 `dev → main` PR [#275](https://github.com/bayernjf/zeus/pull/275)；CI run `51764342563`（push）与 `51764363507`（pull_request）均 success（18/18 pass）。
- [x] PR #275 用 merge commit `c057f2d` 合入 main（2026-12-25T09:46:31Z）；main CI run [51765341973](https://github.com/bayernjf/zeus/actions/runs/51765341973) **9/9 success**。
- [x] 合并后本机：备份 `~/000mycodes-backups/zeus/zeus-pre-6.4-merge-20261225.sqlite`（integrity ok）+ `.env` → Node v22.23.4 重建 dist → `launchctl kickstart -k`（PID 68984 → 1779）→ `/healthz` `/supervisor` `/board` `/scheduled` 200，runs 响应键 `deliveries`/`pendingDeliveries`/`runs`，`/scheduled` 含 `renderDeliveries`。
- [x] 发布后回填（handoff P4-37 / 本记录 §5 / Recent changes）本地提交（未 push）。