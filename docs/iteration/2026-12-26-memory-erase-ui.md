# 6.21 监督台记忆擦除 UI（撤回事实 / 按主体遗忘）迭代记录（2026-12-26）

状态：已完成开发与本地验证，PR 待开（dev → main），等合并授权
关联：`handoff.md` P4-55；`docs/feature-inventory.md` v1.36 Web 监督台行；前序 6.20 监督台技能组队解析 UI

## 1. 起点

- 监督台记忆面板（E8.5 操作者读数面）有汇总/事实/事件/混合检索/按 run 回放/遗忘台账/完整性七块读数，但两条擦除写路由 `POST /api/memory/retract` 与 `POST /api/memory/forget-subject` 一直挂在 `tests/operator-surface-coverage.ts` 的 HTTP_ONLY 表里（「遗赠权」只在 HTTP 面），操作者不能在面板里撤回事实或按主体遗忘。
- 6.21 在记忆视图补上显式擦除表单，并用「准备 → 二次确认」两段式防误触；不新起页面（`docs/ui-surfaces.md` 宿主约定）。

## 2. 改动

- **HTML** `web/supervisor/index.html`：
  - `#view-memory` 在事实/事件面板之后、遗忘台账网格之前新增 `.panel`（标题 `mem.eraseTitle` + 提示 `POST /api/memory/retract · POST /api/memory/forget-subject`），内含 `#memoryEraseForm.decl-form`：`#memEraseOp`（retract / forget 下拉）、`#memEraseDomain`（留空取 `#memDataDomain` 当前值）、`#memEraseFactIds`（逗号/换行分隔）、`#memEraseSubject`（初始 `hidden`）、`#memEraseReason`、`#memEraseBy`；`#btnMemoryErase` 为「准备擦除…」；`#memEraseConfirm`（初始 `hidden`）含 `#memEraseSummary` + `#btnMemoryEraseConfirm` + `#btnMemoryEraseCancel`；`#memEraseResult` 显示本次返回的撤回记录数。
  - 样式：`.erase-confirm`（`var(--warn)` 边框、`var(--panel-2)` 底）与 `.erase-confirm .hint`（`var(--warn)` 文字），只用既有设计变量（不新增 raw hex / rgba，满足 `tests/ui-ux-refresh.test.ts`）。
- **脚本** `src/http/client/supervisor.js`：
  - i18n zh/en 各新增 25 个 `mem.erase*` 键（`title`/`body`/`op`/`opRetract`/`opForget`/`domain`/`domainPh`/`factIds`/`factIdsPh`/`subject`/`reason`/`by`/`byPh`/`start`/`confirm`/`cancel`/`needDomain`/`needFacts`/`needSubject`/`needContext`/`confirmRetract`/`confirmForget`/`done`/`result`/`failed`），参数占位完全一致。
  - 新增 `syncMemoryEraseFields()`：切换 `memEraseOp` 时按操作隐藏/显示 factIds / subject 字段并收起确认区、清空待确认请求、恢复按钮。
  - `#btnMemoryErase` 只做校验（数据域必填；retract 需 factIds；forget 需 subject；原因与操作者必填）并生成待确认请求 `pendingMemoryErase`（`path` + `body`）与确认摘要（`textContent`，不经 HTML 拼接）；此时**不发请求**，显示 `#memEraseConfirm` 并禁用准备按钮。
  - `#btnMemoryEraseConfirm` 是唯一 POST 调用点：`api('POST', pending.path, pending.body)` → `{ retractions }` 取 `n`，toast `mem.eraseDone`，`#memEraseResult` 写入 `mem.eraseResult`，清空 factIds/subject，`await loadMemory()` 刷新全部记忆读数；失败 toast `mem.eraseFailed` 透传服务端 detail；`finally` 恢复确认按钮。
  - `#btnMemoryEraseCancel` 清空待确认请求并恢复准备按钮。
- **测试** `tests/operator-surface-coverage.test.ts`：`POST /api/memory/retract` 与 `POST /api/memory/forget-subject` 移出 `HTTP_ONLY`；normalization 正对照新增 `drivenIn('/api/memory/retract')` 与 `drivenIn('/api/memory/forget-subject')` 含 `web`。
- **没做**：不改服务端路由/契约（路由 243 不变，11 公开 + 232 bearer）；无迁移、无新 env、不改监督台版本号 v1.23。

## 3. 测试

- 新 `tests/web-supervisor-memory-erase.test.ts` 4 例：
  1. 记忆视图外壳含 `#memoryEraseForm` 全字段/确认区/按钮/结果块与 `data-i18n`/`data-i18n-ph` 引用；
  2. 擦除脚本段恰 1 个 `api('POST'` 调用点且位于确认 handler 内（准备 handler 不发请求），含两条路由 path、`memEraseNeed*` 校验、确认摘要两个模板、`await loadMemory()`、摘要/结果走 `textContent`；
  3. zh-CN/en 25 个 `mem.erase*` 键双表齐备且非空；
  4. 真实 `createHttpServer` + `MemoryStore`（2 条 claim 整理为 2 条 fact）：`POST /api/memory/retract` 200 且 `retractions[0]` 含 `factId/subject/reason/requestedBy/dataDomainId`、事实状态翻 `retracted`；`POST /api/memory/forget-subject` 200 且按主体撤回；缺原因/操作者 400。
- 全量 **377 文件 / 4108 项全绿**（+1 文件 / +4 项）；lint 0 errors / 1394 warnings；typecheck、build 通过；`doc-consistency` 18/18、`operator-surface-coverage` 11/11、`web-supervisor-i18n` 40/40、`ui-ux-refresh` 通过、`doc:anchors` 0 漂移。
- 隔离 serve 真机（临时 SQLite + 空 `ZEUS_SKILLS_DIR` + 随机端口）10/10：`/supervisor` 含表单与两条路由接线；retract/forget 未知 id 均 200 `{retractions:[]}`；缺上下文 400；空 subject 400；匿名 401；`GET /api/memory/retractions` 200。

## 4. 提交与发布

- 提交：`feat(supervisor): add memory erasure form`（HTML + client + tests）、`docs: record 6.21 memory erasure UI`（文档）。
- PR：待开（dev → main）。
- 合并/重启/8787 探测/回填：待用户授权合并后按 6.20 流程补录。
