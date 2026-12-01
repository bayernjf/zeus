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
