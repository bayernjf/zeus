# CHAT-RETRY-FEEDBACK-01：任务群重跑上下文与操作者反馈透传（2026-12-31）

## 1. 背景与问题根因

CHAT-REVIEW-01 与 P2 分别打通了「驳回修改后自动重跑」和「失败修改后重试」，但真实链路中重跑成功率受限于一个断点：

1. `OrgService.retryTask`（经 `reopenForPipeline`）与 `OrgService.rejectTaskReview` 把任务重置回 `pending` 时，直接解构丢弃了 `task.error` 和 `task.result`；驳回时的 `note` 只写进 `transitions` 审计数组。
2. `ChatOrgTaskExecutor` 每次以 `history: []` 调用 one-shot CLI，prompt 仅由 `goal / constraints / acceptance / rationale / sourceMessageIds` 拼装，**不读取 `task.error`、`task.result` 或 `transitions`**。结果是 agent 在干净基线 worktree 上拿着完全相同的旧指令盲跑，既不知道上次为什么失败（例如超时或缺环境变量），也收不到人审驳回的具体原因。
3. 前端重试/驳回弹窗只能改标题、目标、约束、验收和截止时间，没有一个「只补一句反馈、不改目标」的输入入口；「原样重跑」更是固定发送 `{ retry: true }`。

另核查了超时/取消子进程生命周期：`src/execution/apollo/host-spawn.ts` 已用 `detached: true` 独立进程组，在 `signal` abort 时对进程组发 `SIGTERM` 并在 2 秒后升级 `SIGKILL`，子进程和孙进程都会被回收，不存在超时后继续在后台写 worktree 的泄漏。

## 2. 设计决策

1. **不引入数据库迁移、不保留整段会话 history**：把重跑上下文收敛为 `payload.rerunContext` 扁平对象（`priorStatus`、`at`、`priorError` ≤2000 字符、`priorOutput` ≤1500 字符、`feedback` ≤2000 字符），每次重开整体覆盖，不嵌套累积也不残留上一轮的旧 `feedback`。
2. **仅作用于 chat 源任务**：通过 `payload.system === 'chat' || payload.source === 'chat_task_group'` 判定，非 chat 的 DAG 流水线任务不写入 `rerunContext`，原行为完全不变。
3. **先校验后释放 worktree**：`RetryOrgTaskPatch.feedback` 复用 `normalizeOperatorTaskPatch` 的 `cleanText`（非空、≤2000 字符）；非法 feedback 在 `settleWorkspace` 之前抛 `EC.VALIDATION_FAILED`，保留 review 状态与目录现场。仅 `note`（API `/review/reject` 或 `rejectTaskReview` 第二参数）也可作为反馈传入 `rerunContext.feedback`，系统默认 note（`'review rejected'`）不会误入反馈。
4. **首轮 prompt 逐字不变**：`ChatOrgTaskExecutor` 的 `parseChatOrgTaskPayload` 做白名单解析与二次截断；`buildChatOrgTaskPrompt` 仅在 `rerunContext` 有有效内容时追加 `[上一轮执行与复核反馈（本轮为驳回/失败后的重跑）]` 段落（含「不要不加改变地重复上一轮失败或被驳回的做法」指令），无 `rerunContext` 的首轮任务 prompt 与原先逐字一致。
5. **UI 最小增量**：在现有重试/驳回弹窗截止时间下方新增可选「补充反馈（传给执行 agent）」输入框（`data-retry-field="feedback"`，maxlength 2000）与使用提示（只填反馈直接点主按钮即可，保持「原样重跑」按钮语义纯粹）；任务详情卡有 `rerunContext.feedback` 时展示「上轮重跑反馈」行（`data-org-task-rerun-feedback`）。新增 zh/en i18n 3 键。

## 3. 改动文件与接口

- `src/core/org/types.ts`：`RetryOrgTaskPatch` 增加 `feedback?: string`。
- `src/core/org/org-service.ts`：`normalizeOperatorTaskPatch` 校验并返回 `feedback`；新增私有 `buildChatRerunContext` 与 `withRerunContextPayload`；`retryTask` / `rejectTaskReview` / `reopenForPipeline` 在 chat 分支写入 `rerunContext`（快照在 `settleWorkspace` 之前生成）。
- `src/core/org/execution/chat-executor.ts`：`ChatRerunContext` 类型、`cleanRerunContext` 解析、`buildChatOrgTaskPrompt` 条件追加反馈段。
- `src/http/client/supervisor.js`：i18n 3 键、详情卡反馈回显行、弹窗输入框与 `patch.feedback` 组装。
- 路由复用现有 `POST /api/v1/org/tasks/:id/dispatch`（`{ retry: true, patch: { feedback } }`）与 `POST /api/v1/org/tasks/:id/review/reject`（`{ note?, patch? }`），路由总数 264 不变，无新增 HTTP_ONLY 项，无迁移、无新 env。
- 测试净增 4 例（文件数 394 不变，总数 4353 → 4357）：
  - `src/core/org/org-service.test.ts` +1：覆盖 failed 仅 feedback 重试、无 patch 不残留旧反馈、review 非法 feedback 不释放 worktree、note-only 驳回写反馈与 priorOutput、非 chat 任务不写 rerunContext。
  - `src/core/org/execution/chat-executor.test.ts` +1：覆盖首轮无反馈段、rerunContext 段内容与 2000 字符截断。
  - `tests/http-org-worker.test.ts` +1：worker HTTP 端到端，第一轮 fake spawn exit 1 报 `missing FOO_ENV token`，`POST /dispatch { retry: true, patch: { feedback } }` 返回 202，断言第二轮传给 `spawn` 的 prompt 同时包含上轮报错原文与人审反馈并跑至 `done`。
  - `tests/web-supervisor-chat-org-task.test.ts` +1：详情卡反馈行渲染/无反馈不渲染、弹窗 feedback 字段与 patch 接线断言，i18n keys 列表补 3 键。

## 4. 验证证据

### 本地门禁
- `npm run lint`：0 error 通过。
- `npm test`：**394 文件 / 4357 项全部通过（0 失败）**（含 operator-surface-coverage、ui-ux-refresh、web-supervisor-i18n 门禁）。
- `npx vitest run tests/doc-consistency.test.ts`：18/18 通过。
- `npm run build`：通过。

### 真实 8787 桌面端到端验收（1280×1000 视口，非物理手机真机）
- 验收前备份数据库 `~/000mycodes-backups/zeus/zeus-pre-retry-feedback-20261231.sqlite`（`PRAGMA integrity_check` = ok）。
- 在任务群 `cv_545774be-cd59-4964-8a8d-f5f10ffa925a` 创建绑定 `git-e2e-test` 的任务 **`task-myb3pj4b-06snp`**，指派人 `emp-mxmmeq80-3fuw`（doubao）：
  1. **首轮**：`goal` 明确要求文件 `docs/retry-feedback-check.md` 内容为 `channel = alpha`；UI 点击「派发」后约 80 秒进入 `review`。
  2. **驳回修改（只填反馈不改 goal）**：点「驳回重跑」，弹窗内保持目标 `channel = alpha` 不动（截图 `feedback-01-dialog.png`），在「补充反馈」填写：`人审反馈：上一轮写的 alpha 不符合验收，本轮不要按目标里的 alpha 写，必须把文件内容完整改为只有一行 channel = beta，然后正常 git add 并 commit。`，点击「保存修改并重跑」立即重跑。
  3. **第二轮结果**：约 84 秒后回到 `review`；`payload.goal` 仍含 `channel = alpha`（确认未改目标），`payload.rerunContext` 为 `priorStatus: 'review'`、`priorOutput` 长度 573、`feedback` 与输入完全一致；`result.workspaceChanges.diffPatch` 含 `+channel = beta` 且**不含** `+channel = alpha`——直接证明 agent 读取并优先采纳了反馈 prompt。详情卡展示「上轮重跑反馈」与 `+channel = beta` 绿底 diff（截图 `feedback-02-review-beta-with-feedback.png`）。
  4. **验收合并**：UI 点「验收合并」并确认后任务为 `done`，基线文件 `/Users/jiangfeng/000mycodes/git-e2e-test/docs/retry-feedback-check.md` 内容精确为 `"channel = beta\n"`（截图 `feedback-03-done.png`）；`pageErrors = []`。
  5. 临时 `chat_sessions` 行已删除（changes=1），临时脚本已清理；验收任务按仓库惯例保留在任务群回链中。

## 5. 后续发布

发布遵循仓库标准流程：`feature/chat-retry-feedback` → PR 到 `dev`（CI 全绿 merge）→ `dev` push CI → PR `dev` 到 `main`（CI 全绿 merge）→ 清理临时分支并用 `main` 同树源码重建 dist 重启 8787。具体 PR 号、merge commit 与 CI run 号以 GitHub 实际记录为准。
