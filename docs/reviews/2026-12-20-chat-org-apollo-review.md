# 聊天、组织结构、Apollo 任务管理代码审查（2026-12-20）

评审范围：`/Users/jiangfeng/000mycodes/zeus` 的 `dev` 分支，起点提交 `168a7c1`。对象是 [模块地图](../architecture-chat-org-apollo.md) 列出的三个模块及其连接层：`src/core/org/`（花名册、组织服务、任务 worker、聊天）、`src/board/`、`src/execution/apollo/`、`src/http/{board,org,chat,apollo}*-v1.ts`、`src/http/server.ts` 的路由注册与鉴权、`src/core/persistence/` 的相关 store 与迁移。
评审性质：审查加修复。审查阶段只读；确认属于缺陷且不改变产品语义的，补能复现的测试后修复并提交；需要取舍行为的，只记录选项与建议，不改。
证据约定：每条发现写明文件与函数、触发条件、影响、是否经测试复现。行号会漂移，以函数名定位。
模块结构、依赖方向与关键路径见模块地图，本文不重复。

## 一、审查重点

这三个模块共用同一条执行链，出问题时表现相似（卡片停在某一列、任务不结束、权限没拦住），所以审查按"会让链路静默出错"的地方排优先级：

1. **状态一致性**：卡片、org task、worktree、`apollo_runs` 四处的状态是否总能对上；失败、驳回、重跑之后有没有留下无法推进的状态。
2. **权限是否 fail-closed**：审批与审卡在依赖缺席时是拒绝还是放行；停用员工、跨组织访问在各消费方是否一致。
3. **子进程与资源**：取消、超时、崩溃之后的进程、worktree、SSE 连接是否释放；两条执行路径给子进程的环境是否一致。
4. **并发与原子性**：同一张卡并发运行、同一会话并发发消息、并发写入花名册时的竞态；多语句写入是否有事务。
5. **输入与错误边界**：路由层校验、内部错误是否以 500 泄漏细节、幂等键是否真的幂等。

## 二、进入审查前的线索

以下九条来自模块梳理，是审查的起点。前八条已在源码中核对到具体代码，第九条待核对。

| # | 模块 | 线索 | 核对位置 | 状态 |
|---|---|---|---|---|
| 1 | 看板 | 驳回后无法从卡片重跑：`rejectTaskReview` 把 org task 置回 `pending`，而 `runBoardTask` 对非终态任务直接返回冲突，且没有路径把该任务重新入队 | `src/board/exec.ts` `runBoardTask`；`src/core/org/org-service.ts` `rejectTaskReview` | 已核对 |
| 2 | 看板 | 第三次运行是空操作：已运行次数只有 0 和 1 两种取值，幂等键到 `board:<卡号>:run:1` 为止，第三次拿到已失败的任务，认领时原样返回，路由仍回 202 | `src/board/exec.ts` `previousAttempts` | 已核对取值；空操作一段待测试复现 |
| 3 | 看板 | accept 不保证有产物：脏检查带 `--untracked-files=no`，未跟踪文件不计入；运行期间没有提交时 worktree HEAD 等于基线，被判 `up-to-date` 直接完成，什么都没合并 | `src/core/org/workspace/git-worktree.ts` `merge` | 已核对判定条件 |
| 4 | 组织 | 审批权限在依赖缺席时跳过而不是拒绝：`assertApprovalAuthority` 在任务没有员工或决策、或 roster / decisions 未接线时直接返回 | `src/core/org/org-service.ts` `assertApprovalAuthority` | 已核对 |
| 5 | 聊天 | 停用的 agent 员工仍能新建会话：员工列表来自 `listAllEmployees()`，建会话只判断 `type === 'agent'`，不看 `status` | `src/http/chat-v1.ts` `createChatConversationRoute` | 已核对路由层；`startTurn` 是否兜底待查 |
| 6 | 聊天 | 两条执行路径给子进程的环境不对称：ACP 路径用白名单 `buildChatChildEnv`，一次性路径经 `hostSpawn` 继承完整环境、只删 `MODEL_HUB_*`；`chat-turn-exec.ts` 的注释说会传看板令牌，`serve.ts` 实际只传了看板地址 | `src/core/org/chat-turn-exec.ts`；`src/http/serve.ts` chat 装配段 | 已核对 |
| 7 | 聊天 | ACP 没有单请求超时：`callTimeoutSeconds` 是可选项，没有任何调用方设置，只有整轮 10 分钟的墙钟 | `src/core/org/acp-client.ts` | 已核对 |
| 8 | 组织 | `putEmployee` 写员工行与 profile 行是两条语句，没有包在一个事务里 | `src/core/persistence/sqlite-roster-store.ts` `putEmployee` | 已核对 |
| 9 | 看板 | 看板的 accept 与 apollo 控制面的 `acceptRun` 是两条行为不同的 accept 路径 | `src/core/org/workspace/git-worktree.ts` `merge`；`src/execution/apollo/control-plane/task-lifecycle.ts` `acceptRun` | 已核对 |

九条线索的最终归属：#1 → A-2（已修）；#2 → A-1（已修）；#3 → 未处置，登记 deferred #48；#4 → C-2 已修，未接 `roster`/`decisions` 的路径保留为边界；#5 → 已修（服务层与路由层）；#6 → 子进程环境泄漏已修（一次性路径不带看板令牌保留为边界）；#7 → 未处置，登记 deferred #49；#8 → C-3 已修；#9 → A-6 已修。

## 三、审查发现

按严重度排列。每条给出模块、位置、触发条件、影响、复现方式与处置；行号会漂移，以函数名定位。发现编号用于本文与处置记录索引（H 高 / M 中）。

### 高严重度

#### H-1 一次性聊天执行路径继承宿主完整环境，泄漏服务端凭据
- **位置**：`src/core/org/chat-turn-exec.ts` `ChatTurnExecutor.execute`；`src/execution/apollo/host-spawn.ts` `hostSpawn`。
- **触发条件**：一次性（非 ACP）聊天执行路径经 `hostSpawn` 启动子进程，`hostSpawn` 默认把 `opts.env` 合并到 `process.env` 上，只删 `MODEL_HUB_*`。
- **影响**：`ZEUS_INTERNAL_TOKEN`、`ZEUS_BOARD_AGENT_TOKEN`、`ZEUS_RSK_KEY`、`ZEUS_SECRET_*` 以及宿主云凭据都会出现在任意一次性聊天子进程的环境变量中，用户消息触达的运行时可直接读取。
- **复现与处置**：新增测试 `src/core/org/chat-turn-exec.test.ts`（断言子进程环境不含敏感 token）与 `src/execution/apollo/host-spawn.test.ts`（`envMode: 'replace'` 不继承宿主环境）。修复：一次性路径改用 `buildChatChildEnv` 白名单，`hostSpawn` 新增 `envMode: 'replace'`，看板与定时任务保持默认 `merge`。提交 `52f1362`。测试通过。

#### H-2 执行臂与审计门在超时/中止时只终止直接子进程，孙进程残留
- **位置**：`src/execution/apollo/host-spawn.ts` `hostSpawn`；`src/core/org/audit-gate.ts` `createAuditGate`。
- **触发条件**：超时或 `AbortSignal` 触发时，原实现只对直接 child 发 `SIGTERM`；不响应 `SIGTERM` 或派生 helper 的子进程继续运行并写 worktree。另：`spawn` 的 `signal` 选项在 abort 时先报 `ABORT_ERR`，把超时误判为启动失败。
- **影响**：孤儿进程在 worktree 中继续写文件；运行结果与证据不一致，清理 worktree 可能失败。
- **复现与处置**：`tests/apollo-host-spawn.test.ts`、`src/core/org/audit-gate.test.ts` 增加「SIGTERM 被忽略的孙进程在宽限期后被 SIGKILL」与「abort 报 timeout 而非 spawn 错误」。修复：`detached: true` 启动进程组，`SIGTERM` 宽限后对进程组 `SIGKILL`；去掉 `spawn.signal`，用 `signal.aborted` 判定超时。提交 `389b5f6`（关联 A-5/B-8）。测试通过。

#### H-3 ACP 客户端关闭时可能不回收孙进程，信号异常可逃出定时器
- **位置**：`src/core/org/acp-client.ts` `AcpClient`（退出处理、`terminate`、`signalGroup`）。
- **触发条件**：① 直接子进程因 `terminate()` 退出后，exit handler 清掉了后续 `SIGKILL` 升级定时器，且身份判断比较已置空的 child，导致未响应 `SIGTERM` 的孙进程存活；② 对已消失/无权限进程组 `signal` 抛 `EPERM`/`ESRCH`，从 `close()` 或定时器回调抛出。
- **影响**：ACP 会话崩溃/取消后残留进程；错误逃出异步回调可能使进程崩溃。
- **复现与处置**：`src/core/org/acp-client.test.ts` 新增「子进程退出后仍 SIGKILL 孙进程（B-5）」与「EPERM 按 ESRCH 处理且异常不逃出定时器（B-6）」。修复：保留升级定时器、直接对进程组发信号、统一封装信号失败。提交 `45c7e6d`。测试通过。

#### H-4 审批恢复在决策无签名/记录缺失时会放行任务
- **位置**：`src/core/org/org-service.ts` `claimResume`、`assertApprovalAuthority`。
- **触发条件**：任务停在 `awaiting_decision`，但决策已被 SLA 超时关闭或自动裁决（`approvals` 为空），或员工/决策记录已不存在；原实现看到空审批列表就跳过权限判断，未接线 `roster`/`decisions` 时也直接返回。
- **影响**：未经人工签名的任务被恢复为 `running`，绕过 D2/D3 审批门。
- **复现与处置**：`src/core/org/org-service.test.ts` 新增「拒绝恢复已关闭但无签名的决策（C-2）」及缺失员工/决策记录用例。修复：恢复必须存在最后一位审批人签名；员工或决策记录不可解析时抛 `TASK_CONFLICT`；层级校验保持 `approvalAuthority`。提交 `2c5e63f`。补充：未接线 `roster`/`decisions` 的路径仍返回（见 §四 边界）。

#### H-5 取消与异步审批/审计门竞态，终态被旧记录覆盖
- **位置**：`src/core/org/org-service.ts` `claimResume`、`runClaimed`；`src/core/org/audit-gate.ts` 配合处。
- **触发条件**：① `claimResume` 等待决策结果期间 owner 取消任务，原来的 `transition` 使用等待前的旧任务对象，把 `cancelled` 写回 `running`；② `runAuditGate` 是 `runClaimed` 结算路径中唯一真实 `await`，期间取消会把 `cancelled` 覆盖回 `done`。
- **影响**：已取消任务被复活或标完成，执行结果与审计状态不一致。
- **复现与处置**：`src/core/org/org-service.test.ts`「等待审批期间取消不被覆盖（C-5）」；`src/core/org/audit-gate.test.ts`「审计门期间取消不被覆盖（A-7）」。修复：await 之后重新读取任务并在离开 `awaiting_decision`/不再 `running` 时拒绝或返回当前终态。提交 `e68b21d`、`97f7880`。测试通过。

#### H-6 `acceptRun` 在组织合并失败时留下 `run=done` / `task=review` 半成品
- **位置**：`src/execution/apollo/control-plane/task-lifecycle.ts` `acceptRun`。
- **触发条件**：`commitWorktree` 成功，但 `acceptTaskReview` 因基仓 dirty/冲突抛 `TASK_CONFLICT`；原实现先调用 `recordRun` 与 `appendEvent` 把 run 记为 `done` 并写 accepted 事件，再调用 `acceptTaskReview`。
- **影响**：任务留在 `review`、worktree 保留，但 run 已不可再次 `accept`（状态不是 `review`），证据与任务状态互相矛盾。
- **复现与处置**：`tests/apollo-review.test.ts`「leaves the run in review when the org task merge is blocked」：dirty 基仓下断言 task/run 均为 `review`、无 accepted 事件、无 `run.accepted` 审计；清理基仓后重试成功且审计恰 1 条。修复：先 `acceptTaskReview`，成功后依次 `pinRunCommit`、`recordRun`、`appendEvent`、`syncFinalLaneCommit`、`recordAudit`。提交 `00aa904`，测试提交 `35ede2e`；已做旧实现转红、新实现转绿验证。

#### H-7 聊天轮次启动写库失败后永久停在 `running`
- **位置**：`src/core/org/chat-turn-service.ts` `startTurn`。
- **触发条件**：turn 行已写入，但随后写提问消息或建立 attempt 时存储抛错；原实现没有失败结算路径。
- **影响**：turn 永远 `running`，会话后续消息和删除都返回 409，员工并发槽被占用，`stop` 返回 `not_running`，只能重启进程恢复。
- **复现与处置**：`src/core/org/chat-turn-service-failure.test.ts` 覆盖「写提问行失败时 turn 转 failed 并发布终态事件」「失败结算也写不进时仍释放 registry，store 恢复后 stop 可收口」。修复：在失败发生处结算 failed；终态写入失败时仍释放 registry，`stop` 可补收口。提交 `95d0902`。测试通过。

#### H-8 停用/缺失/human 员工仍可创建会话、发消息或重试
- **位置**：`src/core/org/chat-turn-service.ts` `startTurn`/`retryTurn`；`src/http/chat-v1.ts` 创建会话、发消息、重试路由。
- **触发条件**：员工被停用、非 agent 或从名册删除后，仍用其 id 调聊天路由；原服务层不校验员工状态，路由层创建会话只看 `type === 'agent'` 不看 `status`。
- **影响**：停用员工继续启动子进程、消耗模型配额；缺失员工可能返回 500。
- **复现与处置**：`src/core/org/chat-turn-service-failure.test.ts` 与 `src/http/chat-v1.test.ts` 增加停用/human/缺失员工用例。修复：服务层在写入任何行前要求 active agent，抛 `ChatEmployeeUnavailableError`；路由层解析员工并映射为 409 `EMPLOYEE_INACTIVE`。提交 `42d65c9`、`567d154`。测试通过。

#### H-9 未捕获错误回显内部细节，看板审卡缺 run 时抛 TypeError
- **位置**：`src/http/server.ts` 全局错误处理；`src/http/board-v1.ts` `authorizeReview`、`sendBoardError`。
- **触发条件**：① 路由抛出未分类错误时，Fastify 默认 500 响应直接回显异常 message，可能含路径、操作者文本或 token；② 卡片关联 run 缺失时 `authorizeReview` 解引用空对象，`sendBoardError` 对非 `BoardError` 未映射。
- **影响**：内部路径/凭证泄漏到响应；缺 run 卡返回非结构化 500。
- **复现与处置**：`tests/http-server.test.ts` 断言未分类 500 返回固定 ProblemDetails 且服务端记录日志；`tests/board-review-auth.test.ts` 断言缺 linked run 返回 409 `BOARD_EXEC_CONFLICT`。修复：安装全局 `setErrorHandler`，走 `mapRuntimeError`；`sendBoardError` 兜底固定 500；审卡缺 run 先返回业务冲突。提交 `b546e2a`。测试通过。

### 中严重度

#### M-1 按调用方传入的 team/employee id 创建会覆盖并迁移已有行
- **位置**：`src/core/org/roster-service.ts` `createTeam`/`createEmployee`；`src/core/persistence/sqlite-roster-store.ts` upsert。
- **触发条件**：创建时传入已存在的 id；原实现直接 upsert，并把 `organization_id`/`staff_id`/`created_at` 覆盖为新值。
- **影响**：静默把别的团队/员工改组织、改 staffId，历史任务归属被破坏。
- **复现与处置**：`src/core/org/roster-service.test.ts` 断言重复 id 抛 `TEAM_CONFLICT`/`EMPLOYEE_CONFLICT`；SQLite upsert 不再更新 `organization_id`、`staff_id`、`created_at`。提交 `6d7911c`（C-1）。测试通过。

#### M-2 员工写入不校验 `teamId` 存在性与同组织归属
- **位置**：`src/core/org/roster-service.ts` `createEmployee`/`updateEmployee`、`assertTeamValid`。
- **触发条件**：传入不存在或属于其他组织的 `teamId`。
- **影响**：跨组织团队引用被静默写入；不存在的团队在消耗 staffId 序号后才在下游报错（500）。
- **复现与处置**：`roster-service.test.ts` 增加不存在团队抛 `TEAM_NOT_FOUND`、跨组织团队抛 `VALIDATION_FAILED` 两例。修复：新增 `assertTeamValid`，创建与更新路径都校验。提交 `ff17cce`（C-4）。测试通过。

#### M-3 员工+profile、决策+审批多语句写入无事务保护
- **位置**：`src/core/persistence/sqlite-roster-store.ts` `putEmployee`；`src/core/persistence/sqlite-decision-store.ts` `put`；`src/core/persistence/sqlite-db.ts`。
- **触发条件**：两条写入语句之间发生异常或中断。
- **影响**：留下员工行与 profile 行不一致、决策与审批链不一致的半写状态，重启后仍存在。
- **复现与处置**：新增 `src/core/persistence/sqlite-db.test.ts` 验证 `withSavepoint` 回滚与嵌套保存点；持久化测试覆盖写入中途抛错后行状态完整。修复：新增可重入 `withSavepoint`，两处写单元整体包入保存点。提交 `ed95185`（C-3）。测试通过。

#### M-4 迁移 0009 不可重复执行，迁移失败可留下未记录的部分 DDL
- **位置**：`src/core/persistence/schema.ts` migration 0009 与迁移执行器。
- **触发条件**：0009 已部分执行但未记录，或重复执行；原实现直接 `ALTER TABLE ... ADD COLUMN`。
- **影响**：重复列错误导致启动失败；失败迁移留下半套 schema 且无 `schema_migrations` 记录。
- **复现与处置**：`src/core/persistence/persistence.test.ts` 新增「部分应用后重录 0009 不重复加列（C-7）」。修复：0009 改用 `addColumnIfMissing`；每个迁移的 up 与记录写入包在同一个以 `sp_` 前缀命名的保存点内。提交 `90e207c`（C-7）。测试通过。

#### M-5 看板卡片多次失败后运行幂等键停留在 `run:1`
- **位置**：`src/board/exec.ts` `runBoardTask`（`previousAttempts`）。
- **触发条件**：同一卡片连续失败两次以上再运行。
- **影响**：第三次及以后仍使用 `board:<卡号>:run:1`，重放已失败任务；认领原样返回非新任务，HTTP 仍回 202 但实际不执行。
- **复现与处置**：`src/board/exec.test.ts`「失败重跑按已拥有 run 数递增并启动新任务（A-1）」。修复：按 `board:<卡号>:run:` 前缀统计已有任务数生成新键；若拿到非 fresh 的 pending 任务抛 `BOARD_EXEC_CONFLICT`。提交 `79e1527`，设计文档 `docs/design-board.md` 同步提交 `fa8e53c`。测试通过。

#### M-6 被驳回回 `pending` 的运行无重跑路径
- **位置**：`src/board/exec.ts` `runBoardTask`（`reclaimTask`）。
- **触发条件**：运行被 `rejectTaskReview` 置回 `pending`、卡片仍关联该 execution 后再点 run。
- **影响**：原逻辑把所有非终态 linked task 当活跃运行抛 `BOARD_EXEC_CONFLICT`，卡片无法重跑。
- **复现与处置**：`src/board/exec.test.ts`「重跑时重认领 rejected run 而非阻塞卡片（A-2）」。修复：`pending` 的 linked task 记为 `reclaimTask`，走 `claim`/`dispatch` 重新入队；`running`/`awaiting`/`review` 仍拒绝。提交 `4c5d925`（A-2）。测试通过。

#### M-7 驳回或重开任务重跑时复用旧动作缓存，不重新执行副作用
- **位置**：`src/core/org/execution/contract.ts` `ActionResultStore.clear`；`src/core/org/org-service.ts` `rejectTaskReview`/`reopenForPipeline`；`src/core/persistence/sqlite-action-store.ts`。
- **触发条件**：任务驳回或流水线重开后再次认领执行。
- **影响**：runner 读取持久化的已结算动作结果，跳过真实 CLI 执行，重跑没有新副作用。
- **复现与处置**：`src/core/org/org-service.test.ts`「驳回后任务重跑效果重新执行（A-3）」，用共享 store 观察 effect 计数 1→2。修复：动作缓存端口新增 `clear()`（内存与 SQLite 实现），reject 与 reopen 时清空该任务缓存。提交 `346379e`（A-3）。测试通过。

#### M-8 自动允许权限请求可能选到 `allow_always` 或拒绝项
- **位置**：`src/core/org/chat-turn-service.ts` `handleAgentPermissionRequest`。
- **触发条件**：权限请求可自动允许，但选项列表无 `allow_once`（或列表顺序变化）。
- **影响**：回落到 `allow_always` 会放行整个会话后续请求；回落到列表首项若为拒绝项则静默拒绝工作区内编辑。
- **复现与处置**：`src/core/org/chat-turn-service-workspace.test.ts` 增加仅有 `allow_always` / `reject_once` 时必须转人工权限卡的用例。修复：仅当存在 allow-once 选项时自动应答，其余一律交操作者。提交 `ebed2d4`。测试通过。

#### M-9 决策状态冲突恢复返回 500，未知审批结论未校验
- **位置**：`src/http/org-v1.ts` `statusForDecisionError`、`resumeTaskRoute`。
- **触发条件**：恢复任务时决策已 reject/timeout，或请求体 `decision` 值不在 `approve|reject`。
- **影响**：已结算决策冲突变成无日志的 500，客户端误判服务故障；未知 verdict 进入服务层才报模糊错误。
- **复现与处置**：`tests/org-contract-v1.test.ts` 断言已拒绝决策恢复返回 409、未知 verdict 返回 400（C-6）。修复：`DecisionError` 按码映射 409/404，未知错误记日志并返回固定 500；请求体先校验 verdict。提交 `e2476ed`（C-6）。测试通过。

#### M-10 删除会话时未清理一次性执行的 scratch 目录
- **位置**：`src/http/chat-v1.ts` 删除会话路由；`src/http/serve.ts` chat 装配。
- **触发条件**：使用一次性运行时的会话被删除。
- **影响**：`data/chat-runs/<conversationId>/` 目录残留，长期占用磁盘并保留对话产物。
- **复现与处置**：`src/http/chat-v1.test.ts` 断言删除后 runs 目录不存在。修复：`ChatDeps.runsRoot` 由 `serve.ts` 注入，删除会话时按与私有工作区相同的 id 校验清理目录。提交 `e37e173`。测试通过。

#### M-11 创建会话标题未限长，重复 `employeeId` 查询参数静默过滤为空
- **位置**：`src/http/chat-v1.ts` `createChatConversationRoute`、`listChatConversationsRoute`。
- **触发条件**：创建会话传超长 title；或列表请求 `?employeeId=a&employeeId=b`。
- **影响**：超长标题绕过 PATCH 的长度上限；重复参数在 Fastify 解成数组后与原字符串比较恒不等，返回空列表而非报错。
- **复现与处置**：`src/http/chat-v1.test.ts` 增加超长标题 400 与重复参数行为用例。修复：create 应用 `CHAT_TITLE_MAX_CHARS`；仅当 `employeeId` 为单个字符串时透传过滤。提交 `74d569d`。测试通过。

## 四、处置记录

### 4.1 已处置

| 发现 | 严重度 | 模块 | 处置提交 |
|---|---|---|---|
| H-1 | 高 | 聊天执行环境 | `52f1362` |
| H-2 | 高 | 执行臂 / 审计门进程组 | `389b5f6` |
| H-3 | 高 | ACP 进程组回收 | `45c7e6d` |
| H-4 | 高 | 审批恢复权限 | `2c5e63f` |
| H-5 | 高 | 取消竞态 | `e68b21d`、`97f7880` |
| H-6 | 高 | Apollo accept 状态一致性 | `00aa904`、`35ede2e` |
| H-7 | 高 | 聊天轮次启动失败 | `95d0902` |
| H-8 | 高 | 停用/缺失员工聊天 | `42d65c9`、`567d154` |
| H-9 | 高 | HTTP 错误边界 / 看板审卡 | `b546e2a` |
| M-1 | 中 | 花名册 id 冲突 | `6d7911c` |
| M-2 | 中 | 员工团队校验 | `ff17cce` |
| M-3 | 中 | 多语句写原子性 | `ed95185` |
| M-4 | 中 | 迁移 0009 原子性 | `90e207c` |
| M-5 | 中 | 看板重跑计数 | `79e1527`、`fa8e53c` |
| M-6 | 中 | 看板重认领 | `4c5d925` |
| M-7 | 中 | 动作缓存清理 | `346379e` |
| M-8 | 中 | 权限自动应答 | `ebed2d4` |
| M-9 | 中 | 决策错误映射 | `e2476ed` |
| M-10 | 中 | 会话删除清理 | `e37e173` |
| M-11 | 中 | 聊天输入校验 | `74d569d` |

每一项都配有可复现测试，提交中同时落地。H-6 另外验证了「旧实现转红 → 新实现转绿」；其余修复在各自提交中带有回归断言（测试文件名见第三节各条）。

### 4.2 未处置与边界

1. **看板 accept 不保证产出（线索 #3）— 已决并落地**：`GitWorktreeManager.merge` 的脏检查带 `--untracked-files=no`，未跟踪文件不判 dirty；运行没有提交时 worktree HEAD 等于基线，原判 `up-to-date` 并直接完成。owner 拍板「要求存在相对 base 的 commit，否则 409，不自动提交未知文件」：`merge` 把 `commit === baseHead` 且**留有未跟踪残留**的情形拆出阻断态 `no-commit`（agent 漏提交产物、进不了基仓），`acceptTaskReview` 对它抛 `TASK_CONFLICT`（→ 409）；HEAD 等于 base 但树干净的 no-op 仍回落 `up-to-date`，apollo 的 `acceptRun` 因先 `commitWorktree` 产生真 commit 走 `merged`、均不受影响。提交 `fbe2828` + 精确化 `d2b708e`，`deferred #48` 已于 2026-12-20 销项；`npm run e2e:employee` 第 8 组隔离 E2E 实证 no-commit 409（`workspaceMerge.status=no-commit`、消息与任务状态保留）与干净 no-op 的 `up-to-date`。
2. **ACP 单请求超时未设置（线索 #7）— 已决并落地**：`AcpClientOptions.callTimeoutSeconds` 原为可选且生产调用方均未设置，只有整轮 10 分钟墙钟；挂起的 initialize/session RPC 会占满整轮与并发槽。owner 拍板「initialize / 会话管理走 30 秒单请求超时，`session/prompt` 继承整轮」：`call()` 在未显式设 `callTimeoutSeconds` 时给管理面 RPC（除 `session/prompt` 外）套 30s 默认，显式设置仍对全部 RPC 生效（保留 B-5/B-6 进程组回收语义），fake-timer 测试覆盖挂起 initialize 30s 拒答与挂起 prompt 不套默认。提交 `124413a`，`deferred #49` 已于 2026-12-20 销项；`npm run e2e:chat-acp` 隔离 E2E（真实 serve + 假 ACP CLI）实证挂起 initialize 约 30s 管理超时、31s 慢 prompt 成功、3s 墙钟超时生效。
3. **审批权限在依赖未接线时仍跳过（线索 #4 剩余）**：`assertApprovalAuthority` 在任务无 `employeeId` 或实例未接 `roster`/`decisions` 时直接返回。生产 SQLite 装配两者且 employee 任务均带员工；无员工路径属于 P3-06/P3-07 退役的 position 遗留路径及内存测试，不单独登记。**2026-12-24 补**：保留跳过语义（in-memory 测试与退役 position 路径），但三条跳过路径——roster 缺席、`decisions` 未接线、任务无 `employeeId`——现在都经 `OrgServiceDeps.onEscalationSkipped` 上报（`serve.ts` 接 `log.warn`，`src/core/org/org-service.test.ts` 三例钉住），不再静默 fail-open。
4. **一次性聊天路径不含看板令牌（线索 #6 剩余）**：ACP 会话通过 per-session MCP 配置拿到 `ZEUS_MCP_TOKEN` 并挂 `zeus-board` 工具；一次性（非 ACP）路径按最小权限只注入 `ZEUS_BOARD_URL`，不挂 MCP、不带 `ZEUS_*TOKEN*`，因此不能调用看板工具。`chat-turn-exec.ts` 头注释里「so it can call the board」容易被读成已有凭据，边界按实际注入为准。

### 4.3 验证

- 定向回归：`tests/apollo-review.test.ts` 6/6（含 H-6 阻断合并与重试）；H-6 已做旧实现转红（`run.status` 为 `done`）、新实现转绿验证。
- 双版本门禁（Node 22.23.4 与 26.15.1，串行，同一提交树）：`npm run build`、`npm run typecheck`、`npm test`（**351 个测试文件 / 3788 项全过**）、`npm run lint`（**0 error**）、`npx vitest run --config vitest.clock-skew.config.ts`（**351 文件 / 3788 项全过**）均通过。
- 文档与安全门禁：`tests/doc-consistency.test.ts` 18/18、`tests/operator-surface-coverage.test.ts` 10/10；`scripts/scan-secrets.mjs --diff origin/main` 扫描 170 个文件无命中；`npm audit --omit=dev`（官方 registry）0 漏洞。
- 状态：提交已推送到 `origin/dev`（`f52d24e`，CI run 50596284304 9/9 success）；`dist/` 已重建并 `launchctl kickstart` 重启常驻服务（PID 64475，`/healthz` 与 `/supervisor` 200）；最终提交与状态见 `handoff.md`「2026-12-20 聊天 / 组织 / Apollo 三模块审查修复」。
