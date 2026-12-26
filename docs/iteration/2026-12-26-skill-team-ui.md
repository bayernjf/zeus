# 6.20 监督台技能组队解析 UI 迭代记录（2026-12-26）

状态：已随 PR [#291](https://github.com/bayernjf/zeus/pull/291) 合入 main 并发布到本机 8787（2026-12-26）
关联：`handoff.md` P4-54；`docs/feature-inventory.md` v1.35 Web 监督台行；前序 6.19 监督台显式规格注册技能 UI

## 1. 起点

- 6.19 把技能注册中心的显式规格注册搬进目录面板后，`catalog.skillsHint` 仍写着「组队走 API」：`POST /api/skills/team`（`resolveTeam`，`zeus` 的 E2.4 skill-to-team 解析）只返回 JSON，操作者在监督台里看不到「给定一组必需技能，哪些槽位可自动分配 / 有歧义 / 缺失」。
- 6.20 在技能目录面板新增「解析技能组队」表单与逐槽结果表，不新起页面（遵守 `docs/ui-surfaces.md` 宿主侧栏约定）。

## 2. 改动

- **HTML** `web/supervisor/index.html`：
  - 技能目录面板在 `#skillRegisterForm` 之后新增 `.decl-form#skillTeamForm`：`team.title` / `team.body` 提示 + `#teamSkills` 文本域（`data-i18n-ph="team.skillsPh"`）+ `#btnResolveTeam` + `#teamResult.team-result`（初始 `hidden`）。
  - `catalog.skillsHint` 改为「本面板即可注册 / 装卸 / 弃用 / 收敛权限与组队解析」（中英同步；保留「装卸」与 /Install/i 供既有门禁断言，不再出现「组队走 API」）。
  - 轻量样式：`.team-result` 上边距、`.team-summary` 摘要行。
- **脚本** `src/http/client/supervisor.js`：
  - i18n zh/en 各新增 17 个 `team.*` 键（`title`/`body`/`skills`/`skillsPh`/`resolve`/`needSkills`/`failed`/`summaryComplete`/`summaryIncomplete`/`none`/`slotOk`/`slotAmbiguous`/`slotMissing`/`col.skill`/`col.providers`/`col.status`），参数占位完全一致。
  - 新增 `renderTeamResult(r)`：按 `{ slots: [{ skillId, providers, ambiguous, missing }], complete, missingSkills, ambiguousSkills }` 渲染摘要（完整时显示槽位数；不完整时分别列出缺失与歧义技能）与三列表格（技能 / 提供方 / 状态徽标：ok=可自动分配、warn=有歧义（n 个提供方）、bad=缺失提供方）；所有字段经 `esc()` 转义，空提供方显示 `team.none`。
  - 新增 `resolveSkillTeamFromForm()` 并绑定 `#btnResolveTeam`：`teamSkills` 按 `/[,，\n]/`（实际正则 `[,\n]`）切分、trim、过滤空项；为空则 toast `team.needSkills` 不发请求；否则 `api('POST', '/api/skills/team', { skills })`（沿用全页三个 `fetch(` 调用点），失败 toast `team.failed` 透传服务端 detail；提交期间禁用按钮，`finally` 恢复。
- **测试** `tests/operator-surface-coverage.test.ts`：
  - 既然 `POST /api/skills/team` 已由监督台驱动，把它移出 `HTTP_ONLY` 表；
  - 原「静态路由 `/api/skills/team` 不能借 org-team 控制」负对照改为正向断言（`drivenIn('/api/skills/team')` 含 `web`），并保留合成负对照 `drivenIn('/api/skills/teamx')` 为空，钉住动态末段回退不会误判静态同级路径。
- **没做**：不改服务端路由/契约（路由 243 不变，11 公开 + 232 bearer）；无迁移、无新 env、不改 web 监督台版本号 v1.23。

## 3. 测试

- 新 `tests/web-supervisor-skill-team.test.ts` 4 例：
  1. 监督台外壳含 `#skillTeamForm` / `#teamSkills` / `#btnResolveTeam` / `#teamResult` 与对应 `data-i18n`（含 `data-i18n-ph`）引用；
  2. 脚本按 `POST /api/skills/team` 组装 `{ skills }`、空输入走 `team.needSkills`、`renderTeamResult` 对 ok/ambiguous/missing 三态分别给徽标与摘要、字段经 `esc()` 转义、点击监听就位；
  3. zh-CN/en 17 个 `team.*` 键双表齐备；`catalog.skillsHint` 含「组队解析」/ `resolve teams` 且不再含「组队走 API」；
  4. 真实 `createHttpServer` + `SkillRegistry`：`POST /api/skills` 注册 `alpha`（1 提供方）与 `beta`（2 提供方）后，`POST /api/skills/team` 传入 `['alpha','beta','gamma']` 返回 `complete=false`、`alpha` ok、`beta` ambiguous、`gamma` missing，`missingSkills=['gamma']`、`ambiguousSkills=['beta']`；`['alpha']` 返回 `complete=true`；空数组 400；匿名 401。
- 全量 **376 文件 / 4104 项全绿**（+1 文件 / +4 项）；lint 0 errors / 1394 warnings；typecheck、build 通过；`doc-consistency` 18/18、`operator-surface-coverage` 11/11、`web-supervisor-i18n` 40/40、`doc:anchors` 0 漂移。

## 4. 提交与发布

- 提交：`c373531 feat(supervisor): add skill team resolution form`（HTML+client+tests）、`ef6a20c docs: record 6.20 skill team resolution UI`（文档）。
- PR：[#291](https://github.com/bayernjf/zeus/pull/291) `dev → main`，CI 18/18 pass，mergeStateStatus CLEAN。
- 合并：merge commit `901cf9c7d233a00caacd88ed834e84f62a1555b8`（2026-12-26T09:51:07Z）。
- main CI：run [51930688965](https://github.com/bayernjf/zeus/actions/runs/51930688965) 9/9 success。
- 备份：`~/000mycodes-backups/zeus/zeus-pre-6.20-merge-20261226.sqlite`（`PRAGMA integrity_check` = ok）+ 同名前缀 `.env`（0600）。
- 重建 dist：Node v22.23.4 `npm run build` exit 0。
- 重启：`launchctl kickstart -k gui/$(id -u)/com.bayjf.zeus.tier0.serve`，PID 96916 → 74802。
- 8787 实测：`/healthz` `/supervisor` `/board` `/scheduled` 全 200；`/supervisor` HTML 含 `id="skillTeamForm"`、`id="teamSkills"`、`id="btnResolveTeam"`、`id="teamResult"`、新提示语「收敛权限与组队解析」（2 处）与组队脚本调用，不再含「组队走 API」；带令牌 `GET /api/skills` 200（`{"skills":[]}`，活库注册中心当前 0 条）；带令牌 `POST /api/skills/team` 空数组 400 `body.skills must be a non-empty array of skill ids`；匿名 POST 401；带令牌 `POST /api/skills/team` `{"skills":["zzz-not-registered"]}` 200（只读解析：`slots[0].missing=true`、`complete=false`、`missingSkills=["zzz-not-registered"]`、`ambiguousSkills=[]`，不写库）。
- 回填提交已 push 到 origin/dev；验证素材见 `materials/zh|en/6.20-skill-team-ui-verification.md`。
