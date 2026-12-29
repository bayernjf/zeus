# 功能清单（Feature Inventory）

状态：**现行 v1.53**（**CHAT-V2 M3 CHAT-UP-04（2026-12-29）**：升级为 Execution / Org Task——`kind=execution` 升级仍先落 `requested` 记录；新增 `POST /api/v1/chat/conversations/:id/upgrades/:upgradeId/confirm`（仅 active task-group human owner + principal/CSRF）提交显式确认表单（goal/constraints/acceptance/assigneeEmployeeId，可选 title；trim、非空、文本 ≤2000、title ≤200，非法 400 `CHAT_UPGRADE_EXECUTION_INVALID`，负责人须同组织 active，否则 400 `CHAT_UPGRADE_EXECUTION_ASSIGNEE_INVALID` / 409 `CHAT_UPGRADE_EXECUTION_ASSIGNEE_INACTIVE`）；确认后调用现有 `OrgService.createTask` 创建 `pending` Org Task（`idempotencyKey=chat-upgrade:<upgradeId>`，payload 含来源 conversation/upgrade/goal/constraints/acceptance/assignee/rationale/actor/sourceMessageIds），写 `chat_conversation_links(kind=org_task, role=context)` 并把 upgrade 置 `completed`/回填 `targetObjectId=taskId`，**默认不自动派发、不直接修改任务状态机**；重复提交同表单返回 200 `duplicate:true` 同一任务，表单变更 409 `CHAT_UPGRADE_EXECUTION_CONFLICT`；新增 `POST /api/v1/chat/conversations/:id/upgrades/:upgradeId/cancel` 将 `requested` 置 `cancelled` 且不创建任务，已取消确认 409 `CHAT_UPGRADE_NOT_CONFIRMABLE`，已完成取消 409 `CHAT_UPGRADE_ALREADY_COMPLETED`；任务创建或来源关联失败置 `failed`/`CHAT_UPGRADE_EXECUTION_FAILED` 且不改源消息/会话状态，同 key 重试恢复并复用任务；迁移 `0053_chat_upgrade_execution` 增加 `execution_json`；审计 `chat-upgrade-execution-confirmed`/`chat-upgrade-cancelled`；单测 +4、HTTP Memory/SQLite 各 +5、persistence 0053 断言；全量 **391 文件 / 4301 项**、typecheck/lint（0 error / 1424 warning 基线）/build 过；路由 260 → 262（11 公开 + 251 bearer/session）、无新 env）。上一版 **v1.52**（**CHAT-V2 M3 CHAT-UP-03（2026-12-29）**：Decision 写回——`kind=decision` 升级要求显式 `chosen/rejected` 非空字符串数组（至少一项、去重、不重叠、单项 1–500 字符、最多 20 项）与必填 rationale；仅 task_group active human owner 可发起，经现有 `DecisionService.createDecision`（`intent=chat-decision`、`domain=chat`、`impact=team`、`reversibility=reversible`、`idempotencyKey=chat-upgrade:<upgradeId>`）并按默认策略审批置为 `decided`，写 `chat_conversation_links(kind=decision, role=context)`；再经现有 MemoryStore 追加确定性 `claim` 事件（predicate `chat-decision`，object 含 chosen/rejected/rationale/decisionId/actor/sourceMessageIds，refs 回指 conversation/upgrade/decision/messages）并 consolidate 为可召回事实；失败置 upgrade `failed` 且可见错误码（`CHAT_UPGRADE_DECISION_FAILED` / `CHAT_UPGRADE_DECISION_WRITEBACK_FAILED`），不改源消息/会话状态，同 key 重试恢复；迁移 `0052_chat_upgrade_decision` 持久化 `decision_json`；单测 +3、HTTP Memory/SQLite 各 +4、persistence 0051/0052 断言；全量 **391 文件 / 4287 项**、typecheck/lint/build 过；无新路由（260 不变）/无新 env。）。上一版 **v1.51**（**CHAT-V2 M3 CHAT-UP-02（2026-12-29）**：升级为 Meeting——`kind=meeting` 升级在落 0051 请求记录后调用现有 Meeting 能力（`createMeeting` + `convene`）将冻结来源消息映射为第 1 轮 proposal claims，evidence `ref=chat:<conversationId>:message:<messageId>` 回指原消息，Meeting 写入与 `/api/v1/meetings` 共享的 `ZEUS_MEETING_DIR` store；保存 `chat_conversation_links(kind=meeting, role=context)`，upgrade 置 `completed` 并回填确定性 `targetObjectId=mtg-<upgrade-id>`；失败置 `failed`/`CHAT_UPGRADE_MEETING_FAILED` 且不新增会议/链接，同 idempotencyKey 重试可恢复并返回同一对象；会话详情返回 `links` 与 `upgrades`；Meeting 仍保持有界轮次与人类唯一决策权（提前 decision 409）；新增 helper 与 Memory/SQLite 各 2 例、单测 +2；全量 **391 文件 / 4276 项**、typecheck/lint/build 过；无新路由（260 不变）/无新迁移/无新 env）。上一版 **v1.50**（**CHAT-V2 M3 CHAT-UP-01（2026-12-29）**：结构化升级请求模型 `POST /api/v1/chat/conversations/:id/upgrades`（only active task-group owner + principal/CSRF；`kind=meeting|decision|execution`、`messageIds`、`rationale`、必填 `idempotencyKey` 或 `Idempotency-Key` header；空/跨会话/不存在消息拒绝、重复同请求 200 同对象、同 key 不同请求 409、存储失败 500 可重试且无半成品；来源快照含 anchor、消息正序 sender/reply/mention 元数据与完整正文、capturedAt；审计 `chat-upgrade-created` 仅 JSON ids）；迁移 `0051_chat_upgrade_requests`（`UNIQUE(conversation_id, idempotency_key)`，删除会话级联）；新增 `src/core/org/chat-upgrades.ts` 与 `src/core/org/chat-upgrades.test.ts`，`tests/http-chat-task-group.test.ts` 新增 Memory/SQLite 各 3 例、persistence 0051 迁移用例；全量 **391 文件 / 4270 项**、typecheck/lint/build 过；路由 259 → 260（11 公开 + 249 bearer/session），无新 env）。上一版 **v1.49**（2026-12-29 CHAT-V2 M2 CHAT-TG-07：安全与可靠性验收——新增 `GET /api/v1/chat/metrics`（humanMessages/deliveryLatency/inbox/queue/triggers/turns failureRate/search 延迟窗口，upgrades 在 M3 前如实 `{enabled:false,successRate:null}`）与监督台「协作聊天指标」面板；turn 控制/SSE 对象级授权覆盖 owner/participant/非成员/operator token，task_group retry 按 turn.employeeId 解析 agent；human 投递故障后同 clientMessageId 重试幂等补投不重复，非队列 trigger 异常保留 human 消息并返回 `AGENT_TRIGGER_FAILED`；审计 detail 仅 JSON ids 且不含正文/凭证；路由 258 → 259（11 公开 + 248 bearer/session），无新迁移/无新 env，全量 390 文件 / 4257 项、typecheck/lint/build 通过。上一版 **v1.48**：2026-12-29 CHAT-V2 M2 CHAT-TG-06：任务群 UI 与移动端——侧栏新建任务群弹层（组织 + Board Card/Org Task 主锚点 + 参与者策略）、会话列表任务群徽标/锚点/运行状态、头部锚点与参与者摘要及 Agent 运行/排队文本状态（`role=status aria-live=polite`）、群信息弹层（锚点只读摘要、参与者 role/type/staffId、owner 改策略/加移成员/手动触发）、`@` 提及选择（staffId 唯一、键盘可达）、回复条/回复按钮/引用块、principalApi 发送与 `triggeredTurns`/`triggerErrors` 队列反馈、running turn 订阅与 `activeTurns` 恢复、principal SSE（不挟 operator bearer）、rail 覆盖群内 human 消息与搜索联动；≤760px 弹层/mention bottom sheet、触控 ≥44px、状态不只靠颜色；无新路由/无新迁移/无新 env，全量 389 文件 / 4239 项、typecheck/lint/build 通过。上一版 **v1.47**：2026-12-29 CHAT-V2 M2 CHAT-TG-05：任务群确定性上下文投影纯函数（锚点摘要/参与者目录/触发消息/回复链/显式提及/上次参与后 human 窗口默认 30 条；跨会话与 Human DM、系统事件、其他 agent 未发布推理/无关公开消息按原因排除；默认 12k 字符预算与确定性裁剪/摘要；敏感字段脱敏计数）；每个 task_group turn 持久化 `projectionVersion/projectionJson`（迁移 0050），ACP 任务群 turn 每轮新建 session generation、不复用共享会话；全量 388 文件 / 4224 项、typecheck/lint/build 通过。上一版 **v1.46**：2026-12-29 CHAT-V2 M2 CHAT-TG-04：任务群同 conversation+agent 单飞（不同 agent 可并发），后续触发进入有界 FIFO（同 agent 活跃+排队默认上限 5，第 6 个触发返回 `AGENT_QUEUE_FULL` 且保留人工消息）；queued turn 可取消、重启后保留并自动恢复，running turn 启动时 reconcile 为 interrupted；迟到回答不覆盖新 turn；无新增路由/迁移/新 env，全量 387 文件 / 4215 项、typecheck/lint/build 通过。上一版 **v1.45**：2026-12-29 CHAT-V2 M2 CHAT-TG-03：任务群 human 消息按 `manual/mention/reply` 策略触发 active agent；agent 消息不触发其他 agent；人类 reply 沿回复链匹配最近 agent 作者；新增显式 `POST /api/v1/chat/conversations/:id/agent-turns` 手动触发通道与 `chat-agent-turn-requested` 审计；ChatTurn 记录 `triggerMessageId/triggerPolicy`，迁移 0049 新增字段；路由 +1，全量 387 文件 / 4208 项、typecheck/lint/build 通过。上一版 **v1.44**：2026-12-29 CHAT-V2 M2 CHAT-TG-02：消息新增 `replyToMessageId`（同会话消息校验）与确定性 `@name/@staffId` 提及解析（`staffId` 优先、重名歧义拒绝、未知/跨组织/非 active 成员拒绝、重复去重、邮箱 local-part 忽略），新增 `chat_message_mentions` 表与 0048 迁移；无新增路由，全量 386 文件 / 4202 项、typecheck/lint/build 通过。上一版 **v1.43**：2026-12-29 CHAT-V2 M2 CHAT-TG-01：新增 `task_group` 任务群、`chat_conversation_links` Board Card/Org Task 主锚点唯一约束、成员模型（human owner/participant + agent participant 与 `manual|mention|reply` 策略）、成员列表/添加/更新 API、human 消息落库与 human-only 投递/已读，agent 仍不触发 turn；0047 迁移支持旧 0046 成员无损升级，Memory/SQLite parity；路由 254 → 257（11 公开 + 246 bearer/session），全量 385 文件 / 4195 项、typecheck/lint/build 通过。上一版 **v1.42**：2026-12-29 CHAT-V2 M1：新增本地 principal/session/CSRF、human employee 绑定、Human DM 会话与消息投递、未读/已读、对象级授权和监督台账号/Human DM UI；human 消息零 Agent runtime，0046 迁移兼容旧 Agent DM；真实库 0046 已执行且旧版回滚读取演练通过，9 会话/47 消息无损；chat session/cookie 生命周期改用注入时钟，+2y wall-clock 门禁全量 384 文件 / 4180 项通过；路由 254（11 公开 + 243 bearer/session），全量 384 文件 / 4180 项、typecheck/lint/build 与 Playwright 360/390/1440 通过。上一版 **v1.41**：2026-12-29 CHAT-V2 P0：侧栏改为跨员工最近会话，展示头像、员工名、标题、最后消息预览、时间与运行/不可用状态；员工选择移入「＋ 新对话」弹层，支持搜索、角色/团队/技能过滤与键盘选择；聊天头部简化为员工身份与状态，runtime/fallback/工作区/员工配置收进设置面板；Agent 消息改为头像 + 员工名 + 正文的内容优先布局，长回复默认约 4 行预览、可展开/折叠、操作按钮 hover/focus 显示且移动端常显；消息搜索默认收起，通过头部图标或 `Cmd/Ctrl+K` 展开。会话列表 API 兼容保留原字段，新增 `lastMessage`/`activeTurn`/`employee`；Memory/SQLite 摘要实现对齐，SQLite 单查询取最后消息与运行状态，无 N+1。P0 路由 244 不变（11 公开 + 233 bearer），无迁移、无新 env；P0 全量 381 文件 / 4163 项、typecheck/lint（0 error，1394 warning 基线）/build 与 Playwright 360/390/1440 通过。上一版 **v1.40**：2026-12-28 P4-68 监督台 P2 设计系统收口：新增统一顶栏 `#viewTitle` + `#viewSubtitle`（桌面显示副标题、手机隐藏），移除 Org 重复页头；面板标题统一 14px/650，API endpoint 统一 `.hint` 胶囊可换行不截断，人类说明/数量/动态 ID/表单说明拆为 `.panel-desc`/`.panel-count`/`.panel-meta`/`.form-note`；空状态统一虚线圆角容器 + 圆环图标，无 dataDomain 时隐藏记忆四宫格空壳；修复 `.panel` 覆盖 `[hidden]`、手机顶栏状态点偏移、`hist-head` API hint 被裁切、监控识别行按钮掉行、记忆回放按钮拉满半行，访问判定探针无域时显示「暂无数据域」；测试更新旧 Org 断言并新增 P2 布局/隐藏/空态/手机规则守卫；全量 380 文件 / 4145 项绿、typecheck/lint（0 error，1394 warning）/build/doc:anchors 过、Playwright 360×780 / 390×844 / 1440×900 共 15 视图 0 溢出 0 裁切 0 小字 0 报错；无新路由、无迁移、无新 env）与 2026-12-26 6.23 监督台评测运行只读视图（HTML+client+tests+docs：`web/supervisor/index.html` 新增「评测」视图（`#view-evals`：`#btnEvalsRefresh`/`#evalCount`/`#evalsBody` + `#evalDetailPanel`/`#evalDetailHint`/`#evalDetailBody`），功能菜单增 `data-view="evals"`；`src/http/client/supervisor.js` 新增 zh/en 28 键（`nav.evals` + 27 个 `eval.*`）、`loadEvals()`/`renderEvalsList()`/`showEvalDetail()`/`renderEvalDetail()`，读 `GET /api/v1/eval-runs`（列表 + 分类统计 + 失败检查，全部字段 `esc()`，无写调用）；`tests/operator-surface-coverage.test.ts` 将 `GET /api/v1/eval-runs` 移出 `READ_API_ONLY`；`tests/web-supervisor-chat-layout.test.ts` 菜单 13 → 14；新 `tests/web-supervisor-evals.test.ts` 4 例；无新路由（243 不变：11 公开 + 232 bearer）、无迁移、无新 env；全量 379 文件 / 4116 项全绿）

> 本文件是 Zeus **全部功能点的资产台账**：有什么、在哪、什么状态。缺陷台账在 [audit-2026-09.md](audit-2026-09.md)。需求优先级与验收标准在 [prd.md](prd.md)；"做到哪了"在 [handoff.md](../handoff.md)。本文件只回答"有什么"，不记进度。

## 1. 产品定位与能力分层

Zeus 是**AI 原生的多 Agent 团队运行时**：给一个本地目录即可使用，用户正文不出本机，外部能力只经三条通道接入——**MCP**（连接外部系统）、**Skill**（能力与权限声明）、**A2A**（跨 Agent 协作）。

| 层 | 内容 | 代码位置 |
| --- | --- | --- |
| 内核原语 | 协议类型、名册与签名链、派发与审计、监督台 | `a2a` `registry` `dispatch` `oversight` |
| 编排决策 | 扇出聚合、冲突与仲裁、DAG、指标、回放、并发闸 | `orchestrator` `decision` `delegation` |
| 数据主权 | 目录即数据库、记忆沉淀、备份与恢复 | `dataDomain` `memory` `backup` |
| 能力接入 | MCP 客户端与连接器、技能目录与生命周期 | `mcp` `skills` |
| 组织协作 | 编制与责任链（已退役）、上岗门与首日简报（已退役）、叙事化日记 | `diary` |
| 接入面 | HTTP 门面、终端面板、启动装配与持久化 | `http` `tui` `state` |

PRD 共 **59 条需求行**：**P0 26/26 ✅**；非 P0 未闭合 **6 条**（E3.4 MCP 传输、E3.8、E4.9、E4.10、E8.4、E10.2——全部挂仓库外动作或真实规模触发条件；**E9.4 于 2026-10-16 随 V3 签名锚接线翻 ✅**（Active work 247），**E5.4 于 2026-10-15 随 bayjf R2 落地翻 ✅**，Active work 246）。

## 2. 运行时入口总览

| 入口 | 形态 | 规模 | 鉴权 |
| --- | --- | --- | --- |
| 产品入口 `npm run daily` | 一次性进程内装配（无常驻服务、不占端口），`src/daily/cli.ts` 装配 + `src/daily/report.ts` 纯渲染 | 10 个旋钮（`--root` `--agent` `--spec` `--skill` `--params` `--record` `--dataDomain` `--timeout` `--model` `--state`）；一句话 → 意图 → 扇出 → 决策页写回目录；`--spec FILE` 在派发前登记显式技能规格（与 `POST /api/skills` 共用 `src/skills/spec-input.ts` 白名单），是入口侧唯一能声明 `aliases` 的途径；**读回环（v0.38）：派发前查同一 dataDomain 同类技能最近 daily 页，把上次结论与 intentId 打进新页「上一次」行（只读，不进进出站载荷）**；退出码 0/1/2 | 无 bearer：本地目录与本地状态文件就是边界；不带 `--model` 时指令正文不出本机；`--dataDomain enterprise` 的写回用本地驱动钥签发的 grant（`ZEUS_RSK_KEY`） |
| HTTP 门面 | Fastify 长驻进程，`npm start` | **262 条路由**（11 公开 + 251 bearer） | 公开 11 条（含 `/` 直接返回监督台主页面（默认 chat 视图，不跳转）、`/supervisor` 同页兼容别名、`/board`、`/scheduled` 页面壳，以及三者共用的 `/zeus-tokens.css`；`/metrics` 可选 `ZEUS_METRICS_TOKEN`；`/api/v1/scheduled-webhooks/:promptId` 走独立 `X-Zeus-Scheduled-Webhook-Token` 且未配 `ZEUS_SCHEDULED_WEBHOOK_TOKEN` 时 404 不挂载）；其余同一 bearer 或 memory service token（`/api/mcp` 双身份） |
| 终端面板 TUI | `npm run tui` | 16 类命令（`COMMAND_HELP` 条目数＝`DeckCommand` kind 数，2026-10-11 现测；原写 17 与两种口径都对不上，无从复现，改为可测数。本批 +1：`b<n>` 恢复已吊销行）；**在途意图思考态面板**（S15 V3，2026-10-12：随轮询消费 `GET /api/active-intents`，逐意图显示 running/needs-operator 状态、分支 waiting/thinking/settled、N/M 就绪与截断增量预览，预览带「预览·非结论」标注、落定即清除） | `ZEUS_INTERNAL_TOKEN`（env）——**`--token` 被显式拒绝**：命令行秘密在 `ps` 与 shell 历史里可见（`src/tui/cli.ts:52-52 #token`；原台账此格误写为 `--token`，见审计报告 §10 B-37） |
| Zeus Web 界面（方案 A v1.23） | `web/supervisor/index.html`（`GET /` 由内核直接托管，静态默认 chat 视图；`GET /supervisor` 为同页兼容别名） | 监控（内核状态/指标+决策后端徽章/名册含吊销·恢复治理/审计时间线+过滤/并发趋势（前端 3s 采样）+ **持久指标史（`/api/metrics/history`，跨重启）** + **协作聊天指标（`/api/v1/chat/metrics`，CHAT-TG-07）**+ **成本闸门账户（`/api/cost`，E6.5：窗口累计/上限/自启动拒绝计数，未配置与端点未挂载分别如实文案）**+ **访问判定探针（`/api/domains/access` 干跑：dataDomain/主体/类型/级别/租户 → 允许 or 拒绝+detail，不触域内容）**）/ 意图派发+作战室（详情/SSE 实时/DAG/取消/决策回放/结果责任链/**Trace 树（`/api/intents/:id/trace`，S6 只读投影，404 静默隐藏）**）/ 裁决 / 授权 / 组织（**操作者写面（v1 organizations/teams/employees）：新建组织/团队/员工、编辑团队/员工（权限/汇报链/停用/运行时/技能/并发），显式表单 + 二次确认，不做拖拽；写权限仍由服务端 `zeus:org:write` 兜底** + 员工档案行内展开 + **带教台账**：`/api/mentorships` 开设/记课/评估/终止）/ 目录（技能+连接器可驱动面；技能行**版本史展开**（`/api/skills/:id/versions`）；**6.19 显式规格注册技能表单**（`#skillRegisterForm` → `POST /api/skills`：id/name/version/description 必填，可选 domain/tags/aliases/permissions/dependencies/inputs/outputs，注册后清空并刷新目录）；**6.20 技能组队解析**（`#skillTeamForm` → `POST /api/skills/team`：必需技能 id 逗号/换行分隔，逐槽展示提供方与 可自动分配/有歧义/缺失 三态徽标 + 汇总））/ **记忆（E8.5：汇总/事实/事件/混合检索/按 run 回放/遗忘台账/完整性，dataDomain 维度，事实无公开写入口；**6.21 擦除表单**（`#memoryEraseForm` → 准备 + 二次确认 → `POST /api/memory/retract` 撤回 factIds / `POST /api/memory/forget-subject` 按主体遗忘，原因与操作者必填，成功刷新全部读数）；**6.22 会议只读视图**（`#view-meetings`：列表（状态/轮次/发言数/裁决数）+ 详情（发言/主张/证据/反驳/裁决）+ 纪要 .md 下载，读 `GET /api/v1/meetings` 三路由，写操作仍走 bearer API/CLI）；**6.23 评测运行只读视图**（`#view-evals`：列表（时间/套件/模型/判定模型/用例/通过/失败/阻断/告警）+ 详情（元信息 + 分类统计 + 失败检查），读 `GET /api/v1/eval-runs`，无写调用））**/ 连接；v1.1 派发作战室+SSE、v1.2 DAG+识别+loading+SSE 重连、v1.3 审计过滤+趋势+徽标全局刷新+历史回写、v1.4 回放+责任链+组织+目录+名册治理+决策徽章、v1.5 i18n zh-CN/en+light/dark 主题+统一确认对话框、v1.6 审计独立视图+技能治理写操作（方案 B 首批增量）、v1.7 思考态流式呈现、v1.15 持久指标史、v1.16 带教台账、v1.17 连接器可驱动面（声明/握手/调用，监督台不再只读）、v1.18 组织成员移除（DELETE /api/org/departments/:id/members/:agentId 操作者面补齐，反向覆盖闸门入库）、v1.20 M7 slice 4 第一批：trace 树 / 技能版本史 / 首日简报 / 访问判定探针四个此前三面无人读的 GET 面补上读者（READ_API_ONLY 10 → 6，剩记忆六面）、**v1.22 侧栏「定时任务」视图（`/scheduled?embed=1` 嵌入，切走不销毁）+ 内核托管与同源自动连接**、**v1.23 组织写面（新建组织/团队/员工 + 编辑团队/员工，操作者权限口径见 `docs/ui-surfaces.md` §9）** | 同源托管：`/supervisor` 响应注入 `__ZEUS_SUPERVISOR_CONN__`（令牌来自进程自身），地址取 `location.origin`，不再手填也不再需要 CORS 白名单；从 `file://` 或外部静态站打开时仍回退到 localStorage + `ZEUS_CORS_ORIGINS` |
| 备份 CLI | `npm run backup` | 4 子命令 | 口令 env / key-file |
| 库公共面 | `import 'zeus'` | **135 条 export 语句**（构建产物运行时 276 个导出，2026-12-08 触发器批实测） | 不适用 |
| MCP 服务端 | `src/dataDomain/mcp-stdio.ts`（dataDomain 面）、`src/mcp/runtime-tools.ts`（G6 内核工具面，`POST /api/mcp`） | dataDomain 面：3 资源模板 + 3 工具（检索/读取/**凭证受控写入**）；内核工具面：2 只读工具（`memory.recall` token 绑定 namespace、`traces.query` 仅 operator token，透传 TracePort §5 查询），无写工具（remember/forget 留在 HTTP 消费面） | 宿主预授权目录 / bearer 或 memory service token |
| 脚本 | `scripts/` | **46 个**（`ls scripts/*.mjs` 现测；2026-12-25 新增 `e2e-scheduled.mjs`（定时任务链隔离 E2E：真实 serve + 临时 SQLite + PATH 上假 `doubao` CLI，cron 每分钟到点 → runner tick → exec → run 行 → 导出 → 重启持久化，21 条断言，`npm run e2e:scheduled`，约 5–35s）；2026-12-20 新增 `e2e-chat-acp.mjs`（聊天 ACP 超时隔离 E2E：真实 serve + 临时 SQLite + PATH 上假 `codebuddy` ACP 夹具 `scripts/fixtures/fake-acp-cli.mjs`，20 条断言覆盖正常流式 / 挂起 initialize 30s 管理超时 / 31s 慢 prompt 豁免 / 3s 整轮墙钟超时，`npm run e2e:chat-acp`，约 66s）与 `repin-doc-anchors.mjs`（文档代码锚点重钉：对 docs/ 与 handoff.md 里 `path:lines #word` 形式的锚点，找出区间已不含校验词的，定位校验词后原地改写区间；`npm run doc:anchors` 只报告（有漂移退出码 1），`npm run doc:anchors:write` 写回；校验词已不存在、只在 400 行外出现或短路径多候选时不改，列入 needs a person）；上一批新增 `e2e-employee.mjs`（employee 执行面 E2E：真实 serve + SQLite + 隔离 worktree，PATH 上的假 CLI 只替代模型调用，57 条断言覆盖技能扫描/未知技能拒绝/员工派单投影/instruction 拼装顺序/review 结算/position fail-closed/deferred #48 的 no-commit 409 与干净 no-op up-to-date，`npm run e2e:employee`，2026-12-14）；上一批新增 `acceptance-long-session.mjs`（Z-04 长会话验收：24 个独立 `daily` 进程 + 本地确定性 A2A peer，产出 `outputs/z04-long-session/`，退出码 0/1/2，`Z04_ROUNDS` 必须 >= 20，2026-11-24）；`eval-run.mjs`（S7 evals 离线质量回归 runner：读 `evals/cases/` 现行 **31 条十族 eval 集**（决策/介入/选靶/证据/护栏/预算六族 + planning/recovery/streaming/isolation 四族对抗样本，guardrails 族 3 例支持 case 级个人域记忆种子夹具）、逐 case boot 内核 + 脚本化执行 Agent、喂纯函数评分器、JSON 报告 + 基线 diff，`--comment-out` 另出 PR 评论体（固定标记幂等，退出码判定前写出），`npm run evals`，2026-10-10 Active work 189/206/211、2026-10-12 Active work 221）；`ci-pr-comment.mjs`（S7 V3 PR 评论幂等发布器：读 `GITHUB_EVENT_PATH` 取 PR 编号，按标记 GET→PATCH/POST，非 PR 事件/无令牌/API 失败均 warn + exit 0 不翻转门禁，2026-10-12 Active work 221）；本批（Active work 254/255/257）新增 `bench-gate.mjs`（容量门禁：正确性硬闸 + 延迟/吞吐相对 `capacity-baseline.json` ±30% 红 / ±15% 告警、无指纹建档模式 exit 0，`npm run bench:gate`，2026-10-19 Active work 254）、`verify-image.mjs`（评审镜像四件套脚本化：容器内 healthy / `/data/rsk.key` 0600 node:node / SIGTERM 落盘 `runtime-state.json` 0600 非空 / 重启 `runtime-state-restored` / 名册验签 ×2（公开端点 `/api/roster/public`），实测 11/11 PASS，2026-10-19 Active work 255）、`probe-dataDomain-search.mjs`（deferred #10 一次性探针：2 万文件 DataDomain 造数 + 默认 `maxItems=5000` 截断/调大全量双配置 connect/search 计时，实测 P50 7.1ms 未触发、条目留档，2026-10-19 Active work 257）；上一记 18 个并补记早期漏登的 `bench-capacity.mjs`（容量五场景 harness，`npm run bench:capacity`，--json/--reps/--farm/--delay-ms/--cap opt-in）；再上新增 `check-prd-status-body.mjs`（deferred #28 状态列 vs 正文冲突候选检测器，不入 CI、评审每轮带校准样例跑，2026-10-07 Active work 143）；更早原记 8 个，漂移的 5 个是 `verify-runtime-reliability` / `verify-decision-backend` / `verify-execute-delegation` / `verify-intent-recognize` / `verify-tui-recognize`，见 §10 C-26） | 不适用 |

### 2.1 HTTP 路由（262 条：11 公开 + 251 bearer/session；2026-12-29 CHAT-V2 M3 CHAT-UP-04 新增 2 条 `POST /api/v1/chat/conversations/:id/upgrades/:upgradeId/confirm` 与 `POST /api/v1/chat/conversations/:id/upgrades/:upgradeId/cancel`（task_group owner 显式确认表单创建 pending Org Task 或取消请求；默认不自动派发）；2026-12-29 CHAT-V2 M3 CHAT-UP-01 新增 1 条 `POST /api/v1/chat/conversations/:id/upgrades`（task_group owner 通过 principal session + CSRF 发起结构化升级请求，kind=meeting|decision|execution，必填来源 messageIds/rationale/idempotencyKey，落来源快照与升级台账，重复同请求返回同对象）；2026-12-29 CHAT-V2 M2 CHAT-TG-07 新增 1 条 `GET /api/v1/chat/metrics`（`zeus:chat:read`，仅 operator/hub/service 读取协作聊天持久投影快照，含 humanMessages/inbox/queue/triggers/turns/search/upgrades，不返回消息正文）；2026-12-29 CHAT-V2 M2 CHAT-TG-03 新增 1 条 `POST /api/v1/chat/conversations/:id/agent-turns`（显式触发任务群 agent turn，principal session + CSRF，仅 active agent 成员；支持 `triggerMessageId`/`clientRequestId`）；2026-12-29 CHAT-V2 M2 CHAT-TG-01 新增 3 条 `GET`/`POST /api/v1/chat/conversations/:id/members` 与 `PATCH /api/v1/chat/conversations/:id/members/:employeeId`（task_group 成员列表、人类/Agent 添加、角色/状态/策略更新，仅 active member 可读、仅 owner 可写）；2026-12-29 CHAT-V2 M1 新增 10 条：4 条本地认证、2 条 principal 管理、3 条 human employee 绑定管理、1 条 Human DM 已读；2026-12-29 CHAT-UX-04 新增 1 条 `GET /api/v1/chat/messages/search`（`zeus:chat:read`，跨会话消息片段搜索；q 1–200 字符、limit 1–100 默认 20，可选 conversationId/role/from/to；返回 snippet、matchCount、会话元数据与 hasMore；非法 400 `CHAT_MESSAGE_SEARCH_INVALID` / 未知会话 404 `CONVERSATION_NOT_FOUND`）；2026-12-26 6.18 新增 1 条 `GET /api/v1/chat/conversations/:id/export`（`zeus:chat:read`，会话 Markdown 导出，全量历史升序；400 `CHAT_EXPORT_FORMAT_INVALID` / 404 `CONVERSATION_NOT_FOUND`）；2026-12-26 6.17 新增 1 条 `GET /api/v1/chat/conversations/:id/messages/search`（`zeus:chat:read`，会话内消息片段搜索；q 1–200 字符、limit 1–100 默认 20，只回 snippet + matchCount；400 `CHAT_MESSAGE_SEARCH_INVALID` / 404 `CONVERSATION_NOT_FOUND`）；2026-12-25 6.15 新增 1 条 `GET /api/v1/org/skill-catalog`（`zeus:org:read`，员工技能目录只读面）；2026-12-16 T0-M9 办公室对话批新增 8 条 `/api/v1/chat/*`（员工列表/技能目录/会话/消息）与 2 条卡内留言 `GET`/`POST /api/v1/board/tasks/:id/comments` 后以 `tests/doc-consistency.test.ts` 实测收口；2026-12-18 T0-M10a a4 新增 1 条 `GET /api/v1/chat/turns/:turnId/events`（轮次真流式 SSE），T0-M10a a5 新增 1 条 `POST /api/v1/chat/turns/:turnId/permissions/:permissionId/answer`（权限卡最小应答通路），T0-M10b b1 新增 1 条 `POST /api/v1/chat/turns/:turnId/cancel`（停止运行中的轮次），T0-M10b b2 新增 1 条 `POST /api/v1/chat/turns/:turnId/retry`（重试已结算的轮次），T0-M10c 新增 1 条 `POST /api/v1/chat/conversations/:id/workspace`（切换工作区：仅空闲、仓库限 `ZEUS_WORKSPACE_ALLOWED_REPOS`、重开 session generation 并清空本会话授权），T0-M10a a5 新增 1 条 `DELETE /api/v1/chat/conversations/:id`（删除空闲会话：运行中 409 `CHAT_CONVERSATION_RUNNING`，私有工作区清理、仓库目录不删）；此前 2026-12-15 P4-01 新增 `/scheduled` 页面壳与 8 条定时任务路由；2026-12-25 6.5（P4-38）新增 2 条 `POST /api/v1/scheduled-prompts/:id/deliveries/cancel` 与 `POST /api/v1/scheduled-prompts/:id/deliveries/:deliveryId/cancel`（取消排队投递））

量法：`src/http/server.ts` 里 `app.<verb>('<path>'` 的注册数（每条注册一路由，无重复注册；`tests/doc-consistency.test.ts` 已把本行与下表之和钉成断言，故三个数字不会再各自漂移）。

公开面（始终挂载；除 `/metrics` 的可选 scrape token 外无鉴权）：

| 方法 | 路径 | 用途 |
| --- | --- | --- |
| GET | `/healthz` | 存活探针（status/version/ts，无业务信息） |
| GET | `/metrics` | Prometheus 文本抓取面（design-observability §6）：与 `/api/metrics` 同一快照的 `zeus_*` 投影，供 Tier0 OTel collector 抓取；不依赖 `ZEUS_INTERNAL_TOKEN`，可选 `ZEUS_METRICS_TOKEN` 单独设闸 |
| GET | `/api/roster/public` | 已签名公开名册快照，离线可验 |
| GET | `/api/roster/keys` | 名册根公钥（JWKS + SPKI PEM + 指纹），供第三方验签 |
| GET | `/api/audit/summary` | 治理活动公开摘要（按 decision 聚合计数 + 时间窗，零明细字段） |
| POST | `/api/v1/scheduled-webhooks/:promptId` | 定时任务入站 webhook（P4-27；**仅当配置 `ZEUS_SCHEDULED_WEBHOOK_TOKEN` 时挂载**，用独立请求头 `X-Zeus-Scheduled-Webhook-Token` 认证，必填 `Idempotency-Key`） |
| GET | `/board` | 交付看板页面壳（单文件 HTML，无数据；页面内 API 走 bearer，或在配了 hub 身份时走签封会话 cookie） |

内部面（全部 `requireBearer`，未配 `ZEUS_INTERNAL_TOKEN` 时整组不挂载）：

| 组 | 条数 | 代表路由 |
| --- | --- | --- |
| 名册与执行 Agent | 4 | `GET /api/roster`、`POST /api/executors`、`DELETE /api/executors/:name`、`POST /api/executors/:name/reinstate` |
| 意图与编排 | 18 | `POST /api/intents`、`POST /api/intents/recognize`（E2.6）、`GET /api/intents/:id`、`POST /:id/cancel`、`GET /:id/dag`、`GET /:id/events`（SSE）、`GET /api/active-intents`（S15 V3：在途意图 StreamView 投影，供无 SSE 客户端的轮询面）、`GET /api/cost`（E6.5：成本闸门账户——窗口花费/配置上限/自启动拒绝计数，只出聚合）、`GET /:id/replay`、`GET /:id/trace`（S6 V2 只读 trace 树）、`POST`/`GET /api/watches`、`GET`/`DELETE /api/watches/:id`、`POST /api/watch-tick`（自托管 P1：watch 登记/读/撤销 + 调用方驱动 tick）、`GET`/`POST /.well-known/agent-card.json`（deferred #19 入站 A2A：公开卡片 + bearer 保护 JSON-RPC tasks/send 落意图面）、`POST /api/a2a/push-notifications`（E4.11：bearer 保护回调端点，taskId+状态幂等，回调落审计链与意图面/E6.1 队列） |
| 监督台 | 7 | `GET /api/escalations`、`GET /:id`、`POST /:id/approve`、`/reject`、`/approve-resume`、`/resolve`、`/approve-contract`（自托管第 5 步：批准委托越限项 = 签新契约并换绑 watch） |
| 指标与状态 | 6 | `GET /api/metrics`、`GET /api/metrics/history`（S6 V3 指标史只读）、`GET /api/state`、`GET /api/audit`、`GET /api/v1/traces`（TracePort v1 D-5：跨意图 trace 查询——agent/时间窗/成本区间/trace_id 过滤 + 汇总，JSONL 导出索引上的只读面）、`GET /api/v1/eval-runs`（design-evals W4-2：eval run 查询——suite/模型/时间窗/run_id 过滤，JSONL runs 存储索引上的只读面） |
| 记忆 | 14 | `/api/memory/{events,facts,replay,recall}`、`/retract`、`/forget-subject`、`/retractions`、`/integrity`、`/snapshot`、`/reconcile`、跨 agent 消费面 `POST /api/v1/memory/{recall,remember,forget}` + `GET /api/v1/memory/counts`（MemoryPort v1 §7：`ZEUS_MEMORY_SERVICE_TOKENS` 在场才挂载，每个 token 绑定一个 namespace） |
| 日记 | 3 | `GET /api/diary`、`GET /api/diary/export`、`POST /api/diary/generate` |
| 技能与带教 | 14 | `/api/skills` 目录与版本、`install`/`uninstall`/`deprecate`/`harden`/`team`、`/api/mentorships` 全生命周期 |
| 连接器 | 10 | `/api/connectors` 声明/连接/吊销、`POST /api/connectors/:id/tools/:name/call`、`GET`/`POST /mcp`（E3.4 streamable HTTP：公开元信息 + bearer 保护 JSON-RPC 喂同一 dataDomain handler，`x-zeus-dataDomain-actor` 会话级 actor）、`GET`/`POST /api/mcp`（G6 内核工具面：公开元信息 + bearer/memory service token 双身份 JSON-RPC，只读 `memory.recall`（token 绑定 namespace）与 `traces.query`（仅 operator token），无写工具） |
| 数据域与跨域 | 12 | `GET /api/domains`、`GET /api/domains/access`、`POST`/`DELETE /api/domains/grants`、`POST /api/dataDomain/write-grants`、`POST /api/execution-delegations`、`POST`/`GET`/`GET :id`/`DELETE /api/delegation-contracts`（自托管第 5 步：有界委托契约签发/读/撤销）、域断开与租户重定向 |
| 决策后端 | 3 | `GET /api/decision`、`GET /api/decision/ping`（L3）、`POST /api/decision/test`（L4） |
| 会议 API v1 | 8 |  `GET`/`POST /api/v1/meetings`（列会/开新会）、`GET /api/v1/meetings/:id`、`POST /api/v1/meetings/:id/utterances`（发言，规则复用 `src/meeting/protocol.ts`：第 1 轮只许提案、反驳须带证据并指向真实主张）、`POST /api/v1/meetings/:id/advance`（轮次推进）、`POST /api/v1/meetings/:id/decision`（唯一决策入口，必须有人类 `by` 与 rationale）、`GET /api/v1/meetings/:id/markdown`（纪要投影，`text/markdown` 下载）、`POST /api/v1/meetings/:id/proposals`（第 1 轮批量提案，claim id 由 API/convene 分配，空提案记 skipped）；未装配 meetingsStore 时整组不挂载；决策权仍只在人类侧，API 只是 console 的写入口；**6.22** 三条读路由（列表/详情/纪要 md）由监督台「会议」只读视图驱动，写路由仍 `HTTP_ONLY` 走 bearer API 或 CLI `npm run meeting` |
| 决策 API v1 | 10 |  `POST /api/v1/decisions`（创建即按分级处理）、`GET /api/v1/decisions`（domain/status 过滤）、`GET /:id`、`POST /:id/approval`（approve/reject）、`GET /:id/replay?format=json\|text`、`GET`/`PUT /api/v1/policy`（版本化策略，T-M1-06：分级生命周期/SLA 超时/幂等去重，未装配 decisionService 时整组不挂载）、`GET`/`POST`/`DELETE :id` `/api/v1/decision-webhooks`（决策生命周期事件推送订阅，HMAC 签名/幂等键/有限退避，仅装配 webhook registry 时挂载，secret 永不下发；0005 迁移后订阅落盘 SQLite，重启恢复；内存模式另可经 `ZEUS_WEBHOOK_SUBSCRIPTIONS_FILE` 以 JSONL 落盘（0600、启动 readBack、DELETE 同步落盘、畸形行拒启），设了 `ZEUS_DB_FILE` 则忽略） |
| Apollo 控制面 | 51 | `POST`/`GET /api/v1/apollo/tasks`、`GET /api/v1/apollo/metrics`、`GET /api/v1/apollo/repos`、`GET`/`PATCH`/`DELETE /api/v1/apollo/tasks/:id`、`POST /api/v1/apollo/tasks/:id/{cancel,provision,release}`、`GET /api/v1/apollo/tasks/:id/{runs,handoffs,budget,export,pipeline}`、`POST /api/v1/apollo/tasks/:id/pipeline/{execute,dag,approve,reject,retry,rerun}`、`GET/POST /api/v1/apollo/tasks/:id/coordinator{,/plan,/apply}`、`POST /api/v1/apollo/tasks/:id/parallel/execute`、`POST /api/v1/apollo/tasks/:id/final-lane`、`GET /api/v1/apollo/runs/:runId`、`GET /api/v1/apollo/runs/:runId/events`、`POST /api/v1/apollo/runs/:runId/{accept,reject}`（apollo→zeus 迁移 P0：组织任务事实源 + run 证据 + 人工 review 门）、Roles/Teams/Profiles CRUD 与 resolve/test、role templates（`src/http/apollo-control-v1.ts`）；**休眠面开关（6.12）**：仅 `/api/v1/apollo/repos` 与 `/api/v1/apollo/runtimes` 常挂（页面读函数，不触 stores），其余 49 条（`/api/v1/apollo/tasks/*`、`/api/v1/apollo/runs/*`、`/api/v1/apollo/metrics` 与 roles/teams/profiles/role-templates）由 serve 仅在 `ZEUS_APOLLO_CONTROL=1` 时装配（默认不挂载，代码保留；静态普查仍计 51） |
| 交付看板 | 15 | `GET /board`（服务端单文件六列看板页）、`GET /api/v1/board/participants`、`GET`/`POST /api/v1/board/tasks`、`GET`/`PATCH`/`DELETE /api/v1/board/tasks/:id`、`POST /api/v1/board/tasks/:id/{move,run,sync}`、`GET /api/v1/board/tasks/:id/artifacts`、`GET /api/v1/board/tasks/:id/artifacts/:name`、`POST /api/v1/board/tasks/:id/review/{accept,reject}`（apollo 产品面回归：六态交付卡 + org 执行臂 + `zeus board` CLI；持久化 `board_tasks`，迁移 0014；纯映射层 `src/http/board-v1.ts`；2026-12-15 起两条：worker 收敛时 `onSettled` 主动把 org task 投影回卡（不再等页面加载），建卡不传 `organizationId` 时按 assignee 员工 org → 进程默认组织解析，不再留空导致卡在页面上不可见） |
| 办公室对话 | 26 | `GET /api/v1/chat/employees`（可对话的 agent 员工 + 运行时清单；每员工 `chatEnabled` + `chatDisabledReason`，`acpRuntimes` 能力位；允许清单 `ZEUS_CHAT_ALLOWED_RUNTIMES` 三态：未设置=doubao,codebuddy、`*`=注册表全量、空串=fail-closed 启动告警）、`GET /api/v1/chat/skills`（员工技能目录，供输入框 `/` 弹层）、`GET`/`POST /api/v1/chat/conversations`、`GET`/`PATCH /api/v1/chat/conversations/:id`、`GET`/`POST /api/v1/chat/conversations/:id/messages`（一轮对话；并发 409；失败以 system 消息落库；写接口校验 runtime ∈ 清单否则 400 `CHAT_RUNTIME_NOT_ALLOWED`；持久化 `conversations`/`messages`，迁移 0031；纯映射层 `src/http/chat-v1.ts` + 执行器 `src/core/org/chat-turn-exec.ts`）、`GET /api/v1/chat/turns/:turnId/events`（轮次真流式 SSE；`status`/`delta`/`done`/`error`/`: ping`，快照 + 增量重连，写库节流）、`POST /api/v1/chat/turns/:turnId/permissions/:permissionId/answer`（权限卡最小应答通路，落库 `answered`/`cancelled`）、`POST /api/v1/chat/turns/:turnId/cancel`（停止运行中的轮次：落 `cancel_requested`、挂起权限卡全部回 `cancelled`、ACP 发 `session/cancel` 并在宽限期后杀进程；非运行中 409 `CHAT_TURN_NOT_RUNNING`、未知 404 `CHAT_TURN_NOT_FOUND`）、`POST /api/v1/chat/turns/:turnId/retry`（重试已结算的轮次：不新建 user 消息，同 turn 下 `attempt+1` 再跑、上一 attempt 正文留作历史；仅 failed/cancelled/interrupted 可重试，其余 409 `CHAT_TURN_NOT_RETRYABLE`，会话已有运行轮 409 `CHAT_TURN_IN_PROGRESS`，未知 404 `CHAT_TURN_NOT_FOUND`）、`POST /api/v1/chat/conversations/:id/workspace`（T0-M10c 切换工作区：仅空闲会话；目标仓库必须在 `ZEUS_WORKSPACE_ALLOWED_REPOS` 内否则 400 `CHAT_WORKSPACE_NOT_ALLOWED`；成功关闭旧会话代次、清空会话级权限授权、写一条 system 消息；私有临时目录默认 cwd，迁移 0036）、`DELETE /api/v1/chat/conversations/:id`（T0-M10a a5 删除空闲会话：运行中/排队中 409 `CHAT_CONVERSATION_RUNNING`；应用层事务删四层行，成功后清理私有工作区目录、仓库绑定目录绝不触碰）；6.16 消息游标分页：`GET /api/v1/chat/conversations/:id` 与 `GET /api/v1/chat/conversations/:id/messages` 支持 `limit`(1–100)/`before`（消息 id），返回 `nextBefore`+`hasMore`，不传保持旧全量；监督台「加载更早消息」；6.17 会话内消息搜索：`GET /api/v1/chat/conversations/:id/messages/search`（`zeus:chat:read`，q 1–200 字符、limit 1–100 默认 20，只回 snippet + matchCount + hasMore，非法 400 `CHAT_MESSAGE_SEARCH_INVALID` / 未知会话 404 `CONVERSATION_NOT_FOUND`）；监督台搜索框 + 命中面板 + 点击回溯游标高亮；6.18 会话导出：`GET /api/v1/chat/conversations/:id/export`（`zeus:chat:read`，`text/markdown` + UTF-8 `content-disposition`，`format` 缺省 markdown，非法 400 `CHAT_EXPORT_FORMAT_INVALID`、未知会话 404 `CONVERSATION_NOT_FOUND`，全量历史按时间升序）；监督台会话头部「导出」按钮；**CHAT-UX M0/P0（2026-12-29）**：跨会话搜索 `GET /api/v1/chat/messages/search`（范围/角色/日期过滤、会话元数据、上一处/下一处、点击先开会话再定位、`Cmd/Ctrl+K`）；P0 将长 Agent 回复由单行折叠调整为默认约 4 行预览，支持手动展开/折叠、搜索目标自动展开；保留桌面用户消息 rail（hover/focus 预览）与移动端 sheet。会话列表新增员工身份、最后消息预览与运行状态；侧栏改为跨员工最近会话，员工选择移入新对话弹层；头部技术配置收进设置面板，搜索默认收起；**CHAT-V2 M1（2026-12-29）**：新增 `POST /api/v1/chat/conversations/:id/read`（active member 按 `seq` 推进已读），Human DM 复用会话/消息表，principal-only 发送、`clientMessageId` 幂等、delivery/未读数、对象级授权与零 runtime；0046 迁移兼容旧 Agent DM；**CHAT-V2 M2 CHAT-TG-01（2026-12-29）**：`POST /api/v1/chat/conversations` 支持 `kind=task_group`（必须绑定同组织 Board Card 或 Org Task 锚点、一锚点一 active 主群、发送者须为 active human owner）；`GET /api/v1/chat/conversations/:id/members`、`POST /api/v1/chat/conversations/:id/members`、`PATCH /api/v1/chat/conversations/:id/members/:employeeId`（owner 仅可管理成员/策略；保留至少一 active human 与 owner）；human 消息落库且仅向 active human 投递、不触发 Agent runtime；0047 迁移保留 0046 成员数据并支持空 `principal_id` Agent 成员与 `policy`；**CHAT-V2 M2 CHAT-TG-02（2026-12-29）**：消息支持 `replyToMessageId` 与任务群确定性 `@name/@staffId` 提及解析（`staffId` 优先、重名/未知/跨组织/非成员拒绝、重复去重、邮箱忽略），新增 `chat_message_mentions` 表与 0048 迁移；**CHAT-V2 M2 CHAT-TG-03（2026-12-29）**：任务群 human 消息按 `manual/mention/reply` 触发 active agent（agent 消息不触发；reply 仅沿人类回复链匹配最近 agent 作者），human 消息先落库且 runtime 不可用不影响发送；新增 `POST /api/v1/chat/conversations/:id/agent-turns` 显式手动触发（principal/CSRF、trigger 必须 human 消息、支持 `clientRequestId` 幂等），审计 `chat-agent-turn-requested`，0049 迁移为 chat_turns 增加 `trigger_message_id`/`trigger_policy`；**CHAT-V2 M2 CHAT-TG-04（2026-12-29）**：同 conversation+agent 同时最多一个 running turn（不同 agent 可并发），同一 agent 后续触发进入有界 FIFO（同 agent 活跃+排队默认上限 5，第 6 个触发返回 `AGENT_QUEUE_FULL`，自动触发时人工消息仍 201 落库并在 `triggerErrors` 上报错），queued turn 支持取消、重启恢复与迟到帧隔离，Memory/SQLite 对齐 queued turn 查询与 trigger 字段持久化；**CHAT-V2 M2 CHAT-TG-05（2026-12-29）**：`chat-context-projection` 纯函数按固定规则装配任务锚点/参与者/回复链/mention/上次参与后 human 窗口（默认 30 条，超出按 messageId 范围摘要）、默认 12k 字符预算、敏感脱敏与排除原因审计；task_group turn 只接收投影块（不含原始历史），persist `projection_version/projection_json`，ACP 每轮新开 session generation；无新增路由（258），迁移 0050；**CHAT-V2 M2 CHAT-TG-06（2026-12-29）**：任务群 UI 与移动端（头部锚点/参与者/Agent 运行排队文本状态、群信息/新建任务群弹层、策略切换/加移成员/手动触发、`@` 提及按 staffId 插入、回复条/引用、principalApi 发送即时显示与队列反馈、principal SSE、rail 与搜索联动，≤760px bottom sheet / 触控 ≥44px；无新路由/迁移/env）；**CHAT-V2 M2 CHAT-TG-07（2026-12-29）**：`GET /api/v1/chat/metrics`（humanMessages/deliveryLatency、inbox、queue、triggers、turns failureRate、search 延迟窗口、upgrades M3 前返回 null）与监督台「协作聊天指标」面板；turn 控制/SSE 对象级授权、task_group retry 按 turn.employeeId、投递故障同 clientMessageId 重试幂等补投、非队列触发异常返回 `AGENT_TRIGGER_FAILED`、审计仅 JSON ids；无新迁移/env，路由 258 → 259；**CHAT-V2 M3 CHAT-UP-01（2026-12-29）**：`POST /api/v1/chat/conversations/:id/upgrades` 升级请求模型（owner + principal/CSRF；kind/messageIds/rationale/idempotencyKey；来源快照与 0051 台账，幂等重复 200/冲突 409，审计 `chat-upgrade-created` 仅 ids）；**CHAT-V2 M3 CHAT-UP-02（2026-12-29）**：kind=meeting 升级调用现有 Meeting 能力并把来源消息映射为第 1 轮 proposal claims（evidence 回指 chat conversation/message），Meeting 落共享 MeetingStore、`chat_conversation_links(kind=meeting, role=context)`、upgrade completed/targetObjectId；失败 failed 可同 key 重试；会话 GET 带 links/upgrades；Meeting 保持有界轮次与人类唯一决策权；**CHAT-V2 M3 CHAT-UP-03（2026-12-29）**：kind=decision 升级要求显式 chosen/rejected 与 rationale（仅 owner；缺 rationale/空/重叠 400），写回现有 DecisionService（intent=chat-decision，D1 审批后 decided）与 MemoryStore（确定性 claim 事件 + consolidate，predicate=chat-decision，来源 refs 齐全），写 chat_conversation_links(kind=decision, role=context)；失败 failed/CHAT_UPGRADE_DECISION_FAILED 或 CHAT_UPGRADE_DECISION_WRITEBACK_FAILED 可见且不改源消息/会话状态，同 key 重试恢复；迁移 0052 decision_json；**CHAT-V2 M3 CHAT-UP-04（2026-12-29）**：新增 `POST /api/v1/chat/conversations/:id/upgrades/:upgradeId/confirm`（owner 显式确认表单创建 pending Org Task，幂等复用，不自动派发）与 `POST /api/v1/chat/conversations/:id/upgrades/:upgradeId/cancel`（取消不创建任务），迁移 0053 execution_json |
| 定时任务 | 11 | `GET`/`POST /api/v1/scheduled-prompts`、`GET`/`PATCH`/`DELETE /api/v1/scheduled-prompts/:id`、`POST /api/v1/scheduled-prompts/:id/run`、`GET /api/v1/scheduled-prompts/:id/runs`（运行历史）、`GET /api/v1/scheduled-prompts/:id/runs/:runId/export`（单次结果导出为 .md）、`POST /api/v1/scheduled-prompts/parse`（自然语言时间试算，不落库）、`POST /api/v1/scheduled-prompts/:id/deliveries/cancel`（取消该任务全部排队投递）、`POST /api/v1/scheduled-prompts/:id/deliveries/:deliveryId/cancel`（取消单条排队投递）（到点直接出文本答案、不建卡；页面壳 `GET /scheduled` 公开，数据面 bearer；失败按八类归类——限流／鉴权／超时／运行时缺失／空输出／异常退出／中断／未知，`failure_kind` 随迁移 0030 落库，`/runs` 下发 label 与处置建议，失败 run 可从历史点开详情并导出 .md；**触发模型 v2**：任务可带 `triggerKind`（`schedule` 默认 / `event` / `webhook`）与 `eventName`，事件名取自封闭目录 4 项（`board.task.review`＝进入待评审、`board.task.done`＝完成、`board.task.started`＝进入进行中、`board.task.blocked`＝进入阻塞，`backlog`/`todo` 不触发、无组织卡不发事件），事件与 webhook 任务不需要时间且 `nextRunAt` 恒为空，列表接口下发事件目录供控制台选择，未知事件名 400，迁移 0039 落 `trigger_kind`/`event_name`；**入站 webhook**：独立公开端点 `POST /api/v1/scheduled-webhooks/:promptId`（`ZEUS_SCHEDULED_WEBHOOK_TOKEN`，未配置不挂载），必填 `Idempotency-Key` 以 `webhook:<key>` 落 `scheduled_prompt_runs.window_key` 并由迁移 0041 部分唯一索引兜底，重复 key 200 duplicate，忙 409 `SCHEDULED_PROMPT_RUNNING`，停用 409 `SCHEDULED_PROMPT_DISABLED`；**运行生命周期**：run 行在运行时开始就落库（`status='running'`），结束后结算为 `done`/`failed`（迁移 0040 落 `status` 与任务行的 `running_since`），三条触发路径（定时／事件／手动）统一；进程重启把遗留的 `running` 行归为 `failed`/`interrupted`（boot reconcile）；运行中的 run 不可导出（409 `SCHEDULED_RUN_RUNNING`），控制台显示「运行中」并在有任务在跑时自动轮询；**同一任务同时只跑一个**：手动跑撞上正在跑的任务返回 409 `SCHEDULED_PROMPT_RUNNING`，定时路径这一轮跳过（窗口仍开着，下个 tick 补上）；事件路径改入迁移 `0042` 的 SQLite 持久队列 `scheduled_event_deliveries`（`UNIQUE(prompt_id, event_key)` 去重），忙时按每任务串行 FIFO 补投不丢弃，按任务最小间隔节流（默认 10s，`minIntervalMs` 注入），每任务未完成投递达 50 上限时新事件显式落 `dropped` 终态行并计入返回 `result.dropped`；投递已在跑（`running`）先退避重试，与进程重启后由 boot reconcile 重排或对齐为 `failed`（`interrupted` 终态 run 绝不自动重放 runtime），终态投递保留 24h 由启动清理；幂等去重未新入队的匹配任务计入 `result.skipped`；**队列可见性（6.4 / P4-37）**：`GET /api/v1/scheduled-prompts/:id/runs` 同响应下发 `deliveries`（最近 N 条、最新在前：`status`/`eventName`/`summary`/`attempts`/`enqueuedAt`/`notBefore`/`settledAt`/`lastError`）与 `pendingDeliveries`，控制台运行历史抽屉渲染「事件投递」区（状态徽标、节流最早时间、丢弃/失败原因），`serve.ts` 在 `handle` 返回 `dropped` 时写 `scheduled-event` warn 日志；无新路由、无迁移；**取消排队投递（6.5 / P4-38）**：投递新增终态 `cancelled`（无迁移），`POST /api/v1/scheduled-prompts/:id/deliveries/:deliveryId/cancel` 取消单条 `queued` 投递（200 `{delivery}`；未知任务/投递 404 `SCHEDULED_PROMPT_NOT_FOUND`/`SCHEDULED_DELIVERY_NOT_FOUND`；非 queued 409 `SCHEDULED_DELIVERY_NOT_CANCELLABLE`），`POST /api/v1/scheduled-prompts/:id/deliveries/cancel` 一次取消全部 `queued` 投递（200 `{cancelled}`），都不打断 `running` runtime；取消后腾出队列容量但 `(prompt_id, event_key)` 去重保持，同一事件发生不会重新入队；控制台投递区的 `queued` 行加「取消」、区头加「取消全部排队」，点击后原地刷新抽屉；路由普查 238 → 240（11 公开 + 229 bearer）；**月度触发（6.7 / P4-40）**：日程新增 `dayOfMonth`（1–31，与 `weekdays` 互斥，迁移 0043 加 `scheduled_prompts.day_of_month`），`每月 X 号 HH:MM` 可被 `parse` 解析（中文数字与「号」/「日」），月内无该日期自然跳过（如 2 月 31 号），`skipHolidays` 只跳法定假日不把调休补班日拉来跑；控制台重复区新增「每月」模式与几号下拉；无新路由；**间隔触发（6.8 / P4-41）**：日程新增 `intervalMinutes`（整除一天的 N 分钟本地网格，与 `weekdays`/`dayOfMonth` 互斥、不看星期与节假日，迁移 0044 加 `scheduled_prompts.interval_minutes`），`每隔 N 分钟 / 每 N 小时 / 每半小时` 可被 `parse` 解析，`fireKey` 用当前本地分钟作窗口键；控制台重复区新增「按间隔」模式与间隔下拉（间隔模式隐藏时间与节假日控件）；无新路由；**cron 表达式（6.9 / P4-42）**：日程新增 `cronExpression`（5 字段 `分 时 日 月 周`，按 prompt 时区本地墙上时钟求值，日/周同时受限取 OR，与 `weekdays`/`dayOfMonth`/`intervalMinutes` 四选一互斥，迁移 0045 加 `scheduled_prompts.cron_expression`），`nextRunAt` 按天最多走 1464 天（覆盖闰日）；控制台重复区新增「Cron」模式与表达式输入框（隐藏时间与节假日控件），行标签 `Cron <expr>`；无新路由）；**跑完通知 webhook（6.10 / P4-43）**：run 结算为 `done`/`failed` 时向每条 active 的决策 webhook 订阅 POST 一条 `type: "scheduled.run"` 的签名通知（复用 `deliverSignedWebhook` 的 HMAC 头与有界重试，`x-zeus-delivery-id = scheduled:<runId>:<status>`，载荷含 `trigger`/`runtime`/`durationMs`/`failureKind`/`error` 截 500/`outputPreview` 截 200），四条结算路径统一接 `onRunSettled` 钩子，notify fire-and-forget fail-soft、无订阅即 no-op；无新路由、无迁移、无新 env）；**6.13 连续失败升级（P4-47）**：同一 prompt 连续 3 次 run 失败（newest-first 只数开头 `failed` 行，四种触发都算，`done`/`running` 清零）时，在同一批订阅上再推一条 `type: "scheduled.failure-escalation"`——只在 streak 恰等于阈值时推一次，幂等键 `x-zeus-delivery-id = scheduled:<firstFailedRunId>:failure-escalation`，载荷带 `consecutiveFailures`/`threshold`/`firstFailedRunId`/`lastRunId`/`failureKind`/`error` 截 500/`runtime`；列表路由每 prompt 带 `consecutiveFailures`（0 时缺省）+ 顶层 `failureEscalationThreshold`，`/scheduled` 行达到阈值显示「连续失败 N 次」徽标；无新路由、无迁移、无新 env）；**6.14 两套定时边界澄清**：本组只含 `ScheduledPromptRunner`（/scheduled 控制台，直接让运行时回答、不建卡不过门）；另一套 `CronOrgScheduler` 属组织 API v1 组（`org_goals`，无控制台，按 UTC 窗口建 org task 走派单与门禁），两者互不相通；`/scheduled` 导语补边界说明（不写对方路由字面量以免被 operator-surface-coverage 误判为控制台驱动）；设计稿 §9.16 |
| 身份与登录 | 13 | `GET /auth/model-hub/login`（跳 hub authorize，state 落签封 cookie）、`GET /auth/model-hub/callback`（换码 → 落地 `zeus_hub_session`，写请求另要 `x-zeus-csrf`）、`POST /auth/model-hub/logout`（清 cookie）、`GET /api/auth/me`（当前身份与 CSRF 半；bearer 调用方回 `kind:operator-token`；未配 `MODEL_HUB_TOKEN` 时这 4 条不挂载）；M1 本地身份 9 条：`POST /api/v1/chat/auth/bootstrap`、`POST /api/v1/chat/auth/login`、`POST /api/v1/chat/auth/logout`、`GET /api/v1/chat/auth/me`、`GET/POST /api/v1/chat/principals`、`GET/POST/DELETE /api/v1/chat/principal-employees`（scrypt 密码哈希、session/CSRF hash、HttpOnly cookie、local owner 创建账号与代绑定） |
| 组织 API v1 | 26 | `POST`/`GET /api/v1/org/organizations`（组织 CRUD，含 :id）、`POST`/`GET /api/v1/org/tasks`（任务进入+按岗位派发，含 :id/dispatch、:id/resume、:id/cancel）、`POST /api/v1/org/policy/thresholds`（D0-D3 阈值版本化配置）、`GET /api/v1/org/experience`、`POST /api/v1/org/experience/:id/promote`、`GET /api/v1/org/sops`（F4.2：规则候选 → 人审提升 → 目录 advisory）、`POST`/`GET /api/v1/org/goals`、`GET`/`PATCH`/`DELETE /api/v1/org/goals/:id`（F5.1：扁平目标登记，无 OKR 层级）、`GET /api/v1/org/goal-templates`（F5.3：内置模板目录）、`POST`/`GET /api/v1/org/teams`、`PATCH /api/v1/org/teams/:id`（phase-2 §5：org 内名唯一）、`POST`/`GET /api/v1/org/employees`、`PATCH /api/v1/org/employees/:id`（phase-2 §5：staffId 自增、org 内名唯一、reportTo 防环；T-M2：未装配 orgService/rosterService 时整组不挂载，纯映射层 src/http/org-v1.ts；**6.14**：`org_goals` 由 `CronOrgScheduler` 每分钟扫 active goal 按 UTC 窗口建 org task（`ZEUS_ORG_SCHEDULER_INTERVAL_MS`，活库 0 行、仅 API 无控制台），与 /scheduled 的 `ScheduledPromptRunner` 互不相通，边界见 design-scheduled-triggers §9.16）；**6.15**：新增 `GET /api/v1/org/skill-catalog`（`zeus:org:read`，注入 `skillCatalogStore` 才挂；员工技能目录只读面 id/name/description/version/tags/status，不吐 instructions；供监督台员工表单勾选，原逗号文本字段退役） |

路由按内核组件可用性分批挂载：同一 token 下，未装配某组件时该组路由不存在。

### 2.2 CLI 与脚本

| 命令 | 形态 | 能力 |
| --- | --- | --- |
| `npm run daily` | 一次性进程入口 | 一句话 → `recognizeIntent` 出意图（默认本地规则，`--model` 才咨询决策后端）→ `fanOut` plan 模式扇出到已注册执行 Agent → 打印决策/立场与 rationale/每个 Agent 的回报与被拒原因/待人工裁决项 → `DataDomain.write` 把**同一页** markdown 写回用户目录 → `saveState()` 落台账；`--agent` 现场注册、`--spec` 现场登记显式规格（含 `aliases`，拒绝即 `exit 2` 未派发）、`--record` 定路径、`--dataDomain enterprise` 只写企业域；**「等你裁决」一节按升级类型逐行给出确实存在的结算路径**（缺参→`approve-resume`、冲突→`resolve`、记忆争议→`approve`、委托越限→`approve-contract`，行内带该条升级项的真实 id），该映射由 `tests/daily-entry.test.ts` 对着已挂载路由集合与 `parseCommand` 双向钉住（Active work 213） |
| `zeus <doctor\|serve\|export\|mcp>` | 顶层 CLI（`bin/zeus.mjs`） | `doctor` 复用 apollo 环境体检 + 连接器 preflight（JSON / `--summary`，`ready` 决定退出码）；`serve` 拉起 `dist/http/serve.js` 并转发 SIGINT/SIGTERM；`export <taskId> [--summary] [--out]` 经 bearer `GET /api/v1/apollo/tasks/:id/export` 导出任务证据，summary 兼容 `acceptedRuns`；`mcp` 启动 stdio MCP bridge（29 个已迁 apollo 工具，`--base-url` 可覆盖）；出站走 `guardedFetch` |
| `zeus mcp` | stdio MCP bridge | 换行 JSON-RPC 2.0；`initialize` / `tools/list` / `tools/call` / `ping`；仅 29 个已迁 apollo 工具，全部转发既有 bearer HTTP；`ZEUS_MCP_BASE_URL`/`ZEUS_MCP_TOKEN` 可覆盖上游；HTTP 错误转 `isError`，未知工具返回工具错误；不暴露产品面未迁工具 |
| `npm run backup build` | 子命令 | 绘制备份清单（manifest-only）并加密封印 |
| `npm run backup backup` | 子命令 | 打包清单 + 全量备份包（AES-256-GCM） |
| `npm run backup check` | 子命令 | L0 就地校验，按清单指纹查漂移；退出码 0/1/2/3 |
| `npm run backup restore` | 子命令 | 按清单 + 备份包跨位恢复（含 dry-run 与 plan） |
| `npm run tui` | 交互面板 | 刷新、批准/拒绝升级、按立场裁决、**缺参补参重派（`r<n> {json}`，只对 task-input 行放行，非该类型零写出）**、吊销 Agent、**恢复已吊销的 Agent（`b<n>`，只对 revoked 行放行）**、签发/撤销跨域授权、**签发/撤销委托契约（`c <skill> <票据> <并发> [by]`，能力钉 execute / `c<n>`）**、**watch 操作（`wt` 调用方驱动一次 tick / `w<n>` 撤销；登记与编辑走 HTTP 面）**、**意图识别（`i <文本>` 本地零出域 / `im <文本>` 模型 opt-in，plan-only）**、退出；写操作需 `y/N` 确认；zh-CN/en 双语言 |
| `npm run smoke:core` | 脚本 | 真进程 + 真 socket 核心链路冒烟（**47 步**，2026-10-11 现测全过；本批 +2 步钉的是出货进程的可观测装配——两份导出文件配好后 `GET /api/metrics/history` 真的挂载并出快照、落定意图的 trace 树真的追加进导出文件。此格曾停在 40，落后若干加步批次，一律以命令自身输出为准） |
| `npm run evals` | 脚本 | **S7 evals 离线质量回归**（`scripts/eval-run.mjs`，需先 `npm run build`）：读 `evals/cases/` 现行 **31 条十族**（决策/介入/选靶/证据/护栏/预算六族 + planning/recovery/streaming/isolation 四族对抗样本：planning 单草稿 selected/双草稿平局 conflict/无草稿 unplannable、recovery 干净自动恢复禁 awaiting/非幂等禁 auto/circuitOpen 禁 auto、streaming 增量帧数断言 + preview 不进 decision、isolation L-container/L-process-restricted 判档；guardrails 族 3 例经 case 级记忆种子夹具驱动；RunnerCase.memory 可声明个人域 claim 种子），逐 case boot 内核 + 脚本化执行 Agent、把 {outcome,audit,events} 喂纯函数评分器；人读摘要 + JSON 报告落 `evals/reports/`；`--write-baseline` 钉 `evals/baseline.json`、`--baseline` 出退化 diff（blocked 退化 exit 1、warn 不拦）、`--comment-out <path>` 出 PR 评论体（固定标记 `<!-- zeus-eval-gate -->` + 分族指标表 + diff，退出码判定前写出，由 `ci-pr-comment.mjs` 在 CI 幂等发布）；退出码 0 全过 / 1 有失败或退化 / 2 缺构建 |
| `npm run watch:tick` | 脚本 | **调用方 watch 评估调度器**：单次（默认，cron 友好）或 `--watch [--interval S] [--timeout MS]` 常驻；POST `/api/watch-tick`，`RUNTIME_URL` 强制 loopback；退出码 0 健康 / 1 被拒或读数不可得 / 2 配置错或不可达；SIGTERM 干净退出、不可达有界退避（见 deployment §8） |
| `npm run acceptance:fanout` | 脚本 | 对真实执行 Agent 的扇出验收 |
| `npm run acceptance:loom` | 脚本 | Zeus↔loom 真机联调验收（卡片契约 / SSE / 注册 / 扇出 / 审计 / 吊销，`DATA_DOMAIN=enterprise --sse-test --revoke-test` 18 步，需 loom 测试实例；checklist A3 已于 2026-10-08 销项） |
| `npm run acceptance:inbound` | 脚本 | **本地上游 → Zeus 入站 A2A 真实验收**（Z-05，2026-11-23）：操作者用真实 Agent Card 文件向运行中的 Zeus 发 `tasks/send`，断言标准任务收据；卡缺 handshake / 文件缺失一律 fail-closed exit 1；层级判定由服务端审计日志给出。 |
| `npm run acceptance:long-session` | 脚本 | **Z-04 长会话 compaction/writeback 验收**（2026-11-24）：24 个独立 `node dist/daily/cli.js` 进程共用同一 state/dataDomain，对端为本地确定性 A2A reference peer；断言每轮 watermark、decision writeback、事实不丢、旧事实可召回、写回不污染决策；证据落 `outputs/z04-long-session/`；`Z04_ROUNDS` 必须 >= 20，退出码 0/1/2。 |
| `npm run bench:capacity` | 脚本 | 五场景容量压测（扇出宽度 / 并发意图 / HTTP 门面吞吐 / 取消传播 / 并发闸门代价） |
| `npm run verify:reliability` | 脚本 | **运行时可靠性实测**（审计 §11.3 四格）：有界并发闸的真配置行为、升级队列跨 SIGTERM 重启、SSE 断流重连与取消时序、台账与 RSS 增长斜率；每项都带正控，退出码 0/1/2 |
| `npm run verify:roster` | 脚本 | 名册封签离线验签（含 `--card` 深校验） |
| `scripts/acceptance-standard-a2a.mjs` | 脚本 | 纯标准 A2A 客户端验收，不认任何私有头 |
| `scripts/gen-rsk-key.mjs` | 脚本 | Ed25519 密钥对生成（私钥 0600），零依赖跨平台 |
| `npm run lint:secrets` | 脚本 | 密钥样貌扫描（10 组保守模式，默认全量 tracked、`--diff` 扫变更集，命中 exit 1），零依赖 |

### 2.3 发布子包

| 子包 | 形态 | 能力 |
| --- | --- | --- |
| `packages/zeus-client` | 独立 TypeScript 包（T-M1-07，`npm run build` 串联构建，产物 `packages/zeus-client/dist`） | 决策 API v1 类型化 bearer 客户端，零运行时依赖（Node 22 全局 fetch）：`ZeusClient` 方法 decide/getDecision/listDecisions/approve/replay/replayText/getPolicy/updatePolicy，自动注入 bearer、AbortSignal 超时（默认 30s）与调用方中止合并；§8.1 错误体全映射为 `ZeusClientError`（status/code/retryable/details，含 NETWORK_ERROR/REQUEST_TIMEOUT/REQUEST_ABORTED/BAD_RESPONSE/UNAUTHORIZED/HTTP_<status>）；**只做传输，不含任何本地决策逻辑**；类型自含镜像 core 契约，跨仓消费方（commerce-os M3、loom）无需依赖 zeus 服务端；单测 21 例（假 fetch 注入），端到端契约见 `tests/decision-contract-v1.test.ts`（GATE-M1） |

## 3. 功能点明细

状态标记：✅ 已落地且已接线｜🚧 部分落地或已实现未接线｜⬜ 未实现。

### 3.1 并发协同与决策内核（PRD E1）

| 功能 | 落地位置 | 状态 |
| --- | --- | --- |
| 一层扇出/汇聚：按技能或显式名单并行派发 N 个执行 Agent | `core/orchestrator/orchestrator.ts` | ✅ |
| 意图幂等：同 intentId 重放零出站 | `src/core/orchestrator/orchestrator.ts:507-507 #intentId` | ✅ |
| 取消传播到全部非终态分支 | `src/core/orchestrator/orchestrator.ts:1354 #cancelIntent` | ✅（A-11 已修：意图在首个分支派发前落最小可取消态，取消结果回写分支与聚合） |
| 多流合并（带来源 executor/taskId/runId） | `core/orchestrator/merge.ts` | ✅ |
| 规则聚合：unanimous / majority / weighted，分裂不臆断 | `core/orchestrator/aggregate.ts` | ✅ |
| 冲突检测与升级进监督台 | `core/orchestrator/conflict.ts` + `oversight` | ✅ |
| 决策后端仲裁（规则无解时按置信度闸门采纳） | `core/orchestrator/arbitration.ts` | ✅ |
| 对抗式复核（阈值闸门 + 分歧升级） | `core/orchestrator/judge.ts` | ✅ |
| 并发闸：信号量 + 有界 FIFO 队列，队列深度为真值 | `core/orchestrator/semaphore.ts` | ✅ |
| 饱和分流给同技能最优提供方 | `core/orchestrator/diversion.ts` | ✅ |
| 意图级终止守卫：步数预算（默认 256 分支/意图）+ 连续失败熔断（默认 8，自动选靶路径），默认开启（fail-closed）、随快照恢复、拒绝记审计（`intent-branch-budget-exceeded` / `intent-circuit-opened`），design-supervision §7.1 | `core/orchestrator/termination.ts` + `core/orchestrator/orchestrator.ts` | ✅ |
| 离线决策回放（纯只读时间线重建） | `core/orchestrator/replay.ts` | ✅ |
| 并发指标：在途/峰值/队列深度/延迟分位/失败率。**分支历史有界**（默认 1,000 条/执行 Agent，`historyWindowBranches`）：顶层与 per-executor 计数、失败率仍全时，只有延迟分位覆盖最近窗口，且基数随快照公开（`latency.count` 与 `historyWindow.trimmedBranches`），窗口裁剪不静默（audit §13.4） | `core/orchestrator/metrics.ts` | ✅ |
| 完整 DAG：拓扑分层、关键路径、上游失败跳过下游、产物下传 | `core/orchestrator/dag.ts` `dag-runner.ts` | ✅ |
| 进度事件与服务端 SSE | `core/orchestrator/progress.ts` + HTTP `/events` | ✅ |
| 崩溃恢复四分类 + 启动恢复接线（V1 `classifyRecoverable` 纯函数 + V2 boot 静态恢复后逐在途意图恢复裁决，execute 默认等人、零僵尸，审计 `recovery-*`） | `core/orchestrator/recovery.ts` + `state/boot.ts` | ✅ |
| 流式增量帧（V1 不可变 StreamView 归并 + V2 working 帧窄回调透出 + ProgressHub 有界保留 + HTTP 全事件透传，preview 不进决策路径；**V3 两个操作者面思考态视图均已接**——监督台作战室按 design-streaming §3.3 折叠事件脊、逐帧标注预览并在落定时清除，H3 对迟到订阅先重放有界保留的事件再转直播；TUI 不引入 SSE 客户端，改由 `GET /api/active-intents` 轮询只读 StreamView 投影（`Orchestrator.activeIntents()` 枚举在途意图 + `progress-view.ts` 褶合事件），渲染 waiting/thinking/settled 与 N/M 就绪） | `core/orchestrator/stream-merge.ts` + `core/orchestrator/progress-view.ts` + `core/orchestrator/progress.ts` + `dispatch/client.ts` + `http/server.ts` | ✅ |
| 进行中硬 abort | 未实现 | ⬜ |

### 3.2 技能体系（E2）

| 功能 | 落地位置 | 状态 |
| --- | --- | --- |
| 显式技能规格（id/版本/schema/权限/依赖）与形状校验 | `skills/validate-spec.ts` | ✅ |
| 技能注册中心：多版本共存、默认取最新 active、deprecated 保留可审计 | `skills/registry.ts` | ✅ |
| 从执行 Agent 卡片导入技能目录 | `registerFromCard` + boot 钩子 | ✅ |
| 生命周期：install / uninstall / deprecate / harden（权限只收窄；省略 `permissions` 的加固沿用既有有效声明） | `skills/registry.ts` | ✅ |
| 多技能组队，歧义不静默选边 | `resolveTeam` | ✅ |
| 派发前技能闸门（三态：未注册放行 / 注册无 active 拒绝） | `activeProviders` + dispatcher | ✅ |
| 带教台账：立项/授课/胜任力评估/作废 | `skills/mentor.ts` | ✅ |
| 操作者自然语言意图识别（E2.6：plan-only、默认本地规则零出域、外部模型仅显式 `useModel: true` 经窄端口；显式咨询时词法零命中不再直接失败——整个目录按 id 定序、上限 30 条交给模型，Active work 148） | `src/intent/recognize.ts`；HTTP `POST /api/intents/recognize`（`src/http/server.ts:1561-1534 #`）；TUI `i` / `im`；库导出 `src/index.ts:264 #recognizeIntent` | ✅（本轮补登：此前只出现在 §2 路由表与 TUI 表，Epic 维表缺行，见审计报告 §10 C-25） |

### 3.3 数据域与数据主权（E3）

| 功能 | 落地位置 | 状态 |
| --- | --- | --- |
| 目录即数据库：connect / manifest / search / read | `dataDomain/store.ts` | ✅ |
| 确定性 dataDomainId（realpath 派生）与内容指纹 | `dataDomain/store.ts` `dataDomain/digest.ts` | ✅ |
| 路径逃逸防护（路径段 + realpath 双检，拒符号链接） | `src/dataDomain/store.ts:203-203 #isInsideRoot` | ✅ |
| 文本白名单、隐藏与依赖目录剪枝、1MiB 上限 | `dataDomain/store.ts` scan | ✅ |
| 数据二极管：域须在 handshake 声明内才注入 | `src/dispatch/dispatcher.ts:412 #diode` | ✅ |
| 企业域三级租户（org/department/member） | `dataDomain/tenant.ts` | ✅ |
| 双域授权：个人↔企业单向隔离，显式签名一次性授权 | `dataDomain/authorization.ts` | ✅ |
| 企业域写凭证：签名且一次性，nonce 账本 | `dataDomain/grant.ts` | ✅ |
| 内核侧域检索（内核自己取数并核对声明域类型） | `dataDomain/source.ts` | ✅ |
| MCP 服务端（stdio）：资源映射、工具白名单、绝对路径不出进程；写入须 `OperatorWriteGrant` | `dataDomain/mcp.ts` `mcp-stdio.ts` | 🚧（P0 已落地 + E3.4 写步骤，正式 P1 待标准 client 复核） |
| 备份清单与恢复协议：原地校验 + 加密备份包跨位恢复 | `backup/` | ✅ |
| 执行授权票据（一次性短时授权，签名 + 单 nonce） | `delegation/execution-delegation.ts`、`http` 签发端点 | ✅（Zeus 侧闭环：原语 + 签发/审计/nonce 持久化 + 派发闸门/execute 模式；A2A 投递字段留对端，deferred #33） |

### 3.4 执行 Agent 协同（E4）

| 功能 | 落地位置 | 状态 |
| --- | --- | --- |
| A2A 超集协议：卡片、handshake 版本协商、SSE 流、任务产物回传字段 | `a2a/types.ts` `dispatch/client.ts` | ✅ |
| 名册内外双视图投影与公开封签 | `registry/roster.ts` `core/signing.ts` | ✅ |
| Ed25519 + JCS 两层信封（条目 attestation + 快照 seal），离线可验 | `core/signing.ts` | ✅ |
| 吊销强制力：派发前阻断、凭据即刻断流、四视图不回显 | `registry/registry.ts` `dispatch/dispatcher.ts` | ✅ |
| 出站凭据注入（`url｜token` seed、快照持久化、0600） | `registry/registry.ts` `tokenFor` | ✅ |
| SLA 受理计时审计 | `src/dispatch/dispatcher.ts:520 #ackSeconds` | ✅ |
| 文件/URI 产物部件（只呈现不自动拉取） | `a2a/parts.ts` | ✅ |
| 对线上真实执行 Agent 的协议验收 | `scripts/acceptance-standard-a2a.mjs` | ✅（E4.8 已实跑 PASS） |
| 凭据委派（execute 模式） | 未实现 | ⬜（deferred #33 投递字段：对端凭据代理接口未定义；PRD E4.10 是背压降级顺序，与凭据委派无关） |
| 入站 A2A 面 | `src/http/server.ts`（`/.well-known/agent-card.json` GET 卡片 + POST bearer 保护 JSON-RPC tasks/send 落意图面） | ✅（deferred #19，v0.33 批，10 例） |
| 外部 Agent 信任分级与沙箱（E9.4 V1+V2+V3） | `src/trust/tier.ts`（`trustTierOf`/`tierConstraints`/`isReadOnlyTagged`/`READ_ONLY_TAG`）+ `src/trust/rosterAnchor.ts`（`buildRosterAnchor`）+ 入站面装配 | ✅（V1：形状过后的卡判档——名册 active → tier-2、否则 tier-1 锁 plan；审计 `external-agent-admitted/refused` 带 tier 字段；**V2（Active work 163）：tier-1 能力面收窄为只读技能白名单**——skills tags 含 `read-only` 才可派发，缺 registry / 未注册 / 非只读 fail-closed 403 + `inbound-task-refused`（带 tier-1）审计，零出站，tier-2/3 保持现行规则；**V3（Active work 247，2026-10-16）：签名锚接线**——trustTierOf 升三参版 (card, isActive, rosterAnchor?)，anchor 有该名 attestation 且 `attestationMatchesCard` 精确匹配升 tier-3、失配回落 tier-2；buildRosterAnchor 每请求现签现验，公钥缺失/验签失败/异常三路 fail-closed 上限 tier-2；锚来源现为 Zeus 自签名名册快照，bayjf R2 公开后平移到其公钥锚） |

### 3.5 HTTP 门面与名册（E5）

| 功能 | 落地位置 | 状态 |
| --- | --- | --- |
| 薄传输层：全库仅 `http/` 引 fastify，内核零传输依赖 | `http/server.ts` | ✅ |
| 常量时间 bearer 比对，未配 token 则写面整组不挂载 | `src/http/server.ts:653-654 #internalToken`（无 token 则整组不挂载）、`src/http/server.ts:2877-2856 #` | ✅ |
| 根公钥发布端点 | `GET /api/roster/keys` | ✅ |
| 生产密钥硬化：内联 PEM / 文件挂载 / production 无钥拒启 | `http/rsk.ts` | ✅ |
| 启动装配：四组件一次装配、快照恢复、信号优雅落盘 | `state/boot.ts` | ✅ |
| 内核状态原子落盘（tmp + rename，0600）与快照版本校验 | `state/runtime-state.ts` | ✅ |
| 服务端 SSE 合并流 | `GET /api/intents/:id/events` | ✅ |
| 静态产物分发（公开名册 SSG） | bayjf 仓 R2：构建期拉 `/api/roster/public` 封签快照 + 带外固定指纹客户端验签（fail-closed）+ 双语名册页 | ✅（E5.4，2026-10-15 对真进程四件套对接实测全过，Active work 246） |

### 3.6 监督台与操作者（E6）

| 功能 | 落地位置 | 状态 |
| --- | --- | --- |
| 升级队列：input-required 收集、按 taskId 幂等、全程审计 | `oversight/oversight.ts` | ✅ |
| 批准 / 拒绝（拒绝联动取消）/ 冲突裁决 | `oversight/oversight.ts` | ✅ |
| 决议回写聚合（清冲突、重算状态、记操作者决议） | `core/orchestrator/resolution.ts` | ✅ |
| 一键补参重派 | `POST /api/escalations/:id/approve-resume` + Web 裁决视图按钮 + 终端 `r<n> {json}`（Active work 213） | ✅ |
| 跨域授权台账（签发/撤销/决策审计） | `dataDomain/authorization.ts` + HTTP `/api/domains` | ✅ |
| 终端面板操作面 | `tui/` | ✅ |

### 3.7 MCP 连接器（E7）

| 功能 | 落地位置 | 状态 |
| --- | --- | --- |
| MCP 客户端：streamable-HTTP JSON-RPC、握手发现（tools/resources/prompts） | `mcp/client.ts` | ✅ |
| 连接器注册表：声明（封闭权限词汇）/ 连接 / 吊销即时移出 | `mcp/connectors.ts` | ✅ |
| 最小权限：能力按声明裁剪，`mcp:<tool>` 精确放行 | `mcp/connectors.ts` | ✅（A-09 已修：空权限 = 空能力，调用时按声明重推导） |
| 工具调用面与上游失败 502 | `POST /api/connectors/:id/tools/:name/call` | ✅ |
| 服务端 tools/list + tools/call（域白名单） | `dataDomain/mcp.ts` | ✅ |
| stdio 传输真进程验收：spawn 出货件走声明→握手→窄化→调用→吊销全链路 | `tests/mcp-connectors-stdio-e2e.test.ts` | ✅（Active work 222：6 例真子进程，含不可达命令 refused、boundary-unmatched 审计、两处缺陷植入） |

### 3.8 记忆与叙事层（E8）

| 功能 | 落地位置 | 状态 |
| --- | --- | --- |
| 追加与修改分离：Agent 只 append 事件，事实只经整理产出 | `memory/memory-store.ts` | ✅ |
| 确定性整理：去重、争议、取代、provenance 累积 | `memory/consolidate.ts` | ✅ |
| 置信度按 Agent 可靠度加权，同源重复不增强 | `memory/consolidate.ts` | ✅ |
| 跨域读写拒绝并审计 | `memory/memory-store.ts` | ✅ |
| 混合检索：BM25 + 本地哈希向量，可调 alpha，中文分词 | `memory/recall.ts` | ✅ |
| 遗忘权：撤回事实、抹除主体、tombstone 持久化 | `memory/memory-store.ts` | ✅（A-06 已修：整理期维护 tombstone 抑制集，撤回主体在墓碑存在期间不重建） |
| 漂移对账：两时点 diff + 横切完整性校验 | `memory/reconcile.ts` | ✅ |
| 可靠度纠错回写 | `memory/memory-store.ts` + oversight 钩子 | ✅ |
| 记忆事件生产者（扇出结论沉淀为 claim） | `memory/producer.ts` | ✅ |
| 叙事化日记：按天分桶、锚 eventId、落盘/导出/HTTP 生成 | `diary/` | ✅（A-07 已修：渲染排除 `status === 'retracted'` 的事实） |
| 真实同域 embedding 模型接入 | 未实现 | ⬜（deferred #10 触发） |

### 3.9 组织层（E9）

| 功能 | 落地位置 | 状态 |
| --- | --- | --- |
| 虚拟部门编制（单 lead、成员唯一、编制树、结果责任链、快照持久化） | 2026-12-14 P3-11 整模块删除（`src/org/` 313 行）；语义由 team/employee 取代 | ➖ |
| 上岗四道门与首日简报（seat / account / authorization / mentorship，现算不缓存） | 2026-12-14 P3-10 随部门面退役，模块已删除；重设计见 deferred #46 | ➖ |
| first-task 过门后真派发 | HTTP `POST /:id/first-task` | ✅ |
| 企业席位与配额管理 | 未实现 | ⬜（E9.4） |

### 3.10 平台工程（E10）

| 功能 | 落地位置 | 状态 |
| --- | --- | --- |
| 审计 JSONL 落盘 + 可回读，0600 与自限轮转 | `dispatch/audit.ts` | ✅ |
| 结构化日志（JSON lines：ts/level/event/msg+fields，级别过滤、键名与内嵌 bearer 脱敏、序列化失败降级；serve.ts 生命周期接入） | `src/util/logger.ts`；接入 `src/http/serve.ts`（启动/拒启/关停/未捕获异常，审计 JSONL 独立不动） | ✅（E10.2 库内部分） |
| 执行后反思：只读失败归因摘要（审计决策分类聚合/时间窗/执行 Agent 集中度置信分级/写回候选标记；纯只读不回写） | `src/reflection/failure-attribution.ts` + `participantsToEntries` 回放桥 | ✅（deferred #40 第一段；写回面待真实执行 Agent 失败样本） |
| 执行后反思：S2 写回面运行时接线（经验卡 `WritebackRecord` 机械层（Active work 240）+ `selectionWeightsProvider: dataDomainId => memoryStore.selectionWeights(dataDomainId)` 从 boot 装配喂 `selectCandidates` 可选 `weights`；自动路径派发列表跟随选中面（仅无 per-executor cap 时，cap 路径保持 #9 diversion 语义），named 硬钉不动，无权重时与 lookup 序恒等；重取/吊销卡即回退基线，可逆性结构性；真实失败样本下的权重/阈值调参仍挂 deferred #44） | `src/memory/writeback.ts` + `src/memory/memory-store.ts` + `src/state/boot.ts` + `src/core/orchestrator/discovery.ts` + `src/core/orchestrator/orchestrator.ts` | ✅（Active work 240 机械层 + 242 运行时接线；D1–D4 裁定见 docs/decision-memory-writeback.md） |
| 长任务异步回传（PRD E4.11）：出站显式选择 push 投递（`tasks/send` 携带 `pushNotificationConfig`，plain sendTask 无 SSE），本侧 bearer 回调端点 `POST /api/a2a/push-notifications` 按 taskId+状态幂等落定（分类与流式路径一致：input-required → onTaskInput 进 E6.1 队列 / failed → 分支失败 / 其余 ok），未知 taskId 审计 `push-notification-refused` 后 404，armed 未配接收地址整意图 `push-unconfigured` 拒绝，超时按 ack taskId 直取消；未配 `ZEUS_A2A_PUSH_URL`（token 复用 `ZEUS_INTERNAL_TOKEN`）端点不挂载，SSE/轮询路径行为不变 | `src/a2a/types.ts` + `src/dispatch/client.ts` + `src/dispatch/dispatcher.ts` + `src/core/orchestrator/orchestrator.ts` + `src/http/server.ts` + `src/http/serve.ts` | ✅（Active work 242，2026-10-14 落地；规格见 docs/design-a2a-push.md） |
| 容量基线 harness 与五场景数据 | `scripts/bench-capacity.mjs` + `docs/capacity-baseline.md` | ✅ |
| 容器部署形态（多阶段、非 root、健康检查、状态卷） | `Dockerfile` + `docs/deployment.md` | ✅ |
| CI：Node 双矩阵 typecheck/build/test/冒烟/lint + 时钟偏移独立 job + 镜像构建冒烟 job + **eval 离线回归门禁 job**（S7 V3，Active work 205：build 后跑 `eval-run.mjs --baseline`，任一指标族 blocked 计数退化即失败，loopback-only；Active work 221：eval 步带 `--comment-out`，PR 事件下经 `ci-pr-comment.mjs` 按固定标记幂等发布指标 diff 评论，`if: always()` 保证退化时评论仍发出，发布失败不翻转门禁）+ **bench-capacity job**（`npm run bench:gate`：正确性硬闸 + 延迟/吞吐相对指纹基线防退化 tripwire，报告 artifact 归档，Active work 254）+ **image-verify job**（docker build + 容器级四件套 + 名册验签 ×2 脚本化实证，Active work 255） | `.github/workflows/ci.yml` | ✅ |
| 文档一致性断言（18 项机械校验，含 env 配置面双向普查） | `tests/doc-consistency.test.ts` | ✅ |

### 3.11 自托管回路（[design-self-host-loop.md](design-self-host-loop.md) §7 分步）

| 功能 | 落地位置 | 状态 |
| --- | --- | --- |
| 有界委托契约：签发 / 验签 / 派生子票据 / 计数与持久化 / 撤销 | `src/delegation/delegation-contract.ts` + `boot.ts` 装配 + HTTP 面 + TUI/Web 控件 | ✅ 全链路（第 1+4+5 步）：boot 装配 registry（随快照持久化），execute fire 派生子票据过 gate，派发落定归还并发槽；`POST/GET/DELETE /api/delegation-contracts` 签发/读/撤销并走审计日志；TUI `c` 签发/撤销命令与 Web 契约面板已落（Active work 137） |
| `watch` 触发器：`metrics` 与 `dataDomain` 两个源（无出站） | `src/watch/watch.ts` + `boot.ts` 的 `runWatchTick` | ✅ 已接线（第 2 步） |
| `watch` 的 `connector` 源 | `src/watch/watch.ts`（`WATCH_PATH_GRAMMAR` / `readPath` / `connectorReading`）+ `boot.ts` 的 connector 端口 | ✅ 已接线（第 3 步）：走连接器声明的工具边界，未声明工具不可读、非标量按读数不可得 |
| HTTP 契约签发面 + 越限批准换绑 | `src/http/server.ts` | ✅（第 5 步 HTTP 半）：`POST /api/delegation-contracts`（含上限/窗口/能力校验）、`GET` 列表与单个、`DELETE` 撤销即刻阻断派生；`POST /api/escalations/:id/approve-contract` 对 delegation-limit 项签一份仅覆盖 `execute` 的新契约、换绑命名 watch、标 approved，**不重放被拒 fire**（下一 tick 重新判条件） |
| 监督台/TUI 的契约专属视图 | `src/tui/` + `web/supervisor/index.html` | ✅（第 5 步剩余，Active work 137）：TUI 契约 section + `c` 签发/撤销命令、delegation-limit 行 `a<n>` 走 approve-contract；Web 契约块（签发表单 + 台账 + 撤销）与「签新契约并批准」按钮 |
| `watch` HTTP 操作者面 | `src/http/server.ts` + `serve.ts` | ✅（P1，Active work 139）：`POST`/`GET /api/watches`、`GET`/`DELETE /api/watches/:id`、`POST /api/watch-tick`（调用方驱动，内核不持定时器），生命周期动作进审计日志 |
| TUI/Web 的 watch 专属控件 | `src/tui/` + `web/supervisor/index.html` | ✅（P1 收尾，Active work 140）：TUI `wt` 调用方驱动一次评估 tick、`w<n>` 撤销（watch section 读台账）；Web 授权视图新增 watch 块（登记表单 + 台账表格 + 立即评估 + 撤销）；watch 登记在 TUI 仍走 HTTP 面（谓词/意图形状过宽不适合单行命令），Web 提供完整表单 |
| 调用方 watch 评估调度器（无人值守节奏） | `scripts/run-watch-tick.mjs`（`npm run watch:tick`） | ✅（Active work 141）：内核不持定时器，进程外调度器驱动同一个 `POST /api/watch-tick`（非第二条触发路径）；单次 + `--watch` 两形态，loopback 强制、token 必填、SIGTERM 退出 0、不可达有界退避；cron/systemd 接线见 deployment §8；真进程 17 场景验证 |

## 4. 已实现但未接线的功能

**2026-11-13 T-C1-02 DSAR 批：`scripts/dsar.mjs`（导出/删除）+ 测试 6 例已实现，但依赖的 SQLite 持久化（T-M6-01）仍 opt-in 未接线**——生产容器未设 `ZEUS_DB_FILE`（现用 `ZEUS_STATE_FILE=/data/runtime-state.json` + trace 审计），业务表 `decision_approvals` 无生产数据。dsar.mjs 面向 schema.ts 业务表：删除只碰 `approver`/`comment`（`approver` 以 `erased:<sha256>` 占位、`comment` 置 NULL），审计文件从不改动；在无 DB 文件的机器上 fail-closed 报「database does not exist」。接线前置：设 `ZEUS_DB_FILE` 启用 SQLite 持久化后，dsar.mjs 才作用于真实数据。

这一类不在 PRD 的 ⬜ 里，因此最容易在盘点时被算成"已完成"。它们是**能力齐备但没接到主路径上**。2026-10-01 的 A 级修复批把原列 6 项中的 per-executor 并发上限（A-01）、跨域授权 nonce 防重放（A-04）、连接器空权限 fail-closed（A-09）三项接上了主路径，2026-10-02 又把 `startServer()` 接线（见下表之后的说明），2026-10-03 又把**数据二极管按 `dataPolicy` 收缩**接线（Active work 103），同日再把**执行授权票据的签发端点、审计、nonce 持久化**三项接线（Active work 104，派发闸门仍留对端），**已接线移出本表（2026-10-03，Active work 107）**：执行授权票据派发闸门——`Orchestrator.runBranch` 出站前验签消费一次性票据（capability 固定 `'execute'`），无授权 fail-closed 零出站，审计 `execution-delegation-denied`；`FanOutRequest.mode` 区分 plan/execute。**本节现为 0 项（2026-10-05，Active work 134）**：最后一项有界委托契约 `src/delegation/delegation-contract.ts` 已接进真进程——`bootRuntime` 装配 `DelegationContractRegistry`（随内核快照持久化），execute 型 watch 在 fire 时经 `deriveExecutionDelegation` 派生一次性子票据，票据过既有 execute gate 后真派发，派发落定归还契约并发槽；无契约/无签名者/撞任一上限则零出站并由 `oversight.ingestDelegationLimit` 产出一条可读、幂等的 `delegation-limit` 升级项（真进程证据 `tests/boot-watch-execution.test.ts` 3 例）。**仍缺的不是接线而是操作者面**：契约还没有 HTTP 签发端点（`POST /api/delegation-contracts` 仍 404），desk 上一条 delegation-limit 还不能一键签新契约——那是设计稿 §7 第 5 步，缺它意味着"真实用户自助使用有界自主"仍未达成，但已不属于"能力齐备而无生产调用方"这一类，故移出本节。

**本节 2026-10-24 T-M7-02 全部 3 项已接线移出（Active work 271，Tier0 M7 T-M7-02 首个真实渠道适配器批）**：新增 `src/core/org/adapters/agent-world/`（client.ts HTTP 面 / tools.ts ToolInvoker / executor.ts 路由执行器），三条线性流落地——content→`tpl-xiaohongshu` 全自动跑通、listing→`tpl-review-publish` 在 `human` 停等后 D3 检查点审批 resume 完成、after-sales→`tpl-customer-service` 复杂工单 D2 检查点审批 resume 完成；证据：
1. **异步 TaskWorker 已出货装配**：`serve.ts` 在 `ZEUS_AGENT_WORLD_BASE_URL` 配置时 `new TaskWorker({org, executor})` 并 `.start()`，经 `startServer({orgExecutor, orgTaskWorker})` 装入 HTTP 面，dispatch/resume 有 worker 走 202+poll；未配置时保持 GATE-M2 同步 503 fail-closed，不伪造执行。
2. **本地 SecretBackend 已装配并登记 env**：`createLocalSecretBackend()`（env 优先、`ZEUS_SECRET_FILE` 兜底）在装配路径上实例化；`.env.example` 与本文件 §5/deployment §2 登记 `ZEUS_AGENT_WORLD_BASE_URL`/`ZEUS_SECRET_FILE`/`ZEUS_SECRET_AGENT_WORLD_LOGIN`（computed 名入 `tests/config-surface.test.ts` DYNAMIC_READS）；云 KMS/Backup 后端仍留端口由生产注入。
3. **ToolInvoker 首个真实渠道适配器落地**：`AgentWorldToolInvoker` 是唯一持有 agent-world 客户端并经 `resolveGrantedCredential('agent-world:login')` 最小权限解析会话的地方；工具面 `agent-world:run-graph`/`resume-run`/`get-run` 经 tool-guard 对岗位 allowedTools 强制授权，未授予或后端解析不到一律 fail-closed；start/resume 副作用过 `ctx.action` 幂等键 + agent-world `Idempotency-Key` 双保险，replay 不重复跑图。

这 3 项接线后，§4「已实现但未接线」**回到 0 项**。GATE-M7 仍未过门：真实云密钥管理（KMS/Backup 后端）、真实店铺/sandbox 凭证、真实通知 webhook、域名/TLS、连续 7 天现网验收均外部阻塞，且 GATE-M7 还依赖 T-M7-03/T-M7-05。

**本节 2026-10-24 T-M7-03 岗位 SOP 与技能映射落地（Active work 272，Tier0 M7 T-M7-03 批）**：岗位 SOP 从散文变成可断言数据目录 `src/core/org/sop/`——三张 SOP（content-production / listing-publish / after-sales-support）步面含工具、决策等级、人工 checkpoint 与产出证据，与 executor 的 WORKFLOW_CHECKPOINT（content D0 / listing D3 / after-sales D2）一一对应；D 级权限闸 `execution/grade-guard.ts` 把「工具所需决策等级」接进 runner 的 `ctx.tool` 路径——D2 岗位直打 D3 动作 fail-closed（failed/tool_denied、invoker 零调用、绝不静默降级），D3/D2 人工批准后的 resume-run 由批准决策覆盖解锁；派发闸在任务离开 pending 前拒绝无 SOP 工作流（`SOP_MISSING`）与授权不齐的岗位（`SOP_INCOMPATIBLE`），任务留 pending、旧泛化组织任务不受影响。§4「已实现但未接线」保持 **0 项**。GATE-M7 仍未过门：T-M7-05 组织级真实业务闭环与外部验收（云密钥/真店铺/真 webhook/域名 TLS）仍阻塞。

**已接线移出本表**：`startServer()`（2026-10-02）。接线前它是"同一句启动有两种答案"：这个导出的起步函数零调用方、默认 `port: 0`（随机端口），而进程入口 `serve.ts` 自带一份 `8787`，两处默认值可以各自漂移。现改为**单一起步原语**——进程入口调它，绑定默认值只有一份（`DEFAULT_HTTP_HOST` / `DEFAULT_HTTP_PORT`），`ZEUS_HOST` / `ZEUS_PORT` 仅作覆盖，进程日志打印 socket **实际绑定**的地址（`ZEUS_PORT=0` 时请求值与实际值不同，日志是操作者唯一能读到真实端口的地方）。`index.ts` 仍不导出任何 HTTP 符号——传输层不属于内核，`package.json` 的 `./http` 子路径是它的唯一入口。**数据二极管按 `dataPolicy` 收缩**（2026-10-03）：`dispatcher.ts` 的注入点从"`none` 之外一律放行"改为按 **policy×origin** 判档（design-dataDomain §3.1）——命中非空且来源缺失即拒（fail-closed）、`none` 一律拒、`read-task-scope` 仅收内核解析、`read-dataDomain`/`write` 允许操作者自报；HTTP 装配层补 `dataDomainHitsOrigin` 标记（`caller-asserted` / `runtime-resolved`）并把内核解析的命中全字段透传（不再丢 `tags`/`modifiedAt`）；放行与拒绝都写审计（`refused-data-policy` / `content-injected`，detail 点名 policy、来源与条数），TUI 语义 token 同步。五条验收（含缺陷植入 4 红）见 [handoff](../handoff.md) Active work 103。

## 5. 配置面（环境变量）

| 变量 | 默认 | 作用 |
| --- | --- | --- |
| `ZEUS_HOST` / `ZEUS_PORT` | `127.0.0.1` / `8787` | 监听地址与端口 |
| `ZEUS_INTERNAL_TOKEN` | 无 | bearer；**空则 72 条写面路由全不挂载** |
| `ZEUS_STATE_FILE` | 无 | 内核状态持久化路径（无则纯内存） |
| `ZEUS_AUDIT_FILE` | 无 | 审计 JSONL 路径（0600） |
| `ZEUS_TRACE_EXPORT_FILE` | 无 | S6 V3：落定意图的 trace 树追加到此 JSONL。**须与 `ZEUS_AUDIT_FILE` 同时设**（树从审计日志重建），只设这一条会一直是空文件；启动日志点明 |
| `ZEUS_METRICS_HISTORY_FILE` | 无 | S6 V3：每次保存状态追加一条指标快照。**设了才挂载 `GET /api/metrics/history`**，不设该路由 404（趋势只剩活窗口） |
| `ZEUS_WEBHOOK_SUBSCRIPTIONS_FILE` | 无 | 决策 webhook 订阅注册表的 JSONL 持久化（内存/演示模式，无 `ZEUS_DB_FILE` 时生效）：设了才写盘（0700 目录 / 0600 文件）+ 启动 readBack，订阅重启不丢；设了 `ZEUS_DB_FILE` 则忽略（SQLite 持有持久注册表，启动日志点明） |
| `ZEUS_AUDIT_MAX_BYTES` / `ZEUS_AUDIT_KEEP` | 64MiB / 5 | 轮转上限与保留代数 |
| `ZEUS_EXECUTOR_SEEDS` | 无 | `cardUrl｜token` 逗号列表，启动自动注册 |
| `ZEUS_RSK_KEY` / `_FILE` / `ZEUS_RSK_KEY_ID` | 无 / `zeus-rsk-dev` | 名册封印密钥 |
| `NODE_ENV` | — | `production` 且无密钥时拒启 |
| `ZEUS_MAX_CONCURRENT_BRANCHES` / `ZEUS_BRANCH_QUEUE_LIMIT` | 无界 / 无界 | 全局并发闸与排队上限 |
| `ZEUS_MAX_CONCURRENT_PER_EXECUTOR` | 无 | per-executor 饱和上限（A-01 已接线到编排器） |
| `ZEUS_OUTBOUND_ALLOW_HOSTS` | 无 | A-12：出站 URL 守卫的显式放行名单（逗号分隔，`.suffix` 整段后缀匹配），跳过非公网地址检查 |
| `ZEUS_DATA_DOMAIN_ROOTS` / `ZEUS_DATA_DOMAIN_ENTERPRISE` | 无 | 个人域根（逗号分隔）/ 企业域挂载 `root::tenant` |
| `ZEUS_JUDGE_ENABLED` / `_THRESHOLD` / `_ALLOW_UNCALIBRATED` | false / 无 / false | 对抗式复核开关与闸门 |
| `ZEUS_DECISION_API_KEY` / `_BASE_URL` / `_MODEL` | 无 | Jev 决策后端 |
| `ZEUS_LLM_BASE_URL` / `_API_KEY` / `_MODEL` | 无 | OpenAI 兼容后端 |
| `ZEUS_BACKUP_PASSPHRASE` | 无 | 备份包口令（默认 env 名） |
| `ZEUS_INTENT_RETENTION` / `_MAX_ENTRIES` / `_WINDOW_MS` | 未设＝不出窗；`retain` 为缺省 | 决策记录出窗归档（deferred **#42**，audit §13.4 剩下的那一半）：三值都解析自 `parseRetentionMode`，**非法值拒绝启动**，归档文件与状态文件同目录 |
| `ZEUS_CORS_ORIGINS` | 未设＝不发 CORS 头 | 浏览器 Origin 精确白名单（Zeus Web 界面用）；只回显精确匹配，无通配、不带 credentials |
| `ZEUS_PUBLIC_URL` | 未设＝按 `ZEUS_HOST:ZEUS_PORT` 推 | 反代后面的公开基址，写进入站 agent card 的 `url` 字段 |
| `ZEUS_BASE_URL` / `ZEUS_TUI_INTERVAL_MS` | `http://127.0.0.1:8787` / 3000 | 终端面板目标与轮询间隔 |

## 6. 维护约定

- 新增功能点 → 更新本文件对应域的表，并在 [handoff.md](../handoff.md) 记录实施进度（本文件不记进度）。
- 功能状态与 [audit-2026-09.md](audit-2026-09.md) 冲突时，以代码为准；审计报告的 A 级条目即"✅ 但有条件"。
- 本文件随代码变化过期：基线 909 测试 / 92 文件，HEAD `b1cf1a6`（A 级修复批末笔）。
