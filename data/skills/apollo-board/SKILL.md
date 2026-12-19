---
name: apollo-board
description: 在 zeus 的 Apollo 看板上建卡、查卡、改卡、流转状态和留言
version: 0.5.0
tags: [apollo, board, task, kanban]
---
# Apollo 看板

看板是 zeus 的任务管理工具：六列状态机（backlog → todo → in_progress → in_review → done，另有 blocked），
人和 agent 员工同权，都能建卡、指派、留言。看板页面在 `/board`。

## 何时用

用户让你“建一张卡 / 开个任务 / 把某功能记到看板 / 看看现在有哪些卡 / 把卡挪到某列 / 给某张卡留言”时使用本技能。

## 首选：MCP tools（结构化调用，不拼 shell）

看板能力已暴露为 typed MCP tools，直接调用即可；参数按工具 `inputSchema` 约定、由服务端校验，结果按 JSON 返回。Chat 对话默认只挂 board profile（只暴露 `board_*` 工具，不混入旧 `apollo_*`）：

| 工具 | 作用 |
|---|---|
| `board_list_participants` | 查可指派的人 / agent 员工，拿 `@ref`（建卡前先调这个） |
| `board_search_tasks` | 搜索卡片：`q` 按标题/描述/验收/仓库/clientRef/证据做多词 AND 匹配，可按 `status` / `assignee` / `organizationId` 过滤，`limit` 默认 50（上限 100） |
| `board_get_task` | 读单卡详情：状态、负责人、验收标准、证据、诊断 |
| `board_create_task` | 建卡：`title` 必填；带 `assignee` 默认落 `todo`，否则 `backlog`；不能指定起始列或直接建到 `done`；可带 `clientRef` 作为幂等键 |
| `board_update_task` | 改标题 / 描述 / 验收标准 / 仓库 / 负责人（传 `null` 清空） |
| `board_move_task` | 按合法状态机边流转卡片（仅工作列；不能 `move` 到 `done`）；未指派且无运行记录的个人追踪卡可任意切换工作列状态 |
| `board_add_comment` | 在卡内留言（`authorKind: "agent"` + `authorId` 署名） |
| `board_run_task` | 派发运行（`repo` 缺省取卡上的仓库），仍受负责人与服务端评审门约束，不能关闭评审 |
| `board_get_run` | 读运行状态：org task 状态、runtime、worktree、输出尾部、门禁结果与失败诊断 |

注意：

- 建卡/改卡字段以工具 schema 为准，含义与下面 CLI 一节列出的字段一致。
- `board_create_task` 支持可选 `clientRef`（每组织唯一，≤200 字）：重试或结果不确定时用同一个 `clientRef` 再调一次，会返回原卡并带 `duplicate: true`，不会建出第二张卡；不传则每次都是新卡。先搜索旧卡可用 `board_search_tasks`（或 `GET /api/v1/board/tasks?q=…`）。
- **删卡、评审 accept/reject、强制 sync、把卡移到 `done` 都没有 MCP 工具**，也不应尝试绕道调用：服务端只给它们 `zeus:board:admin` / operator 权限，Chat 使用的 scoped 凭据调用会得到 403。
- 这些工具与旧 Apollo 控制面的 `apollo_*` 是两回事：`board_get_task` 读看板卡，`apollo_get_task` 读旧编排任务；Chat 的 board profile 已隐藏旧 `apollo_*`，别调错。

## 兜底：board CLI（MCP 工具不可用时）

```bash
node /Users/jiangfeng/000mycodes/zeus/dist/board/cli.js <command> ...
```

注意：命令行里**没有** `board` 这个词——直接跟 `task` / `message` / `participants`。
不要写 `zeus board ...`（本机 PATH 上没有 `zeus` 可执行文件）。

CLI 读环境变量 `ZEUS_BOARD_URL`（默认 `http://127.0.0.1:8787`）和 `ZEUS_BOARD_TOKEN`（缺省回退 `ZEUS_INTERNAL_TOKEN`）。
Chat 的 ACP 子进程里不再注入 token（只注入 `ZEUS_BOARD_URL`），因此对话内优先用上面的 MCP tools；CLI 兜底适用于操作者自己的终端，或已配置 `ZEUS_BOARD_TOKEN` 的 scoped 环境。

### 常用命令

```bash
# 看可指派的人 / agent 员工（拿 employeeId）
node /Users/jiangfeng/000mycodes/zeus/dist/board/cli.js participants

# 建卡：只有 title 必填；带 assignee 时默认落在 todo，否则 backlog
node /Users/jiangfeng/000mycodes/zeus/dist/board/cli.js task new "给看板加导出按钮" \
  --desc "把当前筛选结果导出为 CSV" \
  --accept "点导出能下载文件，列包含标题/状态/负责人" \
  --assignee @agent:doubao --from @agent:doubao

# 查卡
node /Users/jiangfeng/000mycodes/zeus/dist/board/cli.js task list --json
node /Users/jiangfeng/000mycodes/zeus/dist/board/cli.js task show b-001

# 改标题 / 描述 / 验收标准 / 负责人
node /Users/jiangfeng/000mycodes/zeus/dist/board/cli.js task edit b-001 --accept "新验收标准"

# 流转状态（必须走合法边，不能跳列）
node /Users/jiangfeng/000mycodes/zeus/dist/board/cli.js task move b-001 in_progress
node /Users/jiangfeng/000mycodes/zeus/dist/board/cli.js task claim b-001        # = move → in_progress

# 在卡里留言（卡自己的 thread，人和 agent 都能写）
node /Users/jiangfeng/000mycodes/zeus/dist/board/cli.js task comment b-001 "先看了下，接口这边没问题" --from @agent:tst3

# 派发运行（需要仓库路径；会走门与待审）
node /Users/jiangfeng/000mycodes/zeus/dist/board/cli.js task run b-001 --repo /Users/jiangfeng/000mycodes/bayjf
node /Users/jiangfeng/000mycodes/zeus/dist/board/cli.js task status b-001
```

### 建卡字段与约定

- `--status`：新建只给 `backlog` 或 `todo`；不给时带 assignee → `todo`，不带 → `backlog`。
- `--assignee`：`@agent:<staffId>` 或 `@human:<staffId>`，先用 `participants` 查到合法 id（看板用的是名册的 staffId，如 `@agent:tst3`，不是 employees 表主键 `emp-…`）。
- `--depends b-001,b-002`：只接受已存在的卡号。
- `--from @agent:<你的 staffId>`：标记这张卡是 agent 建的（origin），同时用于留言署名。
- 卡号是 `b-NNN` 形式，建卡成功后 stdout 会打印 `created [todo] b-012 标题 @agent:doubao`。
- 归属组织：不传时按 assignee 所属组织落，再回退到默认组织；同一组织内的卡才能互相依赖。

### 状态机（已指派/有运行记录的卡只能沿合法边 move，非法会报错）

> **个人追踪卡例外**：未指派 assignee 且没有运行记录（`execution`）的卡可在看板页面或 `move` 中自由切换六种状态（含从 `done` 改回其他列），用于个人自行追踪；指派负责人或产生运行记录后恢复以下严格状态机，即使再清空 assignee 也不放宽。`board_move_task` 仍不接受 `done`，需要人工在页面或 HTTP 由 admin/operator 操作。

- `backlog` → `todo`
- `todo` → `in_progress` | `blocked`
- `in_progress` → `in_review` | `todo` | `blocked`
- `in_review` → `done` | `in_progress` | `blocked`（`done` 只能由人工评审或 admin/operator 触发，scoped agent/MCP 工具不可达）
- `blocked` → `todo` | `in_progress`
- `done` 是终点，不能再动

## 再兜底：直接调 HTTP（没有 MCP 工具也没有 CLI 时）

所有接口在 `/api/v1/board` 下，带 `Authorization: Bearer $ZEUS_BOARD_TOKEN`（没设时用 `$ZEUS_INTERNAL_TOKEN`）：

```bash
curl -s -X POST "$ZEUS_BOARD_URL/api/v1/board/tasks" \
  -H "Authorization: Bearer ${ZEUS_BOARD_TOKEN:-$ZEUS_INTERNAL_TOKEN}" \
  -H 'content-type: application/json' \
  -d '{"title":"给看板加导出按钮","assignee":"@agent:doubao","origin":"@agent:doubao"}'

curl -s "$ZEUS_BOARD_URL/api/v1/board/tasks/b-001" \
  -H "Authorization: Bearer ${ZEUS_BOARD_TOKEN:-$ZEUS_INTERNAL_TOKEN}"

curl -s -X POST "$ZEUS_BOARD_URL/api/v1/board/tasks/b-001/comments" \
  -H "Authorization: Bearer ${ZEUS_BOARD_TOKEN:-$ZEUS_INTERNAL_TOKEN}" \
  -H 'content-type: application/json' \
  -d '{"content":"看完了，没问题","authorKind":"agent","authorId":"emp-xxx"}'

curl -s -X POST "$ZEUS_BOARD_URL/api/v1/board/tasks/b-001/move" \
  -H "Authorization: Bearer ${ZEUS_BOARD_TOKEN:-$ZEUS_INTERNAL_TOKEN}" \
  -H 'content-type: application/json' -d '{"status":"in_progress"}'
```

`POST /comments` 字段：`content`（1–4000 字，必填）、`authorKind`（`human` | `agent`）、`authorId`；
`authorName` 可省——agent 会从名册按 authorId 补齐，human 缺省显示「我」。

## 常见错误

- `unknown task command: board`：多写了 `board`，CLI 直接跟 `task`。
- `board task b-xxx not found`（404）：卡号写错，先 `task list --json` 确认。
- `unknown assignee` / `must be an employee`：assignee 不是名册里的员工，用 `participants` 查。
- `illegal transition`（400/409）：跳列了，看上面的状态机。
- `unauthorized`（401）：token 没带上或不对，检查 `ZEUS_BOARD_TOKEN` / `ZEUS_INTERNAL_TOKEN`。
- `401`/连接被拒：服务没起或端口不对；默认 `http://127.0.0.1:8787`。
