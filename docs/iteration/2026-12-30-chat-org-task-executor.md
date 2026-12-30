# 聊天源任务执行臂：任务群 Execution 组织任务真实派发（2026-12-30）

状态：dev 已落码并完成本地验证，待创建 dev→main PR
关联：`handoff.md` M3-UX-02；`docs/feature-inventory.md` v1.59；`docs/22-collaboration-chat-v2-plan.md` 执行臂补齐节

## 1. 起点

- PR #322 已让任务群升级回链支持组织任务手动派发与结果展示，但 chat-origin 任务 payload 只有 `source=chat_task_group` / `goal` / `constraints` / `acceptance` 等字段，没有 `templateRef`、受支持 `system` 或 `workflow`；router 会以「does not declare a supported execution arm」失败。
- 目标：让任务群确认生成的组织任务（包括真实库已有 pending 任务 `task-my8zv9r4-0wt2p`）在真实 8787 点击派发后真正执行、产出可展示结果，不改变「确认后默认只创建 pending，不自动派发」契约。

## 2. 实现

- `src/core/org/execution/chat-executor.ts`：新增 `ChatOrgTaskExecutor`、`parseChatOrgTaskPayload`、`buildChatOrgTaskPrompt`。
  - 路由/解析：接受 `payload.source === "chat_task_group"`（也接受显式 `system: "chat"`），必填非空 `goal`/`constraints`/`acceptance`；可选 `conversationTitle`/`conversationId`/`upgradeId`/`rationale`/`sourceMessageIds`/`runtimeId`。
  - 员工 runtime：通过注入 `employeeProfile` 查询被指派员工，员工存在时以其 `runtimeId`/`systemPrompt` 为准；payload 带 `runtimeId` 时必须一致；员工不存在或 runtimeId 冲突 fail-closed 为 business 错误；未装配 `employeeProfile` 时可回退 payload.runtimeId/defaultRuntime。
  - 执行：复用 `createChatTurnExecutor`，在 `ZEUS_CHAT_RUNS_DIR` 下 `org-task-<taskId>/<timestamp>` 私有 scratch 目录以受限子环境（`buildChatChildEnv` + `envMode: replace`）、限流一次 fallback、banner 清理与 64KB 输出上限运行；prompt 组合员工 systemPrompt、`ExecutionTarget.skillInstructions` 与任务字段；通过 `ctx.action("chat:run:<taskId>")` 保证幂等，外部 `ctx.signal` 透传到 chat spawn。
  - 结果：写 `progress` `chat:start` / `chat:done`（100%），任务 `result` 为 `{arm:"chat", system:"chat", runtime, requestedRuntime, durationMs, exitCode, output}`。
- `src/core/org/chat-turn-exec.ts`：`ChatTurnInput` 增加可选 `signal?: AbortSignal`；外部中止时联动内部 AbortController 并在 finally 清理监听（任务取消/超时能终止子进程）。
- `src/core/org/execution/router.ts`：`RoutingOrgTaskExecutor` 增加 `chat?` 臂；`payload.source === "chat_task_group"` 或 `payload.system === "chat"` 路由到 chat 臂；未装配时报 business 错误；未声明 payload 错误文案补充 `source=chat_task_group`。
- `src/http/serve.ts`：默认装配内置 `ChatOrgTaskExecutor`（无需外部 base URL / 新 env），传入 `hostSpawn`、`runtimeRegistry`、`employeeProfileLookup(rosterStore)`、`ZEUS_CHAT_RUNS_DIR`（缺省随 DB 目录 `chat-runs`）与聊天默认/备用 runtime（遵循现有 runtime allowlist）；`org-service assembled` 日志 `arms` 增加 `chat`。

## 3. 测试与验证

- 新增 `src/core/org/execution/chat-executor.test.ts` 5 例：payload/prompt 解析与缺失字段拒绝；成功执行（员工身份/技能/目标进入 prompt、scratch 目录、受限 env 不含 `ZEUS_INTERNAL_TOKEN`、action key / progress / result）；限流 fallback；runtimeId 冲突与员工缺失 fail-closed。
- `src/core/org/execution/template-executor.test.ts` 扩展 router 路由矩阵到 `template/agent-dev/chat/agent-world`。
- `tests/http-org-worker.test.ts` 新增 1 例：真实 HTTP 栈 + `RoutingOrgTaskExecutor({chat})` + `TaskWorker` 将 `source=chat_task_group` 组织任务 dispatch 到 done，结果含 `arm:"chat"` 与输出。
- 全量 `npm test`：**394 文件 / 4324 项全部通过**；`npm run typecheck`、`npm run lint`（0 error / 1424 warning 基线）、`npm run build` 通过。
- 隔离冒烟：端口 8789，临时目录拷贝真实 `data/zeus.sqlite`，`PATH` 前置 fake `doubao` 脚本返回 JSON banner + 文本；`org-service assembled` 日志含 `arms:["apollo","chat","template"]`；`POST /api/v1/org/tasks/task-my8zv9r4-0wt2p/dispatch` 返回 202，轮询状态 `running → done`，结果 `{arm:"chat", system:"chat", runtime:"doubao", requestedRuntime:"doubao", exitCode:0, output:"任务完成：M3 验收清单已输出"}`，progress 记录 `chat:start`/`chat:done`。
- 文档锚点：`serve.ts` 行号位移导致 `docs/audit-2026-09.md` 与 `docs/deferred-items.md` 的 `#RuntimeBootError`（860→895）与 `#internalToken`（1482→1517）引用同步更新，`doc-consistency` 18/18 通过。

## 4. 已知限制

- chat 执行臂在私有 scratch 目录运行，不签出仓库，不适合需要改代码/提交 PR 的任务；这类任务需在 Execution 确认/派发中指定 Apollo workspace（后续迭代再补 UI 字段与策略）。
- 运行消耗员工 runtime 额度；真实 8787 上点击派发 `task-my8zv9r4-0wt2p` 会实际调用 `doubao` CLI，本轮仅在隔离真实库副本用 fake runtime 验证，未替代用户点击真实任务。
