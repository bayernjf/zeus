# 交付看板（apollo 产品面回归）设计

> 状态：**已落码（2026-12-05）** · 对应实现 `src/board/`、`src/http/board-v1.ts`、`src/http/board-page.ts`、迁移 `0014_board_tasks`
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

操作者拖拽仍受六态转移表约束（`src/board/model.ts`）：`backlog→todo`、`todo→in_progress|blocked`、`in_progress→in_review|todo|blocked`、`in_review→done|in_progress|blocked`、`blocked→todo|in_progress`、`done` 终态。运行同步是**投影**，允许跳列（例如 `todo` 直接 `done`），因此走 `setStatus` 而不是 `move`。

## 三、数据模型与迁移

`board_tasks`（迁移 `0014_board_tasks`，基线 schema 同步建表）：

| 列 | 说明 |
|---|---|
| `id` | `b-001` 递增；看板规模小，内存扫描取下一个 |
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
| POST | `/api/v1/board/tasks` | 建卡（`assignee` 传角色/岗位引用；runtime 引用拒绝） |
| GET/PATCH | `/api/v1/board/tasks/:id` | 读 / 改标题、描述、验收、负责人 |
| POST | `/api/v1/board/tasks/:id/move` | 六态转移（非法转移 409） |
| POST | `/api/v1/board/tasks/:id/run` | 派发运行（`repo` 必填，`baseRef`/`instruction` 可选） |
| POST | `/api/v1/board/tasks/:id/sync` | 把 org 任务状态投影回卡片 |
| GET | `/api/v1/board/participants` | 可选负责人（角色 + 岗位） |

页面是深色六列看板：列头色条与计数、搜索、负责人过滤、新建弹窗、详情弹窗（改字段/换列/填仓库与 base ref/派发/同步/看证据）、拖拽换列、8 秒轮询。卡片展示两层：负责人（角色/岗位）与其 base runtime（绿色 `↗ <runtime>`）；runtime 是执行属性，不是可选负责人。页面自身不带登录态：首次打开要求输入 operator token，存 `localStorage`，所有请求带 `Authorization: Bearer`。

鉴权：页面与 API 只在 `deps.boardService` 与 `orgService` 同时装配时挂载；`requireServiceScope('zeus:board:read|write')` 对 operator token 直接放行（常量时间比较），服务 JWT 需带对应 scope。

## 五、执行接线

`runBoardTask` 的步骤：

1. 卡片必须是未完成状态；已有活动运行时拒绝（409）。
2. 依赖卡必须全部 `done`。
3. 负责人解析成岗位（`@role:<positionId>` 或绑定该 Profile 的岗位）；岗位必须绑 Profile，且 `allowedTools` 含 `apollo:run-<profileId>`，否则提前失败，避免到工具闸才拒。runtime 不是负责人，直接引用在 HTTP 层 400、执行层 blocked。
4. 卡片依次推进到 `in_progress`，创建 org task：
   - `payload = {system:'apollo', runtimeId, instruction, roleId}`，`instruction` 由描述 + 验收标准拼成；
   - `workspace = {baseRepo, baseRef?, policy:'archive'}`；
   - `dependsOn` 取依赖卡已落库的 `orgTaskId`；
   - `idempotencyKey = board:<cardId>:run:<attempt>`。
5. 有 worker：`claim` + `enqueue`，HTTP 返回 202；无 worker：`dispatch` 同步执行。
6. 写 `execution`，再按 org 任务当前状态投影卡片；dispatch 抛错时卡片落 `blocked` 并写证据，不把卡留在 `in_progress`。

## 六、参与者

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

- 单测/契约：`src/board/*.test.ts` 32 例、`src/core/persistence/board-store.test.ts` 4 例、`tests/board-http.test.ts` 4 例；文档/可驱动面门禁随批更新。
- 真实 e2e（2026-12-05）：临时 SQLite + 临时 git 仓 + 岗位绑 `codex`；CLI 建卡 `b-001` → `task run`（`task-mx9j175k-04ge1`）→ 轮询 `sync` 由 `running` 到 `done`；codex 在工作树写入 `BOARD_E2E.md`（`board run ok`）并提交，归档 `task-mx9j175k-04ge1.tar.gz`；卡片 `evidence` 记录 exit 0、worktree、result。
- 已验证的失败路径：缺 worktree 配置 → claim 失败、卡片 `blocked` 并带 `no workspace manager configured`；非法转移 409；无执行臂 503；依赖未完成 409。

## 九、边界

- 同步是手动/轮询触发，没有 apollo daemon 的自动回写；组织任务自己的 worker 会推进运行，但卡片状态需要一次 `sync`（页面点按钮或 CLI `status`）。
- `awaiting_decision` 映射到 `in_review` 只是状态投影，不提供审批按钮；D2 审批仍走既有 decision API。
- 看板不建模 team/step/handoff，也不承担 Blueprint/Apply/Release。
- 页面 token 存 `localStorage`；共享机器上应由操作者自行清理。
