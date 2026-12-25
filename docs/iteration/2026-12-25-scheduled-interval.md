# Scheduled 6.8 间隔触发（每隔 N 分钟 / 小时）迭代记录（2026-12-25）

状态：已完成并已随 PR #279 合入 main（2026-12-25）
关联：`handoff.md` P4-41；设计稿 `docs/design-scheduled-triggers.md` §9.11；前置 6.7 见 `docs/iteration/2026-12-25-scheduled-monthly-day.md`

## 1. 起点与选题

- 6.7 补了「每月 X 号」，时间触发仍缺「间隔 N 分钟 / 小时」与「cron 表达式」。6.8 做**间隔模式**（`intervalMinutes`）：顺着现有 `fireKey` / `isDue` / `nextRunAt` 的窗口模型长出来，不需要新表、不需要新路由、不用重写调度器。
- cron 表达式留给后续（要新增时区求值器与自由文本编辑，和现有 weekday/dayOfMonth 模型并存容易混淆）。
- 间隔是纯节奏：本地午夜对齐的 N 分钟网格；必须整除一天（1440），否则跨午夜会出现短间隔；不参与星期 / 节假日过滤。

## 2. 改动

- **模型**（`src/core/org/scheduled-prompts.ts`）：`ScheduledPrompt.intervalMinutes` + Create/Update 输入字段；`normalizeIntervalMinutes`（1–1440 且 `1440 % n === 0`，`null`/空清除）；`assertDayRule` 扩为三选一（weekday / dayOfMonth / interval）；`isDue` 间隔分支 `(hour*60+minute) % N === 0`；`nextRunAt` 间隔分支最多翻 3 天逐网格分钟找第一个 `> now`；`fireKey` 在间隔模式下取当前本地分钟（不再用存储的 `hourLocal:minuteLocal`）；`parseScheduleText` 认「每隔 30 分钟 / 每月…不冲突 / 每2小时 / 每隔两小时 / 每小时 / 每半小时」，新增 `isValidIntervalMinutes`。
- **迁移 0044**（`src/core/persistence/schema.ts`）：`MIGRATION_0044_SCHEDULED_PROMPT_INTERVAL` 给 `scheduled_prompts` 加 `interval_minutes INTEGER`（`addColumnIfMissing`，幂等）；`SCHEMA_SQL` 同步；`persistence.test.ts` 清单三处补 0044。
- **Store**（`src/core/persistence/sqlite-scheduled-prompt-store.ts`）：`rowToPrompt` 读 `interval_minutes`；`applyUpdate` 合并后 `assertDayRule(weekdays, dayOfMonth, intervalMinutes)`；INSERT / UPDATE 增列；Memory 共用。
- **HTTP**（`src/http/scheduled-prompts-v1.ts`）：create 透传 `intervalMinutes`；patch 原样走 `store.update`（互斥 / 不整除 → 400 `VALIDATION_FAILED`）；parse 回带 `intervalMinutes`；列表 / 单条视图原样带该字段。
- **控制台 `/scheduled`**（`src/http/client/scheduled.js`、`src/http/scheduled-page.ts`、`src/http/client/client-dom.d.ts`）：
  - 重复区新增「按间隔」按钮（`#e-interval`）与间隔下拉（`#e-interval-minutes`，9 档 5 分钟–12 小时）；新增 `#e-interval-field`、`#e-time-field`、`#e-holidays-field` 的显隐切换（间隔模式隐藏时间与节假日）。
  - `intervalLabel` / `ensureIntervalOption`：行标签「每 30 分钟 / 每 2 小时」，解析值不在下拉时动态补选项。
  - 编辑回填 / 脏检查（`serializeEditor`）/ 保存（`intervalMinutes: state.interval ? intervalValue : null`、`weekdays: []`）/ 互斥校验 / 一句话解析回填与 toast 同步。
- **未做**：不做「每 N 天的某时刻」；不做 cron 表达式；无新路由（普查 240）、无新 env。

## 3. 验证读数（Node v22.23.4）

- 定向：`src/core/org/scheduled-prompts.test.ts`（+6：网格命中与窗口去重 / 不看节假日 / `fireKey` 用本地分钟 / `nextRunAt` 跨午夜 / 解析五种写法与拒绝每7分钟 / 校验与互斥）、`src/core/persistence/sqlite-scheduled-prompt-store.test.ts`（+1：双 store 往返与切换）、`tests/scheduled-prompts-http.test.ts`（+3：创建+列表+nextRunAt、非法/互斥 400、parse）、`tests/scheduled-trigger-console.test.ts`（+3：HTML 控件、行标签/payload、解析回填）全绿。
- 全量门禁：见下节（提交前实跑）。

## 4. 提交前门禁（实跑，Node v22.23.4）

- [x] `npm run build` ✅
- [x] `npm run typecheck` ✅
- [x] `npm run lint` ✅ 0 errors / 1394 warnings（基线持平）
- [x] `npm test` ✅ 366 文件 / 4018 项全绿（+13）
- [x] `tests/doc-consistency.test.ts` 18/18
- [x] `npm run doc:anchors` 163 锚点 0 漂移

## 5. 本机验证记录

- **备份**：`~/000mycodes-backups/zeus/zeus-pre-6.8-p4-41-20261225.sqlite`（`PRAGMA integrity_check` = ok）与同名前缀 `.env`（0600）。
- **重建与重启**：Node v22.23.4 `npm run build`；`launchctl kickstart -k gui/$(id -u)/com.bayjf.zeus.tier0.serve`，PID 76695 → 19824。`/healthz` 200。
- **迁移 0044**：`schema_migrations` 出现 `0044_scheduled_prompt_interval`；`PRAGMA table_info(scheduled_prompts)` 含 `interval_minutes INTEGER`。
- **控制台 HTML**：`/scheduled` 含 `id="e-interval"` 与 `id="e-interval-minutes"`（2 处命中）。
- **API 全链路**（临时任务 `sp-my2xb91b-0001`，测后已删；列表只剩原 `sp-mxnizbj5-0001`）：
  - `POST /parse {text:"每隔 30 分钟"}` → 200 `{hourLocal:0, minuteLocal:0, intervalMinutes:30, matched:"每隔30分钟"}`。
  - `POST /api/v1/scheduled-prompts {hourLocal:0, minuteLocal:0, intervalMinutes:15}` → 201 `intervalMinutes:15`、`nextRunAt:"2026-12-25T11:45:00.000Z"`（上海 19:45）；列表读回同值。
  - `PATCH {intervalMinutes:null, weekdays:[1]}` → 200 回到每周一；`PATCH {intervalMinutes:30, weekdays:[1]}` → 400 `VALIDATION_FAILED`（`intervalMinutes cannot be combined with weekdays or dayOfMonth`）；`PATCH {intervalMinutes:7}` → 400（`must divide a full day evenly`）。
  - `DELETE` → 204，列表回到 1 条。
- **提交**：`e2a82e7 feat(scheduled): add interval cadence trigger`（feat 代码+测试）；本记录、设计稿 §9.11、feature-inventory 与 handoff 回填走 docs 提交 `d52c3d2`。
- **合并**：`dev → main` PR [#279](https://github.com/bayernjf/zeus/pull/279) 用 merge commit `902d057` 合入（2026-12-25T11:51:18Z）；PR CI run `51780100569` / `51780104825` 均 success（18/18 pass）；main CI run `51780627910` **9/9 success**。
- **合并后重启**：备份 `~/000mycodes-backups/zeus/zeus-pre-6.8-merge-20261225.sqlite`（integrity ok）+ `.env`（0600）→ Node v22.23.4 重建 dist → `launchctl kickstart -k`（PID 19824 → 55096）→ 四页 200；`/scheduled` 含 `e-interval` / `e-interval-minutes`；`schema_migrations` 0044 在；带 bearer 的 `POST /parse {"text":"每隔 30 分钟"}` → 200 `intervalMinutes:30`。本次发布后回填为本地提交（未 push）。
