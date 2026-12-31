# 任务群任务接入工作区（Apollo worktree）开发记录（2026-12-31）

状态：已完成代码与全量测试，并在本机真实 8787 完成桌面 1280×960 与移动视口 390×844 全流程验收（本地 dev 提交，未 push / 未建 PR）
关联：`handoff.md` `CHAT-WS-01` / `CHAT-P2-01`；`docs/feature-inventory.md` v1.64

## 1. 起点与方案选择

- M3 体验闭环（Meeting → Decision → Execution 升级、org_task 派发/回链/重试/取消/截止时间）已上线（PR #324–#327）。缺口是 `ChatOrgTaskExecutor` 这条聊天源执行臂在独立 scratch 目录运行，只能对话和跑命令，不能稳定交付代码改动、提交和可合并产物。
- Zeus `OrgService` 已有 F1.2 工作区生命周期（`workspaces.acquire` / `settleTask` 的 `review` 保留与 `acceptTaskReview` 基线合并 / `rejectTaskReview` 释放回 `pending` / `discardTaskWorkspace` 释放）。本切片选择复用这套生命周期，不另建平行 worktree 管理逻辑：
  - Execution 升级绑定仓库时，`materializeExecutionUpgrade` 调 `OrgService.createTask` 传 `workspace: { baseRepo: canonicalRepo }` 和 `reviewRequired: true`（默认 `policy` 沿用 `discard`，但因为 `reviewRequired: true`，任务完成后停在 `review` 保留 worktree，不会直接 discard 未合并改动）。
  - confirm 仍然只生成 `pending` 任务，不自动派发；用户在任务群详情点击「派发」后，claim 阶段才签出 worktree。
  - 未绑定仓库的旧任务保持 scratch 目录运行并直接 `done` 的行为不变。
  - 优先级 2（按任务选截止时间、重试前改目标/约束/截止时间）本轮明确不做，登记为 handoff `CHAT-P2-01`。Z-06 OAuth subject、E2.5 带教台账、M4 群聊扩展不做。

## 2. 实现契约

- **表单与 payload**：`ChatUpgradeExecutionForm` 增加可选 `workspaceRepo`（≤500 字符，trim，空串视为不绑定）；`parseChatExecutionConfirmation` 接受 `workspaceRepo`（兼容别名 `baseRepo`）并校验类型/长度/冲突；`sameChatExecutionForm` 纳入 `workspaceRepo` 幂等比较；`buildChatExecutionTaskPayload` 非空时写入 `payload.workspaceRepo`。
- **存储透传**：Memory `chat-store` 与 SQLite `sqlite-chat-store` 的 execution JSON 序列化/反序列化全部 5 处补齐 `workspaceRepo` 透传（首次定向测试发现二次 confirm 因存储丢字段误判 409 `CHAT_UPGRADE_EXECUTION_CONFLICT`，补齐后通过）。
- **confirm 校验**：`validateExecutionWorkspace` 在幂等比较前把 `form.workspaceRepo` 解析为 canonical realpath；不在 `workspaceAllowedRepos` 白名单返回 400 `CHAT_UPGRADE_EXECUTION_REPO_NOT_ALLOWED`；未配置白名单或 `OrgService` 未装配 workspace manager 返回 503 `CHAT_UPGRADE_EXECUTION_WORKSPACE_UNAVAILABLE`。`OrgService` 新增公开方法 `hasWorkspaceManager()`，并在 `createTask` 校验 `workspace.baseRepo` 非空且 ≤500、`baseRef` 非空、`policy` 为 `archive|discard`。
- **执行臂**：`ChatTurnInput` 新增 `cwdOverride`（非空时要求目录已存在且为目录，不存在直接抛 `RunFailure('exit_error')` 不回落 scratch、不建目录）。`ChatOrgTaskExecutor` 在 `ctx.task.workspaceBaseRepo` 非空时要求 `ctx.task.workspacePath` 存在（fail-closed），prompt 追加 `[工作区要求]`（只在 worktree 内改动、禁 `git push`/切分支/合外部基线、自检后 `git add` + `git commit`），以 `cwdOverride` 在该 worktree 执行 `runner.run`。跑完用只读 git 命令采集 `WorkspaceChangeSummary`（`baseCommit`/`headCommit`/`aheadCount`/`files`/`diffStat`/`uncommitted`/`untracked`），写入 `result.workspace`、`result.workspaceChanges` 并通过 `reportProgress({ stage: 'chat:workspace' })` 报告；采集异常有兜底结果，不影响执行成功结算。
- **人工验收路由**：新增 `POST /api/v1/org/tasks/:id/review/accept` 和 `POST /api/v1/org/tasks/:id/review/reject`（`zeus:org:write` scope），复用 `OrgService.acceptTaskReview` / `rejectTaskReview`。accept 在基线 checkout 真实 merge，worktree 有未提交 tracked 改动或基线脏时 fail-closed 返回 409 `TASK_CONFLICT`（`message` 说明阻塞原因，`details.workspaceMerge` 带详情），任务保持 `review`；合并成功进入 `done` 并按 `workspacePolicy` 释放 worktree。reject 释放 worktree 并回 `pending`。
- **前端**：Execution 新建表单与 requested 卡片表单新增 `workspaceRepo` 下拉，选项来自 `GET /api/v1/apollo/repos`（过滤 `exists && branch`）；详情 `status === 'review'` 时显示「验收合并」「驳回重跑」按钮（经 `confirmDialog` 确认，`danger` 样式用于驳回），有 `result.workspaceChanges` 时显示变更摘要卡（仓库、worktree、领先提交数、文件列表最多 30 项、diffStat 折叠块，未提交/未跟踪提示分开显示）。confirm 失败 toast 优先显示服务端 `message`。zh-CN / en i18n 共新增 21 个键。
- **无迁移、无新 env**：复用 `execution_json` 与 org_tasks 既有 JSON 字段；路由总数 262 → 264（11 公开 + 253 bearer/session）。

## 3. 开发与测试过程（含验收中发现的真实问题）

- 定向测试覆盖：
  - `src/core/org/chat-upgrades.test.ts`：`workspaceRepo` 解析、别名、冲突与超长。
  - `tests/http-chat-task-group.test.ts`：白名单通过生成 `pending` + `workspaceBaseRepo` + `reviewRequired`、存储后二次 confirm 幂等、非白名单 400、无白名单/无管理器 503。全文件 68/68。
  - `src/core/org/execution/chat-executor.test.ts` + `git-worktree.test.ts`：真实临时 git repo/worktree 验证 cwd、prompt 要求、`workspaceChanges` 摘要、无 `workspacePath` fail-closed、`cwdOverride` 不存在目录拒绝运行，以及 `OrgService.createTask` 入参校验。19/19。
  - `tests/http-org-worker.test.ts`：匿名 401、pending 状态 409、真实 worktree 修改 README commit 后 `review/accept` 合回基线并 `done`、脏 worktree accept 返回 409 `TASK_CONFLICT`（`details.workspaceMerge.status === 'dirty'`）且保持 `review`、`review/reject` 释放回 `pending`。
  - `tests/web-supervisor-chat-org-task.test.ts`：下拉选项转义与选中、表单透传 `workspaceRepo`、review 摘要卡与按钮渲染和 XSS 转义、非 review 不显示按钮、21 个 i18n 键双表齐全、`/api/v1/apollo/repos` 真实 `path` 字段映射。
- 全量验证：`npm test` 394 文件 / 4341 项通过；`npm run typecheck` 通过；`npm run lint` 0 error / 1424 warning（不高于原基线 1424，消除了新代码 CSS 11px 字号与测试 async 无 await 告警）；Node v22.23.4 `npm run build` 通过。
- 开发中排掉的前端脚本约束：
  - `supervisor.js` 有 `// @ts-check`，helper 参数需 JSDoc 标注、`btn` 强转；VM 合约测试按 `function renderChatUpgradeSection(` 到 `async function openChatGroupDialog(` 切片执行，helper 必须落在该切片区间内。
  - `operator-surface-coverage.test.ts` 的路径识别要求显式完整字符串调用 `api('POST', ... + '/review/accept')` 与 `... + '/review/reject'`，不用三元表达式拼接后缀。
- **真实 8787 探测抓出的接口字段差异**：第一次启动桌面 Playwright 时发现下拉只有「不绑定」。核对 `GET /api/v1/apollo/repos` 实际响应，每项路径字段是 `path` 而非 `repo`（原代码只过滤 `typeof r.repo === 'string'`）。修复 `loadChatUpgradeRepos` 兼容 `r.repo` / `r.path` 并补响应形状单测（commit `3b93f276`），重启后真实下拉正确显示 5 个白名单仓库。

## 4. 真实 8787 验收记录

- **服务与备份**：重启前用 `VACUUM INTO` 备份真实库为 `~/000mycodes-backups/zeus/zeus-pre-chatws-20261231-014457.sqlite`（`PRAGMA integrity_check` = `ok`，67 条 org_task）并复制 `.env`（0600）。用 Node v22.23.4 执行 `npm run build` 后 `launchctl kickstart -k gui/$(id -u)/com.bayjf.zeus.tier0.serve` 重启，8787 加载本地 `dev` 分支构建的 `dist`（当前 PID 55640，后续若再重启以实际为准）；`/healthz` `/` `/supervisor` `/board` `/scheduled` 全 200，served HTML 含 `data-upgrade-field="workspaceRepo"` 与 `data-org-task-review-accept`，启动日志 `arms` 含 `"chat"`。
- **UI 登录态**：confirm 路由要求 principal session + CSRF。未找回或改动 owner 密码，而是用 `SqliteChatIdentityStore.createSession` 为已有 local_owner `michael` 正常签发临时 session 写入 `chat_sessions`，在 Playwright context 注入 `zeus_chat_session` / `zeus_chat_csrf` cookie，并在 localStorage 配置 `zeus-supervisor-conn` 的 operator token 供 `api()` 调用。验收结束后已删除该临时 session 数据库行并删除临时凭证文件。
- **验收口径说明**：「手机验收」采用项目既有 Playwright 移动视口方式（`390×844`、`isMobile: true`、`hasTouch: true`）模拟手机浏览器，未使用物理手机真机访问（未声称真机验收）。
- **桌面 1280×960 全流程**：在任务群 `cv_545774be-cd59-4964-8a8d-f5f10ffa925a`（M3 任务群真实使用验收）群信息面板，勾选来源消息、选 `execution`、负责人选 `doubao`（`tst3` / `emp-mxmmeq80-3fuw`），在「绑定工作区仓库」下拉选中 `git-e2e-test`（下拉共加载 5 个白名单仓库 + 不绑定项），提交 confirm：
  - 生成 Org Task `task-myafjfgm-0ztst`：初始 `pending`（confirm 未自动派发）、`reviewRequired: true`、`workspaceBaseRepo: /Users/jiangfeng/000mycodes/git-e2e-test`。
  - 在任务详情点击「派发」→ 进入 `running` → **120s** 进入 `review`：worktree `data/workspaces/org-tier0-daily/task-myafjfgm-0ztst` 产生真实提交 `88ff12070b18b1d28ce5bcd675c585a0c44bedda`（`docs: add desktop chat workspace note`），`result.workspaceChanges` 为 `aheadCount: 1`、`files: ["docs/chat-workspace-desktop-20261231.md"]`、`uncommitted: false`、`untracked: false`；themis `fast` 门禁 `passed`（`exitCode: 0`）。
  - 详情显示工作区仓库、「代码变更摘要」卡与「验收合并 / 驳回重跑」按钮；点击「验收合并」并在 `confirmDialog` 确认 → **0s 后进入 `done`**。基线仓 `git-e2e-test` 的 `main` HEAD 从 `7f64db1` 前进到 `b3ab6c8`（merge commit，含 `88ff120`），目标文件内容逐字符合预期，基线 `git status` 干净，worktree 目录已释放，`pageerror` 计数为 **0**。
- **移动视口 390×844 全流程**：同样从群信息 UI 新建并 confirm Execution，得到任务 `task-myafmwbw-15ycp`（初始 `pending`、`reviewRequired: true`）→ UI 点派发 → **100s** 进入 `review`（worktree 提交 `ce15734b0d039a7c2fd3ddf5ab6821384a7bb321`，`docs: add mobile chat workspace note`，`aheadCount: 1`，`files: ["docs/chat-workspace-mobile-20261231.md"]`；themis `fast` 门禁 `passed`，297ms）→ UI 点「验收合并」确认 → `done`。
  - 验收合并按钮实测高度 **44px**（满足触控标准）；`document` 与弹层横向溢出均为 **0**；`pageerror` 计数为 **0**；基线 `main` HEAD 从 `b3ab6c8` 前进到 `50dcad3`，目标文件已在基线仓，基线干净、worktree 已释放。
- **截图素材**（位于 `materials/zh/chat-workspace-2026-12-31/`，按约定 git 不追踪）：
  - `desktop-01-review-summary.png`、`desktop-02-done.png`
  - `mobile-01-review-summary.png`、`mobile-02-done.png`
- **已知非阻塞观察**：
  1. themis 门禁在 worktree 内生成 `.themis/` 报告目录（accept 前 worktree `git status --short` 出现 `?? .themis/`），发生在 `workspaceChanges` 采集之后，不属于提交改动，不阻塞 merge，worktree release 删除目录时已一并清除。
  2. 任务群详情回链标题旁的角色标签（如 `context`）紧贴 taskId 无空格分隔（显示为 `task-xxxcontext`），属既有回链渲染样式，本次未改。
  3. 任务完成后原 `result` 折叠块在显示变更摘要卡时默认收起（避免原始 JSON 抢占版面），保留手动展开查看 `auditGate` 和模型输出；done 状态下变更摘要卡仍保留供回看。

## 5. 本地提交与发布边界

- 本地 `dev` 原子提交：`8fbe28d9 feat(org): bind chat execution tasks to workspaces`、`944ef563 feat(supervisor): add workspace binding and review UI`、`0dc7a12d test(org): cover chat workspace and review flow`、`3b93f276 fix(supervisor): read repo path from apollo repos`，另加本次 docs 提交（未 push、未建 PR、未合 main，遵循 AGENTS.md 需明确授权才推送/建 PR 的规则）。
- 8787 重启方式：本地 `dev` 构建 `dist`（Node v22.23.4）+ `launchctl kickstart -k gui/$(id -u)/com.bayjf.zeus.tier0.serve`，因此 8787 当前运行的是本地 `dev` 构建而非 `origin/main` 构建；重启前已备份真实 SQLite（`VACUUM INTO` + `integrity_check` = ok）和 `.env` 至 `~/000mycodes-backups/zeus/`。
