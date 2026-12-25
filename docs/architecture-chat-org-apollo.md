# 聊天、组织结构、Apollo 任务管理：模块地图

> 状态：**现行 v1.8**（2026-12-25，在 v1.7 基础更新：Apollo 控制面/DAG 生命周期 HTTP 面默认不装配，serve 仅在 `ZEUS_APOLLO_CONTROL=1` 时构造 roles/teams/profiles 与 `TaskLifecycleService`，`/api/v1/apollo/repos` 与 `/api/v1/apollo/runtimes` 两个读函数常挂；上一版 v1.7：`chat-turn-service.ts` 1839 → 1303 行，按职责拆出 `chat-turn-contracts.ts` / `chat-turn-permissions.ts` / `chat-turn-generation.ts`；`board-page.ts` 588 → 188 行，内联样式移入 `board-page-style.ts`；本文行数均为现测值）
> 关系：本文回答"这三个模块由哪些文件组成、彼此怎么依赖、关键路径怎么走"。各模块的设计取舍分别在 [design-board.md](design-board.md)、[design-org-model.md](design-org-model.md) 及其阶段二、三文档；发现的问题与处置在 [reviews/2026-12-20-chat-org-apollo-review.md](reviews/2026-12-20-chat-org-apollo-review.md)。行号会随改动漂移，本文只引文件与函数名。

## 一、为什么有这份文档

`README.md` 的架构概览讲的是内核分层（意图 → 决策 → 派发 → 汇聚），`feature-inventory.md` 按功能逐项登记。两者都不回答"一段代码属于哪个模块、改它会波及谁"。2026-12 的第一部分 MVP 把交付看板、员工执行面、办公室对话三块连成了一条链，这条链横跨约四十个文件和三次数据迁移，却没有任何一份文档画出它的形状。本文补这一块。

读法：改某个模块之前先看对应小节的"边界"；排查跨模块的问题先看第三节的依赖方向；接手整体先看第二节的总览表。

## 二、模块总览

| 模块 | 操作者入口 | 核心文件 | HTTP 面 | 拥有的表 |
|---|---|---|---|---|
| 组织结构 | 监督台「组织」视图、`POST /api/v1/org/*` | `src/core/org/roster-service.ts`、`authority.ts`、`org-service.ts` | `/api/v1/org/*`，25 条 | `organizations`、`teams`、`employees`、`employee_profiles`、`skill_registry`、`org_tasks`、`org_task_actions`、`org_goals` |
| Apollo 任务管理 + 交付看板 | `/board` 页面、`zeus board` CLI、`board_*` MCP 工具、nudge | `src/board/*`、`src/execution/apollo/*`、`src/core/org/task-worker.ts` | `/api/v1/board/*` 15 条、`/api/v1/apollo/*` 48 条 | `board_tasks`、`board_task_sequence`、`board_task_comments`、`apollo_runs`、`apollo_run_events`、`apollo_audit_events`、`apollo_run_handoffs` |
| 聊天（办公室对话） | 监督台「对话」视图 | `src/core/org/chat-*.ts`、`acp-client.ts` | `/api/v1/chat/*`，14 条 | `conversations`、`messages`、`chat_turns`、`chat_session_generations`、`chat_turn_attempts`、`chat_events` |
| 定时任务（与看板共用执行面） | `/scheduled` 页面 | `src/core/org/scheduled-prompt*.ts` | `/api/v1/scheduled-prompts*`，9 条 | `scheduled_prompts`、`scheduled_prompt_runs` |

路由数为 2026-12-20 按 `src/http/server.ts` 中 `app.<method>('/api/v1/…')` 的注册行统计，会随改动变化；以 `tests/operator-surface-coverage.test.ts` 的路由普查为准。全部迁移在 `src/core/persistence/schema.ts`，现行到 `0037_board_task_client_ref`。

## 三、依赖方向

```
监督台 / nudge / zeus-board MCP / zeus board CLI
        │  /api/v1/{board,org,chat,apollo,scheduled-prompts}
        ▼
src/http/server.ts ── 路由注册 + requireServiceScope 鉴权
        │
        ▼
src/http/serve.ts ── assembleHttp：把下面的服务装进同一组路由
        │
        ├─ BoardService ──────► OrgService（建任务、认领、取消、review accept/reject）
        │        │                    │
        │        │                    └─► RosterService / roster store（员工、profile、技能）
        │        │
        │        └─► TaskWorker ──► execution/runner ──► ApolloOrgTaskExecutor
        │                                                  │            │
        │                                        runtime registry   host-spawn ──► CLI 子进程
        │                                                  ▲            │
        └─ ChatTurnService ──► AcpClient ──────────────────┘   （与看板共用）
                 │  只读 roster 的类型，不调用 OrgService
                 └─► zeus-board MCP（对话里的 agent 操作看板的唯一通道）
        ▼
SQLite（src/core/persistence/*，node:sqlite）
```

三条约束决定了这个形状：

- **员工是唯一主体。** 看板只接受花名册上的员工为负责人，裸运行时 id 会被拒绝并提示先建员工；对话同样从员工出发。运行时（doubao、codebuddy、auriga 等 10 个适配器）只是 agent 员工的底座。
- **看板的每次运行都是一个 org task。** 卡片本身不执行任何东西；它创建 `org_tasks` 行，由 `TaskWorker` 排队，`execution/runner.ts` 做工具守卫、等级守卫、截止时间和幂等，再交给 Apollo 执行臂。
- **对话不走 org task。** 聊天直接 spawn ACP 运行时，不经过 `TaskWorker`、worktree、审计门和评审；它借用看板与定时任务的少量工具（限流识别、失败归类、输出上限），但与两者没有调用关系。对话里的 agent 要操作看板，只能通过注入会话的 `zeus-board` MCP。

## 四、组织结构

### 4.1 文件

| 文件 | 行数 | 职责 |
|---|---|---|
| `src/core/org/roster.ts` | 169 | `Team`、`Employee`、`EmployeeProfile` 类型；`normalizeName`、`isValidOrgCode`、`decisionScopeForEmployee` |
| `src/core/org/roster-store.ts` | 64 | `RosterStore` 端口与内存实现（不做校验） |
| `src/core/org/roster-service.ts` | 413 | `RosterService`：团队与员工的增改查、staffId 签发、全部写入校验；含 `assertTeamValid`（团队存在且同组织）与重复 id 拒绝 |
| `src/core/org/authority.ts` | 138 | `reviewPermission`、`defaultReviewer`、`escalateForDecision`、`approvalAuthority` |
| `src/core/org/types.ts` | 344 | `Organization`、`OrgTask`、`OrgGoal` 类型；`OrgServiceError` 与错误码 |
| `src/core/org/org-service.ts` | 1834 | `OrgService`：建组织；任务的创建、认领、恢复、派发、取消；review accept/reject（reject/reopen 调 `clear()` 清动作缓存）；`claimResume` 签名与取消竞态守卫；`runClaimed` |
| `src/core/org/task-worker.ts` | 294 | `TaskWorker`：按员工的先进先出桶、并发上限、启动时恢复、`onSettled` 回调 |
| `src/core/org/skill-catalog.ts` | 253 | 启动时扫描 `ZEUS_SKILLS_DIR` 下的 SKILL.md，写入 `skill_registry` |
| `src/core/persistence/sqlite-roster-store.ts` | 264 | 花名册的 SQLite 实现；`putEmployee` 用 `withSavepoint` 包住员工行与 profile 行 |
| `src/core/persistence/sqlite-org-store.ts` | 303 | 组织、任务、目标的 SQLite 实现 |
| `src/http/org-v1.ts` | 403 | `/api/v1/org/*` 的处理函数与错误映射；`statusForDecisionError` 映射 `DecisionError`，恢复请求先校验 verdict |
| `src/board/participants.ts` | 77 | `participantsFromEmployees`：把员工投影成看板可指派的参与者 |

### 4.2 规则与执行点

| 规则 | 在哪里执行 |
|---|---|
| 名称在组织内唯一（团队、员工） | `assertTeamNameUnique`、`assertEmployeeNameUnique`，另有数据库唯一索引 |
| 调用方传入的 team/employee id 已存在时拒绝创建 | `createTeam`/`createEmployee` 抛 `TEAM_CONFLICT`/`EMPLOYEE_CONFLICT`；SQLite upsert 不改 `organization_id`、`staff_id`、`created_at` |
| 员工引用的团队必须存在且同组织 | `assertTeamValid`（`TEAM_NOT_FOUND` / `VALIDATION_FAILED`），创建与更新路径共用 |
| staffId 为 `<组织代码><序号>`，签发后不改 | `createEmployee` 调 `nextStaffId`（`UPDATE … RETURNING` 原子自增） |
| 组织代码为三个小写字母、全局唯一 | `isValidOrgCode`；`OrgService.createOrganization` |
| `reportTo` 不得自指或成环 | `assertReportToValid` |
| authority 取值（组织 owner/admin，团队 lead/member） | `validateAuthority` |
| 每个组织至多一个 owner | `assertOwnerUnique` |
| agent 员工必须有团队与运行时，并发 1–5；human 只收角色、联系方式、简介 | `validateProfile` |
| 技能必须是在册的 active 条目 | 写入时 `validateSkills`；运行时 `resolveSkillInstructions`，漂移则认领失败 |
| 停用员工不能执行 | `employeePlan`、`runClaimed` 重新解析、`requireAgentEmployee`、`participantsFromEmployees`、`authority.ts` 各函数；chat 服务层与路由层另行拒绝停用/human/缺失员工 |
| 决策范围：owner/admin 为 D3，其余 D2 | `decisionScopeForEmployee`，在 `employeePlan` 应用 |
| 决策高于员工上限时须由升级链上的 owner/admin 签；恢复必须带审批签名 | `claimResume` → `assertApprovalAuthority` → `approvalAuthority`；无签名/员工或决策记录缺失抛 `TASK_CONFLICT` |
| 取消在等待审批或审计门期间保持权威 | `claimResume` 与 `runClaimed` 在 `await` 后重读任务，离开等待态或不再 running 时不驱动旧状态转换 |
| 多语句写入与迁移原子性 | `withSavepoint`（`sqlite-db.ts`）包住 `putEmployee`、`SqliteDecisionStore.put` 与每个迁移的 up+记录写入 |
| 审卡权限 | `authorizeReview` → `reviewPermission` / `defaultReviewer` |
| 执行动作幂等缓存按任务清空 | `rejectTaskReview`、`reopenForPipeline` 调 `ActionResultStore.clear()`；重跑时重新执行副作用 |

### 4.3 任务状态转换

- **`claim`**：非 pending 的任务原样返回；依赖未完成报 `TASK_BLOCKED`；工作区创建失败则任务转 `failed`；否则派发并转 running。
- **`dispatch` / `resume`**：先 `claim` 或 `claimResume`，再 `runClaimed`。
- **`claimResume`**：已归档、不在 `awaiting_decision`、或决策无审批签名时，报 `TASK_CONFLICT`；等待决策后若任务被取消，也拒绝恢复。
- **`cancel`**：已归档或已 done/failed 报 `TASK_CONFLICT`；已取消则幂等返回；运行中的任务先标记再中止，`runClaimed` 丢弃迟到的结算。
- **`rejectTaskReview`**：归档并移除 worktree，清空结果与 `ActionResultStore` 缓存，任务回到 `pending`。
- **`acceptTaskReview`**：`GitWorktreeManager.merge` 的结果不是 merged 或 up-to-date 时抛 `TASK_CONFLICT`，任务留在 review、worktree 保留；成功则归档 worktree，任务转 `done`。merge 的脏检查仍忽略未跟踪文件，但 HEAD 等于 base 且留有未跟踪残留时判 `no-commit`（→ 409，deferred #48 已销项）；树干净的 no-op 仍回落 `up-to-date`。

### 4.4 边界

- **消费者**：看板（参与者、负责人解析、派单、审卡授权）；对话（员工、技能、运行时）；Apollo 执行臂（`runtimeId`、`systemPrompt`、技能指令、工具清单、并发、预算）；定时任务调度器；`board_list_participants` MCP 工具；监督台组织视图。
- **依赖**：persistence、decision-service、grading policy、SOP、experience、goal-templates、workspace manager、audit gate、skill catalog。不依赖运行时注册表。
- **只在 SQLite 模式下装配**：`RosterService` 与团队、员工路由要求设置了 `ZEUS_DB_FILE`；内存模式下没有这两组路由，`MemoryRosterStore` 只用于测试。
- **冻结与遗留**：apollo 的 roles / teams / profiles 是另一套并行模型（JSON 文件存储，路由在 `/api/v1/apollo/{roles,teams,profiles}`），按 handoff P3-06 冻结，不删不迁；实测活库里三张表全为空。6.12 起该面与 DAG 任务生命周期默认不装配（serve 仅 `ZEUS_APOLLO_CONTROL=1` 时构造 stores 与 `TaskLifecycleService`，49 条路由不挂）；页面在用的 `/api/v1/apollo/repos`、`/api/v1/apollo/runtimes` 两个读函数常挂，不触 stores。`DEPARTMENT_NOT_FOUND`、`DEPARTMENT_CONFLICT`、`POSITION_CONFLICT`、`HIERARCHY_CYCLE` 四个错误码已无抛出点。`src/registry/roster.ts` 与监督台的「名册」页指的是执行器注册表，不是组织花名册。

## 五、Apollo 任务管理与交付看板

### 5.1 文件

| 层 | 文件 | 行数 | 职责 |
|---|---|---|---|
| 看板 | `src/board/service.ts` | 557 | 卡规则、负责人解析、`clientRef` 幂等、`move`、`setStatus`、`linkExecution`；改列统一走 `applyStatus`，改列后经 `onStatusChange` 广播（看板自身不知道订阅者是谁） |
| 看板 | `src/board/exec.ts` | 321 | `runBoardTask`（卡 → org task，`reclaimTask` 重认领 pending 关联任务，按已有任务数编号 run）、`syncBoardTask`、证据摘要 |
| 看板 | `src/board/model.ts` | 159 | 六列、`BOARD_TRANSITIONS`、`mapOrgTaskStatus` |
| 看板 | `src/board/insight.ts` | 444 | 只读的卡片诊断、nudge 来源识别、失败归因 |
| 看板 | `src/board/cli.ts` | 390 | `zeus board …`，一个 HTTP 客户端 |
| 看板 | `src/http/board-v1.ts` | 539 | 路由，含审卡授权、产物下载与错误映射 |
| 看板 | `src/http/board-page.ts` | 188 | `/board` 页面壳（标记）；样式在 `src/http/board-page-style.ts`（410），浏览器脚本在 `src/http/client/board.js` |
| 执行臂 | `src/execution/apollo/executor.ts` | 482 | `ApolloOrgTaskExecutor.run`：提示词拼装、预算、等级关卡、spawn、证据、限流识别 |
| 执行臂 | `src/execution/apollo/invoker.ts` | 135 | `planApolloRun`：提示词 → argv |
| 执行臂 | `src/execution/apollo/host-spawn.ts` | 147 | 执行臂唯一的 `child_process` 出口：`merge`/`replace` 环境模式、独立进程组、超时回收进程组 |
| 执行臂 | `src/execution/apollo/agent-runtime/runtime-registry.ts` | 343 | 10 个运行时适配器与 `buildCommand` |
| 执行臂 | `src/execution/apollo/agent-runtime/catalog.ts` | 394 | CLI 发现、版本探测、PATH 之外的目录回退 |
| 执行臂 | `src/execution/apollo/agent-runtime/execution-preset.ts` | 61 | 运行时 → 适配器，叠加 profile 提示词前缀、env、命令覆盖 |
| 执行臂 | `src/execution/apollo/agent-runtime/rate-limit.ts` | 73 | `detectRateLimit`：429 / 配额用尽的输出识别 |
| 执行臂 | `src/execution/apollo/control-plane/task-lifecycle.ts` | 902 | apollo 任务投影、指标、预算、导出、`acceptRun` / `rejectRun`（`acceptRun` 先结算 org task 再写 run/audit）；流水线/DAG 方法群经 11 个委托方法转发给 `TaskLifecycleExecutor` |
| 执行臂 | `src/execution/apollo/control-plane/task-lifecycle-executor.ts` | 1413 | `TaskLifecycleExecutor`：serial/DAG/parallel 执行方法群（execute/retry/rerun/dag/approve/reject + 运行体与 10 个私有 helper），持有自有 `TaskLifecycleDeps` 并经窄接口 `TaskLifecycleHost` 回调宿主服务（task 投影/运行存取/accept/reject/`normalizePipeline`）；2026-12-25 自 `task-lifecycle.ts` 外置 |
| 执行臂 | `src/execution/apollo/control-plane/task-lifecycle-model.ts` | 525 | 任务 / 流水线 / 运行记录的类型与纯解析（`parsePayload` / `parsePipeline` / `toTaskRecord` 等）；2026-12-25 自 `task-lifecycle.ts` 拆出，后者重导出公共类型 |
| 执行臂 | `src/execution/apollo/store/run-evidence.ts` | 325 | `ApolloRunStore` 端口、SQLite 实现、预算评估 |
| 共享 | `src/core/org/audit-gate.ts` | 232 | `createAuditGate`：在 worktree 里运行 themis，保留报告；超时回收整组进程 |
| 共享 | `src/core/org/workspace/git-worktree.ts` | 252 | worktree 的获取、归档、释放、合并 |
| 共享 | `src/core/org/execution/runner.ts` | 302 | `runTask`：工具守卫、等级守卫、截止时间、重试、动作幂等 |
| 定时 | `src/core/org/scheduled-triggers.ts` | 267 | 触发模型 v2：触发类型（`schedule`/`event`/`webhook`）、封闭事件目录（4 项）、去重键、事件上下文拼装（设计稿 `docs/design-scheduled-triggers.md`） |
| 定时 | `src/core/org/scheduled-event-trigger.ts` | 432 | 持久队列事件派发器：匹配任务、SQLite 队列去重与上限（超限显式 `dropped`）、按任务最小间隔节流、严格 FIFO 串行 drain 与忙退避、崩溃/已有 run 状态对齐（`trigger='event'`） |
| 定时 | `src/core/org/scheduled-board-events.ts` | 69 | 看板列变化 → 调度事件（`in_review`/`done`/`in_progress`/`blocked` 分别映射 `board.task.review`/`done`/`started`/`blocked`；`backlog`/`todo` 与无组织的卡不产出） |
| 定时 | `src/core/org/scheduled-fire-guard.ts` | 50 | 同一任务同时只跑一个：进程内 in-flight 集合 + 任务行的 `running_since`（别的进程开的火） |

### 5.2 一张卡从运行到合并

1. `POST /api/v1/board/tasks/:id/run` 进入 `runBoardTask`。卡是 `done`、`dependsOn` 里的卡没有完成，或关联的 org task 处于活跃非终态（`running` / `awaiting` / `review`）时拒绝；关联任务为 `pending`（驳回或重开后）时记入 `reclaimTask`，允许重认领。
2. `requireAgentEmployee` 要求负责人是花名册上在职的 agent 员工且有 `runtimeId`。
3. 无 `reclaimTask` 时 `OrgService.createTask` 建 org task，幂等键为 `board:<卡号>:run:<n>`，其中 `n` 为卡片已拥有的 `board:<卡号>:run:` 前缀任务数；载荷带 `workspace` 策略、依赖映射和 `reviewRequired: true`。有 `reclaimTask` 时复用该任务并重新 `claim`/`dispatch`。
4. `claim` 过依赖门，`employeePlan` 算出工具清单与决策范围，校验 SOP。
5. `GitWorktreeManager.acquire` 校验仓库白名单后 `git worktree add --detach`。失败则任务在认领阶段转 `failed`。
6. `TaskWorker` 按员工排队，`runTask` 执行，`ApolloOrgTaskExecutor.run` 拼出指令：员工 `systemPrompt`、技能指令、profile 前缀、卡片说明与验收标准。
7. `hostSpawn` 在 worktree 里启动运行时 CLI。退出码 0 但输出命中限流特征，判为业务失败。
8. 运行证据先落 `apollo_runs`，输出截到 64,000 字符。
9. `runClaimed` 在 `complete` 结算前先跑审计门。门失败则任务转 `failed` 并归档 worktree；门通过且需要评审，任务停在 review、worktree 保留。未配置审计门则走原路径。
10. 卡片列由 `mapOrgTaskStatus` 从 org task 投影。推送靠 `TaskWorker` 的 `onSettled`，拉取靠页面每 8 秒对进行中的卡调 `POST /sync`。
11. 审卡权限：`authorizeReview` 取显式 `reviewer`，否则取组织里唯一的在职 owner/admin；都解析不到则保持评审开放。
12. accept：看板路径 `acceptTaskReview` 调 `GitWorktreeManager.merge` 做 `git merge --no-ff`，冲突或基仓/worktree 有已跟踪未提交更改时抛 `TASK_CONFLICT`（HTTP 409），任务留在 review；成功则 worktree 归档为 tar.gz，任务转 `done`，卡片跟随。apollo 路径 `acceptRun` 先 `commitWorktree`，再调用 `acceptTaskReview` 合并，成功后才 `pinRunCommit`、`recordRun`、`appendEvent`、`syncFinalLaneCommit`、`recordAudit`。
13. reject：归档并移除 worktree，清空结果与动作缓存，任务回到 `pending`，卡片回到 todo；下次 run 走 `reclaimTask` 重认领。

定时任务是同一条执行面的简化分支：`ScheduledPromptRunner` 每 30 秒扫描，到点后在临时目录直接 spawn 运行时，10 分钟超时，遇限流换备用运行时重试一次；不建卡、不建 org task、不过门、不评审。三条触发路径（定时／事件／手动）共用一套运行生命周期：运行时开始就落一行 `status='running'` 的 run，结束后结算为 `done`/`failed`，任务行用 `running_since` 标记「此刻有火在飞」；进程重启把遗留的 `running` 行归为 `failed`/`interrupted`（boot reconcile），不留永远不会结束的「运行中」。同一任务同时只跑一个（`scheduled-fire-guard.ts`）：手动跑撞上正在跑的任务返回 409，定时路径这一轮跳过、事件路径投递保持 `queued` 退避稍后串行补跑（不丢弃）；`scheduled_event_deliveries` 队列把「任务已在跑 / 节流窗口未开」与「事件已接收」解耦——进程内并发调用串行化、队列深度超限（默认 50）才显式落 `dropped` 终态行。

触发模型 v2：定时任务除了墙上时间还可以等一个领域事件（事件目录 4 项：`board.task.review` 卡片进入待评审、`board.task.done` 完成、`board.task.started` 开始执行、`board.task.blocked` 进入阻塞，见 `docs/design-scheduled-triggers.md`）。看板改列后经 `BoardService.onStatusChange` 广播，`scheduled-board-events.ts` 把它翻译成事件，`ScheduledEventTrigger` 按事件 `organizationId` 匹配同组织、事件名相同的任务（停用任务入队后 drain 时落 `dropped`），先入队 `scheduled_event_deliveries`（迁移 0042，`UNIQUE(prompt_id, event_key)` 幂等）再按每任务串行 FIFO 跑；去重键是「事件名+本次发生标识」（卡片用 `卡号@改列时刻`），同一次发生只入队一次、最多成功执行一次；runtime 失败写 `failed` run 不重放。

### 5.3 边界

- **鉴权**：看板路由用 `zeus:board:read|write|admin`，apollo 路由用 `zeus:org:read|write`。`ZEUS_BOARD_AGENT_TOKEN` 只满足 board 的读写，删卡、评审、同步、移到 done 一律 403。
- **MCP**：9 个 `board_*` 工具（`src/mcp-server.ts`）与路由一一对应，不含删卡、同步、评审、产物下载。
- **nudge**：zeus 仓内没有 nudge 代码；nudge 持有 board 凭据建卡，zeus 按 `origin` 或描述形状识别它。
- **看板 → 定时**：看板只广播「卡改了列」，不导入定时任务模块；事件的含义、匹配与运行都在定时侧（`scheduled-board-events.ts` + `scheduled-event-trigger.ts`）。事件触发持久化（迁移 0042）：**一次运行真正开始之前**进程崩溃，重启经 `reconcileEventDeliveries` 把遗留 `running` 投递重排回 `queued` 补跑（按 `(prompt_id, event_key)` 幂等不重复入队）；若 run 已开始后因进程崩溃中断，`reconcileInterruptedRuns()` 先将 run 结算为 `failed`/`interrupted`，队列 drain 对齐为 `failed` 而**不自动重放 runtime**（避免重复外部副作用）；节流与忙退避只推迟执行不丢事件，仅超深度上限或任务停用/删除时显式落 `dropped`。
- **冻结**：`task-lifecycle.ts` 里的流水线、DAG、lanes、coordinator 只能通过 `POST /api/v1/apollo/tasks` 建的任务触达，看板卡不经过它们；按 P3-06 冻结。`agent-runtime/pipeline.ts`、`policy/account-discovery.ts`、`policy/confirmations.ts` 等文件没有测试以外的引用方。

## 六、聊天（办公室对话）

### 6.1 文件

| 文件 | 行数 | 职责 |
|---|---|---|
| `src/core/org/chat-turn-service.ts` | 1303 | `ChatTurnService`：`startTurn`（启动失败结算、员工在职校验）、停止、重试、限流 fallback 编排、并发上限；会话规划/权限卡/契约分别委托给下面三个模块 |
| `src/core/org/chat-turn-contracts.ts` | 285 | 常量、`ChatTurnServiceDeps` 与输入/结果类型、错误类、`performFsRequest`（原服务公共符号在此 re-export） |
| `src/core/org/chat-turn-permissions.ts` | 234 | `ChatPermissionBook`：`pendingAsks` 权限卡账本、`sessionGrants` 会话授权、TTL 定时器与 `createAsk`/`answerDetailed`/`cancelForTurn`/`clearGrants`/`hasGrant` |
| `src/core/org/chat-turn-generation.ts` | 178 | `planAcpGeneration`（ACP session 代次规划）、`makeTurnProfileSnapshot`、`snapshotFields`、`appendReopenSystemMessage`（store 上的纯函数） |
| `src/core/org/chat-turn-lifecycle.ts` | 396 | turn 状态机、`TurnRegistry`（单飞与取消钩子）、`reconcileInterruptedTurns` |
| `src/core/org/acp-client.ts` | 707 | ACP v1 stdio JSON-RPC 客户端：初始化、开/载/续会话、prompt、取消、权限应答、进程组终止 |
| `src/core/org/acp-runtime.ts` | 29 | ACP 启动命令表（`codebuddy --acp`、`doubao acp serve`）与 `isAcpRuntime` |
| `src/core/org/chat-turn-exec.ts` | 288 | 非 ACP 运行时的一次性执行器、提示词拼装、`ChatRateLimited`；子进程使用 `buildChatChildEnv` + `envMode: 'replace'` |
| `src/core/org/chat-workspace.ts` | 318 | 私有目录与仓库工作区、realpath 包含判定、敏感路径规则、子进程 env 白名单 |
| `src/core/org/chat-permission-policy.ts` | 200 | `evaluatePermissionRequest`：allow / deny / ask |
| `src/core/org/chat-runtime-policy.ts` | 59 | `resolveChatAllowedRuntimes`：`ZEUS_CHAT_ALLOWED_RUNTIMES` 三态，未配置时 fail-closed |
| `src/core/org/chat-identity.ts` | 103 | profile 快照与身份文本 |
| `src/core/org/chat-stream.ts` | 376 | `ChatTurnEventHub` 与 `streamChatTurnEvents`（SSE） |
| `src/core/org/chat-store.ts` | 712 | 领域类型、`ChatStore` 端口、内存实现 |
| `src/core/persistence/sqlite-chat-store.ts` | 708 | SQLite 实现 |
| `src/http/chat-v1.ts` | 799 | `ChatDeps` 与 14 个路由处理函数（员工在职校验、标题限长、重复参数处理、删除会话清理 runs 目录） |

装配在 `src/http/serve.ts` 的 chat 段，注册在 `src/http/server.ts` 的 `if (deps.chat)` 块内。前端在 `web/supervisor/index.html` 的对话视图。`src/chat/cli.ts` 是 `npm run chat` 的本地 REPL，与这个模块无关。

### 6.2 数据

| 表 | 迁移 | 要点 |
|---|---|---|
| `conversations` | 0031、0036 | 员工、组织、运行时、工作区类型与目录、权限模式 |
| `messages` | 0031、0034、0035 | `turn_id`、`attempt`、`status`、首选与实际运行时、失败类别 |
| `chat_turns` | 0035 | 状态、尝试次数、当前尝试、`client_request_id`、取消标记、技能列表 |
| `chat_session_generations` | 0035 | 运行时、cwd、ACP 会话 id、开启方式、关闭原因、profile 快照 |
| `chat_turn_attempts` | 0035 | 每次尝试一行，关联 generation 与 ACP 会话 |
| `chat_events` | 0035 | thought、tool_call、tool_update、permission 四类事件与应答状态 |

幂等靠 `chat_turns` 上 `(conversation_id, client_request_id)` 的部分唯一索引。权限卡的"首答获胜"靠条件更新 `WHERE id = ? AND status = 'pending'`。

### 6.3 一轮对话

1. `postChatMessageRoute` 复核运行时白名单与正文长度，规范 `clientRequestId`，按它查已有 turn，查到则直接返回；有运行中的 turn 返回 409。
2. `startTurn` 的闸门顺序：幂等 → `assertConcurrency` → `hasRunningTurn` → `assertWorkspaceAllowed` → 解析并创建工作区。之后写入 turn 与用户消息，登记进 `TurnRegistry`，后台 `runTurn`，路由返回 202。
3. `prepareAcpGeneration` 决定会话怎么开：运行时与目录都没变则 resume；变了则关闭旧 generation 后新开；旧数据收编为 load。
4. `beginAttempt` 建空的 agent 消息行与尝试行。
5. `runAcpAttempt` 生成白名单 env，构造 `AcpClient`，初始化并探测能力，开或续会话，发 prompt。每个尝试都是一个新进程。
6. ACP 事件转成聊天事件：正文增量、thought、工具调用即时落库并发布；权限请求进入 `handleAgentPermissionRequest`，能自动判定的直接应答，否则挂起为权限卡，5 分钟无人应答按过期拒绝。
7. SSE 在 `GET /turns/:turnId/events`，先订阅再回放。
8. 结算：成功转 completed；失败由 `settleFailure` 归类并写系统说明行。

停止分五步：请求取消 → 持久化取消标记 → 取消所有挂起的权限卡 → 向运行时发 cancel → 5 秒宽限后仍未结算则 SIGTERM，再 2 秒 SIGKILL。重试只接受 failed、cancelled、interrupted 的 turn，开新的尝试且不新增用户消息。限流兜底只在尚未产生任何输出时触发，在备用运行时上新开 generation 并重建上下文。进程重启时 `reconcileInterruptedTurns` 把残留的 running turn 标为 interrupted。

### 6.4 边界

- **与组织结构**：只依赖 `roster.ts` 的 `Employee`、`Team` 类型和 `skill-catalog.ts` 的类型，数据经 `ChatDeps` 闭包注入，不调用 `RosterService` 或 `OrgService`。
- **与运行时**：运行时列表与 `acp` 能力位来自注册表；ACP 启动命令写在 `acp-runtime.ts`。两处过去靠人工保持一致，2026-12-24 起由 `runtime-registry.test.ts` 的双向哨兵钉住（注册表 acp 位 ↔ `ACP_COMMANDS`）。
- **与看板**：每次 ACP 会话都挂一个 `zeus-board` stdio MCP，令牌是 `ZEUS_BOARD_AGENT_TOKEN`（经 per-session `mcpServers` 的 `ZEUS_MCP_TOKEN` 注入，不进子进程环境）。对话里的 agent 因此能读看板、建卡、留言、移动、触发运行，但不能删卡、评审或调用对话与定时任务接口。MCP 里没有任何 chat 工具。一次性（非 ACP）路径不挂 MCP，只携带 `ZEUS_BOARD_URL`，不能调用看板工具。
- **与定时任务**：互不导入，只借用 `scheduled-prompt-exec.ts` 的输出上限与横幅剥离两个工具。

## 七、把三者连起来的模块

| 文件 | 行数 | 职责 |
|---|---|---|
| `src/http/server.ts` | 1510 | 全部路由注册（含 memory / diary / skills / mentorships / intents / escalations / connectors / data-domain / delegation / watches / roster / inbound-a2a / executor / mcp / observability / page / auth / event-stream 的路由字面量与 preHandler，handler 委托给对应 `*-routes.ts` 或其工厂产物）；`requireServiceScope` 接受操作员 bearer、hub 会话 cookie（写操作另需 CSRF 头）或带对应 scope 的 service JWT；全局 `setErrorHandler` 将未分类错误映射为固定 ProblemDetails |
| `src/http/intents-routes.ts` | 380 | 意图编排 10 个 handler：`POST /api/intents`（含 DAG 意图）、`POST /api/intents/recognize`（第四刀迁入的 `recognizeIntentRoute`）、`GET /api/intents/:id`、cancel、dag、`GET /api/active-intents`、`GET /api/cost`、replay、trace 与 A2A push 回调；`VALID_TASK_STATES` 常量随迁；2026-12-25 自 `server.ts` 外置 |
| `src/http/escalations-routes.ts` | 226 | 升级队列 7 个 handler（列表/单条/approve/reject/approve-resume/approve-contract/resolve）与 `ESCALATION_STATUSES` / `ESCALATION_KINDS`；2026-12-25 自 `server.ts` 外置 |
| `src/http/connectors-routes.ts` | 158 | 连接器面 6 个 handler（列表/单条/declare/connect/revoke/tools call，令牌始终脱敏）与 `CONNECTOR_STATUSES`；2026-12-25 自 `server.ts` 外置 |
| `src/http/data-domain-routes.ts` | 280 | 数据域治理 8 个 handler（`/api/domains`、access 干跑、grants 签发/撤销、dataDomains disconnect / retarget-tenant、write-grants、execution-delegations）与共用 `dataDomainScopeOf(deps, id)`；2026-12-25 自 `server.ts` 外置 |
| `src/http/delegation-routes.ts` | 129 | 委托契约 4 个 handler（签发/列表/单条/撤销）；2026-12-25 自 `server.ts` 外置 |
| `src/http/watches-routes.ts` | 141 | watch 触发面 5 个 handler（注册/列表/单条/撤销与手动 tick）；2026-12-25 自 `server.ts` 外置 |
| `src/http/memory-routes.ts` | 400 | 记忆面 14 个 handler 函数：操作者面 events/facts/replay/recall/retract/forget-subject/retractions/integrity/snapshot/reconcile 与 MemoryPort v1 §7 服务面 recall/remember/forget/counts；2026-12-25 自 `server.ts` 外置 |
| `src/http/diary-routes.ts` | 108 | 日记面 3 个 handler 函数（E8.3 读取/导出/生成，生成经 DataDomain.write 落盘）；2026-12-25 自 `server.ts` 外置 |
| `src/http/skills-routes.ts` | 284 | 技能目录 9 个 + 师徒关系 5 个 handler 函数（E2.1–E2.5 注册/版本/安装/卸载/废弃/加固/组队与授徒/授课/考核/解散）及状态白名单常量；2026-12-25 自 `server.ts` 外置 |
| `src/http/roster-routes.ts` | 93 | 名册面 3 个 handler：`GET /api/roster/public`、`GET /api/roster/keys` 与 service-scope 面的 `GET /api/roster`；工厂 `createRosterRoutes(deps, { now, maxAge, attestationTtl })` 在创建时绑定闭包；2026-12-25 自 `server.ts` 外置 |
| `src/http/inbound-a2a-routes.ts` | 209 | 入站 A2A 面 2 个 handler：`GET` / `POST /.well-known/agent-card.json`（含迁入的 `untrustedCallerName`）；工厂 `createInboundA2aRoutes(deps, { now, maxAge, attestationTtl })`；2026-12-25 自 `server.ts` 外置 |
| `src/http/executor-routes.ts` | 72 | 执行 Agent 面 3 个 handler：`POST /api/executors`、`DELETE /api/executors/:name`、`POST /api/executors/:name/reinstate`；工厂 `createExecutorRoutes(deps)`；2026-12-25 自 `server.ts` 外置 |
| `src/http/mcp-routes.ts` | 108 | 两组 MCP 面 handler：`createDataDomainMcpRoutes(deps, { mcp, dataDomainStore, actorHeader })` 提供 `GET`/`POST /mcp` 发现与 RPC，`createRuntimeMcpRoutes(deps, { operatorToken, memoryServiceTokens })` 提供 `GET`/`POST /api/mcp`；2026-12-25 自 `server.ts` 外置 |
| `src/http/observability-routes.ts` | 199 | 可观测面 4 个工厂共 6 个 handler：`createTraceRoutes`（`GET /api/v1/traces`）、`createEvalRunRoutes`（`GET /api/v1/eval-runs`）、`createAuditRoutes`（`GET /api/audit/summary`、`GET /api/audit`）与 `createMetricsRoutes`（`GET /metrics`、`GET /api/metrics/history`）；2026-12-25 自 `server.ts` 外置 |
| `src/http/page-routes.ts` | 152 | 页面面 5 个 handler：`GET /`、`/supervisor`、`/zeus-tokens.css`、`/board`、`/scheduled`；内含 `supervisorPageHtml`、`readWebAsset`、boardAuthScript、orgListScript；工厂 `createPageRoutes(deps)`；2026-12-25 自 `server.ts` 外置 |
| `src/http/auth-routes.ts` | 97 | Model Hub 登录面 4 个 handler：`GET /auth/model-hub/login`、`GET /auth/model-hub/callback`、`POST /auth/model-hub/logout`、`GET /api/auth/me`；内含 `originOf` / `callbackUrl`；工厂 `createAuthRoutes(deps, { hub })`；2026-12-25 自 `server.ts` 外置 |
| `src/http/event-stream-routes.ts` | 112 | 事件流面 2 个 handler：`GET /api/intents/:id/events` 与 `GET /api/v1/chat/turns/:turnId/events`；经 `sse.ts` 的共享 `liveSseStreams` 计数与工厂 ctx 传入的 `attachGraceMs` 脱离 `server.ts` 闭包；2026-12-25 自 `server.ts` 外置 |
| `src/http/route-support.ts` | 470 | 路由共用辅助：响应信封与错误分类/映射（`mapRuntimeError`、`mapDiaryError` 等）、请求形态解析（`parseDagSpec`、`parseDataDomainSource` 等）、cookie / bearer 工具；2026-12-25 自 `server.ts` 拆出，`server.ts` 原导出名不变 |
| `src/http/sse.ts` | 128 | `streamIntentProgress` 与 `EventStreamSocket` / `StreamIntentProgressOptions`：意图进度 SSE 的 keepalive、attach grace 与幂等 teardown；新增导出 `liveSseStreams`（`{ count: 0 }`）共享计数对象，供 `event-stream-routes.ts` 的两个 SSE handler 与 `server.ts` 共用并发上限；2026-12-25 自 `server.ts` 拆出 |
| `src/http/serve.ts` | 1497 | `assembleHttp`：按配置装配 board、org、chat、apollo、定时任务及其 store；chat 注入 `runsRoot` 与 ACP MCP 配置 |
| `src/state/boot.ts` | 1733 | 内核装配：决策后端、名册、连接器、记忆、监督 |
| `src/core/persistence/schema.ts` | 1136 | 基线 DDL 与迁移 0001–0039；每个迁移在保存点内执行 up 与记录 |
| `src/core/persistence/sqlite-db.ts` | 81 | `openSqlite` 与共享的 `withSavepoint`（可重入保存点，多语句写入与迁移的原子边界） |
| `src/execution/apollo/agent-runtime/runtime-registry.ts` | 343 | 对话与执行臂共用的运行时目录 |
| `src/execution/apollo/host-spawn.ts` | 147 | 两条执行路径共用的子进程出口（支持 `merge`/`replace` 环境模式与进程组回收） |
| `src/mcp-server.ts` | 456 | `zeus mcp`：stdio JSON-RPC 桥，`board` profile 只暴露 `board_*` |

装配是条件化的：未设置 `ZEUS_INTERNAL_TOKEN` 时整组 bearer 路由不挂载；未设置 `ZEUS_DB_FILE` 时没有花名册路由；`apolloTaskLifecycle` 与 `apolloControlPlane` 只在持久化模式下存在。

## 八、测试覆盖

| 模块 | 主要测试文件 |
|---|---|
| 组织结构 | `roster-service.test.ts`、`authority.test.ts`、`employee-execution.test.ts`、`org-service.test.ts`、`task-worker.test.ts`、`skill-catalog.test.ts`、`sqlite-roster-store.test.ts`、`tests/org-contract-v1.test.ts`、`tests/board-review-auth.test.ts` |
| Apollo 与看板 | `tests/board-http.test.ts`、`src/board/*.test.ts`、`tests/apollo-integration.test.ts`、`tests/apollo-task-lifecycle.test.ts`、`tests/apollo-review.test.ts`、`tests/apollo/**`、`execution/runner.test.ts`、`workspace/git-worktree.test.ts`、`accept-merge.test.ts`、`audit-gate.test.ts`、`tests/e2e` 脚本 `scripts/e2e-employee.mjs` |
| 聊天 | `chat-turn-service*.test.ts`、`chat-turn-lifecycle.test.ts`、`acp-client.test.ts`、`chat-turn-exec.test.ts`、`chat-workspace.test.ts`、`chat-permission-policy.test.ts`、`chat-stream.test.ts`、`sqlite-chat-store.test.ts`、`src/http/chat-v1.test.ts`、`tests/web-supervisor-chat-*.test.ts`，夹具 `tests/fixtures/fake-acp-server.ts` |
| 定时任务 | `scheduled-prompts.test.ts`、`scheduled-prompt-exec.test.ts`、`scheduled-prompt-runner.test.ts`、`tests/scheduled-prompts-http.test.ts` |
| MCP | `tests/mcp-server.test.ts` |

## 九、维护

- 新增或移动文件时更新对应小节的表；行数一栏写 `wc -l` 的现测值，并改状态行的依据提交。
- 路由数变化时重跑第二节的统计方式，或直接引用 `tests/operator-surface-coverage.test.ts` 的普查结果。
- 发现的问题不写在本文，写进审查报告，修完后从报告的"未处置"移到"已处置"。
