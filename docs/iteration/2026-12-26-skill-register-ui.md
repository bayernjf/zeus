# 6.19 监督台显式规格注册技能 UI 迭代记录（2026-12-26）

状态：已随 PR [#290](https://github.com/bayernjf/zeus/pull/290) 合入 main 并发布到本机 8787（2026-12-26）
关联：`handoff.md` P4-53；`docs/feature-inventory.md` v1.34 Web 监督台行；前序 6.15 员工技能目录选择器

## 1. 起点

- 6.15 给员工表单加了技能目录勾选（读 `GET /api/v1/org/skill-catalog`，来源 `ZEUS_SKILLS_DIR` 的 SKILL.md），但技能注册中心（E2，`/api/skills`）在监督台里此前只能 install / uninstall / deprecate / harden；目录面板提示语写着「显式规格注册与组队走 API」。
- 操作者想显式规格注册一个技能（`POST /api/skills`，`skillSpecInputFrom` 白名单：id/name/description/version + domain/tags/aliases/inputs/outputs/permissions/dependencies/providedBy/status）只能手写 curl。6.19 把这个缺口补成目录面板里的表单。

## 2. 改动

- **HTML** `web/supervisor/index.html`：
  - 技能目录面板 `.body` 后新增 `.decl-form#skillRegisterForm`（复用连接器声明表单样式）：`skill.registerTitle` / `skill.registerBody` 提示 + `.grid2` 11 个字段（`skId` `skName` `skVersion` `skDomain` `skDesc` `skTags` `skAliases` `skPerms` `skDeps` `skInputs` `skOutputs`，均带 `label for` 与 `data-i18n` 键，ID/版本/域带 `data-i18n-ph` 占位）+ `#btnRegisterSkill`（`data-i18n="skill.register"`）。
  - 面板提示 `catalog.skillsHint` 改为「本面板即可注册 / 装卸 / 弃用 / 收敛权限；组队走 API」（中英同步；保留「装卸」与 /Install/i 供既有门禁断言）。
- **脚本** `src/http/client/supervisor.js`：
  - i18n zh/en 各新增 21 个 `skill.register*` / `skill.id` / `skill.name` / `skill.version` / `skill.domain` / `skill.description` / `skill.tags` / `skill.aliases` / `skill.permissions` / `skill.dependencies` / `skill.inputs` / `skill.outputs` 等键（参数占位完全一致）。
  - 新增 `registerSkillFromForm()` 并绑定 `#btnRegisterSkill`：
    - `skId` / `skName` / `skVersion` / `skDesc` 为空 → toast `skill.registerRequired`，不发请求（服务端同样会 400 校验）。
    - `skDomain` 非空才带 `domain`；`tags` / `aliases` / `permissions` / `dependencies` 按逗号或换行切分、去空白、空则不带。
    - `inputs` / `outputs` 非空须 `JSON.parse` 成非 null 非数组对象，否则 toast `skill.registerBadJson` 且不发请求。
    - `POST /api/skills`（`api('POST', '/api/skills', body)`，沿用全页三个 `fetch(` 调用点）；成功后 toast `skill.registered`（`{id}@{version}`）、清空 11 个字段、`await loadCatalog()` 刷新目录表；失败 toast `skill.registerFailed`（服务端 409/400 的 detail 透传）。
    - 提交期间禁用按钮，`finally` 恢复。
- **没做**：组队解析仍走 `POST /api/skills/team`（提示语已明说）；不新增/不改路由（普查 243 不变，11 公开 + 232 bearer）；无迁移、无新 env。

## 3. 测试（+4，新文件 1）

- 新 `tests/web-supervisor-skill-register.test.ts` 4 例：
  1. 监督台外壳含 `#skillRegisterForm`、11 个字段与 `#btnRegisterSkill`，且对应 `data-i18n` 键齐备；
  2. 脚本按 `POST /api/skills` 组装 body、必填校验、`raw.split(/[,\n]/)` 可选数组、inputs/outputs 对象校验、注册后 `loadCatalog()`、点击监听；
  3. zh-CN/en 21 个新键双表齐备；`catalog.skillsHint` 中文含「注册」、英文含 register，且不再写「显式规格注册与组队走 API」；
  4. 真实 `createHttpServer` + `SkillRegistry`：按表单同形状 payload（含 domain/tags/aliases/permissions/inputs/outputs）POST 201，GET 列表与 GET /:id 可读回，重复 409，坏版本 400。
- 全量 **375 文件 / 4100 项全绿**（+1 文件 / +4 项）；lint 0 errors / 1394 warnings；typecheck、build 通过；隔离 serve 真机（临时 SQLite + 空 `ZEUS_SKILLS_DIR` + 随机端口）14/14：外壳含表单与监听、POST 201 且可选字段回显、GET 列表/详情可读回、重复 409、坏版本/坏权限/未知依赖 400、匿名 401、提示语已更新、`/api/v1/org/skill-catalog` 仍 200 且与注册中心相互独立（SKILL.md 目录不受 POST /api/skills 影响）。

## 4. 提交与发布

- 提交：`485b8b5 feat(supervisor): add explicit skill registration form`（HTML+client+tests）、`dc39e7f docs: record 6.19 skill registration UI`（文档）。
- PR：[#290](https://github.com/bayernjf/zeus/pull/290) `dev → main`，CI 18/18 pass，mergeStateStatus CLEAN。
- 合并：merge commit `8443119b4a59a9cee08dabf62e3324030d5e59ad`（2026-12-26T08:24:34Z）。
- main CI：run [51921444426](https://github.com/bayernjf/zeus/actions/runs/51921444426) 9/9 success。
- 备份：`~/000mycodes-backups/zeus/zeus-pre-6.19-merge-20261226.sqlite`（`PRAGMA integrity_check` = ok）+ 同名前缀 `.env`（0600）。
- 重建 dist：Node v22.23.4 `npm run build` exit 0。
- 重启：`launchctl kickstart -k gui/$(id -u)/com.bayjf.zeus.tier0.serve`，PID 90033 → 96916。
- 8787 实测：`/healthz` `/supervisor` `/board` `/scheduled` 全 200；`/supervisor` HTML 含 `id="skillRegisterForm"`、`id="btnRegisterSkill"`、新提示语「本面板即可注册」；带令牌 `GET /api/skills` 200（当前 0 条）；带令牌 `POST /api/skills` 缺 id 400 `body.id is required`；匿名 POST 401；`GET /api/v1/org/skill-catalog` 200。
- 回填提交本地未 push（按惯例随下次发布带走）；验证素材见 `materials/zh|en/6.19-skill-register-ui-verification.md`。
