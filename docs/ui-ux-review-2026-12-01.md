# zeus UI/UX 评审（2026-12-01）

> 范围：`web/portal/index.html`（公开名册门户，550 行）与 `web/supervisor/index.html`（监督台，5087 行）两个单文件 HTML 界面。
> 方法：`ui-ux-pro-max`（响应式/可访问性/触控）、`redesign-existing-projects`（视觉与状态审计）、`design-system`（令牌与组件复用）。
> 边界：静态源码审计，未启动 zeus 后端做浏览器走查。

## 结论

supervisor 的交互基础明显优于 portal：有 `@media (max-width:760px)` 移动布局、统一 `:focus-visible`、`role="dialog"/"alertdialog"` + `aria-modal` + 打开后聚焦确认按钮。portal 是一个阅读型单页，视觉克制、有明暗主题与完整 i18n，但没有响应式断点、图标按钮无名称、表格缺少横向滚动容器。两者共享同一套 CSS 变量，却各自内联复制，维护性差。

## 发现

### portal

| 编号 | 优先级 | 问题 | 证据 | 影响 | 建议 | 验收 |
|---|---|---|---|---|---|---|
| ZP-01 | P1 | 完全缺少响应式断点 | `portal/index.html` 无 `@media`；`.wrap max-width:960px`；`.setup input min-width:320px`；7 列名册表格 | 320–375px 视口下输入框与表格必然溢出；窄屏阅读体验差 | 增加 768/480 断点；表格外包 `.table-wrap { overflow-x:auto }`；`setup input` 改 `min-width:0; width:100%` | 320px 视口无水平页面滚动；表格可横向滚动且首列保持可见 |
| ZP-02 | P1 | 主题按钮只有字形，没有可访问名称 | `<button class="btn" id="btnTheme">◐</button>` 无 `aria-label`、无 `aria-pressed` | 读屏只读出“◐”；用户不知道点击是切明/暗 | 补 `aria-label="切换主题"`、`aria-pressed` 或动态 `aria-label`；语言按钮同步补“切换语言” | 两个按钮均有可访问名称与状态 |
| ZP-03 | P2 | 刷新后数据变化没有播报 | 名册/签封/公钥均通过 `innerHTML` 重绘；无 `aria-live` | 读屏用户无法得知“已连接/已刷新/数据更新” | 在连接徽标与名册容器加 `role="status"`/`aria-live="polite"`，只播报摘要（条数/时间），不播全表 | 刷新后读屏播报“已连接，名册 N 条” |
| ZP-04 | P2 | 按钮与辅助字号偏小 | `.btn` padding `5px 12px`，字号 13；`.panel h2` 12；`.hint` 11；`.st` 12 | 触控目标约 29px，低于 44；小字阅读疲劳 | 移动端按钮最小高度 44；辅助文本不低于 12px | 移动端主要按钮 ≥44×44；无 <12px 正文 |
| ZP-05 | P2 | 无自定义焦点样式 | 仅有浏览器默认 focus；`.btn` 无 `:focus-visible` | 深色背景下默认焦点环对比不足 | 加统一 `:focus-visible { outline:2px solid var(--accent); outline-offset:2px }` | 键盘遍历所有按钮/链接均可见焦点 |

### supervisor

| 编号 | 优先级 | 问题 | 证据 | 影响 | 建议 | 验收 |
|---|---|---|---|---|---|---|
| ZS-01 | P1 | 表单输入用 `outline:none`，覆盖了统一焦点环 | `.form input:focus, .form select:focus, .form textarea:focus { outline:none; border-color:var(--accent) }`，且选择器特异性高于前面的 `:focus-visible` | 键盘用户只能靠 1px 边框颜色判断焦点，深色下不足 3:1 | 删除 `outline:none`，保留 `:focus-visible` 的 2px 焦点环；`:focus` 只做额外边框 | 输入框键盘焦点有 2px 可见轮廓，且不被后续规则覆盖 |
| ZS-02 | P1 | Toast 没有状态语义 | `toast()` 创建 `.toast` 元素，未设置 `role="status"`/`aria-live` | 成功/失败提示不会被读屏播报；失败提示 7 秒后消失 | Toast 容器设 `role="status"`，失败用 `role="alert"`；同一条消息只播报一次 | 触发成功/失败操作，读屏能听到对应消息 |
| ZS-03 | P1 | 触控目标偏小 | `.btn` `5px 12px`；`.btn.small` `2px 9px`；`.cm-gate` 10.5px | 移动端审批、取消、登记等操作易误触 | 移动端统一 `min-height:44px`；`.btn.small` 在移动端提升到 40–44 | 760px 以下所有可点击控件 ≥44 高或有不小于 24px 的命中区 |
| ZS-04 | P2 | 移动端侧栏是横向滚动条，导航项无当前态可访问表达 | `@media` 将 `.side` 改为 `flex-wrap`；`.nav-item.active` 只靠背景/边框 | 横滑导航在 6+ 项时发现性差；读屏不知道当前页 | 移动端改为可展开菜单或分组；active 项加 `aria-current="page"` | 移动端导航可完整发现；当前项有 `aria-current` |
| ZS-05 | P2 | 5087 行单文件，设计令牌与 portal 重复 | 两个 HTML 各自维护同一套 `:root` 变量；supervisor 内联全部 CSS/JS | 主题、按钮、状态徽标改动需双份同步，易漂移 | 抽出共享 `zeus-ui.css`/`tokens.css` 与基础组件；先做低风险 CSS 提取 | 两页共享同一令牌文件；改一次主题两页一致 |

## 正面证据

- portal 有完整 `data-i18n` 中英切换、明暗主题、`lede max-width:70ch`、`.empty`/`.err` 分态。
- supervisor 的确认弹窗已使用 `role="alertdialog"`/`role="dialog"`、`aria-modal="true"`，并在打开后聚焦确认按钮；`Escape` 有关闭逻辑。
- supervisor 已有 `@media (max-width:760px)`，侧栏在移动端变为顶部横向导航，主内容全宽。

## 建议实施顺序

1. **ZP-01 + ZP-02 + ZS-01 + ZS-02**：窄屏可用、图标名称、焦点与 Toast 语义，都是低成本高收益。
2. **ZS-03 + ZP-04**：统一移动端触控尺寸。
3. **ZP-03 + ZS-04**：刷新播报与导航当前态。
4. **ZS-05**：抽共享 CSS/组件，放在视觉改造前，避免双份维护。

## 待确认

- portal 是否只面向桌面浏览器？若不是，ZP-01 必须进入本轮 P1。
- supervisor 的 176px 固定侧栏是否允许用户收起？当前只有移动端重排，桌面无折叠。

## 修复状态（2026-12-01）

| 编号 | 状态 | 实现与验证 |
|---|---|---|
| ZP-01 | 已修 | 768/480px 断点、`.table-wrap` 横向滚动、`setup input` 弹性宽度、`.kv` 单列；320px 视口 `scrollWidth=320`，表格容器可横向滚动 |
| ZP-02 | 已修 | 主题/语言按钮补 `aria-label`，主题补 `aria-pressed` 并随 `setTheme` 更新；中英文标签均复验 |
| ZP-03 | 已修 | 新增 `.sr-only#liveSummary[role=status][aria-live=polite]`，在空态判断前播报名册条数；空名册播报“名册 0 条” |
| ZP-04 | 已修 | 768px 以下按钮 `min-height:44px`；提示、表头、技能列、审计计数提升至 12px |
| ZP-05 | 已修 | 统一 `:focus-visible` 2px accent 轮廓；主题按钮键盘可见 |
| ZS-01 | 已修 | 删除表单与审计过滤输入 `outline:none`，补 `:focus-visible`；保留 `:focus` 边框色作为补充 |
| ZS-02 | 已修 | Toast 按 `bad` 切 `role=alert/aria-live=assertive`，其余 `status/polite`，并设 `aria-atomic` |
| ZS-03 | 已修 | 760px 以下 `.btn/.btn.small/.cm-gate/.nav-item` 最小高度 44px；实测可见按钮最小 44px |
| ZS-04 | 已修 | 导航循环重写，移除“先 toggle 再清空”缺陷；当前项加 `.active` 与 `aria-current=page`，实测唯一当前项 |
| ZS-05 | 已修复（第二轮） | 新增 `web/zeus-tokens.css`，portal/supervisor 均改为 `../zeus-tokens.css` 并删除各自内联 `:root`；两页测试改为读取共享文件。目标测试 51 项通过，运行时两页均加载共享 CSS、axe WCAG 2A/2AA 0 violations；全量 `pnpm test` 仍有 4 文件/29 个网络/环境相关失败，未归因本改动 |

### 额外修复

- 两页 `--text-3` 按主题分别提到 `#7d8a97`（暗）/`#5d6a78`（亮）；浅色 `--ok`/`--warn` 提到 `#147a56`/`#8a5c0a`，portal axe WCAG 2A/2AA 明暗两主题均为 0 violations。
- portal 名册摘要前移到空态分支前，修复空名册不播报；supervisor toast 容器不设 live，避免整块重复播报。

### 验证

- `npm run typecheck` 通过。
- `npm test` 247 个文件 2757 个测试全部通过（含新增 portal 3 例、supervisor 3 例守卫）。
- Playwright 1280×900：portal 2 行名册、live 摘要、主题 pressed 切换、语言标签切换、axe 0；supervisor 当前导航 `roster`、active 唯一。
- Playwright 320×720 / 375×812：portal 页面无横向溢出、按钮 44px、表格容器可横向滚动；supervisor 页面无横向溢出、可见按钮最小 44px。
- 截图：`/tmp/zeus-portal.png`、`/tmp/zeus-portal-mobile.png`、`/tmp/zeus-portal-light.png`、`/tmp/zeus-supervisor.png`、`/tmp/zeus-supervisor-mobile.png`。


## 第二轮修复（2026-12-02）

### ZS-05 共享设计令牌

- 新增 `web/zeus-tokens.css`，承载完整 `:root` 与 `:root[data-theme="light"]` 令牌；portal、supervisor 的 `index.html` 改为外链，删除两页重复令牌块。
- `tests/web-portal.test.ts`、`tests/web-supervisor-i18n.test.ts` 改为从共享 CSS 读取令牌，保留令牌完整性、裸 hex 与对比度断言。
- 验证：
  - `pnpm exec vitest run tests/web-portal.test.ts tests/web-supervisor-i18n.test.ts`：2 文件 / 51 测试通过。
  - 静态服务 `python3 -m http.server 8001 --directory web` 下运行时检查：两页 `link[href="../zeus-tokens.css"]` 生效，`--bg`/`--text` 可解析，axe WCAG 2A/2AA 均 0 violations；截图 `/tmp/zeus-portal-tokens.png`、`/tmp/zeus-supervisor-tokens.png`。
  - 全量 `pnpm test`：247 文件 / 2728 通过 / 29 失败 / 4 文件失败，失败集中于 `outbound-dns.test.ts` 等网络与环境依赖用例（`fetch failed`、`invalid onError method`），未确认与本轮令牌抽取相关；未将其描述为全绿。
- 提交：`57acdfb refactor(web): extract shared design tokens`。
- 未做：supervisor 内联 JS 与组件的进一步拆分，仍属 ZS-05 原始“单文件”治理的后续范围。
