# 协作聊天 V2 任务安排：分期、依赖与验收

> 状态：draft
> 最后核对：2026-12-29
> 事实源：[21-collaboration-chat-v2-design.md](21-collaboration-chat-v2-design.md)；当前实现边界见 [architecture-chat-org-apollo.md](architecture-chat-org-apollo.md)

## 1. 文档用途

本文把协作聊天 V2 设计拆成可执行任务，记录**范围、顺序、依赖、交付物与验收标准**。它不是第二份活跃待办表：任务状态、实际进度与证据统一登记在 [handoff.md](../handoff.md)；本文只维护规划基线。

任务 ID 规则：

- `CHAT-UX-*`：不依赖身份/群聊数据模型的聊天体验任务。
- `CHAT-ID-*`：principal、session 与 human employee 绑定。
- `CHAT-DM-*`：Human DM 投递、未读与通知。
- `CHAT-TG-*`：任务群、Agent 策略与上下文投影。
- `CHAT-UP-*`：Meeting / Decision / Execution 升级。
- `CHAT-GEN-*`：通用自由群聊，延后候选，不纳入当前实施承诺。

优先级使用 `p0/p1/p2/p3`；工作量使用 `S/M/L`，只用于排序，不代表工期承诺。

## 2. 里程碑与门禁

| 里程碑 | 范围 | 合并门禁 |
|---|---|---|
| M0 Chat UX | 长回复折叠、用户消息 rail、搜索增强 | 现有聊天回归；360/390/1440 浏览器验证 |
| M1 Human DM | 本地 principal、human 绑定、Human DM inbox | human 消息零 runtime；权限与幂等测试；真实库迁移回滚演练 |
| M2 Task Group | 任务锚点群、参与者、提及、策略、投影 | 单飞/队列/取消/重启；越权与上下文隔离测试 |
| M3 Structured Upgrade | Meeting、Decision、Execution 桥接 | 人类授权、来源追溯、幂等与失败不污染 |
| M4 General Chat | 通用群聊候选 | 仅在 M2 真实使用证明任务群不足后重新立项 |

全局完成条件：`npm run typecheck`、`npm run lint`、`npm test`、`npm run build`、文档一致性检查通过；涉及浏览器交互必须执行 Playwright 或等价真机流程。任何必需检查失败即停止提交/部署。

## 3. M0：Chat UX 快速改进

### CHAT-UX-01 长 AI 回复单行折叠

- 优先级：`p0`；工作量：`S`；依赖：无。
- 交付物：消息操作区「展开 / 折叠」；已完成 agent 回复默认单行；流式期间保持展开；页面会话内记住手动展开状态。
- 测试：短回复无按钮；长回复默认一行；展开内容与原文一致；代码块/复制/重试不回归；搜索定位自动展开；`prefers-reduced-motion`。
- 验收：360/390/1440 无布局抖动；键盘与屏幕阅读器可操作；不改变消息存储结构。

### CHAT-UX-02 用户消息右侧定位 rail

- 优先级：`p0`；工作量：`M`；依赖：CHAT-UX-01 的定位/高亮能力可复用，但可并行开发。
- 交付物：桌面窄 rail、hover/focus 预览、点击定位；移动端悬浮按钮 + 底部 sheet；键盘上下选择。
- 测试：分页追加、当前视口高亮、目标消息展开、长列表性能、无 user 消息时空状态；不抢夺输入框焦点。
- 验收：目标消息完整进入视口；rail 不遮挡正文；触控目标至少 44px；无横向溢出。

### CHAT-UX-03 会话内搜索增强

- 优先级：`p0`；工作量：`M`；依赖：CHAT-UX-02。
- 交付物：保留现有 search API；增加上一处/下一处、命中计数、结果点击展开与高亮；UI 与 rail 共用定位函数。
- 测试：空查询、无结果、超过 limit、特殊字符 `%/_`、中文、大小写现有语义；结果位于分页外时先加载再定位。
- 验收：现有 `GET /api/v1/chat/conversations/:id/messages/search` 响应兼容；搜索不请求外部服务。

### CHAT-UX-04 跨会话搜索

- 优先级：`p1`；工作量：`M`；依赖：CHAT-UX-03。
- 交付物：`GET /api/v1/chat/messages/search`；当前/全部范围、角色与时间过滤；搜索面板与 `Cmd/Ctrl+K`。
- 测试：可读会话白名单、跨组织拒绝、limit 上限、`hasMore`、snippet 不泄露全文、query 不入日志。
- 验收：点击结果先开会话再定位；SQL 先过滤会话再匹配消息；不引入 FTS 或新服务。

### CHAT-UX-05 M0 视觉与真机复验

- 优先级：`p1`；工作量：`S`；依赖：CHAT-UX-01–04。
- 交付物：Playwright 脚本/证据；iPhone 真机复验清单与结果。
- 测试：360/390/1440；长回复、多轮用户消息、搜索结果、代码块、深色模式、键盘、 reduced-motion。
- 验收：无 pageerror、无横向溢出、无小于 44px 的触控目标；真机缺口若无法执行，在 handoff 明确记为待验证，不描述为通过。

## 4. M1：身份与 Human DM

### CHAT-ID-01 principal 与 session 基础

- 优先级：`p0`；工作量：`M`；依赖：无，可与 M0 并行。
- 交付物：`chat_principals`、`chat_sessions`；bootstrap/login/logout/me；密码哈希、HttpOnly cookie、CSRF、session 过期与撤销。
- 测试：bootstrap 仅首次可用；错误密码不限速枚举；session 哈希落库；CSRF 缺失拒绝；注销与过期失效；operator token 不能冒充 principal。
- 验收：无 principal 时可建立本地 owner；已有 principal 时 bootstrap 关闭；真实凭证不进入日志。

### CHAT-ID-02 human employee 绑定

- 优先级：`p0`；工作量：`M`；依赖：CHAT-ID-01。
- 交付物：`chat_principal_employees`；绑定/解绑 API；组织页显示绑定状态；审计事件。
- 测试：重复绑定、跨组织绑定、停用 employee、解绑后历史访问、owner/admin 权限、employee 唯一 active 绑定。
- 验收：未绑定 human 不可聊天；绑定关系可恢复；contact 不被用作身份或凭证。

### CHAT-ID-03 聊天身份与发送者投影

- 优先级：`p0`；工作量：`M`；依赖：CHAT-ID-02。
- 交付物：消息与会话响应增加 principal/employee 投影；旧 `role` 兼容映射；发送者由 session 决定。
- 测试：伪造 `senderPrincipalId/senderKind` 被拒绝或忽略；agent 发送仍由 turn 写入；历史 operator 消息不伪造 human 身份。
- 验收：现有 Agent DM 客户端无需改动即可继续工作；新字段向后兼容。

### CHAT-DM-01 Human DM 会话与消息投递

- 优先级：`p0`；工作量：`L`；依赖：CHAT-ID-03。
- 交付物：`kind=human_dm`；员工列表返回 human 及不可用原因；发送、分页、SSE/轮询、幂等 `clientMessageId`。
- 测试：human 消息路径零 `startTurn`/ACP/runtime 调用；未登录/未绑定/停用/跨组织拒绝；重复发送只落一条；投递与阅读状态分离。
- 验收：两端可完成发送→inbox→已读闭环；runtime mock 在 human 流程中调用计数必须为 0。

### CHAT-DM-02 未读、read cursor 与 inbox

- 优先级：`p1`；工作量：`M`；依赖：CHAT-DM-01。
- 交付物：会话内 `seq`；`chat_message_deliveries`；read API；会话列表未读数、最后发送者与最后消息。
- 测试：多设备乱序 read 不倒退；重复 read 幂等；分页前后未读数一致；退出/解绑后的访问控制。
- 验收：未读数由服务端计算；精确已读时间只向本人/审计暴露。

### CHAT-DM-03 站内通知与 Human DM 视觉

- 优先级：`p1`；工作量：`M`；依赖：CHAT-DM-02。
- 交付物：站内 inbox、toast、human/agent 会话标识；不接邮件或公网推送。
- 测试：离线 inbox 可查询；通知不重复；点击通知打开正确会话；360/390/1440 与深色模式。
- 验收：通知内容不含敏感正文预览时仍能区分会话；触控与键盘可用。

### CHAT-ID-04 M1 迁移与回滚演练

- 优先级：`p0`；工作量：`M`；依赖：CHAT-ID-01–03、CHAT-DM-01–03。
- 交付物：迁移、备份说明、回滚步骤；Memory/SQLite 双实现一致性报告。
- 测试：空库升级、存量聊天升级、迁移中断回滚、旧版本只读兼容；真实库执行前备份。
- 验收：历史 Agent DM 不丢失；回滚应用后旧功能可用；迁移编号从实施时实际最大值递增。

### M1 实施基线（2026-12-29）

- 已落地 0046 身份/Human DM 迁移与 Memory/SQLite 双实现；旧 Agent DM 回填 `agent_dm`，旧 user 消息回填 `operator`，旧 agent 消息回填会话 employee。
- 本地认证路由 4 条、principal 管理 2 条、绑定管理 3 条、Human DM 已读 1 条，共新增 10 条；HTTP 路由普查 244 → 254（11 公开 + 243 bearer/session）。
- Human DM 发送走独立 principal-only 分支，`clientMessageId` 幂等、delivery 与 `lastReadSeq` 未读闭环已实现；human 路径零 `startTurn`/ACP/runtime/TaskWorker。
- 监督台已接入账号登录/bootstrap、owner 创建账号与代绑定、Human/Agent 会话分流、未读与自动已读；手机账号入口位于「全部功能」。
- 自动化与隔离 Playwright 覆盖 bootstrap→创建账号→绑定→发送→重新登录→未读→已读，360/390/1440 通过，0 Agent turn 请求、0 横向溢出、0 小触控目标、0 pageerror。
- PR #306 的 `wall-clock dependency gate (+2y)` 已定位并修复：chat session 校验与 cookie `Max-Age` 统一使用 HTTP 注入时钟，不再隐式依赖真实墙钟；新增 cookie 生命周期回归断言，clock-skew 聚焦 5/5、全量 384 文件 / 4180 项通过。
- 真实产品库备份、0046 执行与旧版回滚读取演练已完成：备份 `zeus-pre-0046-20261229-160031.sqlite/.env`，副本演练幂等，真实库 9 会话/47 消息无损，旧版 `af6a5b35` 读取迁移前副本通过。iPhone Safari 真机与屏幕阅读器仍未验证；M2 Task Group 已获 owner 授权进入实施。

### M2 实施基线（2026-12-29，CHAT-TG-01）

- 已落地 `kind=task_group` 会话与 `chat_conversation_links` 主锚点（Board Card / Org Task，同一锚点仅允许一个 active primary 群）；成员模型支持 human owner/participant 与 agent participant（`manual|mention|reply` 策略）。
- 新增成员管理 3 条路由：`GET`/`POST /api/v1/chat/conversations/:id/members`、`PATCH /api/v1/chat/conversations/:id/members/:employeeId`；对象级授权限制为 active member 可读、owner 可写，并强制保留至少一名 active human 与 active owner。
- human 消息落库且仅向 active human principal 成员写 delivery，`clientMessageId` 幂等保持；agent 成员不触发 turn/runtime。0047 迁移支持 0046 成员表无损升级、Agent 成员 `principal_id` 为空、`policy` 与主锚点部分唯一索引。
- 本轮为代码与隔离测试基线（Memory/SQLite parity），**尚未在真实产品库执行 0047 迁移**；M2 其余任务 CHAT-TG-02–07 待继续。

### CHAT-TG-02 实施基线（2026-12-29）

- 消息新增 `replyToMessageId`：仅在当前会话内解析，目标不存在或跨会话返回 400 `CHAT_REPLY_TARGET_NOT_FOUND`。
- 任务群 human 消息按确定性语法解析 `@员工名` / `@staffId`：`staffId` 优先、重名返回 `CHAT_MENTION_AMBIGUOUS`、未知返回 `CHAT_MENTION_UNKNOWN`、跨组织返回 `CHAT_MENTION_CROSS_ORG`、非 active 群成员返回 `CHAT_MENTION_TARGET_INVALID`；重复提及按首次出现去重，邮箱 local-part 中的 `@` 不解析。
- 新增 `chat_message_mentions` 表与迁移 `0048_chat_reply_mentions`（`messages.reply_to_message_id` 列 + mention 表），Memory/SQLite 读写、分页、搜索、trim 与删除清理对齐；无新增路由。
- 自动化新增 `src/core/org/chat-mentions.test.ts` 与 HTTP Memory/SQLite parity 用例，全量 386 文件 / 4202 项通过；尚未在真实产品库执行 0048 迁移。

### CHAT-TG-03 实施基线（2026-12-29）

- 策略语义落地：active agent 成员 `mention` 在消息提及该 agent 时触发、`reply` 在人类回复链最近 agent 作者匹配该 agent 时触发、`manual` 仅由显式 API 触发；agent 发送的消息永不触发其他 agent，human 消息先落库，runtime/启动失败不影响发送响应。
- 新增 `POST /api/v1/chat/conversations/:id/agent-turns`（principal session + CSRF；任意 active human 成员可手动触发 active agent 成员；`triggerMessageId` 缺省取最新 human 消息，显式传入时必须为同会话 human 消息；支持 `clientRequestId` 幂等）。
- 审计新增 `chat-agent-turn-requested`；迁移 `0049_chat_turn_trigger` 为 `chat_turns` 增加 `trigger_message_id`/`trigger_policy`，ChatTurnService 复用触发消息（不重复落 user row），retry/fallback 也会排除 trigger 消息避免重复。
- 自动化补齐策略正反例、显式触发、策略变更即时生效、Memory/SQLite parity 与迁移 0049 测试；全量 387 文件 / 4208 项通过，路由 258（11 公开 + 247 bearer/session）；尚未在真实产品库执行 0047–0049 迁移。

### CHAT-TG-04 实施基线（2026-12-29）

- 同 conversation+agent 单飞锁：不同 agent 在同一任务群对话可并发；同 agent 后续触发进入有界 FIFO（默认总上限 5，即 1 running + 4 queued；第 6 个触发抛 `AGENT_QUEUE_FULL`，自动触发保留人工消息并在 `triggerErrors` 上报错，手动 `agent-turns` 返回 409）。
- queued turn 持久化支持取消（不等待 runtime）、服务启动 `recoverQueuedTurns()` 继续 FIFO；running turn 仍由 `reconcileInterruptedTurns()` 收口为 interrupted；取消后迟到回答不覆盖新 queued turn 的消息行。
- Memory/SQLite 对齐 `listQueuedTurns`/`listAllQueuedTurns` 与 `createTurn` trigger 字段持久化；自动化覆盖 FIFO 并发、上限、取消、重启恢复、迟到帧与 SQLite 队列持久化；全量 387 文件 / 4215 项通过，路由 258（11 公开 + 247 bearer/session）；尚未在真实产品库执行 0047–0049 迁移。

### CHAT-TG-05 实施基线（2026-12-29）

- 新增纯函数 `src/core/org/chat-context-projection.ts`：任务群 turn 只消费确定性投影（任务锚点摘要、活跃参与者目录、触发消息、回复链、显式提及、上次该 agent 参与后的 human 消息窗口默认 30 条）；跨会话/Human DM、系统事件、其他 agent 未发布推理与其他 agent 无关公开消息按原因排除；窗口溢出生成携带 messageId 范围的确定性摘要；默认预算 12k 字符并记录 `usedChars/chars/tokens/truncated/budgetExceeded`；敏感表面脱敏并计数；每个纳入项回指 messageId 或任务字段。
- 接入 `ChatTurnService`：task_group（含 queued 恢复/重试）在 `runTurn` 前重建投影、清空原始 history，仅将投影块交给 one-shot/ACP prompt，并把 `projectionVersion/projectionJson` 持久化到 `chat_turns`（迁移 `0050_chat_turn_projection`）；ACP 任务群每轮新建 session generation（`projection_boundary` 关闭旧 generation），不复用共享会话。
- `serve.ts` 注入 `resolveProjectionContext`（锚点含 description/acceptance/constraints、成员目录与员工 allowedTools/blockedTools），`buildChatPrompt` 有 projectionText 时不再拼接原始 history；自动化覆盖确定性、跨会话/Human DM/推理排除、回复链/提及/锚点纳入、窗口上限与摘要、预算裁剪、脱敏与 traceability、service 持久化和 ACP fresh generation；全量 388 文件 / 4224 项通过，路由 258（11 公开 + 247 bearer/session）；尚未在真实产品库执行 0047–0050 迁移。

### CHAT-TG-06 实施基线（2026-12-29）

- 监督台任务群 UI：侧栏新增新建任务群入口与弹层（组织 + Board Card/Org Task 主锚点 + 可选 human/agent 参与者与策略）；会话列表显示任务群徽标、锚点/会话标题、运行/排队状态；任务群头部条展示锚点 kind/title/status、参与者摘要与 Agent 运行/排队文本状态（`role="status" aria-live="polite"`），并隐藏与任务群无关的 runtime/工作区/配置入口与会话设置按钮。
- 群信息弹层：只读展示锚点说明/验收/约束、参与者（role/type/staffId，去重 meta）与 Agent 状态（空闲/运行中/排队中）；owner 可切换 Agent 策略（`manual`/`mention`/`reply`）、添加/移除参与者、手动触发 Agent（409 `AGENT_QUEUE_FULL` 文案）；发送区新增 `@ 提及` 选择器（按 `staffId` 插入，重名不歧义）、回复条与消息回复按钮/引用块。
- 任务群发送走 `principalApi`：201 返回后立即合并 `message`，按 `triggeredTurns` 更新每 Agent 运行/排队状态并订阅 running turn，`triggerErrors` 提示队列已满；Agent 运行期间仍可继续发消息且发送按钮不强转 stop；`GET /api/v1/chat/conversations/:id` 对 task_group 返回 `activeTurns`（running/queued），`GET /api/v1/chat/employees` 返回 `staffId/organizationId`；任务群 SSE 使用 principal 会话 cookie（不发 operator bearer）；Agent 流与历史消息按 `senderEmployeeId` 显示正确名称，rail 覆盖群内全部 human 消息。
- 移动端：≤760px 群信息/新建任务群弹层为 bottom sheet，mention 菜单为底部 sheet；长名称 ellipsis / overflow-wrap anywhere，主要操作触控 ≥44px；状态均同时用文本表达（不依赖颜色）；桌面 banner 为两行主体 + 右侧群信息按钮。
- 自动化：新增 `tests/web-supervisor-chat-task-group.test.ts` 13 例；`tests/http-chat-task-group.test.ts` 增补 `staffId/organizationId` 与 `activeTurns` 读写断言（Memory/SQLite 各 +1）；`tests/operator-surface-coverage.test.ts` 将 GET/POST/PATCH 成员与手动触发 4 条路由移出 API-only 表（均已由 web 驱动）。全量 **389 文件 / 4239 项**通过，路由 258 不变，无新增迁移/新 env。
- 隔离 Playwright（临时 SQLite + 临时 serve 8799，不动真实产品库）：360×780 / 390×844 / 1440×900 验证任务群列表→头部/banner→mention（含重名 staffId）→发送并即时显示→回复条→群信息策略切换/添加/移除参与者→移动端新建任务群（Board/Org Task 锚点选择）→rail 与搜索定位，0 横向溢出、0 小触控目标、0 pageerror；真实产品库 0047–0050 仍待 M2 门禁后执行。

### CHAT-TG-07 实施基线（2026-12-29）

- 观测面：新增 `GET /api/v1/chat/metrics`（`zeus:chat:read`，汇总持久化 chat store/identity delivery 与有界搜索延迟窗口；不新增事件日志，不返回消息正文）。指标含 `humanMessages`（total/delivered/deliveryLatency p50/p95/max）、`inbox`（unreadTotal/principalsWithUnread）、`queue`（running/queued/depth）、`triggers`（manual/mention/reply/total）、`turns`（completed/failed/cancelled/interrupted/failureRate）、`search`（最近 200 次搜索 p50/p95/max）与 `upgrades`（M3 未实现，固定 `{enabled:false,successRate:null}`，不伪造 0）。监督台监控视图新增「协作聊天指标」面板并接入该端点；zh/en 文案对齐，路由 258 → 259（11 公开 + 248 bearer/session）。
- 对象级授权：`workspace`、`permissions/:permissionId/answer`、`turns/:turnId/cancel`、`turns/:turnId/retry` 与 `turns/:turnId/events` 统一校验 turn 所属会话访问权；未知 turn 返回 404 `CHAT_TURN_NOT_FOUND`，非参与者或 operator bearer 访问 task_group turn 返回 404 `CONVERSATION_NOT_FOUND`，owner/participant 可通过。`turns/:turnId/events` 支持 chat principal cookie 且仍保留 operator/hub 路径；task_group retry 按 turn.employeeId 解析 agent（不再误用 task_group 为空的 conversation.employeeId）。
- 可靠性：human 投递 fan-out 抽出幂等 helper；消息已落库但投递失败时，客户端以同一 `clientMessageId` 重试会补投且不重复消息/不重复 delivery；触发链路非队列异常不再丢弃已落库 human 消息，改为 201 + `triggerErrors: [{employeeId, code:'AGENT_TRIGGER_FAILED'}]`，队列满仍为 `AGENT_QUEUE_FULL`。监督台 turn 控制改走 `chatConversationApi`（task_group/human_dm 用 principal cookie+CSRF，agent_dm 用 operator bearer）；新增 triggerFailed zh/en 文案。
- 测试：新增 `tests/chat-metrics.test.ts`（纯函数 + 空快照 + 持久数据投影 + 搜索窗口上限）；`tests/http-chat-task-group.test.ts` 新增 Memory/SQLite parity 的安全矩阵、turn 控制/SSE 对象级授权、发送者字段伪造、投递故障注入重试、`AGENT_TRIGGER_FAILED`、审计不含正文/凭证、metrics HTTP 快照 7 类用例；`tests/web-supervisor-chat-task-group.test.ts` 补监控面板静态断言。全量 **390 文件 / 4257 项**通过，typecheck/lint/build 与 doc gates 通过。
- 已知限制：升级指标待 M3 实现后接线（已于 CHAT-OBS-01 接线，见下节）；M2 真实库迁移与重启演练已于 2026-12-29 完成（见下节）。

### M2 真实库迁移与重启演练（2026-12-29）

- 真实库在执行前先以 `sqlite3 .backup` 备份到 `~/000mycodes-backups/zeus/zeus-pre-0047-0050-20261229-193112.sqlite` 与 `zeus-pre-0047-0050-20261229-193112.env`（0600），确认 `integrity_check=ok`、`schema_migrations` 共 46 项且末项为 `0046_chat_identity_human_dm`。
- 副本演练：在备份副本上执行 0047–0050，`applied=true`、迁移后 50 项、`integrity_check=ok`、`foreign_key_check` 为空、第二次执行幂等（`applied=false`）；逐表行数除新增 `chat_conversation_links`/`chat_message_mentions` 和 `schema_migrations` 46→50 外全部一致，9 会话 / 47 消息 / 18 turns 无损。
- 停服最终备份：停常驻 launchd `com.bayjf.zeus.tier0.serve` 后再次 `sqlite3 .backup` 到 `~/000mycodes-backups/zeus/zeus-pre-0047-0050-final-20261229-193445.sqlite` 与同名 `.env`（0600），对真实 `data/zeus.sqlite` 执行迁移；结果 `schema_migrations=50`、末项 `0050_chat_turn_projection`、`integrity_check=ok`、`foreign_key_check` 为空，9 会话 / 47 消息 / 18 turns 及全部既有业务表行数无损（仅新增两张表与 4 条迁移记录）。
- 回滚读取：以旧版 `af6a5b35` 在迁移前备份副本上隔离启动（临时端口 8798、临时 SQLite 与工作区），HTTP 读取到 9 个旧会话（`kind` 为空按 legacy）与 47 条消息，证明迁移前数据与旧版读取兼容。
- 重启演练：用 Node v22.23.4 重新构建 `dist`，`launchctl bootstrap` 启动后 PID 69157 监听 `127.0.0.1:8787`；`/healthz` `/` `/supervisor` `/board` `/scheduled` 均 200，监督台下发的 HTML 含 `chatMetricsBody` 面板；匿名读 `/api/v1/chat/conversations` 为 401，operator bearer 读到 9 个 `agent_dm` 会话，`GET /api/v1/chat/metrics` 返回完整快照（`upgrades={enabled:false,successRate:null}`）。真实库演练未写入任何测试会话/账号/任务群，保持 0 principals / 0 links / 0 mentions。

### M2 安全与可靠性审计清单（CHAT-TG-07，2026-12-29）

#### 越权矩阵

| 操作面 | active human owner | active human participant | 非成员 human principal | 组织 owner/admin 但非成员 | operator/automation token | agent 员工 |
| --- | --- | --- | --- | --- | --- | --- |
| 读取 task_group 会话/消息/成员、发送 human 消息、标记已读 | 允许 | 允许（仅参与会话） | 404 `CONVERSATION_NOT_FOUND` | 不自动视为参与者，404 | task_group 404（agent_dm 仍按原鉴权） | 无本地 principal，不能登录/发送 |
| 管理成员/切换策略/手动触发 agent turn | 允许（owner only） | 403/仅只读 | 404 | 不自动授权 | task_group 404 | 不可调用 |
| turn 控制（cancel/retry/permission answer/workspace）与 SSE | 允许（对象级校验） | 允许（对象级校验） | 404 `CONVERSATION_NOT_FOUND` | 404 | task_group 404，需显式 scope 且非 task_group 主体 | 不可调用 |
| `GET /api/v1/chat/metrics` | 不适用（仅 operator/hub/service `zeus:chat:read`） | 不适用 | 401 | 需 operator/hub 身份 | 允许（只读快照，不含正文） | 不可调用 |
| turn/agent 输入投影 | 不适用 | 不适用 | 不适用 | 不适用 | 不适用 | 仅作为投影输入，不接收跨会话/Human DM/其他 agent 未发布推理 |

- 发送者身份由服务端 session 推导，body 伪造 `senderKind/senderEmployeeId/senderPrincipalId` 被忽略；人工消息与 Agent 触发解耦，人工消息先落库，runtime 失败不回滚消息。

#### 审计事件清单（封闭枚举，detail 仅 JSON ids，无正文/密码/token/cookie）

- 身份：`chat-principal-bootstrapped`、`chat-principal-created`、`chat-session-created`、`chat-employee-bound`、`chat-employee-unbound`。
- 会话与消息：`chat-human-message-sent`、`chat-human-message-read`、`chat-task-group-created`、`chat-task-group-member-added`、`chat-task-group-member-updated`、`chat-task-group-policy-updated`。
- 触发：`chat-agent-turn-requested`。自动化测试断言所有 chat 审计 `detail` 可 JSON.parse、包含 `conversationId`/`messageId` 等 id，且不含消息正文、密码、CSRF cookie 或 `sk-` 密钥。

#### 指标定义

- `humanMessages.total`：`senderKind='human'` 消息数；`delivered`：identity delivery 行数；`deliveryLatency`：delivery.deliveredAt - message.createdAt 的 count/avg/p50/p95/max（无样本返回 null）。
- `inbox.unreadTotal`：未读 delivery 行数；`principalsWithUnread`：存在未读 delivery 的 principal 数。
- `queue`：turn status `running`/`queued` 计数，`depth=queued`；`triggers`：turn.triggerPolicy `manual`/`mention`/`reply` 计数，`total` 为三者之和。
- `turns`：按状态计数；`failureRate=(failed+interrupted)/(completed+failed+interrupted)`，无 terminal 时为 null（cancelled 不计入分母）；`search`：进程内有界窗口最近 200 次搜索延迟；`upgrades`（CHAT-OBS-01 起）：`enabled=true`，`total/completed/failed/cancelled/requested` 为持久化升级台账计数，`successRate=completed/(completed+failed)`，pending/cancelled 不进分母，无终态时为 null。

#### 故障注入与恢复场景

- 通知投递故障：已落库 human 消息投递首个 recipient 时抛错 → 请求 500，消息与 `clientMessageId` 保留、delivery 为 0；同一 `clientMessageId` 重试返回 duplicate 且补投成功；再次重试不新增消息或 delivery（`tests/http-chat-task-group.test.ts`）。
- 触发失败：`startTurn` 抛非队列异常 → human 消息仍 201 且持久化，响应 `triggerErrors` 为 `AGENT_TRIGGER_FAILED`；`ChatQueueFullError` 保持 `AGENT_QUEUE_FULL`（`tests/http-chat-task-group.test.ts`）。
- turn 崩溃/重启恢复：running 启动 reconcile 为 interrupted、queued 保留并按 FIFO 恢复、取消后迟到回答不覆盖新 turn、restart 后 retry 经 session/load 续跑（`src/core/org/chat-turn-service.test.ts`、`src/core/org/chat-turn-service-session.test.ts`）。
- 投影敏感面：跨会话/Human DM/系统事件/其他 agent 未发布推理排除，敏感 key 脱敏计数，12k 预算与 30 条窗口裁剪，manifest 溯源（`src/core/org/chat-context-projection.test.ts`）。
- 迟发/重复 SSE：terminal 状态由事件流收口，取消后迟到回答不写新 turn 行（上述 core 测试）。
- M2 门禁后的真实库迁移、回滚读取与重启演练已于 2026-12-29 完成，证据见下节；M3 结构化升级待进入。

## 5. M2：任务型群聊

### CHAT-TG-01 会话种类、成员与任务锚点

- 优先级：`p0`；工作量：`L`；依赖：CHAT-ID-03、CHAT-DM-01。
- 交付物：`kind=task_group`；`chat_conversation_members`、`chat_conversation_links`；创建/列表/成员管理。
- 测试：无 Board/OrgTask 锚点拒绝；一锚点一 active 主群；跨组织拒绝；至少一 human；停用成员；owner 权限。
- 验收：群聊从任务对象创建，不提供无锚点空群入口。

### CHAT-TG-02 消息序号、回复与提及解析

- 优先级：`p0`；工作量：`M`；依赖：CHAT-TG-01、CHAT-DM-02。
- 交付物：会话内单调 `seq`、replyTo、mention 表；`@name/@staffId` 确定性解析。
- 测试：同名歧义、未知员工、跨组织提及、重复提及、回复不存在消息、特殊字符。
- 验收：提及对象唯一且有权；消息定位、read cursor、搜索统一使用 `seq/messageId`。

### CHAT-TG-03 Agent 参与策略与独立 turn 触发

- 优先级：`p0`；工作量：`L`；依赖：CHAT-TG-02。
- 交付物：`manual/mention/reply`；独立 agent-turn API；策略审计；human 发送与执行解耦。
- 测试：三种策略正反例；agent 消息不触发 agent；人类 reply 才触发 reply 策略；伪造 agent 发送拒绝。
- 验收：human 消息落库不依赖 runtime 可用；策略变更立即生效且可追溯。

### CHAT-TG-04 单飞、有界队列、取消与恢复

- 优先级：`p0`；工作量：`L`；依赖：CHAT-TG-03。
- 交付物：conversation+agent 单飞锁；FIFO 上限；取消；重启恢复；迟到帧隔离。
- 测试：并发触发只运行一个；第 6 个触发返回 `AGENT_QUEUE_FULL`；取消后旧帧不覆盖新 turn；重启 queued/running 状态正确。
- 验收：人工消息始终保留；队列深度与失败可观测；无重复 turn。

### CHAT-TG-05 确定性上下文投影

- 优先级：`p0`；工作量：`L`；依赖：CHAT-TG-03。
- 交付物：投影纯函数、预算/watermark、来源消息范围、排除原因审计。
- 测试：Human DM 与其他会话不进入投影；其他 agent 推理不进入；任务锚点/回复链/提及正确纳入；超预算按规则裁剪。
- 验收：相同输入得到相同投影；每个纳入项可回指 messageId 或任务字段；模型不能自决可见范围。

### CHAT-TG-06 任务群 UI 与移动端

- 优先级：`p1`；工作量：`L`；依赖：CHAT-TG-01–05、CHAT-UX-02。
- 交付物：任务群头部、参与者、任务锚点、策略设置、提及选择、未读、Agent 状态与队列提示。
- 测试：长名称、重名 staffId、多参与者、移动端 sheet、键盘、深色模式、rail 与搜索联动。
- 验收：360/390/1440 无溢出；主要操作触控至少 44px；状态不只靠颜色表达。

### CHAT-TG-07 M2 安全与可靠性验收

- 优先级：`p0`；工作量：`M`；依赖：CHAT-TG-01–06。
- 交付物：越权矩阵测试、故障注入、 observability 面板/指标、审计清单。
- 测试：对象级授权全覆盖；通知重试不重复；turn 崩溃恢复；投影敏感面；日志不含正文。
- 验收：M2 门禁全绿后才进入结构化升级开发。

## 6. M3：结构化升级

### CHAT-UP-01 来源范围与升级幂等

- 优先级：`p0`；工作量：`M`；依赖：CHAT-TG-05。
- 交付物：升级请求模型：`kind/messageIds/rationale`；来源快照；幂等键；升级审计。
- 测试：空来源、跨会话来源、已删除/不可读消息、重复请求、部分失败。
- 验收：升级产物可回指完整来源范围；重复请求返回同一对象。

### CHAT-UP-02 升级为 Meeting

- 优先级：`p1`；工作量：`M`；依赖：CHAT-UP-01。
- 交付物：调用现有 Meeting 能力；保存 conversation link；把选定消息映射为 proposals/context，不直接改写 claim graph。
- 测试：Meeting 创建失败不污染聊天；来源范围保留；现有 Meeting 协议回归；Agent 不能自行发起。
- 验收：群聊→Meeting→来源消息可双向定位；Meeting 仍保持有界轮次与人类唯一决策权。

### CHAT-UP-03 Decision 写回

- 优先级：`p1`；工作量：`M`；依赖：CHAT-UP-01。
- 交付物：有权 human 创建 Decision；chosen/rejected、rationale、actor、来源消息；按现有 decision/memory 路径写回。
- 测试：agent 创建拒绝、无 rationale 拒绝、越权拒绝、重复写回幂等、写回失败可见。
- 验收：Decision 不是聊天文本的自动摘要；失败不改变源消息或会话状态。

### CHAT-UP-04 升级为 Execution / Org Task

- 优先级：`p1`；工作量：`L`；依赖：CHAT-UP-01、现有 OrgService。
- 交付物：确认表单（目标、约束、验收、负责人）；创建 Org Task；关联来源；默认确认后派发。
- 测试：取消不创建；重复提交一个任务；agent 不能自行确认；任务创建失败可重试；现有任务状态机回归。
- 验收：聊天不直接修改任务状态；执行入口复用现有授权、审计与 worker。

### CHAT-UP-05 M3 闭环验收

- 优先级：`p0`；工作量：`M`；依赖：CHAT-UP-01–04。
- 交付物：端到端场景：任务群讨论→Meeting→Decision→Execution→结果回链。
- 测试：每一步权限、幂等、失败恢复、来源追溯；浏览器与 API 正反例。
- 验收：形成可审计闭环，且任何一步失败都不伪造后续成功状态。

### CHAT-UP-01 实施基线（2026-12-29）

- 新增 `POST /api/v1/chat/conversations/:id/upgrades`：仅 task_group 的 active human owner 可发起（operator bearer 401，非 owner 403，非成员/非 task_group 404 沿用对象级会话校验）；接受 `kind=meeting|decision|execution`、必填来源 `messageIds`、`rationale` 与 `idempotencyKey`（也接受 `Idempotency-Key` header，两者不一致 400）。
- 来源校验拒绝空集合、超过 100 条、非字符串、跨会话/不存在消息（400 `CHAT_UPGRADE_SOURCE_INVALID`）；验证通过后生成确定性来源快照（按 seq 正序、含 sender/reply/mention 元数据、完整正文、capturedAt 与任务锚点）并落 `chat_upgrade_requests`（迁移 `0051_chat_upgrade_requests`，`UNIQUE(conversation_id, idempotency_key)`）。
- 幂等：同 conversation 同 key 且 kind/rationale/消息集合一致返回 200 `duplicate:true` 同对象；同 key 不同请求 409 `CHAT_UPGRADE_IDEMPOTENCY_CONFLICT`；存储瞬间失败 500 `CHAT_UPGRADE_FAILED` 且不产生半成品记录，重试可成功。
- 审计 `chat-upgrade-created` 仅记录 actor/conversation/upgrade id、kind 与来源 messageIds；不记录 rationale、正文或凭证。初始 status=`requested`，后续 CHAT-UP-02/03/04 负责创建目标对象并回填 `targetObjectId`/状态。
- 自动化：新增 `src/core/org/chat-upgrades.test.ts`（解析、来源快照、幂等比较与 Memory/SQLite 台账 parity），`tests/http-chat-task-group.test.ts` Memory/SQLite 各新增 3 例（幂等/来源越权/故障恢复），persistence 覆盖 0051 迁移；全量 **391 文件 / 4270 项**、typecheck/lint/build 过；路由 259 → 260（11 公开 + 249 bearer/session），无新 env。
- **真实库落库（2026-12-29 19:50）**：备份 `~/000mycodes-backups/zeus/zeus-pre-0051-20261229-195017.sqlite/.env`（integrity ok）后重启 launchd，服务自动应用 `0051_chat_upgrade_requests`，新 PID 91842、`/healthz` 与 `/` `/supervisor` `/board` `/scheduled` 均 200，匿名 POST upgrades 返回 401 `CHAT_AUTH_REQUIRED`，真实库 9 会话 / 47 消息无损、upgrade_requests=0。

### CHAT-UP-02 实施基线（2026-12-29）

- `POST /api/v1/chat/conversations/:id/upgrades` 的 `kind=meeting` 在创建升级记录后调用现有 Meeting 能力：`createMeeting` + `convene` 将冻结的来源消息映射为第 1 轮 proposal claims（每条来源消息一条 utterance/claim，`speakerId` 取 sender employee/principal，`kind` 保留 human/agent，evidence `kind=reference, ref=chat:<conversationId>:message:<messageId>, note=seq <n>`），不直接改写 claim graph 或 decision。
- Meeting id 由 upgrade id 确定性派生（`mtg-<upgrade-id>`，协议安全字符），重试复用同一 id；Meeting 写入与 `/api/v1/meetings` 共享的 `ZEUS_MEETING_DIR` store；升级成功写入 `chat_conversation_links(kind=meeting, role=context)` 并回填 upgrade `status=completed` / `targetObjectId`；会话详情响应增加 `conversation.links` 与 `upgrades`，使群聊→Meeting（targetObjectId）→来源消息（evidence ref）可双向定位。
- 失败恢复：Meeting 写入或链接失败将 upgrade 标记 `failed` / `CHAT_UPGRADE_MEETING_FAILED`，不新增 Meeting 文件或会话链接、不改聊天消息/会话状态；同 idempotencyKey 重试重新物化并成功返回同一 upgrade/meeting；Meeting 存储未装配时返回 503 `CHAT_UPGRADE_MEETING_UNAVAILABLE`。Meeting 升级仍仅允许 active task-group human owner（operator/automation token 401、participant 403）；Meeting 保持 maxRounds/轮次推进与只有人类可 decision 的既有协议（round 1 提前 decision 仍 409 `invalid-state`）。
- 自动化：`src/core/org/chat-upgrades.test.ts` 补 Meeting id 派生与 proposal/evidence 映射单测，Memory/SQLite 台账补 update；`tests/http-chat-task-group.test.ts` Memory/SQLite 各新增 2 例（来源消息→Meeting 双向定位+既有 Meeting 协议推进、Meeting 创建失败不污染聊天并可幂等重试）；全量 **391 文件 / 4276 项**、typecheck/lint（0 error / 1424 warning 基线）/build 过；无新路由/迁移/env。
- **真实 8787 重启（2026-12-29 20:10）**：备份 `~/000mycodes-backups/zeus/zeus-pre-up02-20261229-201053.sqlite/.env` 与 meetings 快照后重启 launchd，加载 CHAT-UP-02 构建（新 PID 4731）；`/healthz` 与 `/` `/supervisor` `/board` `/scheduled` 均 200，`GET /api/v1/meetings`（operator bearer）200 `{"meetings":[]}`，匿名 POST upgrades 401，真实库 9 会话/47 消息、51 迁移、meeting link 0 不变。

### CHAT-UP-03 实施基线（2026-12-29）

- `POST /api/v1/chat/conversations/:id/upgrades` 的 `kind=decision` 现在要求显式 `chosen` / `rejected` 字符串数组（至少一项、各最多 20 项、单项 1–500 字符、trim 去重、chosen 与 rejected 不重叠）与必填 `rationale`；缺失或非法返回 400 `CHAT_UPGRADE_DECISION_INVALID` / `CHAT_UPGRADE_RATIONALE_INVALID`，不会落升级记录。升级仍仅允许 task_group 的 active human owner（operator/agent token 401 `CHAT_AUTH_REQUIRED`，participant 403 `CHAT_TASK_GROUP_OWNER_ONLY`）；Decision 不是聊天文本的自动摘要。
- 物化写回：使用现有 `DecisionService.createDecision` 创建结构化 Decision（`intent=chat-decision`、`domain=chat`、`impact=team`、`reversibility=reversible`、`idempotencyKey=chat-upgrade:<upgradeId>`，proposal 含 chosen/rejected/rationale/actor/sourceMessageIds/sourceSnapshot/decidedAt），默认策略产生的 `awaiting_approval` 由 owner actor 显式 `approve` 置为 `decided`；随后写入现有 `MemoryStore` 的确定性 `claim` 事件（eventId `chat-decision:<conversationId>:<upgradeId>:<decisionId>`、predicate `chat-decision`、category `decision`、confidence 1、refs 含 chat/chat-upgrade/decision/chat-message）并 `consolidateDataDomain('personal')` 为可召回事实；成功后写 `chat_conversation_links(kind=decision, role=context)` 并把 upgrade 置 `completed`、回填 `targetObjectId=decisionId`。
- 幂等与失败恢复：同 conversation/idempotencyKey 且 kind/rationale/消息集合/decision payload 完全一致时返回 200 `duplicate:true` 同一 upgrade/decision，不重复创建 Decision、Memory event/fact 或链接；payload 变更 409 `CHAT_UPGRADE_IDEMPOTENCY_CONFLICT`。Decision 创建失败置 upgrade `failed` / `CHAT_UPGRADE_DECISION_FAILED`；Memory 写回失败置 `failed` / `CHAT_UPGRADE_DECISION_WRITEBACK_FAILED`，均不修改源消息或会话状态，且不留下 decision link；同 key 重试可恢复并复用既有 Decision 记录。DecisionService/MemoryStore 未装配时返回 503 `CHAT_UPGRADE_DECISION_UNAVAILABLE`。
- 持久化：新增迁移 `0052_chat_upgrade_decision` 为 `chat_upgrade_requests` 增加 `decision_json`，Memory/SQLite 两个 store 往返并参与幂等比较；迁移在 0051 后执行。
- 自动化：`src/core/org/chat-upgrades.test.ts` 新增 decision 解析/重叠与边界拒绝、幂等比较、proposal/memory event helper 单测 +3；`tests/http-chat-task-group.test.ts` Memory/SQLite 各新增 4 例（Decision→DecisionService+Memory 写回与幂等重放、agent/越权/缺 rationale/非法 payload 拒绝、Memory 写回失败可见与恢复、Decision 创建失败可见与恢复）；persistence 更新 0052 迁移断言；全量 **391 文件 / 4287 项**、typecheck/lint/build 过；无新路由/无新 env。
- **真实 8787 重启（2026-12-29 20:40）**：备份 `~/000mycodes-backups/zeus/zeus-pre-up03-20261229-204025.sqlite/.env`（integrity ok，51 迁移/9 会话/47 消息）后重启 launchd，服务自动应用 `0052_chat_upgrade_decision`（52 迁移，`chat_upgrade_requests.decision_json` 列在位），加载 CHAT-UP-03 构建（新 PID 10618）；真实库 9 会话/47 消息/upgrade_requests=0/links=0 无损，`/healthz` `/` `/supervisor` `/board` `/scheduled` 均 200，`GET /api/v1/meetings`（配置 operator bearer）200 `{"meetings":[]}`，匿名 POST `/api/v1/chat/conversations/:id/upgrades` 401 `CHAT_AUTH_REQUIRED`。

### CHAT-UP-04 实施基线（2026-12-29）

- `POST /api/v1/chat/conversations/:id/upgrades` 的 `kind=execution` 仍只落 `status=requested` 升级请求；新增 `POST /api/v1/chat/conversations/:id/upgrades/:upgradeId/confirm`（仅 task_group 的 active human owner + principal/CSRF；operator/agent token 401 `CHAT_AUTH_REQUIRED`，participant 403 `CHAT_TASK_GROUP_OWNER_ONLY`）提交显式确认表单：`goal`、`constraints`、`acceptance`（兼容别名字段 `acceptanceCriteria`）与 `assigneeEmployeeId`（兼容 `employeeId`）必填，`title` 可选；trim 后非空、文本各 ≤2000 字符、title ≤200 字符，冲突/缺失/非法返回 400 `CHAT_UPGRADE_EXECUTION_INVALID`，不修改升级记录；负责人必须属于同组织且 active，否则 400 `CHAT_UPGRADE_EXECUTION_ASSIGNEE_INVALID` / 409 `CHAT_UPGRADE_EXECUTION_ASSIGNEE_INACTIVE`。
- 确认后调用现有 `OrgService.createTask` 创建 Org Task：`organizationId=conversation.organizationId`、`employeeId=assigneeEmployeeId`、`idempotencyKey=chat-upgrade:<upgradeId>`、初始 `status=pending`，payload 固定包含 `source=chat_task_group`、`conversationId`、`upgradeId`、`goal`、`constraints`、`acceptance`、`assigneeEmployeeId`、`rationale`、`actor` 与 `sourceMessageIds`；不调用 dispatch/worker、不直接修改任务状态机（与设计 §12「默认不自动派发」一致；后续派发复用现有 `POST /api/v1/org/tasks/:id/dispatch` 的授权、审计与 worker）。成功后写 `chat_conversation_links(kind=org_task, role=context)`，upgrade 置 `completed` 并回填 `targetObjectId=taskId`；源消息、会话状态与既有 `org_task` 主锚点不变。
- 幂等与取消：同 upgrade 同确认表单重复提交返回 200 `duplicate:true` 同一 upgrade 与同一 task，不重复创建 Org Task 或 context link；表单变更 409 `CHAT_UPGRADE_EXECUTION_CONFLICT`。新增 `POST /api/v1/chat/conversations/:id/upgrades/:upgradeId/cancel`（同样仅 owner）将 `requested` 置 `cancelled`（重复取消 200 `duplicate:true`），不创建任何任务或链接；已取消确认 409 `CHAT_UPGRADE_NOT_CONFIRMABLE`，已完成取消 409 `CHAT_UPGRADE_ALREADY_COMPLETED`。
- 失败恢复与持久化：任务创建失败或来源链接写入失败将 upgrade 置 `failed` / `CHAT_UPGRADE_EXECUTION_FAILED`，不改源消息或会话状态，失败前不留下半成品 context link；同表单重试可恢复，且 `OrgService.createTask` 按同一 `idempotencyKey` 复用既有任务，不产生重复任务。新增迁移 `0053_chat_upgrade_execution` 为 `chat_upgrade_requests` 增加 `execution_json`，Memory/SQLite 均持久化 `execution` 表单与 `cancelled` 状态并支持清除失败错误码；`OrgService` 未装配时返回 503 `CHAT_UPGRADE_EXECUTION_UNAVAILABLE`。审计新增 `chat-upgrade-execution-confirmed` 与 `chat-upgrade-cancelled`（仅 JSON ids，不含正文/凭证）。
- 自动化：`src/core/org/chat-upgrades.test.ts` 新增 4 例（确认表单解析与别名/边界拒绝、表单比较与 payload 构造、Memory/SQLite execution/cancelled/errorCode 往返）；`tests/http-chat-task-group.test.ts` Memory/SQLite 各新增 5 例（确认→单个 pending Org Task+来源链接+既有 Org API/状态机回归、取消不创建、重复提交幂等与表单冲突、agent/非 owner/非法表单/非 execution 拒绝、任务创建失败与链接失败恢复复用）；persistence 更新 0053 迁移断言；全量 **391 文件 / 4301 项**、typecheck/lint（0 error / 1424 warning 基线）/build 过；路由 260 → 262（11 公开 + 251 bearer/session）、无新 env。

### CHAT-UP-05 实施基线（2026-12-29）

- 监督台闭环 UI：任务群头部新增「升级」入口（`#chatGroupUpgradeToggle`，与「群信息」并排、移动端换行且保持 44px 触控），群信息弹层新增「结构化升级与结果」区段：owner 可通过来源消息勾选（过滤 system 消息）+ 类型切换（meeting/decision/execution）+ rationale 创建升级；decision 显示 chosen/rejected（每行一项），execution 显示目标/约束/验收/负责人/可选标题表单；升级记录展示状态、错误码、目标对象、来源消息数及 `#seq` 来源跳转按钮；requested/failed execution 显示确认或重试确认表单，requested 另提供取消按钮；已完成升级回链显示 conversation links（含 primary 锚点与 context 目标）。非 owner 只读（不渲染创建/确认/取消控件），`loadChatThread` 将会话详情顶层 `upgrades` 合并进 `state.chatConversation`。
- 浏览器/前端正反例：沿用现有监督台 HTML/CSS 静态合约 + `node:vm` 提取函数测试口径（新增 `tests/web-supervisor-chat-upgrades.test.ts` 5 例），覆盖 owner 创建/确认/取消/失败重试与回链展示、非 owner 只读、空态、来源消息与错误/目标对象 HTML 转义（XSS 负例）、i18n zh/en 对称（脚本无硬编码中文）与移动端样式守卫；未引入 Playwright 依赖。
- API 端到端：`tests/http-chat-task-group.test.ts` 在 Memory/SQLite 两种 store 各新增 2 例：① 讨论（owner/participant/agent 消息）→ Meeting 升级（来源 claims/evidence、幂等重放、Meeting 轮次推进并 decision）→ Decision 升级（DecisionService + Memory claim/fact、幂等）→ Execution（requested→非 owner/匿名确认拒绝→owner 确认生成单个 pending Org Task→确认与升级幂等重放）→ GET 会话详情 links/upgrades 与 GET Org Task 回链，源消息/会话状态不变；② Meeting/Decision/Execution 每步注入失败均返回对应错误码、不产生下游对象/链接/任务、不伪造后续成功状态，并可用同 idempotencyKey 重试恢复。
- 自动化与门禁：全量 **392 文件 / 4310 项**、`npm run build` / `npm run typecheck` 过、lint **0 error / 1424 warning 基线**、operator-surface-coverage 11/11（升级三条写路由从 HTTP_ONLY 移出，已有 Web 操作面）；无新路由（路由 262 = 11 公开 + 251 bearer/session）、无新迁移（最大 0053）、无新 env。
- **真实 8787 重启（2026-12-29 22:39）**：备份 `~/000mycodes-backups/zeus/zeus-pre-up05-20261229-223848.sqlite/.env`（integrity ok，53 迁移/9 会话/47 消息/0 links/0 upgrade_requests）后 `launchctl kickstart -k` 重启（旧 PID 76794 → 新 PID 11131）；`/healthz`（首次 000，随后 200）与 `/` `/supervisor` `/board` `/scheduled` 均 200，`/supervisor` 响应含 `id="chatGroupUpgradeToggle"`，匿名 POST `/api/v1/chat/conversations/x/upgrades` 401 `CHAT_AUTH_REQUIRED`；真实库数据无损。


### CHAT-OBS-01 实施基线（2026-12-29）

- 背景：CHAT-TG-07 的聊天指标在 M3 实现前将 `upgrades` 固定为 `{enabled:false, successRate:null}`；M3 已落库 `chat_upgrade_requests`（0051–0053），本次补齐指标投影，避免监控把已实现能力继续显示成「未启用」。
- 接口：`GET /api/v1/chat/metrics` 的 `upgrades` 现在返回 `{enabled:true, total, completed, failed, cancelled, requested, successRate}`；`total/completed/failed/cancelled/requested` 为当前持久化升级请求的状态计数，`successRate=completed/(completed+failed)`，pending/cancelled 不进分母，无终态时为 `null`（不伪造 0）；仍由 `zeus:chat:read` 保护，不新增路由、迁移或 env。
- 监督台：监控「协作聊天指标」升级卡显示成功率数值（无终态显示 `—`）及「完成 / 失败 / 待确认 / 取消」明细；移除过时的「M3 未启用 / not enabled until M3」文案与 `upgradesOff` i18n 键。
- 测试与门禁：`tests/chat-metrics.test.ts` 新增 1 例（completed/failed/cancelled/requested 混合统计及终态成功率）；`tests/chat-metrics.test.ts` 与 `tests/http-chat-task-group.test.ts` 的空快照断言更新为新形状；`tests/web-supervisor-chat-task-group.test.ts` 增加 `node:vm` 渲染正反例（无终态 `—`、有失败时 50% 且带明细）；全量 **392 文件 / 4311 项**、typecheck/lint（0 error / 1424 warning 基线）/build 过。
- **真实 8787 重启（2026-12-29 23:08）**：备份 `~/000mycodes-backups/zeus/zeus-pre-obs01-20261229-230832.sqlite/.env`（integrity ok，53 迁移/9 会话/47 消息）后 `launchctl kickstart -k` 重启（PID 11131 → 44436）；`/healthz` `/` `/supervisor` `/board` `/scheduled` 均 200，`/supervisor` 含 `chatMetrics.upgradeBreakdown`，带令牌 `GET /api/v1/chat/metrics` 返回 `upgrades={enabled:true,total:0,completed:0,failed:0,cancelled:0,requested:0,successRate:null}`；真实库保持 53 迁移/9 会话/47 消息/0 principals/0 links/0 upgrades。


### CHAT-UP-05 真实 8787 使用验收（2026-12-30）

- 任务群：`cv_545774be-cd59-4964-8a8d-f5f10ffa925a`「M3 任务群真实使用验收」，锚点 `board_card:b-051`「办公室对话验收卡」；Michael（owner，human）与 doubao（agent，manual）。
- 真实链路：4 条讨论消息（seq 1–4）→ Meeting 升级 `upg_4dbf1df6-324f-49cb-938a-f7e0c33f06d5` → `mtg-upg-4dbf1df6-324f-49cb-938a-f7e0c33f06d5`（proposing → challenging → converging → decided）→ Decision 升级 `upg_11843da2-a2a6-482d-9aef-aae41d413fbb` → `dec_my8ztv09_1` → Execution 升级 `upg_24e416d9-910e-4f2d-9270-e33047d5754f` → pending 组织任务 `task-my8zv9r4-0wt2p`（assignee doubao，未自动派发）。群信息「结果回链」显示 board_card/meeting/decision/org_task。
- 体验走查：桌面 1280×960 与手机 390×844 的会话列表、任务群头部、消息流、底部导航与输入区正常；发现并修复升级面板空态竞态（`loadChat()` 列表 summary 不含 `upgrades`，弹层打开依赖已加载状态）。修复后新增 3 例回归测试，真实浏览器手机视口 reload 后立即打开升级面板可直接看到 3 条升级记录。
- 已知限制（2026-12-30 已补齐 UI 写面与显式派发，见下节）：监督台 Meeting 曾为只读视图；Execution 组织任务创建后为 `pending`，需操作者显式派发。

### M3 体验闭环补齐：Meeting 全流程写面 + 组织任务派发回链（2026-12-30）

- 监督台 Meeting（`#view-meetings`）从只读升级为写面：新增新建会议表单（topic + maxRounds 1–5），open/proposing/challenging 阶段可提交发言（speakerId、kind、stance、claim、evidenceKind/ref/note；第 2 轮起含 challenge 与 rebuts），按轮次推进；converging 阶段展示全部 claims 并逐项选择 chosen/rejected、填写人类 `by` 与 rationale 形成决策；decided/archived/abandoned 仅展示已关闭提示；协议错误码映射为可读文案；纪要 .md 下载保留。`POST /api/v1/meetings/:id/proposals` 仍为 HTTP-only/CLI。
- 任务群升级结果回链（Execution → org_task）：群信息中的 `org_task` 链接展示任务状态徽标、负责人、更新时间、运行进度或结果（JSON 折叠）；`pending` 状态提供手动「派发」按钮（`POST /api/v1/org/tasks/:id/dispatch`，成功后进入 running 并开始轮询），`running/dispatched/claimed` 每 1.5s 轮询到终态，失败/未配置执行器（`ORG_EXECUTOR_UNCONFIGURED`）展示可读错误与重试入口；不改变「确认后默认只创建 pending、不自动派发」契约。
- 执行臂补齐（2026-12-30）：新增 `ChatOrgTaskExecutor` / `chat` 执行臂，路由条件为 `payload.source === "chat_task_group"` 或 `payload.system === "chat"`；以被指派员工 runtime（`employeeProfile` 解析，存在 `payload.runtimeId` 时校验一致）在 `ZEUS_CHAT_RUNS_DIR` 下私有 scratch 目录执行，prompt 组合员工 `systemPrompt`、`ExecutionTarget.skillInstructions` 与 payload 的 `goal/constraints/acceptance/rationale/sourceMessageIds`；复用聊天 one-shot spawn 的受限子环境、限流 fallback、banner 清理与输出上限；任务结果写为 `{arm:"chat",system:"chat",runtime,requestedRuntime,durationMs,exitCode,output}`，progress 记录 `chat:start` → `chat:done`。历史真实任务 `task-my8zv9r4-0wt2p` 在真实库隔离副本上 dispatch 进入 `done`；无新路由/迁移/env。
- 失败任务重试（2026-12-30）：`POST /api/v1/org/tasks/:id/dispatch` 接受可选 `{retry:true}`，对 `failed` 任务调用 `OrgService.retryTask` 重开为 pending 后再 claim/派发（清 action 缓存、保留 worktree 规则由 retryTask 负责）；未带 retry 时保持非 pending 原样返回；监督台 `org_task` 回链在 `failed` 状态显示「重新派发」按钮并以 `{retry:true}` 派发，随后恢复状态/进度轮询；无新路由/迁移/env。
- 验证与记录：全量 **394 文件 / 4329 项**、typecheck/lint（0 error / 1424 warning 基线）/build 过；隔离 serve:8789 + Playwright 390×844 走通新建→提案发言→推进→第 2 轮反驳→推进→收敛决策全流程，0 pageerror、无横向溢出；迭代记录 `docs/iteration/2026-12-30-meeting-write-and-org-task-dispatch.md`。

### CHAT-RETRY-EDIT-01 实施基线（2027-01-01）

- 任务群失败/驳回重试支持修改执行员工与工作区：`RetryOrgTaskPatch` 新增 `employeeId` / `workspaceBaseRepo`，重试与驳回共用 `normalizeRetryTaskPatch` → `applyPendingTaskPatch` 校验并重算 runtime / `reviewRequired`；预检零写入且候选配置进入 `effective`；重开时按候选配置更新任务并处理旧工作区 settle 与 worktree 复用边界。
- 监督台重试/驳回弹窗新增执行员工/工作区仓库选择器，打开与变更自动调用 `POST /api/v1/org/tasks/:id/preflight {retry:true, patch}` 展示结构化 checks；提交前强制复检，未通过保持弹窗且 0 次 `/dispatch`；直接重试被阻断时自动打开编辑弹窗修正；窄屏高弹窗可滚动不裁切。
- 验证：全量 **394 文件 / 4383 项**（+2）、typecheck/lint（0 error / 1434 warning）/build 过；真实 8787 只读预检 + 隔离 8789 副本 Playwright 桌面/390×844 通过（blocked 阻止提交、改员工/仓库后 ready、0 pageerror、无横向溢出）；无新路由（268 不变）/迁移/env；详见 `docs/iteration/2027-01-01-chat-retry-edit.md`。

### CHAT-PRECHECK-FAIL-01 实施基线（2027-01-02）

- 任务群 pending 自动预检失败可见化：`state.chatOrgTaskPrecheckFailed` 存 `{ key, message }`，自动预检失败时触发状态条重渲染；`renderChatOrgTaskStripHtml` 对匹配当前签名的失败记录渲染 `role=status` 失败 chip（`预检失败：{msg}` / `Preflight failed: {msg}`，完整文本进 `title`，CSS 截断）与「重试预检 / Retry preflight」按钮；错误摘要由 `chatOrgTaskPrecheckErrorMessage` 本地化 `ORG_EXECUTOR_UNCONFIGURED`、提取 `body.message` / `error.message`、压缩连续空白并截断 160 字符。
- 手动重试与并发边界：`retryChatOrgTaskPreflight` 清除该任务失败/cache/meta/inflight 后直接请求 `GET /api/v1/org/tasks/:id/preflight`，成功写回结果并恢复 chip，失败重写错误摘要；自动轮询保留失败签名记忆不重复请求；切会话或签名变化丢弃迟到结果；zh/en i18n 各 +3 键；窄屏状态条胶囊可换行避免横向溢出；无新路由（268 不变）/迁移/env。
- 验证：全量 **394 文件 / 4385 项**（+2）、typecheck/lint（0 error / 1434 warning）/build 过；隔离 8789 副本 Playwright 桌面 1280×1000 与手机 390×844 验证自动失败→失败摘要/XSS 转义→轮询不重发→点击「重试预检」恢复 chip，手机失败态无横向溢出、0 pageerror；详见 `docs/iteration/2027-01-02-chat-precheck-retry.md`。

### CHAT-STRIP-FAIL-01 实施基线（2027-01-02）

- 任务群状态条 failed pill 操作面与失败摘要：`chatOrgTaskFailureSummary` 从 `task.error` / `result.error` / `result.message` / `failedKind` 提取失败摘要，去控制字符、压缩空白并脱敏 Bearer/token/password/API key、sk-/ghp_/gho_/github_pat_/xox 密钥、用户目录与邮箱，Unicode 截断 160/300 字符；`renderChatOrgTaskStripHtml` 第 8 参 `viewerIsOwner` 控制仅在 Owner 时渲染「修改后重试 / 重新派发」按钮；摘要 `role=status`、`title`/`aria-label` 与 CSS 截断。
- 复用现有弹窗与预检：`openChatOrgTaskRetryDialog` 提升到顶层供状态条调用；`retryChatOrgTaskFromStrip` 校验 Owner 后调用 `/dispatch {retry:true}`，成功写回快照并即时刷新状态条/重启轮询，遇 `details.preflight` 阻断打开编辑弹窗展示阻塞项；`openChatOrgTaskRetryEditFromStrip` 复用同一弹窗；zh/en i18n 各 +3 键；无新路由（268 不变）/迁移/env。
- 验证：全量 **394 文件 / 4387 项**（+2）、typecheck/lint（0 error / 1434 warning）/build 过；隔离 8789 副本 Playwright 桌面 1280×1000 与手机 390×844 验证脱敏/转义、编辑弹窗、阻断预检回显、重试成功后状态条即时变 running、Owner 操作面、44px 触控、0 横向溢出、0 pageerror；详见 `docs/iteration/2027-01-02-chat-strip-failed-actions.md`。

### CHAT-PRECHECK-FIX-01 实施基线（2027-01-02）

- 任务群预检阻塞项直达修复指引：`TASK_BLOCKED` 预检 details 增补同组织依赖 `blockedTasks`（标题/状态；缺失与跨组织仅保留 ID 不泄露元数据）；`SKILL_UNRESOLVED` details 增补 `employeeId` / `organizationId` / `employeeName`；监督台 `chatOrgTaskPrecheckCheckFixHtml` 保留原始码与 i18n 文案，渲染转义修复条：已链接依赖显示标题/状态并可打开聚焦任务弹窗，缺失依赖降级为无按钮提示；技能缺失显示「去修改员工技能」入口并在 Org 加载校验后打开员工编辑弹窗（缺失/无权限降级 toast），附同组织 active agent 建议；内联预检、重试弹窗与群弹层三处事件委托接入，zh/en 各 +10 键，窄屏 44px；无新路由（268 不变）/迁移/env。
- 验证：全量 **394 文件 / 4389 项**（+2）、typecheck/lint（0 error / 1434 warning）/build 过；隔离 8789 副本 Playwright 桌面 1280×1000 与手机 390×844 验证转义、依赖跳转、缺失依赖降级、员工编辑入口、44px 触控、0 横向溢出、0 pageerror，并走通重试弹窗与群弹层交接路由；详见 `docs/iteration/2027-01-02-chat-precheck-fix-actions.md`。

### M3 后续迭代候选（2027-01-01 登记，未立项；#51–#54 已全部销项）

- 背景：CHAT-EXEC-PRECHECK-01 已合入 main，M3 任务群主链路可用；#51 已按本候选落地并销项（2027-01-01，CHAT-RETRY-EDIT-01），#52 已落地并销项（2027-01-02，CHAT-PRECHECK-FAIL-01），#53 已落地并销项（2027-01-02，CHAT-STRIP-FAIL-01），#54 已落地并销项（2027-01-02，CHAT-PRECHECK-FIX-01）。当前无未销项 M3 候选，后续从真实反馈另行登记；历史证据与验收口径保留在 `docs/deferred-items.md`。
- 候选与建议优先级：
  - **#51 任务群失败/驳回重试支持修改执行员工与工作区，并展示结构化预检阻塞项**（p1，✅ 已销项 2027-01-01，CHAT-RETRY-EDIT-01）：已补 `RetryOrgTaskPatch` 与重试弹窗，解决失败任务被预检阻断后在界面无法修改配置的问题。
  - **#52 任务群 pending 自动预检失败可见化与手动重试**（p2，低风险，✅ 已销项 2027-01-02，CHAT-PRECHECK-FAIL-01）：状态条显示预检失败态和重试入口，避免接口失败与未预检混淆。
  - **#53 任务群状态条补齐 failed 任务操作面与失败摘要**（p2，✅ 已销项 2027-01-02，CHAT-STRIP-FAIL-01）：failed pill 已增加脱敏失败摘要与修改后重试/重新派发入口，减少频繁打开群信息弹层。
  - **#54 预检阻塞项直达修复指引**（p2，✅ 已销项 2027-01-02，CHAT-PRECHECK-FIX-01）：`TASK_BLOCKED` / `SKILL_UNRESOLVED` 已提供可执行的依赖任务或员工配置入口，详见上方 CHAT-PRECHECK-FIX-01 实施基线与 `docs/iteration/2027-01-02-chat-precheck-fix-actions.md`。
- 未纳入本批：真机 iPhone / 屏幕阅读器 / `prefers-reduced-motion` 人工验收仍按 handoff 既有条目跟踪；M4 通用自由群聊维持延后候选，不因本轮登记重启评估。

## 7. M4：通用自由群聊（延后候选）

### CHAT-GEN-01 重新立项评估

- 优先级：`p3`；工作量：`S`；依赖：M2/M3 真实使用证据。
- 交付物：是否需要的评估：任务群未覆盖场景、成员规模、 moderation、通知、存储与权限成本。
- 验收：只有出现明确、重复的真实需求才立项；不得提前实现通用 IM。


### CHAT-GEN-01 重新立项评估（2026-12-29）

- 结论：**不立项**，M4 通用自由群聊维持延后候选，不实现无任务锚点群聊、成员邀请或通用通知。
- 证据（真实库 `data/zeus.sqlite`，2026-12-29 晚实测）：`conversations` 共 9 条，全部为旧 `agent_dm`（0 `human_dm`、0 `task_group`）；`chat_principals` 0、`chat_conversation_members` 0、`chat_conversation_links` 0、`chat_upgrade_requests` 0；实时 `GET /api/v1/chat/metrics` 显示 humanMessages 0、triggers 0、queue 0，仅既有 18 个 agent turn。M2/M3 刚于 2026-12-29 落码，尚无任务群或结构化升级的真实使用证据，更没有「任务群无法覆盖、需要无任务锚点群聊」的明确重复需求。
- 重新评估触发条件：出现可验证的真实重复需求（至少覆盖任务群未覆盖场景与多人使用样本），再按原交付物评估成员规模、内容治理、通知、存储与权限成本；本轮不启动 CHAT-GEN-02。

### CHAT-GEN-02 通用群聊（条件性）

- 优先级：`p3`；工作量：`L`；依赖：CHAT-GEN-01 批准。
- 交付物：无任务锚点群、成员邀请、通用通知、内容治理与保留策略。
- 验收：独立设计评审通过；不得削弱任务群权限与上下文隔离。

## 8. 推荐执行顺序

1. **先交付 M0**：用户可立即获得长回复折叠、用户消息定位与搜索，且无需等待身份模型。
2. **并行准备 M1 地基**：CHAT-ID-01/02 可与 M0 并行，但 Human DM 必须等身份与发送者投影完成。
3. **M1 完整闭环后再开 M2**：任务群复用 Human DM 的 seq、read cursor、通知与权限，避免两套投递语义。
4. **M2 稳定性门禁后做 M3**：没有可靠的参与者、策略与投影，不应提前做结构升级。
5. **M3 发布后优先做任务群后续打磨**：#51（CHAT-RETRY-EDIT-01）、#52（CHAT-PRECHECK-FAIL-01）、#53（CHAT-STRIP-FAIL-01）已完成；后续按真实反馈从 deferred #54（预检阻塞项直达修复指引）启动，不改动 M3 已冻结的权限与预检契约。
6. **M4 不进入当前承诺**：等真实使用证据再决定。

## 9. 风险与缓解

| 风险 | 影响 | 缓解 |
|---|---|---|
| 把 employee 当登录身份 | 越权与错误投递 | principal/employee 双主体；所有发送者由 session 解析 |
| human 消息误触发 runtime | 成本与错误执行 | 独立 send 与 agent-turn API；零调用测试 |
| 群聊全量喂给 Agent | 上下文膨胀与泄密 | 确定性投影、预算、来源审计 |
| Agent 互相触发 | 回声与成本失控 | agent 消息不触发；单飞 + 有界队列 |
| 搜索绕过权限 | 数据泄露 | 先过滤可读会话再匹配消息 |
| 聊天自动变执行 | 不可逆副作用 | Decision/Execution 显式人类确认与幂等 |
| 迁移破坏现有聊天 | 历史丢失 | 只加不删、先回填后切读、备份与回滚演练 |
| 移动端 rail 遮挡正文 | 体验退化 | 移动端改 sheet；不固定占用内容宽度 |

## 10. 每个任务的完成证据

每项任务完成时至少记录：

- 改动文件与公共契约变化；
- 新增/更新测试名称与结果；
- 数据库迁移与真实库执行/回滚证据（如适用）；
- 浏览器或真机证据（如适用）；
- 文档锚点、路由普查、功能清单与 handoff 更新；
- 未执行项及原因，不能把跳过写成通过。

具体状态以 [handoff.md](../handoff.md) 为准；本文件不勾选进度、不复制活跃待办。
