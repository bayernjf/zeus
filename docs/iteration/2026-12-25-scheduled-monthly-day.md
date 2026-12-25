# Scheduled 6.7 月度触发（每月 X 号）迭代记录（2026-12-25）

状态：已完成并已随 PR #278 合入 main（2026-12-25）
关联：`handoff.md` P4-40；设计稿 `docs/design-scheduled-triggers.md` §9.10；前置 6.6 见 `docs/iteration/2026-12-25-scheduled-pending-badge.md`

## 1. 起点与选题

- scheduled 的时间触发（`schedule`）一直只有「每天 / 工作日 / 每周 X + 时分」：`weekdays` 之外没有「每月 X 号」，`parseScheduleText` 也认不出。四模块剩余空间盘点把它列为 P1 功能缺口（「触发模型扩展」的第一刀）。
- 6.7 只做**月度日期**这一种：`dayOfMonth` 1–31。它顺着现有 `matchesLocalDay` / `nextRunAt` / `fireKey` 的日历规则长出来，改动面清晰；间隔 N 分钟 / cron 表达式需要改窗口模型，留给后续切片。
- 月度日期与星期筛选是两套规则：互斥，切换必须同一 patch 里清掉旧的一条；月内缺该日期（2 月 31 号）自然跳过。

## 2. 改动

- **模型**（`src/core/org/scheduled-prompts.ts`）：`ScheduledPrompt.dayOfMonth` + Create/Update 输入字段；`normalizeDayOfMonth`（1–31，`null`/空清除）；`assertDayRule` 互斥校验（创建与 `applyUpdate` 合并后都查）；`matchesLocalDay` 月度分支只让 `skipHolidays` 的法定假日跳过生效、调休补班日不额外触发；`nextRunAt` 在 `dayOfMonth` 下把扫描窗口 32 → 62 天（3/31 之后的下一次 5/31 隔 61 天）；`parseScheduleText` 认「每月 1 号 / 每个月15号 / 每月31日」，返回 `dayOfMonth` 且不再读星期词。
- **迁移 0043**（`src/core/persistence/schema.ts`）：`MIGRATION_0043_SCHEDULED_PROMPT_DAY_OF_MONTH` 给 `scheduled_prompts` 加 `day_of_month INTEGER`（`addColumnIfMissing`，幂等）；`SCHEMA_SQL` 同步；`persistence.test.ts` 迁移清单三处补 0043。
- **Store**（`src/core/persistence/sqlite-scheduled-prompt-store.ts`）：`rowToPrompt` 读 `day_of_month`（`optionalInt`）；`applyUpdate` 合并后 `assertDayRule`；INSERT / UPDATE 增列；Memory store 共用同一套 normalize/applyUpdate。
- **HTTP**（`src/http/scheduled-prompts-v1.ts`）：create 路由透传 `dayOfMonth`；patch 原样走 `store.update`（非法值 / 互斥组合 → 400 `VALIDATION_FAILED`）；`parse` 路由直接回带 `dayOfMonth` 的解析结果；列表 / 单条视图随 prompt 原样带该字段。
- **控制台 `/scheduled`**（`src/http/client/scheduled.js`、`src/http/scheduled-page.ts`、`src/http/client/client-dom.d.ts`）：
  - 重复区新增「每月」按钮（`#e-monthly`）与「每月几号」下拉（`#e-dom`，1–31，`#e-dom-field[hidden]` 仅每月模式显示）；点「每天」或任一周几退出每月模式。
  - 编辑回填 / 脏检查（`serializeEditor`）/ 保存（`dayOfMonth: state.monthly ? domValue : null`、`weekdays: state.daily || state.monthly ? [] : state.days`）/ 校验（每月模式不再要求选星期）同步；一句话解析回填 `dayOfMonth` 并 toast「每月 N 号」；行时间标签 `timeLabel` 显示「每月 15 号 09:00」。
- **未做**：不做「每月最后一个工作日 / 第 N 个周 X」；不做间隔 N 分钟 / cron 表达式；无新路由（普查保持 240）、无新 env。

## 3. 验证读数（Node v22.23.4）

- 定向：`src/core/org/scheduled-prompts.test.ts`（+6：月度命中 / nextRunAt 跨月与 31 号 61 天 / 节假日与补班 / 解析三种写法 / 校验与互斥）、`src/core/persistence/sqlite-scheduled-prompt-store.test.ts`（+1：双 store 往返与切换）、`tests/scheduled-prompts-http.test.ts`（+3：创建+列表、互斥 400 与清空、parse）、`tests/scheduled-trigger-console.test.ts`（+4：HTML 控件、行标签/模式切换、payload、解析回填）全绿。
- 全量门禁：见下节（提交前实跑）。

## 4. 提交前门禁（实跑，Node v22.23.4）

- [x] `npm run build` ✅
- [x] `npm run typecheck` ✅
- [x] `npm run lint` ✅ 0 errors / 1394 warnings（基线持平）
- [x] `npm test` ✅ 366 文件 / 4005 项全绿（+14）
- [x] `tests/doc-consistency.test.ts` 18/18
- [x] `npm run doc:anchors` 163 锚点 0 漂移

## 5. 本机验证记录

- **备份**：`~/000mycodes-backups/zeus/zeus-pre-6.7-p4-40-20261225.sqlite`（`PRAGMA integrity_check` = ok）与同名前缀 `.env`（0600）。
- **重建与重启**：Node v22.23.4 `npm run build`；`launchctl kickstart -k gui/$(id -u)/com.bayjf.zeus.tier0.serve`，PID 66626 → 18923。`/healthz` 200。
- **迁移 0043**：`schema_migrations` 出现 `0043_scheduled_prompt_day_of_month`；`PRAGMA table_info(scheduled_prompts)` 含 `day_of_month INTEGER`。
- **控制台 HTML**：`/scheduled` 含 `id="e-monthly"` 与 `id="e-dom"`（2 处命中）。
- **API 全链路**（临时任务 `sp-my2wdmcf-0001`，测后已删；当前列表只剩原 `sp-mxnizbj5-0001`）：
  - `POST /parse {text:"每月 1 号 09:00"}` → 200 `{hourLocal:9, minuteLocal:0, dayOfMonth:1, matched:"09:00"}`。
  - `POST /api/v1/scheduled-prompts {hourLocal:9, minuteLocal:0, dayOfMonth:15}` → 201 `dayOfMonth:15`、`nextRunAt:"2027-01-15T01:00:00.000Z"`（上海 09:00）；列表读回同值。
  - `PATCH {dayOfMonth:null, weekdays:[1]}` → 200 回到每周一；`PATCH {dayOfMonth:20, weekdays:[]}` → 200 回到每月 20；`PATCH {dayOfMonth:20, weekdays:[2]}` → 400 `VALIDATION_FAILED`（`dayOfMonth cannot be combined with weekdays`）。
  - `DELETE` → 204，列表回到 1 条。
- **提交**：`43ab967 feat(scheduled): add monthly day-of-month trigger`（feat 代码+测试）；本记录、设计稿 §9.10、feature-inventory 与 handoff 回填走 docs 提交 `97d0731`。
- **合并**：`dev → main` PR [#278](https://github.com/bayernjf/zeus/pull/278) 用 merge commit `df4c0d4` 合入（2026-12-25T11:34:43Z）；PR CI run `51778093667` / `51778101670` 均 success（18/18 pass）；main CI run `51778670180` **9/9 success**。
- **合并后重启**：备份 `~/000mycodes-backups/zeus/zeus-pre-6.7-merge-20261225.sqlite`（integrity ok）+ `.env`（0600）→ Node v22.23.4 重建 dist → `launchctl kickstart -k`（PID 18923 → 76695）→ 四页 200；`/scheduled` 含 `e-monthly` / `e-dom`；`schema_migrations` 0043 在；带 bearer 的 `POST /parse {"text":"每月 15 号 09:00"}` → 200 `dayOfMonth:15`。本次发布后回填为本地提交（未 push）。
