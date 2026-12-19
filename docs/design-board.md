# 交付看板（apollo 产品面回归）设计

> 状态：**已落码（2026-12-05，2026-12-15 补投影推送与建卡归属）** · 对应实现 `src/board/`、`src/http/board-v1.ts`、`src/http/board-page.ts`、迁移 `0014_board_tasks`
> 关系：apollo 内核已作为 zeus 本机执行臂迁入（`src/execution/apollo/`）；本文只记产品面里**看板 + CLI** 的回归。
> 角色/岗位/runtime 的边界以 [design-profile-role-model.md](design-profile-role-model.md) 为准；本文的 `@agent` / `@role` 写法是兼容期现状，目标引用见该文 §4.1。

## 一、范围与反转记录

2026-12-05 首轮拍板 P-1=(d)：apollo 产品面不迁、随仓归档。同日用户复核后推翻该结论，明确要求把 apollo 的**轻量看板**与 **CLI** 恢复到 zeus：

- **做**：六列交付看板（Backlog / Todo / In Progress / In Review / Blocked / Done）、任务详情与委派、运行/同步、参与者选择、`zeus board` CLI。
- **不做**（维持原判）：`webapp-delivery`、Studio、Project/Blueprint/Apply/Release 全链。它们仍从 tag `apollo-pre-zeus` 或备份取，不在 zeus 复活。

回归方式不是搬 `tasks.json` + daemon，而是**保留交互语义、替换底座**：卡存 zeus SQLite，运行走组织任务执行臂。

## 二、两条状态机，不硬映射

| | 看板卡（`board_tasks.status`） | 组织任务（`org_tasks.status`） |
|---|---|---|
| 语义 | 交付进度，人看的 | 一次执行的运行态，调度器看的 |
| 取值 | backlog / todo / in_progress / in_review / blocked / done | pending / dispatched / running / awaiting_decision / done / failed / cancelled |
| 终态 | done | done / failed / cancelled |

卡片通过 `execution.orgTaskId` 关联一次运行。同步时按固定投影回落：

```
pending, dispatched      → todo
running                  → in_progress
awaiting_decision        → in_review
done                     → done
failed                   → blocked
cancelled                → todo
```

操作者手动 `move` 受六态转移表约束（`src/board/model.ts`）：`backlog→todo`、`todo→in_progress|blocked`、`in_progress→in_review|todo|blocked`、`in_review→done|in_progress|blocked`、`blocked→todo|in_progress`、`done` 终态。**例外：未指派 assignee 且没有运行记录（`execution`）的个人追踪卡**（`isPersonalBoardTask`）允许通过 `move` 在六态之间任意切换（包括从 `done` 改回其他列），页面顶部的状态下拉框全量可选，不显示派发/评审流程按钮；一旦指派负责人或产生过运行记录，就回到严格状态机与评审门禁，之后即使清空 assignee 也不放宽。运行同步是**投影**，允许跳列（例如 `todo` 直接 `done`），因此走 `setStatus` 而不是 `move`。

投影有两条触发路径，缺一条就会「跑完了但卡还停着」：

- **拉**：页面加载时 `syncLiveCards` 逐张 `POST /api/v1/board/tasks/:id/sync`，CLI `zeus board task status` 同路。
- **推**（2026-12-15 补）：`TaskWorker` 的 `onSettled` 在任务离开 worker 时回调，`serve.ts` 把该 org task 投影回它的卡。

推路径补上之前，从 nudge 或 curl 派发的卡在没人打开看板页时会永远停在 `in_progress`，而它的 org task 早已 `review`——活干完了、看不出来。

## 三、数据模型与迁移

`board_tasks`（迁移 `0014_board_tasks`，基线 schema 同步建表）：

| 列 | 说明 |
|---|---|
| `id` | `b-001` 递增；看板规模小，内存扫描取下一个 |
| `organization_id` | 卡归属的组织；缺省时按 §四 的规则解析，不留空 |
| `title` / `description` / `acceptance` | 卡片正文与验收标准 |
| `status` | 六态之一 |
| `assignee_json` / `origin_json` | `ParticipantRef {type,id,name}` |
| `depends_on_json` | 依赖的卡 id 列表；运行前要求依赖均为 `done` |
| `execution_json` | `{orgTaskId, repo, baseRef, runtimeId}` |
| `evidence` | 最近一次同步的运行摘要（状态、attempts、agent、worktree、error/result 截断） |
| `created_at` / `updated_at` | ISO 时间 |

不设外键：卡片必须比一次运行活得久；重跑会写新的 `orgTaskId`。

## 四、HTTP 与页面

| 方法 | 路径 | 作用 |
|---|---|---|
| GET | `/board` | 单文件看板页（无构建步骤） |
| GET | `/api/v1/board/tasks?status=` | 列卡 |
| POST | `/api/v1/board/tasks` | 建卡（`assignee` 传角色/岗位引用；runtime 引用拒绝；不传 `organizationId` 时按下面的规则解析，不留空） |
| GET/PATCH | `/api/v1/board/tasks/:id` | 读 / 改标题、描述、验收、负责人 |
| POST | `/api/v1/board/tasks/:id/move` | 六态转移（非法转移 409）；未指派且无运行记录的个人追踪卡可任意换列 |
| POST | `/api/v1/board/tasks/:id/run` | 派发运行（`repo` 必填，`baseRef`/`instruction` 可选） |
| POST | `/api/v1/board/tasks/:id/sync` | 把 org 任务状态投影回卡片 |
| GET | `/api/v1/board/participants` | 可选负责人（角色 + 岗位） |

**建卡落哪个组织**（2026-12-15 收口，此前不传就是空，卡在页面上永远看不见）：

1. 请求显式给了 `organizationId`：用它，且必须是该组织的成员/员工；传空串直接 400，不猜。
2. 没给但有 `assignee`：用该 employee 自己的 `organizationId`——活在哪个人身上，卡就归哪个组织。
3. 都没有：落进程默认组织（第一个组织）。

连带一条既有语义：`dependsOn` 只认同组织的卡，跨组织不连（`service.test.ts` 的 org isolation 用例钉着）。所以「带 org 的卡依赖一张无 org 的老卡」不会连成依赖，那张老卡得先补 org。

页面是深色六列看板：列头色条与计数、搜索、负责人过滤、新建弹窗、详情弹窗（改字段/换列/填仓库与 base ref/派发/同步/看证据）、拖拽换列、8 秒轮询。卡片展示两层：负责人（角色/岗位）与其 base runtime（绿色 `↗ <runtime>`）；runtime 是执行属性，不是可选负责人。页面自身不带登录态：首次打开要求输入 operator token，存 `localStorage`，所有请求带 `Authorization: Bearer`。

鉴权：页面与 API 只在 `deps.boardService` 与 `orgService` 同时装配时挂载；operator token / hub cookie 直接放行（常量时间比较）。服务 JWT 按路由要求 scope：`zeus:board:read`（查卡/参与者/诊断）、`zeus:board:write`（建卡、改卡、普通留言、派发、非 done 流转）、`zeus:board:admin`（删卡、评审 accept/reject、强制 sync、创建或流转到 `done`）。缺 scope 的有效凭据返回 403 `INSUFFICIENT_SCOPE` + `WWW-Authenticate: Bearer error="insufficient_scope"`；无效凭据仍是 401。Chat / Scheduled 路由分别使用 `zeus:chat:read|write` / `zeus:scheduled:read|write`，不再与看板共用写权限。

## 五、执行接线

`runBoardTask` 的步骤：

1. 卡片必须是未完成状态；已有活动运行时拒绝（409）。
2. 依赖卡必须全部 `done`。
3. 负责人解析成岗位（`@role:<positionId>` 或绑定该 Profile 的岗位）；岗位必须绑 Profile，且 `allowedTools` 含 `apollo:run-<profileId>`，否则提前失败，避免到工具闸才拒。runtime 不是负责人，直接引用在 HTTP 层 400、执行层 blocked。
4. 卡片依次推进到 `in_progress`，创建 org task：
   - `payload = {system:'apollo', runtimeId, instruction, roleId}`，`instruction` 由描述 + 验收标准拼成；
   - `workspace = {baseRepo, baseRef?, policy:'archive'}`；
   - `dependsOn` 取依赖卡已落库的 `orgTaskId`；
   - `idempotencyKey = board:<cardId>:run:<attempt>`；`<attempt>` 是该卡已有 org 任务数（按 idempotencyKey 前缀计数），首次为 0、失败后每次重跑递增，故失败重跑始终拿到全新任务而非重放旧终态；
5. 有 worker：`claim` + `enqueue`，HTTP 返回 202；无 worker：`dispatch` 同步执行。
6. 写 `execution`，再按 org 任务当前状态投影卡片；dispatch 抛错时卡片落 `blocked` 并写证据，不把卡留在 `in_progress`。
7. worker 路径的收尾在 `TaskWorker`：任务离开 worker 时 `onSettled` 回调，把终态推回卡片（见 §二）。投影自身抛错只记 warn，不会把一次成功的跑改判成失败。

## 六、参与者

> **现行口径（2026-12 阶段二迁移后）**：候选人已从「角色 / 岗位」换成 **employee**（agent 员工 + human 员工），`assignee` 是 `{type:'agent'|'human', id: staffId, name}`，运行用的 runtime 取该员工 `profile.runtimeId`。本节以下保留的是迁移前的兼容语义，仅供读旧数据时对照；现行模型见 [design-org-model-phase2.md](design-org-model-phase2.md)，迁移执行记录见 handoff 的 P2-01～P2-08。

zeus 没有 apollo 的 `agent-roles.json` / `agent-teams.json`。看板的候选人只有**角色（Profile）**与**岗位（Position）**，runtime 不再出现：

- `@agent:<profileId>`（兼容期历史写法）→ 角色；目标写法为 `@role:<profileId>`；
- `@role:<positionId>`（兼容期历史写法）→ 岗位；目标写法为 `@position:<positionId>`；
- 一个 Profile 绑定多个岗位时，卡片必须用岗位引用指定席位；`@agent:<profileId>` 报“多个岗位，需指定 @role:<positionId>”；
- 裸 id 只匹配角色与岗位；若 id 同时是已安装 runtime，明确拒绝，不再按 human 兜底；
- `@team:` 只做语法接受，zeus 尚无 team 接线。

角色、岗位、runtime 的完整语义与迁移顺序见 [design-profile-role-model.md](design-profile-role-model.md)。

## 七、CLI

`zeus board ...`（`src/board/cli.ts`，`npm run board`）：

```
task new <title> [--desc --accept --assignee --status --depends]
task list [--status --assignee --json]
task show <id> [--json]
task move <id> <status> | task claim <id>
task edit <id> [--title --desc --accept --assignee]
task run <id> --repo <path> [--ref --instruction]
task sync <id> | task status <id>
message <text> [--from @agent:x]
participants | ui
```

CLI 只走 HTTP，不开第二个 SQLite 写者；默认 `http://127.0.0.1:8787`，`ZEUS_BOARD_URL` / `ZEUS_BOARD_TOKEN`（回退 `ZEUS_INTERNAL_TOKEN`）覆盖；出站默认 `guardedFetch`，与全仓出站守卫一致。

## 八、验证

- 单测/契约：`src/board/*.test.ts`、`src/core/persistence/board-store.test.ts`、`tests/board-http.test.ts` 合计 **64 例**（7 文件）；`src/core/org/task-worker.test.ts` **17 例**，其中三条钉 `onSettled`——成功回调、失败仍回调、回调抛错不改变任务终态。文档/可驱动面门禁随批更新。
- 真实 e2e（2026-12-05）：临时 SQLite + 临时 git 仓 + 岗位绑 `codex`；CLI 建卡 `b-001` → `task run`（`task-mx9j175k-04ge1`）→ 轮询 `sync` 由 `running` 到 `done`；codex 在工作树写入 `BOARD_E2E.md`（`board run ok`）并提交，归档 `task-mx9j175k-04ge1.tar.gz`；卡片 `evidence` 记录 exit 0、worktree、result。
- 自动回流 e2e（2026-12-15）：`b-048` 建卡**不传 org** → 自动落 `org:tier0-daily`；`POST .../run` 后 **30 秒**自行从 `in_progress` 进 `in_review`，evidence 带 gate `fast 1/1` 与 worktree，全程零手动 sync，`In Progress` 列归零。对照：同批 `b-046`（codebuddy 运行时）在推路径上线前停在 `in_progress`，而它的 org task 26 秒就已 `review`——正是这条 e2e 要防的形态。
- 已验证的失败路径：缺 worktree 配置 → claim 失败、卡片 `blocked` 并带 `no workspace manager configured`；非法转移 409（已指派/已运行卡）；无执行臂 503；依赖未完成 409。
- 个人追踪卡（2026-12-19）：隔离 `dist/http/serve.js` + SQLite + Playwright 实测未指派卡详情页 `#d-status` 六个状态全部可用，依次切换 `backlog→in_progress→done→backlog` 均成功，页面提示「未指派：个人追踪卡，可用上方状态下拉任意切换」；已指派卡 `todo→done` 仍经 HTTP 返回 409 `BOARD_CONFLICT`。

## 九、边界

- 同步有两条触发路径：worker 收敛时推送（`onSettled`，2026-12-15 起）与页面/CLI 拉取。两条都走同一个 `syncBoardTask` 投影，结果一致；区别只是「谁来踢一脚」。推送在进程内，不依赖 apollo daemon。
- `awaiting_decision` 映射到 `in_review` 只是状态投影，不提供审批按钮；D2 审批仍走既有 decision API。
- 看板不建模 team/step/handoff，也不承担 Blueprint/Apply/Release。
- 页面 token 存 `localStorage`；共享机器上应由操作者自行清理。

## 十、MCP 工具面（2026-12-19）

- `zeus mcp [--profile all|board]` 是零依赖 stdio JSON-RPC 桥；`board` profile 只暴露 9 个 `board_*` 工具（participants / search / create / get / update / move / add_comment / run / get_run），旧 `apollo_*` 不进入 Chat 的 tools/list，避免与 `board_get_task` 撞名。
- Chat 的 ACP `session/new`、`session/load`、`session/resume` 都会带上 `zeus-board` stdio MCP server（`bin/zeus.mjs mcp --profile board --base-url ...`），env 只放 `ZEUS_MCP_TOKEN=ZEUS_BOARD_AGENT_TOKEN`。该本地凭据只满足 `zeus:board:read|write`，删卡/评审/sync/`done` 相关路径一律 403；不再把 operator token 注入 ACP 子进程。
- 契约护栏：`board_create_task` 不接收 `status`（服务层拒绝非 backlog/todo 的写凭据）；`board_move_task` 的 schema 不含 `done` 且服务端对 move→done 要求 admin；`board_update_task.assignee` 允许 `null`；`board_run_task` 不暴露 `review` 开关（服务端默认评审门）；`board_get_run` 是 `board_get_task` 的别名（运行诊断在卡详情 `diagnostics.run/gate/failure`）。
- 第二批（2026-12-19）：`board_search_tasks` 走 `GET /api/v1/board/tasks?q=…&status=…&assignee=…&organizationId=…&limit=…`，`q` 在 id/title/description/acceptance/repo/clientRef/evidence 中做大小写不敏感的多词 AND 匹配，结果按 `updatedAt` 倒序，`limit` 1–100（MCP 缺省 50）；`POST /api/v1/board/tasks` 新增可选 `clientRef`（≤200 字，每组织唯一），重复提交同一 `clientRef` 返回原卡并带 `duplicate: true`，不新增卡、不消耗新卡号。持久化由迁移 `0037_board_task_client_ref` 的 `client_ref` 列 + 表达式唯一索引 `(COALESCE(organization_id, ''), client_ref) WHERE client_ref IS NOT NULL` 保证。
- 出站守卫：MCP 桥的 base URL 无论是否 loopback 一律经 `guardedFetch`（守卫对 loopback 放行，默认配置与 Chat 挂载的行为不变）。2026-12-19 曾因 `guardedFetch` 在 Node 26 下抛 `UND_ERR_INVALID_ARG` 而对 loopback base 改用原生 `fetch`；根因是 npm undici 6 的 Agent 不认 Node 26 内置 undici 8 的 dispatcher handler 协议，2026-12-20 升级 undici 到 7 后特判撤除。
- 真实验收：活服务上 CodeBuddy 经 MCP 完成 participants → create（b-057）→ add_comment → move backlog→todo→in_progress → get（未用 shell/CLI），随后测试卡与会话已清理；同时修复了 ACP 权限应答丢失数字 JSON-RPC id 类型的问题（CodeBuddy 的 `session/request_permission` 使用 number id）。
