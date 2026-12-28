# P4-68 监督台 P2 设计系统收口（页头、面板、API 提示与空状态）迭代记录（2026-12-28）

状态：已随 PR [#303](https://github.com/bayernjf/zeus/pull/303) 合入 main 并完成发布验证（2026-12-28）
关联：`handoff.md` P4-68；`docs/feature-inventory.md` v1.39 Web 监督台行；前序 P4-66 / P4-67 Web 界面改造

## 1. 起点

- P4-66 / P4-67 已完成 Org 页重设计和监控、记忆、运行时、功能菜单等页面的点状修复，但监督台仍混用多套页头、面板标题、API 提示、空状态与表单说明：有的页面在内容区重复写页头，有的面板把人类说明和 `/api/...` endpoint 混在同一个 `hint` 里，空状态是裸文本，部分隐藏面板还被 CSS 优先级覆盖成常显空壳。
- P2 收口目标是把全站统一到同一套后台设计语言，覆盖桌面端和手机端，并补齐能防止回归的静态守卫。

## 2. 改动

- **全站统一页头**：顶栏改为 `h1#viewTitle` + `p#viewSubtitle`，桌面显示副标题、手机隐藏；移除 Org 视图内部重复的 `.org-page-head` 标题块，保留 `.org-page-actions` 操作区；Org 副标题改为「团队结构与员工编制」/「Teams, employees, and roles」。
- **统一面板与提示层级**：
  - 面板标题统一 14px / 650 字重 / 正文色。
  - API endpoint 统一为 `.hint` 胶囊，最大宽度 100%、允许换行、不截断。
  - 人类说明用 `.panel-desc`，数量用 `.panel-count`，动态 ID 用 `.panel-meta`，表单说明用 `.form-note`；清理 skill / team / 历史 / 成本 / 访问说明里重复的 `/api/...` 前缀。
  - 高级表单 `decl-form.advanced-panel` 标题、内边距和按钮对齐统一。
- **统一空状态**：`.empty` 改为虚线圆角容器 + 圆环图标；桌面最小高度 116px，手机 96px、圆角 12px；表格内空态保留无边框简化样式。`#view-memory .panel:has(> .body:empty) { display: none; }` 在没有 dataDomain 时隐藏记忆四宫格空壳。
- **修复首轮视觉审计发现的回归与细节**：
  - `.panel { display: flex }` 覆盖 HTML `[hidden]`，导致 `evalDetailPanel`、`meetingDetailPanel`、`rtProfilesPanel`、`rtCreatePanel` 等隐藏面板空壳常显；增加 `[hidden] { display: none !important; }`。
  - 手机 `.page-heading` 由 `flex: 1 1 auto` 改为 `flex: 0 1 auto`，状态点回到标题旁。
  - 手机 `hist-head` 的 API hint 因基础规则特异度更高未被隐藏并被裁切；增加手机 `.panel h2.hist-head .hint { display: none; }`，并补 `.panel h2.hist-head { padding: 12px 14px 0; }`、`.hist-meta` / `.hist-note` 手机 14px 内边距。
  - 桌面窄列面板 API 胶囊不再按 55% max-width 截断，header / summary 允许换行。
  - 监控识别表单原按钮因 2 列 grid 掉到第二行拉满整列；新增 `.recognize-row`（桌面 `minmax(0,1fr) 180px auto`，手机单列），按钮紧凑内联。
  - 记忆回放按钮在 `.body > .row.inline > .row` 中被拉满半行；增加 `.body > .row.inline > .row:has(.btn) { flex: 0 0 auto; }`，手机保留 `flex: 0 0 100%`。
  - 访问判定探针数据域下拉无选项时显示空白；`renderDomains` 无数据域时渲染 `access.noDataDomain`（「暂无数据域」/「No data domain」）。
- **测试守卫**：
  - `tests/web-supervisor-chat-layout.test.ts` 不再期望 `class="org-page-head"`。
  - `tests/ui-ux-refresh.test.ts` 不再期望 `data-i18n="org.titleHint"`，改为检查 `org.executorsHint`、新副标题和 `page.sub.*` 接线；新增统一页头 / 面板 / API 胶囊 / 空状态 / 手机隐藏与回退构建 / 识别行 / 回放按钮 / `access.noDataDomain` 等静态守卫断言。
- **没做**：不改服务端契约和路由（仍 243：11 公开 + 232 bearer）；无迁移、无新 env；不改监督台版本号 v1.23。

## 3. 测试与审计

- 全量 `npm test`：**380 文件 / 4145 项全部通过**；typecheck、lint（0 errors / 1394 warnings 基线）、build、doc:anchors（161 锚点 0 drift）通过。
- Playwright 审计脚本 `/tmp/zeus-ui-audit/p2-audit.mjs` 覆盖 360×780 / 390×844 / 1440×900 三视口、15 个入口（monitor / oversight / grants / org / runtimes / catalog / meetings / evals / memory / audit / connect / intent / scheduled / board / chat）：最终 `BAD_COUNT=0`，0 横向溢出、0 裁切、0 小于 12px 文本、0 pageerror，手机 smallTargets=0。
- `/tmp/zeus-ui-audit/p2-verify.mjs` 验证：手机 hist hint `display:none` 且 padding `12px 14px 0`；桌面 hint 完整显示不裁切；隐藏面板 `hidden=true` 且 computed display 为 `none`。
- 已知限制：裁决 / 审计 / 授权 / 记忆 / 评测 / 会议等视图的「有数据长列表」状态未在真实数据下做 Playwright 视觉复验。

## 4. 提交与发布

- 提交：`b61235a5 fix(web): unify admin design system`（HTML + client + tests）、`ad25c285 docs(handoff): record admin design system polish`。
- 合并：`dev → main` PR [#303](https://github.com/bayernjf/zeus/pull/303) 以 merge commit `72299ca0`（2026-12-28T15:58:14Z）合入；PR CI 9/9 success、`mergeStateStatus=CLEAN`；main CI run [52331469305](https://github.com/bayernjf/zeus/actions/runs/52331469305) 9/9 success。
- 发布：备份 `~/000mycodes-backups/zeus/zeus-pre-p4-68-merge-20261228.sqlite`（integrity ok）+ 同名 `.env`（0600）；Node v22.23.4 `npm run build` exit 0；`launchctl kickstart -k gui/$(id -u)/com.bayjf.zeus.tier0.serve`，PID 49684 → 46627。
- 8787 探测：`/healthz` `/` `/supervisor` `/board` `/scheduled` 全 200；`/` HTML 含 `id="viewTitle"`、`id="viewSubtitle"`、`class="chat-mode"` 与 30 处 `panel-desc`。