---
name: apollo-board
description: 在 zeus 的 Apollo 看板上建卡、查卡、改卡、流转状态和留言
version: 0.1.0
tags: [apollo, board, task, kanban]
---
# Apollo 看板

看板是 zeus 的任务管理工具：六列状态机（backlog → todo → in_progress → in_review → done，另有 blocked），
人和 agent 员工同权，都能建卡、指派、留言。看板页面在 `/board`。

## 何时用

用户让你“建一张卡 / 开个任务 / 把某功能记到看板 / 看看现在有哪些卡 / 把卡挪到某列 / 给某张卡留言”时使用本技能。

## 首选：board CLI（绝对路径，任何目录可用）

```bash
node /Users/jiangfeng/000mycodes/zeus/dist/board/cli.js <command> ...
```

注意：命令行里**没有** `board` 这个词——直接跟 `task` / `message` / `participants`。
不要写 `zeus board ...`（本机 PATH 上没有 `zeus` 可执行文件）。

CLI 读环境变量 `ZEUS_BOARD_URL`（默认 `http://127.0.0.1:8787`）和 `ZEUS_BOARD_TOKEN`（缺省回退 `ZEUS_INTERNAL_TOKEN`）。
在 zeus 对话窗口里这两个变量已注入，直接执行即可。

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

### 状态机（只能沿合法边 move，非法会报错）

- `backlog` → `todo`
- `todo` → `in_progress` | `blocked`
- `in_progress` → `in_review` | `todo` | `blocked`
- `in_review` → `done` | `in_progress` | `blocked`
- `blocked` → `todo` | `in_progress`
- `done` 是终点，不能再动

## 备选：直接调 HTTP（没有 CLI 或脚本里更顺手时）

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
