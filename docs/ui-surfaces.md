# zeus 的界面分层：一个宿主面板 + 若干功能面

> 状态：**现行（2026-12-16）**。这份文档只回答一个问题：zeus 的界面里谁是宿主、谁是功能面、新东西该加在哪。各面的功能明细不在这里，见 [feature-inventory.md](feature-inventory.md) §2。
> 之所以单独立这一份：2026-12-15 为了「定时任务不要整页跳走」另造了一版 `GET /app` 壳页，两版都不对，根因是把功能面当成了宿主。写下来防止再犯。

## 1. 一句话

**一个宿主面板 + 若干功能面。新功能先进宿主侧栏的一个菜单，不要新起顶层页；功能面保留自己的地址，是给「直接打开 / 分享 / 从 nudge 跳转」用的，不是给导航用的。**

## 2. 宿主

| 面 | 地址 | 托管方式 |
| --- | --- | --- |
| Zeus Web 界面（主页面） | `GET /`（兼容别名 `GET /supervisor`） | 内核直接读 `web/supervisor/index.html` 返回（一次读入缓存，读不到返 404 不崩）；HTML 静态默认 `body.chat-mode` + `#view-chat`，打开即 chat UI；响应注入 `__ZEUS_SUPERVISOR_CONN__`，地址取 `location.origin`，打开即已连接，不用手填地址与令牌 |

**入口**：`GET /` 直接返回 Zeus Web 主页面（200，不重定向），`GET /supervisor` 返回同一页面作为兼容别名（页面缺失的部署保持 404，仍是一个纯 API 进程）。早年内核不服务界面，`/` 一直是 Fastify 的 `Route GET:/ not found`，打开地址看到的是一段 JSON 而不是 zeus。

侧栏菜单（`web/supervisor/index.html` 的 `nav.side`）：Apollo 看板 / **定时任务** / 监控 / 裁决 / 授权 / 组织 / 运行时 / 目录 / 记忆 / 名册 / 审计 / 连接。

视图机制：hash 路由。新增一个视图要在三处登记——`VIEWS` 表加键、加 `<section id="view-<name>" hidden>` 容器、`route()` 接上；取数由 `refreshView()` 按视图名分发。

## 3. 功能面

| 面 | 地址 | 在宿主里怎么进 |
| --- | --- | --- |
| 交付看板 | `GET /board` | 侧栏「Apollo 看板」，`/board?embed=1` 嵌进 `#/board` 的 iframe（不跳新标签）；嵌入时收掉自己的品牌/导航/返回/令牌按钮，保留组织/搜索/筛选/新建任务工具栏；独立地址保留给 nudge 跳转和直接打开 |
| 定时任务 | `GET /scheduled` | 侧栏「定时任务」，`/scheduled?embed=1` 嵌进 `#/scheduled` 的 iframe；切到才装 `src`，切走不销毁 |
| 对外只读门户 | `web/portal/index.html` | 不属于宿主，独立静态页（零写路径，只读名册与公钥） |

口径提醒：**Apollo 是 zeus 的一个功能，不是独立产品**——控制面 51 条路由与交付看板 13 条都在 zeus 仓里，`/board` 只是这个功能的页面。代码里 `apollo's product face, rebased on zeus storage` 是 rebase 之前的历史注释，不要据此把 Apollo 当成另一个产品。

## 4. `?embed=1` 的契约

被宿主嵌进来时，功能面要收掉自己的页头与导航，标题与视图切换由宿主提供：

- `<header class="top">` 用 `display:none` **隐藏，不能 `remove()`**——页面脚本按 id 取按钮（如 `#new-btn`），删了会拿到 null，直接抛 `Cannot read properties of null (reading 'addEventListener')`。
- 嵌入模式不注入 hubAuth 脚本：它 401 时会 `location.href` 到 model-hub 登录页，在 iframe 里就是「内容区变成一张登录表单」。改为注入 `window.__ZEUS_PAGE_TOKEN__`。
- 交付看板只有标题/导航/返回/令牌按钮这类壳层控件随 `body.embedded` 收起；组织选择、搜索、筛选和「新建任务」工具栏保留在内容区，不能把整个 `header.top` 隐藏掉。
- `/board` 与 `/scheduled` 的 `token()` 都按「`__ZEUS_PAGE_TOKEN__` → localStorage `zeus_board_token`」的顺序取凭据。

## 5. 反例（2026-12-15，已撤）

现象：为了让「定时任务不要整页跳走」，新增 `GET /app` 壳页，先做顶部两个 tab、再做左侧栏两个菜单项，两版都不对，用户的原话是「我原来的 zeus 跑哪了」。

错在哪：`/board` 是**功能面**，不是宿主。拿功能面当宿主、在它上面加导航，侧栏里永远只有它自己那两个 nav 项（项目看板 / 定时任务），而真正的 zeus 面板（监督台的十一个治理菜单）根本不在那个壳里。第二版形态上像了，本质仍然是让一个功能面冒充面板。

代价与回退：`/app` 及其 10 例测试全部删除，路由普查 219 → 218 回退，`web/supervisor/index.html` 的 `navBoard` 与 nudge 的 `boardUrl` 一并改回。教训就是本文。

## 6. 加新界面时的判断顺序

1. **需要一个菜单项**（人要在面板里点它）→ 进宿主侧栏：`VIEWS` 加键、加 `<section id="view-x" hidden>`、`route()` 接上。自身不发请求的视图要顺手 `setConn(true)`，否则冷启动状态灯不会亮（`#connText` 若挂 `data-i18n`，还会被 `applyI18n` 覆盖回初始文案，已去掉该属性）。
2. **还需要独立地址**（分享、从 nudge 跳转、被外部链接）→ 保留自己的页面路由，同时提供 `?embed=1` 供宿主嵌入。
3. **不需要被人在浏览器里看**（纯 API / MCP / CLI）→ 不进 UI 层，按 `tests/operator-surface-coverage.test.ts` 的规则登记为页面壳或 API-only。
4. **不要用新标签页做站内跳转**：宿主菜单、功能面详情里的来源链接都用同一标签；在 iframe 里需要离开到顶层时用 `target="_top"`，不用 `target="_blank"`。

## 7. 从静态站搬到内核托管时，静态资源要一起搬

页面本身托管了，不等于它引用的东西也托管了。`web/supervisor/index.html` 与 `web/portal/index.html` 的第 8 行都是 `<link rel="stylesheet" href="/zeus-tokens.css">`，这份文件是**全部颜色 token 的定义处**：

- 在 `python -m http.server --directory web` 下，页面是 `/supervisor/index.html`，`../zeus-tokens.css` 能解析到。
- 在内核托管的 `/supervisor` 下，页面没有目录层级，同一个相对链接落到 `/zeus-tokens.css` → 404。
- 缺它的后果不是「稍微难看」：所有 `var(--…)` 失效，整个面板变成**无样式的白底黑字**，看起来就像「深色主题被删了」。

所以宿主要同时提供 `GET /zeus-tokens.css`（`readWebAsset('zeus-tokens.css')`，一次读入缓存，缺失返 404 不崩），两个页面的引用改成绝对路径 `/zeus-tokens.css`。**以后再托管任何 `web/` 下的页面，先把它引用的资源列一遍。**

## 8. 主题：默认深色，不跟随系统

```
document.documentElement.dataset.theme = savedTheme === 'light' ? 'light' : 'dark';
```

只认 localStorage 里显式存的 `light`，其余一律深色。不跟 `prefers-color-scheme`，原因很具体：

- 面板的主色、token 与截图都以深底为准，浅色是操作者自己切换后的次要主题。
- 从 `:5173`（python http.server）搬到 `:8787`（内核托管）是**换 origin**，localStorage 是空的。这时候跟随系统，系统设为浅色的机器一打开就发现「深色没了」——2026-12-16 实际发生过一次。

左下角「深色 / 浅色」按钮仍然可切，切了会写 `zeus-supervisor-theme` 并保持。
## 9. 组织写面（P4-28，2026-12-24）

- 监督台「组织」视图是组织结构的唯一 UI 写入口：新建组织、新建/编辑团队、新建/编辑员工（名称、类型、团队、authority、reportTo、状态，agent 的运行时/技能/并发/系统提示，human 的角色/邮箱/简介）。
- **权限口径**：写操作只对监督台操作者开放（`/supervisor` 注入的进程内部令牌，或带 `zeus:org:write` scope 的 service token）。Agent 员工令牌与看板 MCP 令牌（`ZEUS_BOARD_AGENT_TOKEN` 只有 board scope）没有该 scope，不能改组织结构。服务端 `requireServiceScope('zeus:org:write')` 是最终闸门，前端不另造鉴权。
- **交互口径**：显式表单 + `confirmDialog` 二次确认，**不做拖拽编辑**（延续 `design-org-model-phase3.md` §4.3 的建议）；校验仍归 `RosterService`（名称唯一、owner 唯一、reportTo 防环、agent 必填 team+runtime、concurrency 1–5、profile 类型边界），失败错误显示在表单内。
- 编辑员工可清空 `authority`（PATCH `authority: null`，空对象归一化为无权限）和 `reportTo`（`null`）；团队/员工模型尚未提供删除路由，UI 不伪造删除。
