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
| 9 | 看板 | 看板的 accept 与 apollo 控制面的 `acceptRun` 是两条行为不同的 accept 路径 | `src/core/org/workspace/git-worktree.ts` `merge`；`src/execution/apollo/control-plane/task-lifecycle.ts` `acceptRun` | 待核对 |

## 三、审查发现

审查进行中。每条发现按严重度排序，写明模块、位置、触发条件、影响、复现方式与处置。

## 四、处置记录

随第三节更新。
