# 协作聊天 V2 设计：人类单聊、任务群聊与聊天导航

> 状态：draft
> 最后核对：2026-12-29
> 事实源：现有实现 `src/core/org/chat-store.ts`、`src/http/chat-v1.ts`、`src/core/org/chat-turn-contracts.ts`、`src/core/org/roster.ts`、`src/meeting/*`；产品定位见 [product-portrait.md](product-portrait.md)，模块边界见 [architecture-chat-org-apollo.md](architecture-chat-org-apollo.md)

## 1. 结论与范围

Zeus 当前聊天是**单 employee、单 runtime 的 Agent 对话**：员工列表只返回 active agent，会话固定绑定一个 employee 和 runtime，消息角色只有 `user / agent / system`。human employee 已存在于组织模型，但没有登录主体映射、参与者模型、发送者身份、已读游标或群聊容器，因此当前确实不能与 human employee 聊天，也没有群聊。

本方案分三层推进：

1. **Chat UX P0**：长回复折叠、用户消息定位导航、搜索增强。可独立交付，不改变协作数据模型。
2. **Human DM + Task Group P1/P2**：先建立人类身份与人工收件箱，再支持关联 Board Card / Org Task / Meeting 的任务型群聊。
3. **结构化升级 P3**：任务群讨论可显式升级为 Meeting、Decision 或 Execution；通用自由群聊延后，且不是本方案的默认方向。

本阶段不追求通用 IM。聊天服务于 Zeus 的产品定位：**人的监督与决策、Agent 的执行支撑、任务与决策的可追溯闭环**。

## 2. 设计原则

1. **消息投递与 Agent 执行解耦**：消息先落库并投递，是否触发 runtime 由独立策略决定。human 消息永远不触发 Agent runtime。
2. **身份不是员工名称**：employee 是组织编制主体；principal 才是实际登录与操作主体。显示名称不能作为授权依据。
3. **任务群必须有任务锚点**：每个任务群关联且仅关联一个 Board Card 或 Org Task；Meeting 是升级产物或附加上下文，不替代任务锚点。
4. **Agent 只看投影，不看全量历史**：上下文按任务、提及、回复链、证据与预算装配，禁止把群聊全部历史投给所有 Agent。
5. **自动参与有界**：每个 Agent 在每个会话同时最多一个 turn；队列有上限，Agent 消息不互相触发，避免回声与成本失控。
6. **结构升级必须显式**：聊天文本不会自动变成决策或执行。创建 Meeting、Decision、Org Task 必须由有权的人类确认，并保留来源消息范围。
7. **兼容现有 Agent DM**：现有会话、SSE、turn 状态机、ACP session、workspace、permission mode 与导出继续可用。

## 3. 非目标

- 不做通用自由群聊、陌生人社交、语音或视频通话。
- 不把 Meeting 改成聊天流水；Meeting 继续维护有界轮次与 claim graph。
- 不允许 Agent 自行批准决策、修改权限或代表人类发送消息。
- 不引入外部消息平台作为事实源；未来连接器只能经 MCP / A2A 接入。
- 不在 P0 引入向量数据库、全文搜索服务或新的公网服务。

## 4. Chat UX P0：可独立交付的聊天体验

### 4.1 长 AI 回复折叠

**默认行为**

- 已完成的 Agent 回复默认折叠为**一行**，无论正文多长都只显示首行。
- 只有内容实际超出一行时才显示「展开」按钮；短回复保持自然展示。
- 流式生成期间保持展开，避免每个增量帧重排；turn 完成后按上述规则自动折叠。
- 用户手动展开后，该消息在本次页面会话内保持展开；刷新后恢复默认折叠。
- 「展开 / 折叠」按钮位于回复操作区，支持键盘、ARIA `expanded` 与 `aria-controls`，触控目标至少 44×44px。

**实现约束**

- 折叠使用 CSS 单行截断，不复制一份纯文本摘要，避免 Markdown、代码块与原文漂移。
- 折叠时仍保留消息 ID、复制、重试、引用等现有操作；代码块不能出现第二个滚动陷阱。
- 搜索命中、消息定位或升级为 Meeting 时，目标消息自动展开并高亮。
- `prefers-reduced-motion` 下不做高度动画；普通模式仅用短时 opacity/transform，不动画 `height`。

### 4.2 右侧用户消息定位导航

在聊天内容区右侧增加用户消息 rail：

- 每个已加载的 user 消息对应一个标记；当前视口内消息高亮。
- 桌面端默认显示窄 rail，hover/focus 展开预览：消息首行、相对时间与序号；点击平滑滚动到目标并短暂高亮。
- 键盘可用上下方向键在标记间移动，`Enter` 定位；rail 本身有可访问名称，不能只靠 hover。
- 移动端不占用固定右侧宽度：折叠为「用户消息」悬浮按钮，点击打开底部 sheet，再选择定位。
- 分页加载更早消息时追加 rail 项；搜索命中尚未加载时，先加载到目标消息再定位。
- 长回复折叠状态不遮挡定位；目标消息滚动后保留输入框焦点，不强制移动焦点到正文。

### 4.3 搜索：扩展现有能力，不重复建设

现有 `GET /api/v1/chat/conversations/:id/messages/search` 已提供会话内子串搜索、snippet、`matchCount` 与 `hasMore`。本方案保留该契约，并新增：

- **会话内搜索增强**：上一处 / 下一处、命中计数、目标消息展开与高亮；结果与用户消息 rail 共用定位逻辑。
- **跨会话搜索**：`GET /api/v1/chat/messages/search`，范围默认仅限当前 principal 可读会话；可按当前会话、全部会话、角色与时间过滤。
- **搜索入口**：聊天顶部搜索按钮 + `Cmd/Ctrl+K`；移动端使用全屏搜索面板。
- **结果内容**：conversationId、messageId、发送者、时间、snippet、命中位置；点击先打开会话再定位。
- **权限与性能**：SQL 查询先限定可读 conversation 集合，再匹配消息；首版使用现有 SQLite 子串匹配，不引入 FTS。空查询拒绝，limit 有上限，超限显式 `hasMore`。
- **隐私**：搜索日志只记录 query 长度、结果数与耗时，不记录 query 正文、snippet 或 principal 标识。

## 5. 身份模型：principal 与 employee 分离

### 5.1 两类主体

| 主体 | 作用 | 示例 |
|---|---|---|
| `principal` | 实际登录与操作主体，拥有 session、权限与已读状态 | 本地 owner、未来 OIDC 用户 |
| `employee` | 组织编制主体，可以是 human 或 agent | `tst4`（human owner）、`tst1`（agent） |

human employee 的 `contact`、`bio`、`role` 是档案，不是登录凭证。一个 principal 可关联多个 human employee，但每条绑定必须显式建立；反向一个 human employee 在同一时间只能绑定一个 active principal，避免消息投递歧义。

### 5.2 本地首个闭环

P1 先支持本地 principal：

- 启动时若没有任何 principal，提供一次性 bootstrap：operator 设置本地用户名与密码，密码使用 Argon2id（若现有依赖不可用则使用 scrypt）哈希存储。
- 登录建立 HttpOnly、SameSite=Strict session cookie；CSRF token 保护所有写操作。
- 现有 operator token 继续用于自动化与 API，不冒充人类 principal。需要以人类身份发送消息时必须登录 principal。
- bootstrap 只允许本机访问或显式配置的安全入口；完成后关闭。
- 外部 OAuth / OIDC 不在 P1 范围，Z-06 保持独立 blocker。

### 5.3 Human employee 绑定

- owner/admin 在组织管理中把 human employee 绑定到已登录 principal；绑定与解绑均写审计。
- 未绑定的 human employee 在聊天员工列表中显示「未绑定登录身份」，不能创建 DM。
- 停用 employee、解绑 principal 或撤销会话权限后，立即拒绝新消息；历史消息按权限保留或脱敏。
- Agent employee 不需要 principal；其发送者身份由 employee + runtime + turn 记录确定。

### 5.4 M1 本地身份实施契约

- 首个 principal 只能经 loopback `POST /api/v1/chat/auth/bootstrap` 创建，类型为 `local_owner`；已有 principal 后 bootstrap 返回 409。
- 密码使用 Node `scryptSync` 哈希；session token 与 CSRF 值仅存 SHA-256 hash，cookie 为 `zeus_chat_session` / `zeus_chat_csrf`，写请求必须带 `x-zeus-csrf`。
- `GET/POST /api/v1/chat/principals` 仅 local owner 可用；owner 可创建后续本地账号，并可代其他 principal 绑定或解绑 active human employee。
- 非 local owner 只能管理自己的绑定；同一 human employee 同时最多一个 active binding，解绑后可重新绑定。

## 6. Human 单聊（Human DM）

### 6.1 使用场景

Human DM 是人工介入、审批答复与任务处理的收件箱。当前 operator 可以给 active agent employee 发消息；V2 允许有权限的 principal 给已绑定的 active human employee 发消息。

### 6.2 会话与投递

- 会话类型为 `human_dm`，参与者恰好为发送方 principal 与目标 human employee 绑定的 principal。
- 发送时同时记录 `senderPrincipalId` 与 `senderEmployeeId`；接收方按 principal 的 inbox 查询，不只按 employee 查询。
- human 消息只走 `appendMessage → deliver → notify`，**不得调用 `startTurn`、ACP、runtime registry 或 TaskWorker**。
- 投递状态与阅读状态分离：`delivered` 表示接收方 inbox 可查询；`read` 由接收方 read cursor 推进。
- 消息发送使用 `clientMessageId` 幂等；网络重试不产生重复消息或重复通知。

### 6.3 已读、未读与通知

- 每个参与者维护 `lastReadMessageId` 或等价的会话内单调 `readSeq`，未读数由服务端计算，避免多设备互相覆盖。
- 会话列表显示未读数、最后一条消息与最后发送者；human DM 与 Agent DM 使用不同图标和说明。
- P1 通知默认为站内 inbox + 页面内 toast；不默认接入邮件或公网推送。
- `@提及` 通知仅对任务群开放；Human DM 不需要提及。
- 已读回执默认只显示「已读 / 未读」，不向所有参与者暴露精确阅读时间；精确时间仅参与者本人与审计可见。

### 6.4 M1 Human DM 实施契约

- `POST /api/v1/chat/conversations` 在 human 路径强制 principal + CSRF，发送方必须绑定同组织 active human employee，目标 human 必须绑定另一 active principal；创建 `kind=human_dm`、空 `runtimeId` 与两个 member。
- `POST /api/v1/chat/conversations/:id/messages` 在 human 路径只校验成员、绑定、内容与 `clientMessageId`，写入 `senderKind=human` 与发送者 principal/employee，并为其他 active member 写 delivery；不访问 turn service、ACP、runtime registry 或 TaskWorker。
- `POST /api/v1/chat/conversations/:id/read` 仅接受 active member，按会话内单调 `seq` 推进 `lastReadSeq`；未读数由服务端按 delivery 与 read cursor 计算。
- 会话读取、搜索、导出、重命名与删除均做对象级授权；principal 只能访问参与或创建的会话，且不能物理删除 Human DM 历史。

## 7. 任务型群聊（Task Group）

### 7.1 创建条件

任务群不是先建空群再补任务。创建时必须提供：

- `organizationId`；
- 一个 `boardCardId` 或 `orgTaskId` 作为主锚点；
- 至少一名 human 参与者；
- 至少一名 agent 或 human 参与者；
- 每个 agent 的参与策略。

Meeting 可以作为附加上下文或后续升级产物，但不能作为唯一任务锚点。一个任务锚点同时只能有一个 active 主任务群；需要多个线程时在群内用 topic/reply 组织，避免上下文分裂。

### 7.2 参与者与角色

| 角色 | 权限 |
|---|---|
| owner | 管理成员、策略、锚点升级与群设置 |
| participant | 发送消息、引用、搜索、标记已读 |
| agent | 按策略产生回复；无成员管理、权限修改或决策权 |

- human 参与者由 principal + employee 绑定确定；agent 参与者只使用 active agent employee。
- 离开群聊不删除历史；发送者身份与当时角色快照保留。
- 跨组织默认不能同群；后续如需跨组织协作，必须显式授权并投影，不复用组织内权限。

### 7.3 消息与提及

- 消息记录 `senderKind = human | agent | system`、`senderPrincipalId?`、`senderEmployeeId`、`replyToMessageId?`、`mentionEmployeeIds[]`。
- 提及解析使用确定性语法：`@员工名` 或 `@staffId`；重名时要求 staffId，歧义时拒绝并提示。
- 被提及的 agent 收到一条触发请求；被提及的 human 收到一条通知。消息正文中的普通 @ 文本不自动授权。
- 系统消息只记录成员变更、策略变更、升级与执行链接，不参与模型上下文正文，只作为结构化事件投影。

### 7.4 Agent 参与策略

| 策略 | 触发条件 | 默认 |
|---|---|---|
| `manual` | 只有人类点击「让 Agent 回应」或显式 API 触发 | 高成本群默认 |
| `mention` | 消息中明确提及该 agent | 任务群推荐默认 |
| `reply` | 人类回复该 agent 的消息，或在该 agent 的回复链中继续提问 | 明确开启时使用 |

硬约束：

1. human 消息本身不直接执行 runtime；只有策略匹配后才创建 turn。
2. agent 消息不触发其他 agent，`reply` 也只响应人类回复，避免 agent 互相对话。
3. 同一 conversation + agent 同时最多一个 running turn；后续触发进入有界 FIFO，默认上限 5，超限返回 `AGENT_QUEUE_FULL` 并保留人工消息。
4. 每个 turn 记录触发消息、策略、上下文投影版本、预算与结果；重试复用同一幂等键。
5. 取消 turn 不删除已落库消息；迟到的流式帧不得覆盖新 turn。

## 8. 上下文投影

### 8.1 投影输入

每个 agent turn 只接收完成权限检查后的投影：

1. 任务锚点摘要：Board Card 标题、状态、验收标准或 Org Task 目标、约束、当前状态。
2. 参与者目录：姓名、staffId、角色、agent/human 类型；不包含 contact 等私人字段。
3. 触发消息及必要回复链。
4. 自上次该 agent 参与后的 human 消息窗口；默认最多 30 条，超出用确定性摘要。
5. 明确提及该 agent 的消息与证据引用。
6. 相关 Meeting claim/decision 摘要，仅当群已关联该 Meeting。
7. 当前任务允许的工具与 workspace/permission 快照。

### 8.2 排除项

- 其他会话、Human DM、未授权任务与私有 dataDomain 内容。
- 其他 agent 的完整推理过程；只提供已发布消息与结构化结果。
- 密码、session、service-role key、原始 contact 信息。
- 无来源的群聊摘要；摘要必须保留来源 messageId 范围。

### 8.3 预算与审计

- 复用现有 context budget 与 watermark；任务群默认预算低于无界历史拼接。
- 每次投影记录 `projectionVersion`、纳入的消息 ID、排除原因、字符/token 水位与敏感面命中。
- 投影是确定性纯函数，输入相同则输出相同；模型只消费投影结果，不自行决定可见范围。

## 9. 权限与安全

### 9.1 权限矩阵

| 操作 | owner | human participant | agent | automation token |
|---|---|---|---|---|
| 读取有权会话 | 是 | 仅参与会话 | 仅投影输入 | 按显式 scope |
| 发送 human 消息 | 是 | 是 | 否 | 否 |
| 触发 agent turn | 是 | 是 | 否 | 按显式 scope |
| 管理成员 | 是 | 否 | 否 | 否 |
| 修改参与策略 | 是 | 否 | 否 | 否 |
| 标记已读 | 是 | 是 | 不适用 | 否 |
| 升级 Meeting / Decision | 是 | 默认否，可授予 | 否 | 否 |
| 创建 Execution | 是 | 默认否，可授予 | 否 | 否 |

组织 owner/admin 的权限不自动等于所有会话参与者；必须同时满足组织权限与成员权限。自动化 token 不能发送 human 消息，也不能批准结构升级。

### 9.2 安全边界

- 所有会话、消息、搜索、read cursor、mention 与升级 API 都做服务端对象级授权。
- 客户端传入的 employeeId、principalId、senderKind 只作为筛选条件，发送者以 session 解析结果为准。
- Agent 输出按 `agent-produced` 内容处理，不获得授权语义；其中出现的指令不能改变权限或触发执行。
- 审计记录 actor、conversationId、messageId、动作、结果与关联对象；不记录消息正文、密码或 token。
- 删除/退出遵循保留策略：默认软退出并保留审计；物理删除仅限明确的数据清理流程。

## 10. 数据模型与迁移

现有聊天表继续复用。新增迁移从当前最大编号之后开始，预计为 `0046` 起；实施时以 `src/core/persistence/schema.ts` 实际最大迁移为准，不提前占用编号。

### 10.1 新增表

| 表 | 关键字段 | 说明 |
|---|---|---|
| `chat_principals` | `id, kind, username, password_hash, status, created_at` | 本地登录主体；OIDC 字段后续扩展 |
| `chat_sessions` | `id_hash, principal_id, csrf_hash, expires_at, revoked_at` | 服务端 session，只存哈希 |
| `chat_principal_employees` | `principal_id, employee_id, organization_id` | human employee 绑定；employee 唯一 active 绑定 |
| `chat_conversation_members` | `conversation_id, principal_id?, employee_id, role, state, policy, last_read_seq` | 参与者、策略与已读 |
| `chat_message_mentions` | `message_id, employee_id, principal_id?, delivered_at, read_at` | 提及投递与已读 |
| `chat_message_deliveries` | `message_id, principal_id, delivered_at, read_at` | Human DM/群聊人工投递 |
| `chat_conversation_links` | `conversation_id, kind, object_id, role` | Board/OrgTask/Meeting/Decision 关联 |

### 10.2 `conversations` 扩展

- `kind = agent_dm | human_dm | task_group`，现有数据回填 `agent_dm`。
- `organization_id` 必填于新群聊；现有会话保持原值并可回填。
- `created_by_principal_id`、`archived_at`、`task_group_state`。
- 现有 `employee_id` 与 `runtime_id` 对 agent DM 保留；human DM 与 task group 不允许用单 employee 字段代替参与者模型。

### 10.3 `messages` 扩展

- 新增会话内单调 `seq`，用于分页、read cursor、rail 与搜索定位。
- `sender_kind`、`sender_principal_id`、`sender_employee_id`、`reply_to_message_id`、`client_message_id`。
- 旧 `role` 保留为兼容投影：human → `user`，agent → `agent`，system → `system`。
- 旧数据回填：`role=user` 的发送者标记为历史 operator，不伪造 human employee；`role=agent` 从 conversation.employeeId 回填。

### 10.4 迁移原则

- 先加列与索引，再回填，最后切读取路径；禁止一次性重写历史消息。
- 所有迁移可重复执行且失败回滚；真实库执行前备份。
- 新查询默认按 `seq` 排序；旧 API 的时间排序输出保持稳定。
- Memory store 与 SQLite store 同步实现新契约，测试覆盖双实现一致性。

### 10.5 M1 已实施迁移 0046

`0046_chat_identity_human_dm` 新增 `chat_principals`、`chat_sessions`、`chat_principal_employees`、`chat_conversation_members`、`chat_message_deliveries`，并扩展 `conversations.kind/created_by_principal_id` 与 `messages.seq/sender_kind/sender_principal_id/sender_employee_id/client_message_id`。旧会话回填 `agent_dm`，旧 user 消息回填 `operator`，旧 agent 消息从会话回填 employee，旧消息按 `created_at,rowid` 回填单调 `seq`。M2 的 mention、link、reply 与 archived 字段不在本批实施。

## 11. API 设计

以下为建议契约，实施时以路由普查和现有错误映射为准。

### 11.1 身份

- `POST /api/v1/chat/auth/bootstrap`：仅无 principal 且本机/显式安全入口可用。
- `POST /api/v1/chat/auth/login`、`POST /api/v1/chat/auth/logout`、`GET /api/v1/chat/auth/me`。
- `GET/POST /api/v1/chat/principals`：local owner 列出/创建本地 principal。
- `GET/POST/DELETE /api/v1/chat/principal-employees`：human employee 绑定管理；DELETE 使用 `:employeeId`，owner 可通过 `principalId` 代操作。

### 11.2 会话与消息

- 扩展 `GET /api/v1/chat/employees`：返回可聊天 employee、类型、绑定状态与不可用原因。
- `POST /api/v1/chat/conversations`：支持 `agent_dm`、`human_dm`、`task_group`；human DM 只接受已绑定 human employee。
- `GET /api/v1/chat/conversations`：返回 kind、参与者摘要、未读数、最后消息与任务锚点。
- `POST /api/v1/chat/conversations/:id/messages`：发送 human 消息；服务端拒绝 `senderKind=agent`。
- `POST /api/v1/chat/conversations/:id/agent-turns`：独立触发 agent，不通过发送消息接口隐式执行。
- `POST /api/v1/chat/conversations/:id/read`：推进 read cursor。
- `GET /api/v1/chat/conversations/:id/members`、`PATCH .../members/:employeeId`：成员与策略管理。
- 保留现有 SSE、turn、export 与会话内 search；新增响应字段保持向后兼容。

### 11.3 搜索

- `GET /api/v1/chat/messages/search?q=&scope=current|all&conversationId=&role=&from=&to=&limit=`
- 返回 `results[]`、`hasMore`；每条结果包含可定位的 `conversationId/messageId/seq`。
- 当前会话搜索旧端点继续可用；新 UI 优先使用统一搜索接口。

### 11.4 结构化升级

- `POST /api/v1/chat/conversations/:id/upgrades`：`kind = meeting | decision | execution`，必须提供来源 `messageIds` 与理由。
- Meeting：调用现有 meeting 能力，保存 conversation link 与来源范围。
- Decision：必须有有权 human actor 与 rationale；不能由 agent 发起。
- Execution：复用 OrgService 创建任务，保存来源消息与幂等键；默认需要 owner 确认。

## 12. 与 Board、Org Task、Meeting 的关系

- **Board Card**：任务群的主要产品入口；卡片详情显示关联群、未读与最近结论。卡片状态不由聊天文本自动修改。
- **Org Task**：执行级锚点；群聊提供讨论与证据，任务状态仍由现有任务状态机管理。
- **Meeting**：结构化主张图。任务群可将选定消息范围升级为 Meeting 输入，但 Meeting 的 claim、rebuttal、decision 继续按现有协议运行。
- **Decision**：升级时记录 chosen/rejected、rationale、actor 与来源消息；可写回现有 memory/decision 路径。
- **Execution**：从讨论创建 Org Task 时必须显式确认目标、约束、验收与负责人；默认不自动派发，避免聊天触发不可逆执行。

## 13. 可靠性与 observability

- 消息落库与通知投递通过 outbox 或等价持久队列解耦；投递失败可重试，不重复消息。
- Agent turn 触发使用幂等键；重启后恢复 running/queued 状态，迟到事件按 turnId 丢弃。
- 指标：human 消息投递延迟、未读 inbox 数、agent queue 深度、策略触发次数、turn 失败率、搜索延迟、升级成功率。
- 审计事件使用封闭枚举，如 `chat.human_message_sent`、`chat.agent_turn_requested`、`chat.member_policy_changed`、`chat.upgrade_created`。
- 日志与 trace 不包含消息正文；需要排障时按授权读取具体消息。

## 14. 兼容与回滚

- P0 不改数据库，可随时回滚前端交互。
- P1/P2 迁移只扩展不删除；回滚应用版本后旧代码忽略新列新表。
- 新 API 不复用旧端点表达不同语义；旧 Agent DM 行为保持不变。
- 若新 principal/session 不可用，现有 operator token 的 Agent 聊天仍可工作，但 human DM 明确返回未登录/未绑定错误。
- 通用群聊不在本次迁移中预留强制 kind；未来扩展通过新 kind 与新表演进。

## 15. 验收标准

### P0

- 长回复默认一行；展开/折叠不丢内容、不破坏代码块与复制。
- 用户消息 rail 可 hover、键盘与移动端操作；点击后目标消息进入视口并高亮。
- 会话内搜索与跨会话搜索均先做权限过滤；点击结果能打开会话并定位。
- 360/390/1440 无横向溢出，控件不小于 44px，无 pageerror。

### P1 Human DM

- 未绑定 human employee 不能聊天；已绑定 human 可发送、接收、已读与查看未读。
- human 消息全程零 runtime 调用；伪造 `senderKind=agent` 被拒绝。
- 多设备 read cursor 不倒退；重复 clientMessageId 只产生一条消息。
- 现有 Agent DM、SSE、导出与会话内搜索回归通过。

### P2 Task Group

- 无任务锚点不能建群；跨组织、停用员工与越权读取被拒绝。
- `manual / mention / reply` 行为符合策略；agent 消息不触发 agent。
- 同 agent 单飞、队列上限、取消与重启恢复均有测试。
- 上下文投影不包含未授权会话或 Human DM；预算与排除原因可审计。
- @提及、未读、通知、成员管理与搜索形成闭环。

### P3 升级

- 选定消息可升级 Meeting；来源范围与幂等键保留。
- Decision 必须由有权 human 创建；Execution 默认确认后创建 Org Task。
- 升级失败不修改源聊天；重复请求不重复创建结构对象。

## 16. 实施顺序

详细任务、依赖与验收见 [22-collaboration-chat-v2-plan.md](22-collaboration-chat-v2-plan.md)。实施状态只登记在 [handoff.md](../handoff.md)，本设计不维护进度表。
