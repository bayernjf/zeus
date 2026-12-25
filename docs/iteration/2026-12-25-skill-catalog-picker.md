# 组织 6.15 员工技能目录读面 + 监督台员工表单技能选择器迭代记录（2026-12-25）

状态：已随 PR #286 合入 main 并验证（2026-12-25，merge `6c1f9da`，8787 PID 99144 → 11934）
关联：`handoff.md` P4-49；设计稿 `docs/design-org-model-phase3.md` §3 控制台读侧条；前序边界澄清见 `docs/iteration/2026-12-25-scheduler-semantics.md`

## 1. 起点与盘点更正

- 四模块盘点曾把「监督台组织页写面（建员工/改 profile/注册技能）」列为待做；本次先实查 `src/http/client/supervisor.js`：组织、团队、员工的新建/编辑表单（`orgFormDialog`、二次确认、`zeus:org:write`）**早已实现**，盘点结论已过时。
- 真正剩下的缺口在员工表单的「技能」字段：仍是逗号分隔文本框（`org.empSkills` 文案「技能（逗号分隔）」），而 P3-02 起 `employee_profiles.skills_json` 按 `skill_registry` 严格校验（未知/已弃用 id 拒绝，无 catalog 时非空列表 fail-closed）。操作者既看不到可选 id，也不知道哪些已弃用，只能靠猜。

## 2. 改动

- **服务端新读路由**：`GET /api/v1/org/skill-catalog`（`zeus:org:read`；`HttpDeps.skillCatalog` 注入才挂载，`serve.ts` 把 `skillCatalogStore` 声明提到外层作用域并注入）。`listSkillCatalogRoute`（`src/http/org-v1.ts`）返回 `{ skills: [{ id, name, description, version, tags, status }] }`——**不吐** `instructions` 与 `sourceDir`。
- **监督台员工表单**（`src/http/client/supervisor.js`）：
  - `orgFormDialog` 新增字段类型 `checks`（复选框组）：自定义 `value` getter/setter 保持 `'id1,id2'` 串（复用 `orgSplitSkills`），行容器用 `<div>` 避免嵌套 `<label>`，支持 `hint` 与 `data-locked` 禁用项；`syncVisibility` 同步子复选框禁用态。
  - `openOrgEmployeeDialog`：技能字段由目录构造——活跃技能勾选；已有但不在目录 / 已弃用的 id 带「（不在目录）」「（已弃用）」后缀保留并勾选，避免保存时静默丢失；目录为空退化为文本框 + `ZEUS_SKILLS_DIR` 提示。
  - `loadOrg` 并行拉 `/api/v1/org/skill-catalog`（`catch → null`，失败不拖垮组织页）写入 `state.orgSkillCatalog`。
  - i18n zh/en：新增 `org.empSkillsHint` / `org.empSkillsEmpty` / `org.empSkillsStale` / `org.empSkillsDeprecated`；`org.empSkills` 去掉「（逗号分隔）」。
- **样式**（`web/supervisor/index.html`）：`.org-form-checks` / `.org-check` / `.org-form-hint`；显式 `.org-form-row .org-check input[type="checkbox"] { width: auto; }` 覆盖 `.org-form-row input` 的 `width:100%`。
- **没做**：写入契约不变（`POST`/`PATCH /api/v1/org/employees` 原样）；技能注册仍走 `ZEUS_SKILLS_DIR` SKILL.md + 重启扫描；无迁移、无新 env。路由普查 +1（240→241，11 公开 + 230 bearer），组织 API v1 25→26。

## 3. 验证读数（Node v22.23.4）

- 新 `tests/org-skill-catalog.test.ts` 3 例（目录端点 200 且不含 instructions/sourceDir；无 token 401；无 catalog 404；监督台 HTML 含目录请求/`checks` 控件/新 i18n 且不再有「逗号分隔」）；`ui-ux-refresh` 37 例、`operator-surface-coverage` 11 例绿。
- 隔离 serve 真机（临时 SQLite + 临时 `ZEUS_SKILLS_DIR` 放 `code-review/SKILL.md`，端口 18995）：`GET /api/v1/org/skill-catalog` 200，回 `{"skills":[{"id":"code-review","name":"code-review","description":"review a pull request","version":"1.2.0","tags":["review"],"status":"active"}]}`（无 `instructions`、无 `sourceDir`）；无 token 401；`/supervisor` 200 且 HTML 含 `/api/v1/org/skill-catalog`、`f.type === 'checks'`，旧「技能（逗号分隔）」不再出现；boot 日志 `skill-catalog skills scanned discovered=1 errors=0`。
- 全量门禁：`npm test` **371 文件 / 4074 项全绿**（+1 文件 / +3 项）；`typecheck` / `build` 过；`npm run lint` 0 errors / 1394 warnings；`doc-consistency` 18/18；`doc:anchors` 0 漂移（`docs/mcp-integration.md` 对 `server.ts:266` 的锚点随行号重钉）。
- 活基线：4071/370 → 4074/371（handoff 三处 + README 两处 + pre-launch-checklist 两处）。

## 4. 提交

- `2cfaf63 docs(handoff): record PR #285 merge and restart`（6.14 合并回填）
- `42e8712 feat(org): add employee skill catalog picker`
- `2cfc980 docs: record 6.15 skill catalog picker`

## 5. 合并与发布（2026-12-25）

- **合并**：`dev → main` PR [#286](https://github.com/bayernjf/zeus/pull/286) 用 merge commit `6c1f9da` 合入（2026-12-25T17:28:12Z）；PR CI run `51821377087`（push）与 `51821411224`（pull_request）均 success（18/18 pass）；main CI run [51821935545](https://github.com/bayernjf/zeus/actions/runs/51821935545) 9/9 success。
- **备份与重启**：`~/000mycodes-backups/zeus/zeus-pre-6.15-merge-20261225.sqlite`（`PRAGMA integrity_check` = ok）+ 同名前缀 `.env`（0600）→ Node v22.23.4 重建 dist（exit 0）→ `launchctl kickstart -k`（PID 99144 → 11934）。
- **重启后探测**：`/healthz` `/supervisor` `/board` `/scheduled` 均 200；`GET /api/v1/org/skill-catalog` 200 返回 2 条活跃技能（`apollo-board`、`docs`）且无 `instructions`/`sourceDir`；`/supervisor` HTML 含 `/api/v1/org/skill-catalog` ×1、`f.type === 'checks'` ×2、旧「技能（逗号分隔）」×0；boot 日志 17:32:39 `skill-catalog skills scanned discovered=2 errors=0` + `listening`、无 error/warn。
