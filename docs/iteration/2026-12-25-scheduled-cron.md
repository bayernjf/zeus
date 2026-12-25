# Scheduled 6.9 cron 表达式触发迭代记录（2026-12-25）

状态：已完成并已随 PR #280 合入 main（2026-12-25）
关联：`handoff.md` P4-42；设计稿 `docs/design-scheduled-triggers.md` §9.12；前置 6.8 见 `docs/iteration/2026-12-25-scheduled-interval.md`

## 1. 起点与选题

- 6.7 月度、6.8 间隔之后，时间触发的最后一块缺口是 cron 表达式（四模块剩余空间盘点里 scheduled 触发模型扩展的第三刀）。
- cron 按 **prompt 的时区** 求值（整个模型都是墙上时钟；不能拿 orchestrator 那个 UTC 求值器直接顶）。语法沿用 orchestrator 同款 5 字段子集（`*`/`?`/列表/区间/步长，`7`＝周日），日/周同时受限取 OR。
- 与 `weekdays`、`dayOfMonth`、`intervalMinutes` 四选一互斥；节假日日历不参与 cron。

## 2. 改动

- **求值器**（新 `src/core/org/scheduled-cron.ts`）：`parseCronExpression(expr)` → `CronFields`（`null` 表示非法）；`cronDayMatches(fields, day, weekday)` 做月份过滤 + `0=Sun…6=Sat` 换算 + 日/周 OR。
- **模型**（`src/core/org/scheduled-prompts.ts`）：`ScheduledPrompt.cronExpression` + Create/Update 输入字段；`normalizeCronExpression`（trim + 压空白 + 同一解析器校验，非法抛错，`null`/空清除）；`assertDayRule` 扩到四选一；`isDue` cron 分支；`nextRunAt` cron 分支（按天走最多 1464 天，命中日按 `hours × minutes` 找第一个 `> now`）；`fireKey` 在 cron 模式下用当前本地分钟（与间隔共用 `dynamic` 判定）。
- **迁移 0045**（`src/core/persistence/schema.ts`）：`MIGRATION_0045_SCHEDULED_PROMPT_CRON` 给 `scheduled_prompts` 加 `cron_expression TEXT`（`addColumnIfMissing`，幂等）；`SCHEMA_SQL` 同步；`persistence.test.ts` 清单三处补 0045。
- **Store**（`src/core/persistence/sqlite-scheduled-prompt-store.ts`）：`rowToPrompt` 读 `cron_expression`；`applyUpdate` 合并后 `assertDayRule(weekdays, dayOfMonth, intervalMinutes, cronExpression)`；INSERT / UPDATE 增列；Memory 共用。
- **HTTP**（`src/http/scheduled-prompts-v1.ts`）：create 透传 `cronExpression`；patch 原样走 `store.update`（非法 / 互斥 → 400 `VALIDATION_FAILED`）；列表 / 单条视图原样带该字段。
- **控制台 `/scheduled`**（`src/http/client/scheduled.js`、`src/http/scheduled-page.ts`、`src/http/client/client-dom.d.ts`）：
  - 重复区新增「Cron」按钮（`#e-cron`）与文本框（`#e-cron-expr`，placeholder `0 9 * * 1-5` + 提示说明 5 段含义与时区）；新增 `#e-cron-field` 显隐切换，Cron 模式隐藏 `#e-time-field` 与 `#e-holidays-field`。
  - 行时间标签 `Cron <expr>`；编辑回填 / 脏检查（`serializeEditor`）/ 保存（`cronExpression: state.cron ? cronValue : null`、`weekdays: []`）/ 空表达式校验 / 一句话解析退出 Cron 模式。
- **未做**：`@daily` 等宏、6 字段秒级、月份/星期英文缩写；节假日不参与 cron；无新路由（普查 240）、无新 env。

## 3. 验证读数（Node v22.23.4）

- 定向：`src/core/org/scheduled-cron.test.ts`（新文件 3 例：解析与集合 / 非法拒绝 / 日匹配与 OR 语义与月份过滤）、`scheduled-prompts.test.ts`（+4：isDue 命中与窗口去重 / fireKey 用本地分钟 / nextRunAt 跨周与闰日 / 归一化与互斥）、`sqlite-scheduled-prompt-store.test.ts`（+1：双 store 往返与切换）、`tests/scheduled-prompts-http.test.ts`（+2：创建+列表+nextRunAt、非法与互斥 400）、`tests/scheduled-trigger-console.test.ts`（+2：HTML 控件、行标签/payload/事件）全绿。
- 全量门禁：见下节（提交前实跑）。

## 4. 提交前门禁（实跑，Node v22.23.4）

- [x] `npm run build` ✅
- [x] `npm run typecheck` ✅
- [x] `npm run lint` ✅ 0 errors / 1394 warnings（基线持平）
- [x] `npm test` ✅ 367 文件 / 4030 项全绿（+1 文件 / +12 项）
- [x] `tests/doc-consistency.test.ts` 18/18
- [x] `npm run doc:anchors` 163 锚点 0 漂移

## 5. 本机验证记录

- **备份**：`~/000mycodes-backups/zeus/zeus-pre-6.9-p4-42-20261225.sqlite`（`PRAGMA integrity_check` = ok）与同名前缀 `.env`（0600）。
- **重建与重启**：Node v22.23.4 `npm run build`；`launchctl kickstart -k gui/$(id -u)/com.bayjf.zeus.tier0.serve`，PID 55096 → 99040。`/healthz` 200。
- **迁移 0045**：`schema_migrations` 出现 `0045_scheduled_prompt_cron`；`PRAGMA table_info(scheduled_prompts)` 含 `cron_expression TEXT`。
- **控制台 HTML**：`/scheduled` 含 `id="e-cron"`、`id="e-cron-field"`、`id="e-cron-expr"`（3 处命中）。
- **API 全链路**（临时任务 `sp-my2xx8s4-0001`，测后已删；列表只剩原 `sp-mxnizbj5-0001`）：
  - `POST /api/v1/scheduled-prompts {hourLocal:0, minuteLocal:0, cronExpression:"30 8 * * 1-5"}` → 201 `cronExpression:"30 8 * * 1-5"`、`nextRunAt:"2026-12-28T00:30:00.000Z"`（周一 08:30 上海）；列表读回同值。
  - `PATCH {weekdays:[1]}` → 400 `cronExpression cannot be combined with weekdays, dayOfMonth or intervalMinutes`；`PATCH {cronExpression:"not a cron"}` → 400 `must be a valid 5-field cron expression`；`PATCH {cronExpression:null, weekdays:[1]}` → 200 回到每周一。
  - `DELETE` → 204，列表回到 1 条。
- **提交**：`326e5b2 feat(scheduled): add cron expression trigger`（feat 代码+测试）；本记录、设计稿 §9.12、feature-inventory 与 handoff 回填走 docs 提交 `54ef87f`。
- **合并**：`dev → main` PR [#280](https://github.com/bayernjf/zeus/pull/280) 用 merge commit `e916753` 合入（2026-12-25T12:16:38Z）；PR CI run `51783140520` / `51783149649` 均 success（18/18 pass）；main CI run `51783655516` **9/9 success**。
- **合并后重启**：备份 `~/000mycodes-backups/zeus/zeus-pre-6.9-merge-20261225.sqlite`（integrity ok）+ `.env`（0600）→ Node v22.23.4 重建 dist → `launchctl kickstart -k`（PID 99040 → 44538）→ 四页 200；`/scheduled` 含 `e-cron` / `e-cron-field` / `e-cron-expr`；`schema_migrations` 0045 在；临时 cron 任务 `0 9 * * 1-5` 创建（`nextRunAt 2026-12-28T01:00:00.000Z`）→ 列表读回 → DELETE 204，列表回到原 1 条。本次发布后回填为本地提交（未 push）。
