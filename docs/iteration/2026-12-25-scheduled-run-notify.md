# Scheduled 6.10 跑完通知 webhook 迭代记录（2026-12-25）

状态：已完成并已随 PR #281 合入 main（2026-12-25）
关联：`handoff.md` P4-43；设计稿 `docs/design-scheduled-triggers.md` §9.13；前置 6.9 见 `docs/iteration/2026-12-25-scheduled-cron.md`

## 1. 起点与选题

- 6.3–6.9 把触发模型补全（事件队列、入站 webhook、月度 / 间隔 / cron）之后，scheduled 的「跑完了」信号仍然只有 `/scheduled` 页面的未读红点（`zeus_sched_seen` 在 localStorage）——人不开页面就不知道 20:00 那趟失败了。四模块剩余空间盘点里 scheduled 的功能缺口第 2 条就是「跑完通知只有页面红点」。
- 不另造通知通道：决策 webhook 的订阅注册表（`decision_webhooks`，含 SQLite / JSONL / 内存三种 store）和签名投递已经在库，6.10 只需把**结算事件**接上去——接收方不需要新注册，用 body 的 `type` 区分两条频道。

## 2. 改动

- **共享投递**（`src/core/decision-service/webhook.ts`）：把 `DecisionWebhookDispatcher.deliver()` 里的签名 / 重试 / 头构造段抽成导出 `deliverSignedWebhook(subscription, body, deliveryId, options)`（默认 `guardedFetch`、3 次尝试、200ms 起指数退避）；dispatcher 的 `deliver` 改为调它，行为不变（既有 13 例 decision webhook 测试全绿）。
- **通知模块**（新 `src/core/org/scheduled-run-notify.ts`）：
  - 常量 `SCHEDULED_RUN_OUTPUT_PREVIEW_CHARS = 200`、`SCHEDULED_RUN_ERROR_MAX_CHARS = 500`。
  - `ScheduledRunNotification`：`type:"scheduled.run"`、`runId`、`promptId`、`promptName`、`organizationId`、`trigger`、`status`（`done`|`failed`）、`firedAt`、`settledAt`，可选 `runtime` / `durationMs` / `failureKind` / `error`（截 500）/ `outputPreview`（截 200，空答案不带）。
  - `scheduledRunNotification(prompt, run, settledAt)` 纯函数：run 非 `done`/`failed` 返回 undefined。
  - `scheduledRunDeliveryId`：`scheduled:<runId>:<status>`。
  - `ScheduledRunNotifier`：`notify()` fire-and-forget，`store.list()` 过滤 `active`，逐订阅 `deliverSignedWebhook`，任何异常 fail-soft；无订阅即 no-op。
- **四条结算路径接 `onRunSettled?: ScheduledRunSettledHook`**（各加私有 `notifySettled`，回读结算行、try/catch 吞错）：
  - `src/core/org/scheduled-prompt-runner.ts`：`tick` 成功与失败分支在 `markFired` 后调；
  - `src/core/org/scheduled-webhook-trigger.ts`：`settle` 成功与失败分支；
  - `src/core/org/scheduled-event-trigger.ts`：`drain` 成功与失败分支（`updateEventDelivery` 之后）；
  - `src/http/scheduled-prompts-v1.ts`：`runScheduledPromptRoute` 的 done / failed 分支（`getRun` 回读后）+ 模块级 `notifyManualRunSettled`；`ScheduledPromptDeps.onRunSettled`。
- **装配**（`src/http/serve.ts`）：scheduled 块内用既有 `decisionWebhookStore` 构造 `ScheduledRunNotifier`（store 不存在则不建），同一 `onRunSettled` 传给 `ScheduledWebhookTrigger`、`scheduledPrompts`、`ScheduledEventTrigger`、`ScheduledPromptRunner` 四个构造点。
- **`.env.example`**：决策 webhook 订阅段补一句同样的订阅也收 `scheduled.run`（无新 env）。
- **文档修正**：`serve.ts` 增行导致两处带校验词的行号引用漂移，已重钉：`docs/audit-2026-09.md` 的 `serve.ts:853 #RuntimeBootError` → `:854`；`docs/deferred-items.md` 的 `serve.ts:1351 #internalToken` → `:1366`。
- **未做**：无新路由（普查 240）、无迁移、无新 env；不做每订阅频道过滤、死信/重发、连续失败抑制；`/scheduled` 未读红点语义不变。

## 3. 验证读数（Node v22.23.4）

- 定向：`src/core/org/scheduled-run-notify.test.ts`（新文件 11 例：载荷构造 5 / 投递键 1 / notifier 5——active 订阅签名投递、inactive 跳过、空注册表 no-op、注册表/网络失败 fail-soft、running 忽略）、`scheduled-prompt-runner.test.ts` +2（成功+失败调钩子、钩子抛错不改 run 结果）、`scheduled-webhook-trigger.test.ts` +2（成功 / 失败）、`scheduled-event-trigger.test.ts` +1（成功+失败）、`tests/scheduled-prompts-http.test.ts` +1（done / failed / 钩子抛错三路）、`tests/decision-webhook.test.ts` 13 例回归全绿。
- 全量门禁：见下节（提交前实跑）。

## 4. 提交前门禁（实跑，Node v22.23.4）

- [x] `npm run typecheck` ✅
- [x] `npm run lint` ✅ 0 errors / 1394 warnings（基线持平）
- [x] `npm run build` ✅ exit 0
- [x] `npm test` ✅ 368 文件 / 4047 项全绿（+1 文件 / +17 项）
- [x] `tests/doc-consistency.test.ts` 18/18
- [x] `npm run doc:anchors` 163 锚点 0 漂移

## 5. 本机验证记录

- **备份**：`~/000mycodes-backups/zeus/zeus-pre-6.10-p4-43-20261225.sqlite`（`sqlite3 .backup`，`PRAGMA integrity_check` = ok）与同名前缀 `.env`（0600）。
- **重启**：`launchctl kickstart -k gui/$(id -u)/com.bayjf.zeus.tier0.serve`，PID 44538 → 61508；`/healthz` `/supervisor` `/board` `/scheduled` 均 200。
- **真机通知链路**（临时本地接收端 `127.0.0.1:18987`，测后已删）：
  - `POST /api/v1/decision-webhooks` 注册订阅 `wh_my2z22vg_1`（url `http://127.0.0.1:18987/hook`，测试 secret 16 位）。
  - `POST /api/v1/scheduled-prompts` 建临时任务 `sp-my2z22vz-0001`（runtime `doubao`，23:59 避免到点自触发）。
  - `POST /api/v1/scheduled-prompts/sp-my2z22vz-0001/run {wait:true}` → 12.1s 完成，run `spr-my2z2657-0002` 结算 `done`（输出「你好」，runtime `doubao`，durationMs 12103）。
  - 接收端收到 1 条 POST `/hook`：`x-zeus-delivery-id: scheduled:spr-my2z2657-0002:done`、`content-type: application/json`，body `type=scheduled.run status=done trigger=manual runId=spr-my2z2657-0002 promptId=sp-my2z22vz-0001 promptName=6.10 通知验证（临时） outputPreview=你好 runtime=doubao durationMs=12103 firedAt=2026-12-25T12:33:49.723Z settledAt=…`；用测试 secret 复核 `x-zeus-signature`（body-only）与 `x-zeus-webhook-signature`（timestamp\nnonce\nbody）两种 HMAC 均为 true。
  - 清理：`DELETE` 临时任务与订阅各 204；列表回到 1 个任务（原 `sp-mxnizbj5-0001`）/ 0 条订阅；`scheduled_prompt_runs` 无临时行残留；接收端进程已停。
- **提交**：`cc6f0af feat(scheduled): notify webhook on run settlement`（代码+测试）；本记录、设计稿 §9.13、feature-inventory、`.env.example` 与 handoff 回填走 docs 提交 `18b86cb docs(scheduled): record 6.10 run webhook`（本地提交，随 dev 推送入 PR）。

## 6. 合并与合并后验证

- **合并**：`dev → main` PR [#281](https://github.com/bayernjf/zeus/pull/281) 用 merge commit `8ccf998` 合入（2026-12-25T12:49:32Z）；PR CI run `51787168640`（push）与 `51787200024`（pull_request）均 success（18/18 pass）；main CI run [51787667488](https://github.com/bayernjf/zeus/actions/runs/51787667488) **9/9 success**。
- **合并后重启**：备份 `~/000mycodes-backups/zeus/zeus-pre-6.10-merge-20261225.sqlite`（`PRAGMA integrity_check` = ok）+ 同名前缀 `.env`（0600）→ Node v22.23.4 重建 dist（exit 0）→ `launchctl kickstart -k`（PID 61508 → 37655）→ `/healthz` `/supervisor` `/board` `/scheduled` 均 200；`/scheduled` HTML 含 `e-cron`（12 处，基线未回退）；API 探测 1 个任务 / 0 条 webhook 订阅；`schema_migrations` 最新仍为 `0045_scheduled_prompt_cron`（本批无迁移）。
- **合并后真机通知链路**：临时本地接收端 `127.0.0.1:18987` → 注册订阅 `wh_my2zru3f_1` → 建临时任务 `sp-my2zru4h-0001` → `POST /:id/run {wait:true}` → 13.3s 后 run `spr-my2zru5s-0002` 结算 `done`（输出「你好」，runtime `doubao`）→ 收到 1 条 POST：`x-zeus-delivery-id: scheduled:spr-my2zru5s-0002:done`，`type=scheduled.run status=done trigger=manual outputPreview=你好`，两种 HMAC 复核均为 true；清理后 1 任务 / 0 订阅 / 0 临时 run 行。本次发布后回填为本地 docs 提交（未 push）。
