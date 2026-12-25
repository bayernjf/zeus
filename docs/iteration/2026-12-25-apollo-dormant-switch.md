# 6.12 Apollo 控制面休眠面开关化迭代记录（2026-12-25）

状态：已随 PR #283 合入 main 并验证（2026-12-25，merge `9482b45`，8787 PID 41621 → 98817）
关联：`handoff.md` P4-46；架构文档 `docs/architecture-chat-org-apollo.md` v1.8；冻结决定见 `docs/design-org-model-phase3.md`（P3-06）；前置 6.11 见 `docs/iteration/2026-12-25-e2e-scheduled-and-chat-split.md`

## 1. 起点与选题

- P3-06 已把 apollo roles/teams/profiles 冻结（不删不迁，活库三张表全为空），DAG 任务生命周期（`/api/v1/apollo/tasks/*`、`/api/v1/apollo/runs/*`）也不在看板与组织任务的日常路径上；但 serve 每次启动仍装配并挂载整个 `/api/v1/apollo/*` 面（51 条路由），操作面与鉴权面常开。
- 页面真正调用的只有两条：`GET /api/v1/apollo/repos`（board repo picker、supervisor）与 `GET /api/v1/apollo/runtimes`（supervisor runtime 列表）——两者都不触控制面 stores。
- 所以把休眠面（49 条）收进显式开关，默认不装配；两个读函数保持常挂。代码保留、可按开关 opt-in。

## 2. 改动

- **`src/http/serve.ts`**：`apolloControlPlane`（RoleStore/TeamStore/ProfileStore）与 `TaskLifecycleService` 的装配收进 `ZEUS_APOLLO_CONTROL=1`（默认关）；默认只打一条 info 日志 `apollo-control-plane dormant face not mounted`（`optIn: ZEUS_APOLLO_CONTROL=1`），开关打开时行为与之前一致（`assembled`）。
- **`src/http/server.ts`**：把 `/api/v1/apollo/runtimes` 与 `/api/v1/apollo/repos` 两条注册从 `if (deps.apolloControlPlane)` 块里移到块前，常挂（仍带原 scope preHandler：`zeus:org:read` / `zeus:board:read`）；控制面块保留 roles/teams/profiles/role-templates（20 条），任务生命周期块保持 29 条并按 deps 条件挂载。
- **`src/http/apollo-control-v1.ts`**：`listApolloRuntimesRoute` / `listApolloReposRoute` 去掉从未使用的 `stores` 参数（调用点只有 server.ts）。
- **`.env.example`**：`ZEUS_APOLLO_ARM` 段后补 `ZEUS_APOLLO_CONTROL=1` 注释（默认不挂 49 条休眠路由；两个读函数始终在）。
- **测试**：新 `tests/apollo-dormant-face.test.ts` 3 例——无 deps 时 repos/runtimes 200、CRUD/DAG/metrics 七条 404；提供 `apolloControlPlane` 后 profiles/roles 200 而 tasks 仍 404。
- **锚点**：`serve.ts` 增行致 `docs/deferred-items.md` 的 `serve.ts #internalToken` 从 1366 重钉到 1376（`npm run doc:anchors:write`）。
- **文档**：架构文档 v1.7 → v1.8（冻结与遗留补默认不装配说明）、feature-inventory v1.26 → v1.27（Apollo 控制面行补「休眠面开关（6.12）」）、docs/README 与 handoff 索引同步、活基线 4047/368 → 4050/369 六处同步、handoff P4-46 行 + 6.12 章节 + Recent changes。
- **未做**：不删 `task-lifecycle.ts` / `apollo-control-v1.ts` / 存储代码；不删静态路由普查（仍 240；运行时不挂）；不动 `ZEUS_APOLLO_ARM`（执行臂仍默认开，org/board 真跑依赖它）；无新路由、无迁移。

## 3. 验证读数（Node v22.23.4）

- `tests/apollo-dormant-face.test.ts`：3/3 通过。
- 全量 `npm test`：**369 文件 / 4050 项全绿**（+1 文件 / +3 项）。
- `npm run lint`：0 errors / 1394 warnings（持平）；`npm run typecheck`、`npm run build` 过；`doc-consistency` 18/18；`doc:anchors` 163 锚点 0 漂移。
- **隔离 serve 双态实测**（临时 SQLite + 临时端口 18991，`dist/http/serve.js` 真进程）：默认（无 `ZEUS_APOLLO_CONTROL`）`/api/v1/apollo/repos` 200、`/tasks` 404、`/profiles` 404，日志含 `dormant face not mounted`；设 `ZEUS_APOLLO_CONTROL=1` 后 `/repos` 200、`/tasks` 200、`/profiles` 200、`/roles` 200，日志 `apollo-control-plane assembled`。

## 4. 提交

- `b6c20ee feat(apollo): gate dormant control-plane routes`
- `2385623 docs: record 6.12 apollo dormant switch`
- `82cb94b test(smoke): poll trace export after intent settles`

## 5. 合并与发布（2026-12-25）

- **PR CI 首跑一例失败**：push 侧 Node 26.x 的 `npm run smoke:core` 在「a settled intent appends its trace tree to the export file」失败（lines=7，缺 thisRun）。原因是 `exportSettledTrace` 在 `intent-finished` 上 fire-and-forget（`boot.ts:854`），HTTP 响应可能先于 JSONL append 返回；同批另一轮 17 项与 Node 22/24/26 三版本在该断言上均通过。修 `82cb94b`：冒烟脚本轮询导出文件 ≤3s 直到出现 settledRun，并跳过半个尾行，不再与写盘抢跑；本地 `npm run smoke:core` 50/50。
- **合并**：`dev → main` PR [#283](https://github.com/bayernjf/zeus/pull/283) 用 merge commit `9482b45` 合入（2026-12-25T14:05:19Z）；PR CI 两轮（`51796400749` / `51796404750`）18/18 pass；main CI run [51796879685](https://github.com/bayernjf/zeus/actions/runs/51796879685) 9/9 success。
- **备份与重启**：`~/000mycodes-backups/zeus/zeus-pre-6.12-merge-20261225.sqlite`（`PRAGMA integrity_check` = ok）+ 同名前缀 `.env`（0600）→ Node v22.23.4 重建 dist（exit 0）→ `launchctl kickstart -k`（PID 41621 → 98817）。
- **重启后探测**：`/healthz` `/supervisor` `/board` `/scheduled` 均 200；`/api/v1/apollo/repos` 200、`/api/v1/apollo/runtimes` 200、`/api/v1/apollo/tasks` 404、`/api/v1/apollo/profiles` 404、`/api/v1/apollo/roles` 404；新 boot 日志 `apollo-control-plane dormant face not mounted`（`optIn: ZEUS_APOLLO_CONTROL=1`）。
