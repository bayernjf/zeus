# 6.11 scheduled 隔离 E2E + P2 结构债迭代记录（2026-12-25）

状态：已完成并已随 PR #282 合入 main（2026-12-25）
关联：`handoff.md` P4-44 / P4-45；设计稿 `docs/design-scheduled-triggers.md` §9.14；架构文档 `docs/architecture-chat-org-apollo.md` v1.7；前置 6.10 见 `docs/iteration/2026-12-25-scheduled-run-notify.md`

## 1. 起点与选题

- 三条执行链（employee、chat-acp、scheduled）里 scheduled 只有单测与手动 run 的 HTTP 测试，没有真 serve + 临时库的端到端钉住——定时到点触发、run 行落 SQLite、导出、重启持久化都没在真实进程上跑过。
- 四模块剩余空间盘点里 P2 结构债还剩两项：`chat-turn-service.ts` 1839 行（generation 规划 / 权限卡 / 限流 fallback / 并发闸门挤在一个类里）与 `board-page.ts` 的模板（6.2 已拆出浏览器脚本 `client/board.js`，内联样式仍占 ~400 行）。

## 2. 改动

- **新 `scripts/e2e-scheduled.mjs`**（307 行，21 条断言，`package.json` 注册 `e2e:scheduled`）：
  - 隔离环境：临时目录 + 临时端口 + 临时 SQLite 起真实 `dist/http/serve.js`；PATH 前缀放一个假 `doubao`（`printf` 固定 marker，只替代模型调用，argv / runner / executor / store / export 全走真实代码）；清 `NODE_ENV` / `ZEUS_AUDIT_GATE_*` / `ZEUS_APOLLO_ARM` / `ZEUS_DECISION_WEBHOOK_URL` / `ZEUS_SCHEDULED_WEBHOOK_TOKEN` / `ZEUS_PROMPT_RUN_KEEP` / `ZEUS_CHAT_DEFAULT_RUNTIME`，不触碰 8787 常驻服务与生产库。
  - 链路：`POST /api/v1/scheduled-prompts` 建 `cronExpression: "* * * * *"`（`timezone: UTC`，`hourLocal/minuteLocal: 0`）→ 等一次 30s runner tick 真到点触发（`trigger=schedule`，非手动）→ 断言 `runtime=doubao`、`windowKey` 为本地分钟、输出含 marker、带 `firedAt`/`durationMs` → `PATCH enabled:false` → `GET /:id/runs/:runId/export` 校验 200 / `text/markdown` / `attachment` / 标题 / 「- 触发：定时」/ 答案 → 停服重启后 run 行仍在、禁用期间不再触发 → `DELETE` 204 → runs 404。
- **`chat-turn-service.ts` 1839 → 1303 行**，按职责拆出三个模块（公共符号从原模块 re-export，导入方不变）：
  - `src/core/org/chat-turn-contracts.ts`（285 行）：常量（`FLUSH_*`、`DEFAULT_*`）、`ChatTurnServiceDeps` 与输入/结果类型、四个错误类（`ChatWorkspaceNotAllowedError` / `ChatConcurrencyLimitError` / `ChatTurnInProgressError` / `ChatEmployeeUnavailableError`）、`performFsRequest`。
  - `src/core/org/chat-turn-permissions.ts`（234 行）：`ChatPermissionBook` 持有 `pendingAsks` / `sessionGrants` / TTL 定时器，方法 `createAsk` / `answerDetailed` / `cancelForTurn` / `clearGrants` / `hasGrant`；服务只留 `answerPermissionDetailed` / `answerPermission` 委托与 `this.permissions.*` 调用。
  - `src/core/org/chat-turn-generation.ts`（178 行）：`planAcpGeneration`（原 `prepareAcpGeneration`）、`makeTurnProfileSnapshot`、`snapshotFields`、`appendReopenSystemMessage`；服务传入 `{ store, now, clearSessionGrants }`。
- **`board-page.ts` 588 → 188 行**：内联 `<style>` 内容（405 行）移入 `src/http/board-page-style.ts`（410 行，`BOARD_PAGE_STYLE` 模板字符串片段），`BOARD_PAGE_HTML` 以 `${BOARD_PAGE_STYLE}` 插值，输出字节不变。
- **文档**：架构文档 v1.6 → v1.7（行数与新模块）；设计稿 §9.14 + 状态行；feature-inventory 脚本行（45 → 46 个，补 `e2e-scheduled.mjs`）。
- **未做**：限流 fallback 的 `runFallbackAttempt` 与并发闸门 `assertConcurrency` 仍在服务内；`scheduled-page.ts` 内联样式未动；无新路由、无迁移、无新 env；未重启 8787（纯重构 + 测试基建，发布时统一重启）。

## 3. 验证读数（Node v22.23.4）

- `npm run e2e:scheduled`：**21/21 PASS**（真实 serve + 临时 SQLite + 假 `doubao`，等一次 30s tick）。
- chat 定向 7 文件（`chat-turn-service*.test.ts` 4 + `chat-turn-lifecycle` + `chat-v1` + `chat-turn-exec`）**131 项全绿**。
- 全量 `npm test`：**368 文件 / 4047 项全绿**（计数不变，纯重构）。
- `npm run lint`：0 errors / 1394 warnings（持平）；`npm run typecheck`、`npm run build`（exit 0）✅；`doc-consistency` 18/18；`doc:anchors` 163 锚点 0 漂移。

## 4. 提交

- `34d6e93 test(scheduled): add isolated e2e suite`（`scripts/e2e-scheduled.mjs` + `package.json` 的 `e2e:scheduled`）。
- `a3684df refactor(chat): split turn service by role`（`chat-turn-service.ts` 与 contracts / permissions / generation 三模块）。
- `cd9b1c6 refactor(http): extract board page styles`（`board-page.ts` 与 `board-page-style.ts`）。
- `289c3b9 docs: record 6.11 e2e and structure splits`；`45d2f4e docs: refresh project docs baselines and versions`（基线刷新：feature-inventory v1.26、活基线 3335/313 → 4047/368，handoff/README/checklist 六处同步；本记录、架构文档 v1.7、设计稿 §9.14、feature-inventory、handoff 与 docs/README 版本行回填走这两笔 docs 提交）。

## 5. 合并与合并后验证

- **合并**：`dev → main` PR [#282](https://github.com/bayernjf/zeus/pull/282) 用 merge commit `37cacf8` 合入（2026-12-25T13:37:36Z）；PR CI run `51793040874`（push）与 `51793072537`（pull_request）均 success（18/18 pass）；main CI run [51793535064](https://github.com/bayernjf/zeus/actions/runs/51793535064) **9/9 success**。
- **合并后重启**：备份 `~/000mycodes-backups/zeus/zeus-pre-6.11-merge-20261225.sqlite`（`PRAGMA integrity_check` = ok）+ 同名前缀 `.env`（0600）→ Node v22.23.4 重建 dist（exit 0）→ `launchctl kickstart -k`（PID 37655 → 41621）→ `/healthz` `/supervisor` `/board` `/scheduled` 均 200；`/board` 重启前后 HTML 字节一致（长度 158705、sha256 前缀 `4a366335d933f5d3`）；`/scheduled` 含 `e-cron`（12 处）；API 探测 scheduled-prompts 1 条 / decision-webhooks 0 条 / chat/employees 200；`schema_migrations` 最新仍 `0045_scheduled_prompt_cron`（无迁移）。
- **合并后 E2E**：在合并后构建上复跑 `npm run e2e:scheduled` **21/21 PASS**（约 30s）。
- 本次发布后回填为本地 docs 提交（未 push）。
