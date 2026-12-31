# CHAT-RETRY-PRECHECK-01：失败/驳回重试路径接入同一派发预检

日期：2026-12-31
状态：已实现，本地门禁与真实 8787 验收通过（PR #346 已合入 dev）

## 1. 背景与缺口

`POST /api/v1/org/tasks/:id/dispatch {retry:true[, patch]}` 用于把 `failed` 任务（`retryTask`）或 `review` 任务（`rejectTaskReview`）重开并立即派发。此前该路径完全跳过派发预检：坏工作区、停用/人工员工、SOP 不兼容、chat payload 缺字段都会在重开后才由 `claim()`/执行器失败；review 路径还会在发现阻塞前先丢弃 worktree，patch 也会被持久化。

## 2. 改动

- `src/core/org/org-service.ts`：
  - 新增 `preflightRetryTask(taskId, patch?)`：仅允许 `failed` / `review` 且未归档任务，其他状态返回 `TASK_NOT_RETRYABLE`（`TASK_CONFLICT`，409）；复用全部派发门禁（dependencies → assignee → SOP → workspace → payload → deadline），返回 `status` 为原任务状态。
  - 抽出私有 `evaluatePreflight(task, candidate, retry)`，pending 预检与 retry 预检共用同一套检查逻辑；新增 `applyRetryTaskPatch` 用 `normalizeOperatorTaskPatch` 在候选副本上验证并应用 `RetryOrgTaskPatch`（title/goal/constraints/acceptance/deadlineMs/feedback），不修改任务、不写库、不 acquire/释放 worktree；非法 patch 抛 `VALIDATION_FAILED`。
- `src/http/org-v1.ts`：
  - `POST /api/v1/org/tasks/:id/preflight` 支持 `{ retry: true, patch? }` 预览重试候选，原 pending 预检语义不变。
  - `dispatchTaskRoute` 对 `retry:true` 且当前为 `failed`/`review` 的任务，在 `reopenFailed` 之前先 `preflightRetryTask`：阻断时走 `sendPreflightBlocked` 返回 4xx + `details.preflight`，任务保持原状态、worktree 保持原样、patch 不落库；通过后才重开/claim。非 retry 的 pending 路径不变。
- 无新 HTTP 路由（保持 267 条）、无迁移、无新 env、无 i18n/前端改动。
- 测试 +2（4375 → **4377**，文件 394 不变）：`src/core/org/org-service.test.ts` 新增 `preflightRetryTask` 单测（failed/review 门禁、patch 预览不落库、坏工作区/停用员工/非法 patch/非重试状态）；`tests/http-org-worker.test.ts` 新增 HTTP 测试（retry 预检预览、阻断重试保持 failed 且不落 patch、带修复 patch 重试成功）。

## 3. 本地门禁

- `npm run typecheck` 通过；`npm run lint` 0 error / **1437 warning**（与基线一致）；`npm test` **394 文件 / 4377 项全绿**；`npm run build` 通过。
- `tests/doc-consistency.test.ts` 18/18、`tests/operator-surface-coverage.test.ts` 11/11、`tests/web-supervisor-i18n.test.ts` 40/40、`npm run doc:anchors` 0 drift。

## 4. 真实 8787 验收（只读，未写入真实库）

- 备份真实库：`/Users/jiangfeng/000mycodes-backups/zeus/zeus-pre-retry-preflight-20261231-182854.sqlite` 与 `.env`（0600，`PRAGMA integrity_check=ok`）；备份时任务分布 cancelled 6 / done 33 / failed 20 / pending 10 / review 13。
- 以 feature 分支构建并 `launchctl kickstart` 重启 8787，PID `39688 → 13618`，`/healthz` 200。
- 选中已有 failed 任务 `task-mxo67sw8-0e98q`（仓库 `/tmp/cb-smoke` 已不存在）：`POST /api/v1/org/tasks/task-mxo67sw8-0e98q/preflight {retry:true}` → 200、`ready=false`、`status=failed`、blocker `WORKSPACE_REPO_MISSING`；带 `patch:{goal:"重试预检候选目标-不应落库"}` 预览 → 200、`effective.goal` 变为候选目标且仍报 `WORKSPACE_REPO_MISSING`。
- 对同一任务 `POST /dispatch {retry:true}` 与 `{retry:true, patch:{goal:"..."}}` 均返回 **409 `WORKSPACE_REPO_MISSING`**，`details.preflight.ready=false` 且 blocker 为 `WORKSPACE_REPO_MISSING`；操作前后数据库行 `status/title/updated_at/workspace_base_repo/payload_sha256` 完全一致（仍为 failed，patch 未落库）。
- 对保留的 review 任务 `task-myb7of18-046i1` 做只读 `POST /preflight {retry:true}` → 200、`status=review`、`ready=true`；未调用 dispatch，任务保持 review。
- 全程未新增/修改/删除任何任务或会话数据。
