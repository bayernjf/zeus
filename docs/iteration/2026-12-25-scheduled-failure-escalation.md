# Scheduled 6.13 连续失败升级迭代记录（2026-12-25）

状态：已随 PR #284 合入 main 并验证（2026-12-25，merge `935f574`，8787 PID 98817 → 39454）
关联：`handoff.md` P4-47；设计稿 `docs/design-scheduled-triggers.md` §9.15；前置 6.10 见 `docs/iteration/2026-12-25-scheduled-run-notify.md`

## 1. 起点与选题

- 6.10 把「跑完了」接到了决策 webhook（`scheduled.run`，每次结算一条），但连挂 5 天和挂 1 天在接收方与 `/scheduled` 页面上权重一样：都只是一条 `failed`——四模块盘点里 scheduled 的缺口 #3。
- 不另造通道：订阅注册表、HMAC 签名、幂等投递键、四条结算路径共用的 `onRunSettled` 钩子都在库，6.13 只需要从 run 历史算出 streak、在跨阈值那一次多推一条 `scheduled.failure-escalation`，并把 streak 放进列表响应给行内徽标。

## 2. 改动

- **新 `src/core/org/scheduled-failure-escalation.ts`**：
  - 常量 `SCHEDULED_FAILURE_ESCALATION_THRESHOLD = 3`、`SCHEDULED_FAILURE_ERROR_MAX_CHARS = 500`、`SCHEDULED_FAILURE_ESCALATION_TYPE = 'scheduled.failure-escalation'`。
  - `consecutiveFailureStreak(runs)`：`runs` 为 `listRuns` 的新→旧顺序，只数开头连续的 `status === 'failed'`，遇 `done`/`running` 停；带 `length`、`firstFailedRunId`/`firstFailedAt`（streak 起点）、`lastFailedRunId`/`lastFiredAt` 与最新一条失败 run 的 `failureKind`/`error`（截 500）/`runtime`。
  - `scheduledFailureEscalation(prompt, runs, escalatedAt, threshold = 3)`：仅当 `streak.length === threshold` 返回 payload（`type`、`promptId`、`promptName`、`organizationId`、`consecutiveFailures`、`threshold`、`firstFailedRunId`/`firstFailedAt`、`lastRunId`/`lastFiredAt`、`escalatedAt`，可选 `failureKind`/`error`/`runtime`）；低于、超过阈值都不发（一次故障一条升级，成功后新 streak 有新的首条失败 run id）。
  - `scheduledFailureDeliveryId`：`scheduled:<firstFailedRunId>:failure-escalation`。
- **`src/core/org/scheduled-run-notify.ts`**：`ScheduledRunNotifier` 增 `listRuns` / `escalationThreshold` 依赖；`notify()` 仍先照常推 `scheduled.run`（每次结算），失败结算时再读 run 历史、满阈值时用同一 `deliverSignedWebhook` 推一条升级（独立幂等键、只发 active 订阅、读历史抛错 fail-soft，不影响 per-run 通知）。
- **`src/http/serve.ts`**：`ScheduledRunNotifier` 装配 `listRuns: promptId => scheduledStore.listRuns(promptId)`；四条结算路径（runner / event / webhook / manual）共用 `onRunSettled`，一处生效。
- **`src/http/scheduled-prompts-v1.ts`**：`ScheduledPromptView` 加 `consecutiveFailures`；列表路由每 prompt 计算 streak（0 缺省）+ 顶层 `failureEscalationThreshold`。
- **`src/http/client/scheduled.js` + `src/http/scheduled-page.ts`**：`ScheduledPromptShape` 加 `consecutiveFailures`；状态接 `failureEscalationThreshold`；行内达到阈值显示 `.badge.failing`「连续失败 N 次」/「Failed ×N」并加 CSS。
- **未做**：无新路由（普查保持 240）、无迁移、无新 env；不自动暂停任务；不补发上线前已有 streak；不做每 prompt 阈值/静默窗口；`scheduled.run` 每次结算照推的语义不变。

## 3. 验证读数（Node v22.23.4）

- 定向：`src/core/org/scheduled-failure-escalation.test.ts` 12 例（streak 口径、阈值边界、载荷、幂等键）、`scheduled-run-notify.test.ts` +6（17）、`tests/scheduled-prompts-http.test.ts` +2（35）；连同 scheduled 控制台/页面脚本/图标 7 文件 131 例绿。
- 全量门禁：`npm test` **370 文件 / 4070 项全绿**（+1 文件 / +20 项）；`typecheck` / `build` 过；`npm run lint` 0 errors / 1394 warnings；`doc-consistency` 18/18；`doc:anchors` 0 漂移。

## 4. 提交

- `1989cf8 docs(handoff): record PR #283 merge and restart`（6.12 合并回填）
- `63980d8 feat(scheduled): escalate consecutive run failures`
- `1b9c23b docs: record 6.13 scheduled failure escalation`

## 5. 合并与发布（2026-12-25）

- **合并**：`dev → main` PR [#284](https://github.com/bayernjf/zeus/pull/284) 用 merge commit `935f574` 合入（2026-12-25T14:38:46Z）；PR CI run `51800425367`（push）与 `51800457379`（pull_request）均 success（18/18 pass）；main CI run [51801016696](https://github.com/bayernjf/zeus/actions/runs/51801016696) 9/9 success。
- **备份与重启**：`~/000mycodes-backups/zeus/zeus-pre-6.13-merge-20261225.sqlite`（`PRAGMA integrity_check` = ok）+ 同名前缀 `.env`（0600）→ Node v22.23.4 重建 dist（exit 0）→ `launchctl kickstart -k`（PID 98817 → 39454）。
- **重启后探测**：`/healthz` `/supervisor` `/board` `/scheduled` 均 200；`GET /api/v1/scheduled-prompts` 返回 `failureEscalationThreshold: 3`、1 条任务（`sp-mxnizbj5-0001`，无 `consecutiveFailures` 字段）；`/scheduled` HTML 含 `.badge.failing` CSS 与内联脚本新逻辑（`consecutiveFailures` ×3、`failureEscalationThreshold` ×6）；boot 日志 14:43:44 listening、无 error/warn。
