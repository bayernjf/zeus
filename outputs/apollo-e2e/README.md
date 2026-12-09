# apollo 真实 e2e 证据（2026-12-05）

Phase 2 最后一项「真实 e2e：建 task → 派发 → 执行 → 证据 → D2 → done」的首次跑通记录。
**真实的部分**：调度与状态机、D2 人环、`GitWorktreeManager` 隔离工作区、真实 `codex` 运行时 + 真实模型。
**不真实的部分**：临时 base repo 与临时 SQLite 都在 `/tmp`，跑完不保留；instruction 是最小写文件任务，不是业务任务。

## 环境

| 项 | 值 |
|---|---|
| Node | 22.23.4 |
| 持久化 | SQLite（`ZEUS_DB_FILE`，迁移至 0013） |
| 执行臂 | apollo 本地臂（默认装配，`ZEUS_APOLLO_ARM=1`） |
| 隔离 | `ZEUS_WORKSPACE_ROOT` + `ZEUS_WORKSPACE_ALLOWED_REPOS` → `/tmp` 临时仓库 |
| 运行时 | `codex` 0.139.0，`glm-5.3-flash`（`ark_agentplan`，凭据在 `~/.codex/config.toml` 内联） |
| 岗位 | `decisionScope: D0`、`allowedTools: ['apollo:run-codex']`、budget 5 USD / 2M in / 500k out |

`D0` 是刻意的：codex 写运行定级 D2，D0 岗位够不到，任务必然停在 D2 检查点，用来验证人环而不是绕过它。

## 链路

1. `POST /api/v1/org/organizations` → `POST /departments` → `POST /positions` → `POST /positions/:id/assign-agent {agentId:"codex"}`
2. `POST /api/v1/org/tasks`，payload `{system:"apollo", runtimeId:"codex", instruction:…}`，`workspace.baseRepo` 指向临时仓库
3. `POST /api/v1/org/tasks/:id/dispatch` → **202**，任务 `running`
4. 轮询 `GET /api/v1/org/tasks/:id` → **`awaiting_decision`**，决策 `dec_mx9f0fxt_1`（grade D2，rule `d2-org`）
5. `POST /api/v1/org/tasks/:id/resume {decision:"approve", approver:"ops-lead"}` → **202**
6. 轮询至终态 → **`done`**

## 结果

- `task.outcome`：`{status:"done", attempts:1, decisions:[{status:"decided"}], durationMs:8739, workspace:{policy:"archive", artifact:"…tar.gz"}}`
- `apollo_runs`：一行 `status=done`、`exitCode=0`，command `codex exec --json --ephemeral --sandbox workspace-write --cd <worktree> …`
- `apollo_run_events`：`started` / `completed` 各 1，无重复
- 归档包解出 `e2e.txt`，内容 `ok`（2 字节）
- 审计链：2 条（`decision.created` → `decided`），Ed25519 签名，`keyId=zeus-rsk-dev`（dev 临时根键）

## 这次跑出来两处阻塞缺陷

| 缺陷 | 表现 | 修法 |
|---|---|---|
| workspace 请求未落盘 | `org_tasks` 只存 `workspace_path`，不存 `workspace_base_repo/base_ref/policy`；SQLite 往返后请求丢失，claim 不建 worktree，executor fail-closed | 迁移 `0013_org_task_workspace` + `sqlite-org-store` 读写 + round-trip 用例 |
| 子进程 stdin 是永不关闭的管道 | codex 把管道 stdin 读成「还有指令」，等 EOF，run 卡 `running` 8 分钟无输出无退出 | `stdio: ['ignore','pipe','pipe']` + `tests/apollo-host-spawn.test.ts` |

## 文件

| 文件 | 内容 |
|---|---|
| `steps.json` | 驱动脚本的逐步输出（建组织到终态） |
| `task.json` | 终态 `OrgTask`（含 `outcome`、`result`、`transitions`） |
| `run-evidence.json` | `apollo_runs` 行（command / artifacts / usage） |
| `run-events.json` | `apollo_run_events`（started / completed） |
| `decisions.jsonl` | 决策审计链两条（无任何凭据） |

## 未观察

- 失败路径：非零退出、deadline 超时、预算拒绝只有单测与 resolver 级验证，真实长任务未取样本。
- `opencode` / `claude-code` 走同一 `hostSpawn`，stdin 修复对二者同样生效，但未逐一实跑（`claude` 本机无凭据）。
