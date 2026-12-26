# 6.23 监督台评测运行只读视图（GET /api/v1/eval-runs）迭代记录（2026-12-26）

状态：已随 PR [#294](https://github.com/bayernjf/zeus/pull/294) 合入 main 并完成发布验证（2026-12-26）
关联：`handoff.md` P4-57；`docs/feature-inventory.md` v1.38 Web 监督台行与指标与状态行；前序 6.22 监督台会议只读视图

## 1. 起点

- `GET /api/v1/eval-runs`（design-evals W4-2，离线 runner 写入的 JSONL eval-runs 存储只读查询）自落地起一直登记在 `tests/operator-surface-coverage.test.ts` 的 `READ_API_ONLY`（理由写的是 PRD F5 eval UI 为 MVP 非目标）。监督台没有评测运行读数面，操作者只能靠 CLI/JSON 报告查看最近跑过哪些评测、失败在哪。
- 6.23 在监督台新增「评测」只读视图：列表（运行时间、套件、模型、判定模型、用例数、通过/失败/阻断/告警计数）→ 详情（元信息 + 按 family 的分类统计 + 失败检查表，含 severity 与 detail）。只读 `GET /api/v1/eval-runs`，不新增筛选、无任何写调用；未配置 `ZEUS_EVAL_RUNS_FILE` 时服务端不会挂载该查询面，视图如实展示加载失败，不伪造空数据。

## 2. 改动

- **页面** `web/supervisor/index.html`：
  - 功能菜单「日常工作」组在「会议」之后新增 `<a class="nav-item" data-view="evals" href="#/evals">`（`data-i18n="nav.evals"`）。
  - 新增 `<section id="view-evals" hidden>`：说明面板（`eval.title` + `eval.hint` + `#btnEvalsRefresh` + `#evalCount` + `#evalsBody`），下方 `#evalDetailPanel`（初始 `hidden`，含 `#evalDetailHint` 与 `#evalDetailBody`）。样式复用既有 class，不新增 raw hex/rgba / sub-12px 文本。
- **脚本** `src/http/client/supervisor.js`：
  - i18n zh/en 各新增 28 个键（`nav.evals` + 27 个 `eval.*`：标题/提示/列头（运行时间/套件/模型/判定模型/修订/用例/通过/失败/阻断/告警/操作/分类/总数/用例/检查/级别/详情）/空态与失败文案/详情标题/分类统计与失败检查小标题），两表键集与 `{param}` 占位一致。
  - `VIEWS` 增 `evals: 1`，`commandNavItems` 增 `['evals', 'nav.evals']`，`refreshView` 增 `view === 'evals' → loadEvals()` 及失败分支写 `evalsBody`。
  - `loadEvals()`：`api('GET', '/api/v1/eval-runs')` → `evalCount` 写条数、`renderEvalsList(rows)` 渲染表格（`data-eval-open="${esc(runId)}"` 查看按钮），并把 rows 缓存进 `evalRunsById`；刷新后若当前选中 run 已不在列表里则收起详情，否则重绘详情。
  - `#evalsBody` 事件委托 + `#btnEvalsRefresh` 绑定；`showEvalDetail(id)` 设置 `evalDetailHint`（`textContent`）并调 `renderEvalDetail`。
  - `renderEvalDetail(r)`：元信息行（套件/模型/判定模型/修订/运行时间）+ 汇总行（用例/通过/失败/阻断/告警）+ 分类统计表（`report.byFamily` 的 family/total/passed/blocked）+ 失败检查表（`cases[].checks` 中 `passed === false` 的 caseId/name/family/severity 徽标/detail）；全部字段经 `esc()`。
  - 不新增 `fetch(` 调用（仍走 `api`），无 `window.confirm`，脚本区除 RES 表外无 CJK 硬编码。
- **覆盖测试** `tests/operator-surface-coverage.test.ts`：
  - `READ_API_ONLY` 删除 `'GET /api/v1/eval-runs'`（注释同步移除）；`sees a route that is genuinely read` 新增 `readIn('/api/v1/eval-runs')` 含 `web` 正控断言。
- **布局测试** `tests/web-supervisor-chat-layout.test.ts`：功能菜单路由清单加入 `evals`，`nav-item` 计数 13 → 14。
- **新测试** `tests/web-supervisor-evals.test.ts` 4 例：
  1. 评测视图外壳（`view-evals`/`btnEvalsRefresh`/`evalCount`/`evalsBody`/`evalDetailPanel`/`evalDetailHint`/`evalDetailBody`）、导航入口与 `data-i18n` 引用；
  2. 读调用接线、`VIEWS`/命令菜单、事件委托与刷新绑定、`esc(...)` 转义片段；评测脚本块内无写调用（无 `api('POST'`/`apiText('POST'` 等）；
  3. zh/en 键集完全一致，28 个评测键双表非空且占位一致；
  4. 真实 `createHttpServer` + `JsonlEvalRunsStore`：`GET /api/v1/eval-runs` 200 返回 `{count, runs}`、run 含 suite/model/judgeModel/revision/report/cases 的失败检查 detail、匿名 401；未传 `evalRunsStore` 时路由未挂载返回 404。
- **没做**：不改服务端契约/路由（仍 243：11 公开 + 232 bearer）；不加筛选表单/写面；无迁移、无新 env、不改监督台版本号 v1.23。

## 3. 测试

- 全量 **379 文件 / 4116 项全绿**（+1 文件 / +4 项）；lint 0 errors / 1394 warnings；typecheck、build 通过。
- 相关门禁：`operator-surface-coverage` 11/11、`web-supervisor-i18n` 40/40、`web-supervisor-chat-layout` 8/8、`ui-ux-refresh` 37/37、`web-supervisor-evals` 4/4。
- 隔离 dist serve 真机 `/tmp/z-623-e2e.mjs` **22/22**：`/supervisor` 含 `id="view-evals"` 等 11 个 HTML/脚本标记；`/api/v1/eval-runs` 200 且含 1 行 run、report 汇总、失败检查 detail、byFamily 统计；`?suite=core` 1 条 / `?suite=other` 0 条；`from=not-a-date` 400；`limit=0` 400；匿名 401；对 `/api/v1/eval-runs` POST 404（无写路由）。

## 4. 提交与发布

- 提交：`3509cdc3 feat(supervisor): add eval runs read-only view`（HTML + client + tests）、`fe63297c docs: record 6.23 eval runs read-only view`（文档）。
- 合并：`dev → main` PR [#294](https://github.com/bayernjf/zeus/pull/294) 以 merge commit `c077f6e7`（2026-12-26T12:25:31Z；PR CI 18/18、CLEAN）合入；main CI run [51947424478](https://github.com/bayernjf/zeus/actions/runs/51947424478) 9/9 success。
- 发布：备份 `~/000mycodes-backups/zeus/zeus-pre-6.23-merge-20261226.sqlite`（integrity ok）+ 同名前缀 `.env`（0600）；Node v22.23.4 `npm run build` exit 0；`launchctl kickstart -k gui/$(id -u)/com.bayjf.zeus.tier0.serve`，PID 25485 → 38720。
- 8787 探测：`/healthz` `/supervisor` `/board` `/scheduled` 全 200；`/supervisor` HTML 含 `id="view-evals"`、`data-view="evals"`、`id="evalsBody"`、`id="evalDetailBody"`、`id="btnEvalsRefresh"` 与 2 处 `/api/v1/eval-runs` 接线；带令牌 `GET /api/v1/eval-runs` 404（live 未配置 `ZEUS_EVAL_RUNS_FILE`，查询面未挂载，与预期一致）、匿名亦 404；带令牌 `GET /api/v1/meetings` 200、匿名 401。
