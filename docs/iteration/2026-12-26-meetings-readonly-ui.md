# 6.22 监督台会议只读视图（列表 / 详情 / 纪要 .md）迭代记录（2026-12-26）

状态：已随 PR #293 合入 main，8787 已重启验证（2026-12-26）
关联：`handoff.md` P4-56；`docs/feature-inventory.md` v1.37 Web 监督台行与会议 API v1 行；前序 6.21 监督台记忆擦除 UI

## 1. 起点

- 会议 API v1（`src/http/meetings-v1.ts`，8 条路由）的读写都挂在 bearer 作用域下；三条读路由 `GET /api/v1/meetings`、`GET /api/v1/meetings/:id`、`GET /api/v1/meetings/:id/markdown` 长期登记在 `tests/operator-surface-coverage.test.ts` 的 `READ_API_ONLY`（理由写的是 ops-console 会议回放页），监督台里没有任何会议读数面。
- 6.22 在监督台新增「会议」只读视图：列表（议题/状态/轮次/发言数/裁决数/创建时间）→ 详情（发言、主张与证据、反驳、裁决）→ 纪要 `.md` 下载；写操作（开会、发言、推进轮次、提案、裁决）仍只走 bearer API 或 CLI `npm run meeting`，本视图不挂任何写调用。

## 2. 改动

- **HTML** `web/supervisor/index.html`：
  - 「全部功能」菜单「日常工作」组在 `scheduled` 后新增 `data-view="meetings"` 的导航项（`nav.meetings`）。
  - 新增 `<section id="view-meetings" hidden>`：说明面板（`meet.title` / `meet.hint` + `#btnMeetingsRefresh` + `#meetCount` + `#meetingsBody`），下方 `#meetingDetailPanel`（初始 `hidden`）含 `#meetingDetailHint` 与 `#meetingDetailBody`。样式全部复用既有 class，不新增 raw hex/rgba / sub-12px 文本。
- **脚本** `src/http/client/supervisor.js`：
  - i18n zh/en 各新增 32 个键（`nav.meetings` + 31 个 `meet.*`：标题/提示/列头/轮次模板 `meet.roundValue`、空态与失败文案、详情标题、发言与裁决小标题、导出文案），两表键集与 `{param}` 占位一致。
  - `VIEWS` 增 `meetings: 1`，`commandNavItems` 增 `['meetings', 'nav.meetings']`，`refreshView` 增 `view === 'meetings' → loadMeetings()` 及失败分支。
  - `loadMeetings()`：`api('GET', '/api/v1/meetings')` → `#meetCount` 写条数、`renderMeetingsList(rows)` 渲染表格（议题+id、状态徽标、轮次、发言数、裁决数、创建时间、`data-meeting-open` 查看按钮）；`#meetingsBody` 上做事件委托，点击按钮 `loadMeetingDetail(id)`；若当前选中会议不在新列表里则清空详情。
  - `loadMeetingDetail(id)`：`api('GET', '/api/v1/meetings/' + encodeURIComponent(id))` → `renderMeetingDetail(m)`（元信息行 + 发言表（发言者/轮次/立场徽标/主张与证据/反驳/时间）+ 裁决表（id/裁决人/采纳/否决/理由/时间）+ `#btnMeetingExport` 下载按钮），所有字段经 `esc()`；`#meetingDetailHint` 用 `textContent`。
  - `downloadMeetingMinutes(id)`：`apiText('GET', '/api/v1/meetings/' + encodeURIComponent(id) + '/markdown', { withHeaders: true })` → 按 `content-disposition` 取文件名（`filename*=UTF-8''…` 优先，回退 `filename="…"`，再回退 `id.md`）→ Blob `<a download>` 触发下载 → toast；失败 toast `meet.exportFail`。
  - 不新增 `fetch(` 调用（仍走 `api`/`apiText`），无 `window.confirm`，脚本区除 RES 表外无 CJK 硬编码。
- **覆盖测试** `tests/operator-surface-coverage.test.ts`：
  - `READ_API_ONLY` 删除 3 条会议读路由（注释说明已移入监督台会议视图）；`sees a route that is genuinely read` 新增 3 条 `readIn(...)` 含 `web` 正控断言。
  - `drivenIn(path, method?)` 增方法感知：WEB 语料中带显式 `api('VERB', '…')`/`apiText('VERB', '…')` 的调用点，若动词与路由方法不符则不计为该路由的操作面（动态/委托调用点仍按原路径规则计入）。原因：`GET /api/v1/meetings` 与 `POST /api/v1/meetings` 同路径，旧的纯路径匹配会让 GET 调用把 `POST /api/v1/meetings` 误判为「web 已驱动」；现在 `POST /api/v1/meetings` 仍诚实留在 `HTTP_ONLY`，写路由缺失检查与 HTTP_ONLY 诚实检查均用 `drivenIn(route.path, route.method)`。
- **布局测试** `tests/web-supervisor-chat-layout.test.ts`：功能菜单路由清单加入 `meetings`，`nav-item` 计数 12 → 13。
- **新测试** `tests/web-supervisor-meetings.test.ts` 4 例：
  1. 会议视图外壳（`view-meetings`/`btnMeetingsRefresh`/`meetCount`/`meetingsBody`/`meetingDetailPanel`/`meetingDetailHint`/`meetingDetailBody`）、导航入口与 `data-i18n` 引用；
  2. 三条读调用接线、`VIEWS`/命令菜单、事件委托与刷新绑定、`esc(...)` 转义片段；会议脚本块内无写调用（无 `api('POST'`/`/utterances`/`/proposals`/`/advance`/`/decision`）；
  3. zh/en 键集完全一致，32 个会议键双表非空且占位一致；
  4. 真实 `createHttpServer` + `MeetingStore`：开会 201、发言 201 后列会返回 `{id,topic,status:'proposing',round,maxRounds,utterances:1,decisions:0,createdAt}`，详情含 `utterances[0].speakerId/claims[0].text/evidence[0]`，纪要 `text/markdown` + `content-disposition` 含 `m-ui.md` 且正文含议题，未知 id 404、匿名 401。
- **没做**：不改服务端契约/路由（仍 243：11 公开 + 232 bearer）；会议写路由（POST /api/v1/meetings 及 utterances/advance/proposals/decision）仍登记 `HTTP_ONLY`，监督台不开写表单；无迁移、无新 env、不改监督台版本号 v1.23。

## 3. 测试

- 全量 **378 文件 / 4112 项全绿**（+1 文件 / +4 项）；lint 0 errors / 1394 warnings；typecheck、build 通过。
- 相关门禁：`operator-surface-coverage` 11/11、`web-supervisor-i18n` 40/40、`web-supervisor-chat-layout` 8/8、`ui-ux-refresh` 37/37、`web-supervisor-meetings` 4/4、`web-supervisor-memory-erase` 4/4。
- 隔离 dist serve 真机 `/tmp/z-622-e2e.mjs` **19/19**：`/supervisor` 含 `id="view-meetings"` 等 10 个 HTML/脚本标记；开会 201、发言 201；列会 200 且行含 `id/topic/utterances/maxRounds`；详情 200 且 `utterances[0].claims[0].evidence[0].ref` 命中；纪要 200 `text/markdown` + `content-disposition` 含 `m-e2e.md`；未知会议 404；匿名列表 401。

## 4. 提交与发布

- 提交：`13289c65 feat(supervisor): add meetings read-only view`（HTML + client + tests）、`cc42cb49 docs: record 6.22 meetings read-only view`（文档）、`07b973fd docs: align Git rules with shared convention`（并发的共享 Git 规范对齐）、`1ed446f2 docs: use remote Git convention links`（三处 `../bayjf` 相对链接改 GitHub 链接，修复 CI 死链检查）。
- PR：[#293](https://github.com/bayernjf/zeus/pull/293) `dev → main`，CI 18/18 pass，mergeStateStatus CLEAN。
- 合并：merge commit `d662efca`（2026-12-26T12:02:03Z）。
- main CI：run [51944808654](https://github.com/bayernjf/zeus/actions/runs/51944808654) 9/9 success。
- 备份：`~/000mycodes-backups/zeus/zeus-pre-6.22-merge-20261226.sqlite`（`PRAGMA integrity_check` = ok）+ 同名前缀 `.env`（0600）。
- 重建 dist：Node v22.23.4 `npm run build` exit 0。
- 重启：`launchctl kickstart -k gui/$(id -u)/com.bayjf.zeus.tier0.serve`，PID 72561 → 25485。
- 8787 实测：`/healthz` `/supervisor` `/board` `/scheduled` 全 200；`/supervisor` HTML 含 `id="view-meetings"`、`data-view="meetings"`、`id="meetingsBody"`、`id="meetingDetailBody"`、`id="btnMeetingExport"`，内联脚本含 3 处 `/api/v1/meetings` 接线与 `loadMeetings`/`downloadMeetingMinutes`；带令牌 `GET /api/v1/meetings` 200 `{"meetings":[]}`；带令牌未知会议详情 404、纪要 404；匿名 `GET /api/v1/meetings` 401、匿名 `POST /api/v1/meetings` 401（未写活库）。
- 回填提交已 push 到 origin/dev；验证素材见 `materials/zh|en/6.22-meetings-readonly-ui-verification.md`。
