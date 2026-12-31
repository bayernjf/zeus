# CHAT-TASK-STRIP-01：任务群常驻组织任务状态条与无弹窗轮询提醒（2026-12-31）

## 1. 背景与问题根因

任务群（chat `task_group`）接入工作区改代码后，人审闭环链路已具备派发、diff 预览、验收合并、驳回修改重跑和重跑反馈透传。但真实在聊天界面派发和跟踪任务时，主聊天流与任务执行状态严重脱节：

1. **`org_task` 不产生 chat turn**：`ChatOrgTaskExecutor` 直接调用执行 runner 跑 agent，而群顶栏 agent 状态 `chatTaskGroupAgentStatusText` 与聊天流轮询 `scheduleChatTaskGroupPoll` 只看 `chatTaskGroupTurns`（对话 turns）。结果：任务在跑时群顶栏 agent 显示「空闲」，聊天流不触发轮询，界面一片安静。
2. **任务详情只活在「群信息」弹窗内**：`renderChatOrgTaskDetail` 只在 `openChatGroupDialog` 的 `renderInfo()` 中挂载，任务状态轮询 `scheduleChatOrgTaskPoll` 也是弹窗内闭包定时器，`close()` 即全部清理。用户关闭弹窗后，任务跑完进入 `review`（待人审）、`failed`（失败/超时）或 `done` 都毫无感知，只能反复手动打开「群信息」查看。
3. **Execution 升级确认后存在「静默 pending」空档**：`materializeExecutionUpgrade`（`src/http/chat-v1.ts`）confirm 只创建 `pending` 状态 `org_task` 并加会话 link，不自动 dispatch。前端 confirm 成功后只 toast「已确认」，新任务不在弹窗外露出，用户若不主动再进「群信息」点「派发」，任务就一直停在 `pending`。

## 2. 设计决策

1. **常驻横条位置与独立性**：在 `web/supervisor/index.html` 的群顶栏 banner 之后、`chat-search-bar` 之前插入 `<div class="chat-org-task-strip" id="chatOrgTaskStrip" role="region" hidden></div>`。放在 `#chatLog` 外有两个好处：不被 `renderChatThread` 的 `log.innerHTML = ...` 覆盖；固定在聊天区顶部不随消息流滚走，始终可见。
2. **纯前端、零新接口**：数据源直接用 `state.chatConversation.links` 中 `kind === 'org_task'` 的 `objectId`（会话详情接口已返回），任务详情复用现有 `GET /api/v1/org/tasks/:id` 与共享缓存 `state.chatOrgTaskDetails`，派复用 `POST /api/v1/org/tasks/:id/dispatch`。零新增路由（264 不变）、零表迁移、零环境变量。
3. **优先级排序与终态收纳**：`chatOrgTaskStripItems` 对 links 去重后按状态 rank 排序（执行中 `running/dispatched/claimed`=0、待审 `review/awaiting_decision`=1、待派发/加载中 `pending`/未知=2、失败 `failed`=3、`done`=4、`cancelled`=5），同 rank 按 `updatedAt` 倒序。`done`/`cancelled` 默认折叠成计数不刷屏，提供「显示已完成 (N) / 收起已完成」切换；若全部为终态且未展开，显示「已完成 N」汇总而非让横条凭空消失。
4. **行内快捷动作与精确定位**：`pending` 条目直接给「派发」按钮，无需开弹窗即可启动执行；`review`/`awaiting_decision` 给主色「去验收」按钮并用 `var(--warn)` 边框高亮胶囊。点击标题或「去验收」调用 `openChatGroupDialog({ taskId })`（保持原无参和 `openChatGroupDialog(true)` 兼容），打开群信息后自动把对应 `[data-org-task-host]` `scrollIntoView({ block: 'center' })` 居中（立即一次 + 350ms / 1200ms 补偿异步详情填充后的高度偏移）并加 `chat-org-task-flash` 描边闪烁 1.8s。
5. **无弹窗独立轮询与状态跃迁提醒**：独立 `scheduleChatOrgTaskStripPoll` 不依附弹窗生命周期——执行中 3s、待派发/待审 6s 轮询，全部终态自动停止；已存在 timer 时不重复 clear 重建（防止频繁 render 导致定时器饥饿）；`document.hidden` 时跳过当次请求继续排程；切会话（`selectChatConversation`）和非任务群（`renderChatGroupBanner` 非任务群分支）清理 timer。`refreshChatOrgTaskStrip` 以 `${conversationId}:${taskId}` 记录 `chatOrgTaskStripSeen` 上次状态，仅在已知旧状态发生跃迁时 toast（首次 silent 拉取基线不弹窗）：进 `review` →「任务待人审：…」（ok）、进 `failed` →「任务失败：…」（bad）、进 `done` →「任务已完成：…」（ok）。
6. **首屏与 confirm 及时性 + 顶栏一致性**：进入任务群时若存在尚未缓存的任务立即静默 `refreshChatOrgTaskStrip(true)` 填充横条（而非干等 6s）；Execution 升级 confirm 成功后立即 `refreshChatOrgTaskStrip(true)` 让新建 `pending` 任务和「派发」按钮马上可见；顶栏 `chatTaskGroupAgentStatusText` 在 chat turns 之外补入缓存中 `status === 'running'` 的 org_task，不再误报空闲。
7. **安全与 UI 门禁**：所有标题与状态经 `esc()` 转义；CSS 无裸 `rgba()`，字号均 ≥12px（12px），移动端按钮与折叠开关 `min-height: 44px`，标题按钮 `aria-label` 完整；DOM 更新前对比 `innerHTML` 避免无变化重绘导致焦点丢失。i18n zh/en 各新增 7 个键并同步测试 keys 清单。

## 3. 改动文件与验证

- 源码/样式：`src/http/client/supervisor.js`（7 个 i18n 键、顶栏状态补充、`renderChatGroupBanner`/`selectChatConversation`/confirm 接线、`chatOrgTaskStripRank`/`chatOrgTaskStripItems`/`renderChatOrgTaskStripHtml` 纯函数、`openChatGroupDialog({ taskId })` 定位高亮、`renderChatOrgTaskStrip`/`scheduleChatOrgTaskStripPoll`/`refreshChatOrgTaskStrip` 运行时逻辑与横条点击委托）；`web/supervisor/index.html`（`#chatOrgTaskStrip` DOM 与 CSS 规则）。
- 测试：`tests/web-supervisor-chat-org-task.test.ts` +2 例（纯渲染沙箱测试覆盖排序/动作按钮/终态折叠与汇总/加载占位/非任务群隐藏/XSS 转义；运行时 VM 测试 mock timer 与 api 驱动 `running → review → done`，验证关弹窗状态下 review/done toast 触发、重复排程不重置 timer、终态自动停止轮询），`tests/web-supervisor-chat-task-group.test.ts` 为 `renderChatGroupBanner` 沙箱补 strip 桩函数。全量 **394 文件 / 4360 项**。
- 本地门禁：`npm run lint` 0 error、`npm test` 全过、`npm run build` 通过、`doc-consistency` 18/18。

## 4. 真实 8787 端到端验收（桌面 1280×1000 视口，非物理手机真机）

- 验收前备份：`VACUUM INTO` 至 `/Users/jiangfeng/000mycodes-backups/zeus/zeus-pre-task-strip-20261231.sqlite`（`PRAGMA integrity_check` = ok）。在任务群 `cv_545774be-cd59-4964-8a8d-f5f10ffa925a`（原有 9 个终态 org_task：8 done / 1 cancelled）通过 `POST /api/v1/org/tasks` 新建绑定 `git-e2e-test` 仓库的真实任务 **`task-myb7of18-046i1`**（`CHAT-TASK-STRIP-01 状态条实时跟踪验收`，指派 doubao `emp-mxmmeq80-3fuw`，`reviewRequired: true`），挂入会话 links。
- **待派发常驻与终态折叠（弹窗未开，`dialogCount = 0`）**：进入群后 `#chatOrgTaskStrip` 自动显示且内容精确为「组织任务 (10)」「待派发」「CHAT-TASK-STRIP-01 状态条实时跟踪验收」「派发」「显示已完成 (9)」（9 个历史终态任务默认收纳不刷屏）；点击折叠按钮成功展开 9 个历史任务胶囊，再点恢复折叠（截图 `materials/zh/chat-task-status-strip-2026-12-31/strip-01-pending-in-strip.png`）。
- **条上一键派发与顶栏同步（全程不开弹窗）**：直接点击横条上的「派发」按钮，胶囊自动切为 `running`（「执行中」），顶栏 `#chatGroupAgentStatus` 同步显示「CHAT-TASK-STRIP-01 状态条实时跟踪验收：执行中」，右下角出现「已派发任务」toast，弹窗仍未打开（截图 `strip-02-running-top-status.png`）。
- **无弹窗后台轮询至 review 自动提醒**：保持弹窗关闭不干预，独立 3s 轮询追踪真实 doubao 执行至 `review`，胶囊自动变为黄框高亮「待复核」+「去验收」，同时右下角弹出 ok toast「任务待人审：CHAT-TASK-STRIP-01 状态条实时跟踪验收」，`dialogCount` 仍为 0（截图 `strip-03-review-toast.png`）。
- **去验收自动定位**：点击胶囊上的「去验收」，群信息弹窗打开且目标任务卡自动滚动居中于弹窗可视区（host rect y ∈ [190, 786] 落在 `.dlg-body` [166, 811] 内，`inViewportOfDialog: true`），详情卡显示 `data-org-task-status="review"`、执行要求与验收标准以及真实 diff（新增 `docs/strip-status-check.md`，内容 `+strip = live`）（截图 `strip-04-goto-review-dialog.png`）。该任务保留 `review` 状态与群 link 未合并，便于人工直接在群内点击「去验收 → 验收合并」体验完整闭环。
- **顶栏状态清理复验**：首轮实测发现 review 后横条已更新但顶栏文字暂留「执行中」，当轮即补在 `renderChatOrgTaskStrip()` 中同步刷新 `#chatGroupAgentStatus`；重建重启 8787 后复验确认 `topAgentStatus === ""`、`topAgentHidden === true`，横条保持「组织任务 (10) / 待复核 / 去验收 / 显示已完成 (9)」（截图 `strip-05-clean-review-strip.png`）。全程 `pageErrors = []`，临时 `chat_sessions` 行均已删除（changes = 1），临时脚本已清理。

## 5. 发布

按仓库标准流程从 `feature/chat-task-status-strip` 经 PR 到 `dev` 与 `dev → main` 发布，具体 PR 号、merge commit 与 CI run 以 GitHub 实际记录为准。
