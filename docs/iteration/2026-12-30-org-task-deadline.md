# 可配置组织任务截止时间 + chat 执行臂使用剩余预算（2026-12-30）

## 1. 背景

真实 8787 派发宽泛 chat-origin 组织任务 `task-my8zv9r4-0wt2p` 时，任务 runner 使用硬编码的 10 分钟截止时间（`DEFAULT_TASK_DEADLINE_MS = 10 * 60_000`），到点 settle 为 `failed/timeout`（`execution exceeded the 600000ms task deadline`），而操作者没有可调配置；同时 `ChatOrgTaskExecutor` 的子进程超时固定读取 `DEFAULT_CHAT_TURN_TIMEOUT_MS`（同为 10 分钟），即使 runner deadline 调大也不会放宽。

## 2. 改动

- `src/core/org/execution/backoff.ts` 新增 `MAX_ORG_TASK_DEADLINE_MS = 24h` 与 `resolveOrgTaskDeadlineMs(raw)`：未设置/空白返回 `undefined`（沿用默认 600000）；非正整数、非整数或超过 24h 抛错；经 `execution/index.ts`、`org/index.ts`、`core/index.ts` 导出。
- `src/http/serve.ts` 启动时读取 `ZEUS_ORG_TASK_DEADLINE_MS`，解析失败包成 `RuntimeBootError` 拒绝启动；解析成功传入 `OrgService.taskDeadlineMs`，对所有组织任务执行臂（Apollo/chat/template/外部）统一生效。
- `src/core/org/execution/chat-executor.ts` 子进程 `timeoutMs` 从固定默认值改为 `Math.max(1, Math.min(this.options.timeoutMs ?? ctx.remainingMs, ctx.remainingMs))`，让 chat 执行臂使用 runner 给出的剩余预算，并在调用方显式配置 `timeoutMs` 时仍受其封顶。
- `.env.example` 与 `docs/deployment.md` §2 表加入 `ZEUS_ORG_TASK_DEADLINE_MS` 说明（默认 `600000`，上限 24h，非法值拒启）。

## 3. 验证

- 新增/调整测试：`src/core/org/execution/backoff.test.ts` 增加 3 例（默认空白、合法值/上限、非法值拒绝）；`src/core/org/execution/chat-executor.test.ts` 断言 spawn `timeoutMs` 等于 `ctx.remainingMs`（60_000）。
- 全量 `npm test`：**394 文件 / 4328 项通过**；`npm run typecheck`、`npm run lint`（0 error / 1424 warning 基线）、`npm run build` 通过；`tests/doc-consistency.test.ts` 18/18。
- 隔离 8798 启动验证：`ZEUS_ORG_TASK_DEADLINE_MS=0` 启动被 `RuntimeBootError` 拒绝（`ZEUS_ORG_TASK_DEADLINE_MS must be a positive integer, got "0"`，exit 1）；设置 `ZEUS_ORG_TASK_DEADLINE_MS=1800000` 正常启动且 `GET /healthz` 返回 200。
- 文档锚点随 serve.ts 行位移重钉：`docs/audit-2026-09.md` `serve.ts:895→903`、`docs/deferred-items.md` `serve.ts:1517→1525`。

## 4. 边界

- 本改动只让截止时间可调，默认仍为 10 分钟；真实失败任务 `task-my8zv9r4-0wt2p` 未修改 payload，重新派发仍需要操作者调大 env 后自行决定是否重试。
- chat 执行臂仍在私有 scratch 目录运行，不具备仓库 worktree；需要改代码/提交 PR 的任务仍需后续 Apollo workspace 路径。

## 5. 发布与真实 8787 验证（2026-12-30）

- PR [#325](https://github.com/bayernjf/zeus/pull/325) 已合入 `main`（merge `88a68005`，合并时间 2026-12-30T08:29:34Z）；PR CI **18/18** 全过，main CI run `52712119641` **9/9** 全过。
- 发布前备份真实库与 `.env`：`/Users/jiangfeng/000mycodes-backups/zeus/zeus-pre-pr325-merge-20261230-182237.sqlite/.env`（integrity `ok`，`chmod 600`；备份时 10 会话/51 消息/4 升级/5 links/66 org_tasks）。
- 在 Node v22.23.4 下按 `main` `88a68005` 重建 `dist`；`launchctl kickstart -k gui/$(id -u)/com.bayjf.zeus.tier0.serve` 重启 8787，PID `6817 → 10464`；`/healthz` `/` `/supervisor` `/board` `/scheduled` 全部 200；启动日志 `durability:"sqlite"`、`arms:["apollo","chat","template"]`、`listening http://127.0.0.1:8787/`。
- `.env` 未改动（`ZEUS_ORG_TASK_DEADLINE_MS` 保持未设置，默认 600000 ms）；需要更长窗口时由操作者在 `.env` 设置后重启，例如 `ZEUS_ORG_TASK_DEADLINE_MS=1800000`。
