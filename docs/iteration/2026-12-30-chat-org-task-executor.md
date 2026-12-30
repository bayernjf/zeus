# 聊天源任务执行臂：任务群 Execution 组织任务真实派发（2026-12-30）

状态：已随 PR [#323](https://github.com/bayernjf/zeus/pull/323) 合入 main 并完成发布验证（2026-12-30）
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
- 真实 8787 上点击派发 `task-my8zv9r4-0wt2p` 已实际调用 `doubao` CLI；该旧任务目标宽泛，在 600s 任务截止内未完成并超时失败，见第 5 节；简短 chat-origin 任务已在隔离真实 runtime 验证可 done。


## 5. 提交与发布

- 提交：`c34c1db7 feat(org): add chat-origin task execution arm`、`a1052895 test(org): cover chat task execution arm`、`d8626b2e docs(chat): record chat-origin execution arm`。
- 合并：`dev → main` PR [#323](https://github.com/bayernjf/zeus/pull/323) 以 merge commit `311d6aab`（2026-12-30T02:25:33Z）合入；PR CI 18/18 success；main CI run [52662687083](https://github.com/bayernjf/zeus/actions/runs/52662687083) 9/9 success。
- 发布：备份 `~/000mycodes-backups/zeus/zeus-pre-pr323-merge-20261230-103003.sqlite`（integrity ok；53 迁移 / 10 会话 / 51 消息 / 3 升级；备份时 `task-my8zv9r4-0wt2p` 为 pending）+ 同名前缀 `.env`（0600）；Node v22.23.4 `npm run build` exit 0；`launchctl kickstart -k gui/$(id -u)/com.bayjf.zeus.tier0.serve`，PID 42066 → 28573。
- 8787 探测：`/healthz` `/` `/supervisor` `/board` `/scheduled` 全 200；启动日志 `arms:["apollo","chat","template"]`；匿名 `POST /api/v1/org/tasks/task-my8zv9r4-0wt2p/dispatch` 返回 401。
- 真实 8787 页面派发：Playwright 本地账号登录并在 390×844 视口打开任务群「M3 任务群真实使用验收」群信息，点击 `task-my8zv9r4-0wt2p` 的派发按钮；任务进入 `running`，progress 记录 `chat:start`；真实 `doubao` CLI 实际启动并执行任务 prompt，但该旧任务目标是宽泛的「完成 Zeus M3 任务群真实使用验收并输出问题清单」，在 600s 任务截止内未结束，runner 中止并 settle `failed` / `failedKind=timeout`，error `execution exceeded the 600000ms task deadline (elapsed 599996ms)`；当前真实任务状态为 `failed`，未恢复为 pending，UI 结果回链按实际展示失败状态与错误。
- 真实运行时简短验证：隔离 8789 + 真实 `data/zeus.sqlite` 副本 + 真实 `doubao` runtime，新建 concise `source=chat_task_group` 任务（目标「只回复 OK，不要调用工具」，员工 `emp-mxmmeq80-3fuw`）并 dispatch：约 59.4s 后 `done`，结果 `{arm:"chat", system:"chat", runtime:"doubao", requestedRuntime:"doubao", exitCode:0, output:"OK"}`，progress `chat:start` → `chat:done`；证明 chat 执行臂与真实 runtime 路径可完成，旧真实任务失败原因是任务本身超时而不是执行臂缺失。
- 数据核对：真实库仍为 10 会话 / 51 消息 / 3 升级 / 4 links；真实任务 `task-my8zv9r4-0wt2p` 为唯一被派发的任务（pending → running → failed/timeout）；未新建真实任务/会话/升级；`data/chat-runs/org-task-task-my8zv9r4-0wt2p/...` 为空目录。

## 6. 真实 8787 端到端闭环复验（简洁任务，2026-12-30）

- 在真实 8787 手机 390×844 页面打开任务群「M3 任务群真实使用验收」，通过「升级」入口选择来源消息、kind=execution，填写目标「只回复 OK，不要调用任何工具，不要读取任何文件，不要运行任何命令」、约束「只输出 OK」、验收「输出 OK」、负责人 `emp-mxmmeq80-3fuw`、标题「真实 8787 任务群 Execution 升级冒烟」并提交；自动确认生成 Execution 升级 `upg_72224502-359e-49cf-ae96-19b14a3b87ba` 与 pending 组织任务 `task-my9uwv67-0ifiz`。
- 在群信息结果回链中点击该任务的「派发」：真实 `doubao` runtime 执行约 **72.6s** 后任务 `done`，结果 `{arm:"chat", system:"chat", runtime:"doubao", requestedRuntime:"doubao", durationMs:71981, exitCode:0, output:"OK"}`；页面无横向溢出、0 pageerror。
- 真实库状态：`task-my8zv9r4-0wt2p` 保持 `failed`（旧宽泛任务超时），新任务 `task-my9uwv67-0ifiz` 为 `done`；库内累计 4 条升级、5 条 links、66 个 org_tasks，10 会话/51 消息不变；服务 `/healthz` 200。
