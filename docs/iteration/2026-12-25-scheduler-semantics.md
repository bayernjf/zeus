# Scheduled 6.14 两套定时边界澄清迭代记录（2026-12-25）

状态：已随 PR #285 合入 main 并验证（2026-12-25，merge `7019d11`，8787 PID 39454 → 99144）
关联：`handoff.md` P4-48；设计稿 `docs/design-scheduled-triggers.md` §9.16；前序 6.13 见 `docs/iteration/2026-12-25-scheduled-failure-escalation.md`

## 1. 起点与选题

- 仓库里有两个都叫调度器的模块：
  - `ScheduledPromptRunner`：`/scheduled` 控制台；每日/每周/每月/间隔/cron/事件/入站 webhook/手动触发；直接 spawn 运行时回答并写 `scheduled_prompt_runs`，不建卡、不过审批门。
  - `CronOrgScheduler`（F5.2）：任何控制台都没有，只有 `/api/v1/org/goals`（5 条）与 `goal-templates`；每 60s 扫 `status=active` 的 daily/weekly goal，按 UTC 窗口建 org task，`claim` + `TaskWorker` 派单后走执行器与评审门。
- 文档/页面/注释都没有一处把这层关系讲清；`handoff.md` 的 P4-01 历史段还写着「定时任务要产出可读可审的看板卡」（P4-03 已推翻，改成直接让运行时回答）。四模块盘点里这条排在工程候选第 1。

## 2. 改动

- **设计稿 `docs/design-scheduled-triggers.md` §9.16「两套定时的边界」**：7 维对比表（入口/存储/触发/触发后做什么/结果面/幂等键/活库现状 2026-12-25：`scheduled_prompts` 1 行、`org_goals` 0 行）、怎么选、明确不做（不合并、不迁移、不删、不学 6.12 挂开关）、页面导语为何不写对方路由字面量的守卫说明；文首状态行补 6.14。
- **`src/http/scheduled-page.ts`**：`/scheduled` 导语 zh+en 补一句边界说明——另一套定时（组织目标，仅有 API、没有控制台）不在这页、互不相通；不写 `/api/v1/org/goals` 字面量。
- **`src/core/org/scheduled-prompt-runner.ts` / `src/core/org/scheduling/cron-scheduler.ts`**：头注释互指对方调度器与 §9.16。
- **`handoff.md` P4-01 历史段**：在同一条「不复用 org_goals/CronOrgScheduler」后补 6.14 后注，说明 P4-03 已改口径、真实边界以 §9.16 为准。
- **测试**：`tests/scheduled-trigger-console.test.ts` +1（导语含边界说明、且不含 `/api/v1/org/goals` 字面量）；`tests/operator-surface-coverage.test.ts` 会在 `/scheduled` 页面出现该路径字面量时误判成「控制台驱动 `POST /api/v1/org/goals`」而失败——第一次写导语就踩到，改为不带路径的文案并在测试里钉住「不含」。
- **未做**：不合并两套、不迁移 goal、不删 `CronOrgScheduler`/`org_goals`、不加开关；无新路由（普查 240）、无迁移、无新 env。

## 3. 验证读数（Node v22.23.4）

- 定向：`tests/scheduled-trigger-console.test.ts` 26 例（+1）、`tests/operator-surface-coverage.test.ts` 全绿、`src/core/org/scheduling/` 2 文件 13 例绿。
- 全量门禁：`npm test` **370 文件 / 4071 项全绿**（+1 项）；`typecheck` / `build` 过；`npm run lint` 0 errors / 1394 warnings；`doc-consistency` 18/18；`doc:anchors` 0 漂移。
- 活库核对（本机 `data/zeus.sqlite`）：`org_goals` 0 行、`scheduled_prompts` 1 行；`data/logs/serve.log` 最近 boot 有 `org-scheduler assembled intervalMs=60000 timezone=UTC execution=worker`。

## 4. 提交

- `0443710 docs(handoff): record PR #284 merge and restart`（6.13 合并回填）
- `eeaa5d5 feat(scheduled): clarify the goal-vs-prompt boundary`
- `c8ac81d docs: record 6.14 scheduler boundary clarification`

## 5. 合并与发布（2026-12-25）

- **合并**：`dev → main` PR [#285](https://github.com/bayernjf/zeus/pull/285) 用 merge commit `7019d11` 合入（2026-12-25T15:37:11Z）；PR CI run `51807727929`（push）与 `51807759276`（pull_request）均 success（18/18 pass）；main CI run [51808265610](https://github.com/bayernjf/zeus/actions/runs/51808265610) 9/9 success。
- **备份与重启**：`~/000mycodes-backups/zeus/zeus-pre-6.14-merge-20261225.sqlite`（`PRAGMA integrity_check` = ok）+ 同名前缀 `.env`（0600）→ Node v22.23.4 重建 dist（exit 0）→ `launchctl kickstart -k`（PID 39454 → 99144）。
- **重启后探测**：`/healthz` `/supervisor` `/board` `/scheduled` 均 200；`/scheduled` HTML 含新导语（zh `两者互不相通` ×1、en `API-only, no console` ×1）且不含 `/api/v1/org/goals` 字面量（×0）；boot 日志 15:41:05 `org-scheduler assembled` + `listening`、无 error/warn。
