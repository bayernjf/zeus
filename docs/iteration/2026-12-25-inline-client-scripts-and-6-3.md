# 内联页面脚本外置与 Scheduled 6.3 迭代记录（2026-12-25）

状态：已完成（PR #274 已合入 main，本机 8787 已重启并验证）
关联：`handoff.md` P4-35 / §6.3；设计稿 `docs/design-scheduled-triggers.md`

## 1. 起点核验

- 上一会话交接称 P4-33 / P4-34「未提交」已过时：远端 `origin/dev` 实际已到 `fe62110`（含 P4-29–P4-34），工作区干净。
- 上一位提到的内联脚本「A/C/B 路线」只有代号结论留在对话里，`handoff.md` 与 `docs/` 无定义。为避免代号漂移，本轮按实测代码结构重新钉死三刀顺序与验收口径。
- 单航班检查：起点 `origin/dev` 领先 `origin/main` 20 个 commit。先开 `dev → main` PR #273，本地 Node 22.23.4 复跑 build/typecheck/test/lint 全过，PR CI 全绿后 merge commit 合入 `d568c72`；main CI run 51750693205 全绿，随后对齐本地 main/dev。

## 2. 内联脚本架构取舍

### 2.1 两个决策点

1. fence 豁免：选「独立精确路径豁免清单」，只豁免 `src/http/client/{scheduled,board,supervisor}.js`；同时让页面壳 `.ts` 退出豁免集。理由：整文件豁免壳 `.ts` 会让未来在壳模板/服务端逻辑里误写裸 `fetch` 静默漏网；按精确客户端模块路径豁免后，客户端同源浏览器请求合法、服务端裸 `fetch` 仍被 ESLint AST 与文本 drift 双层拦截。
2. 顺序：三刀全做，按测试耦合风险从低到高 `scheduled` → `board` → `supervisor`。不只做一刀（用户偏好核心功能完整度优先）。

### 2.2 内联而非 `<script src>`

- 路由普查钉死 238 条（其中公开 11 条）；外链静态脚本必须新增 HTTP 路由并改动公开面计数、operator-surface 反覆盖和 doc-consistency 普查。
- 因此采用「源码独立 `.js` + 服务端 `readInlineClientScript()` 读取内联」：
  - 文件放 `src/http/client/*.js`，`tsconfig.json` `allowJs: true` 自动纳入项目 typecheck（文件首行 `// @ts-check`），`tsconfig.build.json` 也会将其编译输出到 `dist/http/client/*.js`，保证 Vitest（跑 src）与生产 dist（跑 dist）路径一致。
  - 内联前检查不含 `</script>` 闭合序列，防止 HTML 提前闭合。
  - 不新增任何路由，`BOARD_PAGE_HTML` / `SCHEDULED_PAGE_HTML` 仍是完整可独立下发的 HTML 字符串。

### 2.3 类型收敛方法

- 裸 JS 直接开严格 tsconfig（含 `noUncheckedIndexedAccess`、`exactOptionalPropertyTypes`）后，`scheduled` 有 390 个类型错误。
- 用真实 JSDoc `@typedef` 描述 `ScheduledPrompt` / `ScheduledRun` 等领域形状，用 `@param` 标函数契约；对 DOM 查询不堆 inline cast，而在 `src/http/client/scheduled-dom.d.ts` 写 `Document.getElementById(id: '<静态id>')` 字面量重载。
- 这样既不使用 `@ts-nocheck`、不弱化项目 tsconfig，也完整保留 `document.getElementById('...')` 字符串字面量契约。
- 顺带给 `src/http/client/globals.d.ts` 声明宿主注入的 `window.__ZEUS_*` 全局属性类型。

## 3. 逐刀实施日志

### 第 1 刀：scheduled-page（已完成，commit `e03c8bb`）

- 改动文件：`src/http/client/scheduled.js`、`scheduled-dom.d.ts`、`globals.d.ts`、新增 `src/http/client-script.ts`、`src/http/scheduled-page.ts`（外置脚本 + 模板拼装）、`eslint.config.js`、`tests/outbound-guard-drift.test.ts`、`tests/client-script-inline.test.ts`，以及 3 个改读 `SCHEDULED_PAGE_HTML` 的测试文件。
- 行为保持：清理两个确认零引用的死函数（`authed`、`shortRef`，已 grep tests 无引用）；`buckets` 由普通对象改 `Map`（键为分组名字符串，插入顺序与排序规则不变）；部分可选 DOM 属性读取加 `|| ''`（原 selector 已限定必有该属性的元素）。
- 出站围栏验证（ESLint API 实跑负向用例）：
  - 未豁免 JS 路径 `fetch('/api/x')` → 触发 `no-restricted-globals`；
  - 豁免 `scheduled.js` 裸 `fetch` 放行，但 `globalThis.fetch` → 触发 `no-restricted-syntax`；
  - 服务端壳 `scheduled-page.ts` 裸 `fetch` → 触发 `no-restricted-globals`。
- 门禁（Node v22.23.4）：`npm run build` / `npm run typecheck` / `npm run lint`（0 error）/ `npm test` 全绿（365 文件、3953 项，较起点 +1 文件 +3 项）。路由普查 238 不变（相关测试在全量中通过）。

### 第 2 刀：board-page（已完成）

- [x] 从运行态 `BOARD_PAGE_HTML`（非模板源码，避免反斜杠转义残留）提取 2036 行 `<script>` 到 `src/http/client/board.js`；全项目严格 tsc 收敛至 0 错（初测 320 错，含 TS2339/TS7006/TS2532 等）。
- [x] 合并 `scheduled-dom.d.ts` 为 `client-dom.d.ts`，并补 `getElementById(id: string)` 回退签名和最小 `EventTarget`/`Node` 声明；保留被测试钉住的 `event.target.closest('.card')`、`event.target.closest('[data-sort]')` 等原文子串。
- [x] 壳文件移除 `CLIENT_SIDE_FETCH` 中的 `http/board-page.ts`；eslint 豁免块加 `src/http/client/board.js`；`ui-ux-refresh` / `operator-surface-coverage` 改读 `BOARD_PAGE_HTML`。
- 行为保持说明：`new-btn` 点击回调里 `createReturnFocus = this` 改为直接赋 `document.getElementById('new-btn')`（click target 即该按钮，消除 `no-this-alias`）；`openers` 循环改用 `NodeList.item(oi)`（非空返回）并同步 1 条结构断言；其余下标循环改为先取局部变量判空，逻辑顺序不变。
- 门禁：Node v22.23.4 下 build / typecheck / lint（0 error）/ 全量 test（365 文件、3954 项）全部通过。

### 第 3 刀：supervisor（已完成，commit `97bb71b`）

- [x] 从 `web/supervisor/index.html` 提取 `<script>` 到 `src/http/client/supervisor.js`（`// @ts-check`、严格 tsc 全项目 0 error、无 `@ts-nocheck`），壳内留占位注释；新建 `src/http/supervisor-page.ts` 导出 `readSupervisorHtml()` 内联拼装脚本并缓存，`page-routes.ts` 的 `supervisorPageHtml()` 调用它并保留 try/catch → `undefined` 语义，`__ZEUS_SUPERVISOR_CONN__` 注入不变。
- [x] 将 13 个直接读 `web/supervisor/index.html` 的测试（11 个 `web-supervisor-*` + `ui-ux-refresh` + `operator-surface-coverage`）统一改为读 `readSupervisorHtml()` 组装结果，避免改读空壳导致 `operator-surface-coverage` 丢失脚本内 API 写路由语料。
- [x] eslint 精确豁免文件集扩为 `scheduled.js`/`board.js`/`supervisor.js` 三个文件，`outbound-guard-drift.test.ts` 同步并把壳文件（含 `page-routes.ts`）排除在豁免外；`client-script-inline.test.ts` 覆盖三客户端与三壳。
- 类型收敛记录：845 个初始错误全部为 `supervisor.js`（其他文件 0），收敛手段为领域 JSDoc、`state` 的 `Record<string, any>`、`$` 的 `'chatLog'` 精确重载（保护 `function (ev)` 原串）、`Element`/`EventTarget` 声明合并；删除 zh/en 各 1 条重复 `col.predicate` 键（运行时等价）；无测试断言的声明允许局部 inline JSDoc cast。
- 门禁（Node v22.23.4）：`npm run build` ✅（含 `dist/http/client/supervisor.js` 与 dist 组装验证）、`npm run typecheck` ✅、`npm run lint` ✅（0 errors，1394 warnings 与前基线持平）、`npm test` ✅（365 文件 / 3954 项全绿）。

## 4. 6.3 Scheduled 事件迭代（代码、测试与文档已完成，P4-36 done）

- [x] 先改 `docs/design-scheduled-triggers.md`：推翻「尽力而为、忙时丢弃、崩溃即丢」旧取舍，写清 SQLite 持久事件队列、幂等去重、忙退避与节流契约（§九），同时明确保留「runtime 已开始后失败/中断写 failed 不自动重放 runtime」的安全边界。
- [x] 新迁移 `0042`（`0042_scheduled_event_queue`，不改已上线迁移；`SCHEMA_SQL` 与 `INCREMENTAL_MIGRATIONS` 双写），SQLite 表 `scheduled_event_deliveries` + `UNIQUE(prompt_id, event_key)`；崩溃恢复复用启动 `reconcileInterruptedRuns()` + 新增 `reconcileEventDeliveries()` + `scheduled-fire-guard.ts` 单飞护栏。
- [x] 扩封闭事件目录（先盘点内部可可靠发出的事件源，不接外部不可信输入）：`board.task.review` / `board.task.done` / `board.task.started` / `board.task.blocked` 四项全部由本机看板改列经 `onStatusChange` 可靠发出，`backlog`/`todo` 不触发，无 `organizationId` 的全局卡不发事件防跨组织误唤醒。
- [x] 节流参数落位修正（替代原「进 `.env.example`」设想）：默认 `minIntervalMs = 10_000`、`maxQueuedPerPrompt = 50`、`busyRetryMs = 2_000`、`pollIntervalMs = 2_000`、终态保留 `24h` 全部走 `ScheduledEventTriggerDeps` 构造函数参数（默认值常量导出），**刻意不新增 `ZEUS_*` env、不改 `.env.example`、不给 `scheduled_prompts` 加列**。理由：节流属进程内执行策略而非运维按环境改动的网络/凭证配置，少一个环境变量就少一份 `doc-consistency` env 双向维护与 `.env` 漂移面；未来确需运维调参再单独立项接 env。

### 4.1 开发过程与关键排障记录

1. **状态源核对**：先核对 `src/core/persistence/schema.ts` 真实迁移定义位置（0041 常量 + `SCHEMA_SQL` + `INCREMENTAL_MIGRATIONS` 双写惯例）和 `scheduled_prompt_runs.window_key` 的 0041 部分唯一索引（只覆盖 webhook），确认事件幂等不能复用 `window_key` 唯一索引，必须由新表自己的 `UNIQUE(prompt_id, event_key)` 保证。设计稿替换首轮因凭旧摘要引文 `assert old in text` 失败（未写半截文件），改为按 Markdown 小节标题切分边界替换成功。
2. **SQLite 表列默认值与终态不变量**：`event_json` 存完整事件 JSON（重启后补跑时把原始 summary/details 完整喂给模型，不靠内存回放）；`updateEventDelivery` 统一在状态变为 `done`/`failed`/`dropped` 时写 `settled_at = nowIso`、回到非终态时清空 `settled_at`，`reconcileEventDeliveries` 按 `settled_at` 清理过期终态行。
3. **P4-23 微任务时序修复**：初版 `schedulePromptDrain` 用 `prev.then(() => drainPrompt(...))` 串行化，空闲首次触发比旧同步循环多一跳 Promise 微任务，导致既有测试 `'writes the run as running before the runtime answers'` 断言 `runs[0].status === 'running'` 失败。修复为 `prev === undefined`（空闲链头）时直接同步调用 `drainPrompt` 起步，非空闲才 `.catch(...).then(...)` 接尾；同时链尾 `finally` 只在 Map 当前值仍是本链时删除 key 防内存泄漏。修复后旧测试原样通过，无需放宽断言。
4. **FIFO 严格性与执行顺序崩溃窗口**：
   - `drainPrompt` 队头改为严格按 `listEventDeliveries` 插入序（SQLite `rowid`）取第一条 `queued`，队头未到 `not_before` 时直接返回，不因后项到期而插队；`not_before` 仍作为队头时间闸门。
   - 执行前检查既有 `findRunByWindowKey(prompt.id, eventKey)`：`done` → 投递直接对齐 `done`；`failed`（含 boot reconcile 刚结算的 `interrupted`）→ 投递对齐 `failed` 并沿用 run 的 error，绝不二次 spawn 模型。
   - 顺序为「先 `recordRun(running, windowKey)` → `updateEventDelivery(running, incrementAttempts)` → `markRunning` → 跑 runtime」，一旦 `recordRun` 落库后任一步崩溃，重开时都能经 `findRunByWindowKey` 准确识别已完成或已中断并防重放；`clearRunning` 与 `guard.release` 收敛到外层单一 `finally` 只执行一次。
5. **启动对账顺序硬约束**：`serve.ts` 中必须先 `reconcileInterruptedRuns()` 再 `reconcileEventDeliveries(nowIso)`——前者负责把上一轮进程遗留的 `running` run 标成 `failed`/`interrupted`，后者才把遗留 `running` delivery 重排成 `queued`，这样 drain 取到时已能读到对应 `failed` run 直接对齐 `failed` 而不重跑。顺序写反会导致刚重排的投递撞上还没来得及标记为 failed 的 `running` run 而多退避一轮（虽也不会重跑，但测试与日志更绕）。

### 4.2 验证读数（Node v22.23.4）

- 迁移 + store 持久化：`persistence.test.ts` + `sqlite-scheduled-prompt-store.test.ts` 50/50 绿。
- 新增专项：`src/core/org/scheduled-event-queue.test.ts` 17/17 绿（含真实临时 SQLite 文件 close/reopen 的排队补跑、运行中断 `interrupted` 不重放、run 已 `done` 但 delivery 未结算对齐 `done` 三种崩溃窗口）。
- 看板与事件相关回归：`scheduled-board-events.test.ts` + `scheduled-event-trigger.test.ts` + `tests/scheduled-event-board.test.ts` 27/27 绿（含新增 4 列映射和 2 个端到端新事件唤醒用例）。
- 全量门禁：`npm run build` ✅、`npm run typecheck` ✅、`npm run lint` ✅（0 errors / **1394 warnings** 与 P4-35 基线持平，修掉了测试中 `expect.stringContaining` 带来的 1 条 `no-unsafe-assignment` warning）、`npm test` ✅（**366 文件 / 3974 项**，较 3954 净增 20 项、新增 1 个测试文件，0 失败）。
- `doc:anchors`：3 处因 `serve.ts` 插行引起的 `file.ts:line` 偏移经 `npm run doc:anchors:write` 重钉（`docs/audit-2026-09.md` 2 处、`docs/deferred-items.md` 1 处）。

## 5. 发布记录（已完成）

- [x] 三刀与 6.3 在 feature 分支验证后合入对齐后的 `dev`（合前确认无 open `dev → main` PR 且 `origin/dev` 与 `origin/main` 内容一致）：merge commit `95abaec`；首次 CI 因 `tests/scheduled-event-board.test.ts` 的 `fire` mock 类型（第二参数原为 `{ name?: string }` 却断言 `.summary`）在 typecheck 失败，PR 窗口内修复提交 `fa08ab8`（mock 改 `ScheduledEvent` 类型、`eventArg?.name` 可选访问）。
- [x] 第二班 `dev → main` PR [#274](https://github.com/bayernjf/zeus/pull/274) 用 merge commit `1d9f797` 合入（2026-12-25T09:18:33Z）；PR 绿色 run `51757364476` / `51757359430`（head `fa08ab8`，9/9）；main CI run [51761781359](https://github.com/bayernjf/zeus/actions/runs/51761781359) **9/9 success**（typecheck/build/test Node 22·24·26、eval、capacity、acceptance、image build + smoke、image container verify、wall-clock gate）。
- [x] 本机 8787 重启：备份 `~/000mycodes-backups/zeus/zeus-pre-0042-20261225.sqlite`（`PRAGMA integrity_check` = ok）与 `zeus-pre-0042-20261225.env`（0600）→ Node v22.23.4 重建 `dist` → `launchctl kickstart -k gui/$(id -u)/com.bayjf.zeus.tier0.serve`（PID 74670 → 97928）→ 启动自动应用迁移 `0042_scheduled_event_queue`（`schema_migrations` 最后一行 `0042_scheduled_event_queue|2026-12-25T09:20:20.440Z`），新表 `scheduled_event_deliveries` 已建。
- [x] 真机探测：`/healthz`、`/supervisor`、`/board`、`/scheduled` 均 200；`GET /api/v1/scheduled-prompts`（operator bearer）`events` 下发 4 项（`board.task.review` / `board.task.done` / `board.task.started` / `board.task.blocked`）；新表无遗留队列，本次启动未出现 `reconciled event delivery queue` 日志（该日志仅在 requeued/pruned > 0 时打印）。
- [x] 收尾：移除 worktree `zeus-client-scripts-wt`、删除本地 `feature/inline-client-scripts`（`-d`，`4c51216` 已在 dev 内；远端分支原已不存在）；本次文档回填提交随下一班发布进 main。
