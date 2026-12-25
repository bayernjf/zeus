# 内联页面脚本外置与 Scheduled 6.3 迭代记录（2026-12-25）

状态：进行中（P4-35 第 1、2 刀完成；第 3 刀与 6.3 待续）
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

## 4. 6.3 Scheduled 事件迭代（待完成）

- [ ] 先改 `docs/design-scheduled-triggers.md`：明确推翻「尽力而为、崩溃即丢」旧取舍，写清新队列持久化、幂等去重、重试与节流契约。
- [ ] 新迁移 `0042`（不改已上线迁移），SQLite 事件队列表 + 唯一幂等索引；崩溃恢复复用启动对账与 `scheduled-fire-guard.ts` 单飞护栏。
- [ ] 扩封闭事件目录（先盘点内部可可靠发出的事件源，不能为扩目录接外部不可信输入）；节流配置进 `.env.example` 并与 `doc-consistency` env 双向检查同步。

## 5. 发布计划（待完成）

- [ ] 三刀与 6.3 在 feature 分支验证后合入对齐后的 `dev`（合前确认无 open `dev → main` PR 且 `origin/dev` 与 `origin/main` 内容一致）。
- [ ] 开第二班 `dev → main` PR，CI 全绿后 merge commit 合并并确认 main CI 绿；本机 8787 launchd 重跑前备份 SQLite 与 env（launchd 会自动应用新迁移）。
