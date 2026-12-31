# CHAT-REVIEW-01：任务群人审代码 diff 预览与驳回修改后自动重跑

日期：2026-12-31
状态：已实现并通过 8787 真实验收；发布走 `feature/chat-review-diff-reject-edit` → `dev` → `main` 常规流程

## 1. 背景与缺口（真实使用证据）

P1（工作区改代码）与 P2（按任务截止时间 + failed 修改后重试）合入 `main` 后，继续检查监督台任务群的 review 人审环节，确认两处直接妨碍日常使用的断点：

1. **验收前看不到具体代码改动**：`collectWorkspaceChanges` 只落 `files` 和 `diffStat`（行数统计），详情卡「查看 diff 统计」也只有统计文本。操作者要决定「验收合并」还是「驳回重跑」，只能凭文件名和行数猜，或者自己进 `data/workspaces/...` 敲 `git diff`。
2. **「驳回重跑」名不副实且改不了目标**：按钮文案是「驳回重跑」，后端 `rejectTaskReview` 只做 `settleWorkspace` 并转回 `pending`（不会自动重跑，需人工再点一次派发）；回到 `pending` 后 UI 没有修改目标/约束/截止时间的入口（`retryTask` / 「修改后重试」只允许 `failed`）。如果人审发现 agent 理解偏了目标，只能原样重跑（大概率再错）或取消任务重建。

## 2. 设计决策

1. **diff 快照随任务结果持久化，不加新读路由**：
   - `WorkspaceChangeSummary` 新增 `diffPatch: string`，采集 `git diff --no-color --unified=3 <baseCommit>`，上限 `48,000` 字符（超出截断并附尾部标记）。
   - `diffPatch` 采集单独 `try/catch`：超大 patch 触发 git `maxBuffer` 限制时只让 `diffPatch` 为空串，不影响 `files`/`diffStat` 等摘要字段。
   - 持久化在 `result.workspaceChanges` 的好处：验收合并释放 worktree 后（`done` 状态）仍可在任务详情里回看本次合并时的 diff 快照；`GET /api/v1/org/tasks/:id` 直接下发，**路由数保持 264 不变**。
   - 前端 `renderWorkspaceDiffPatch` 逐行 `esc()` 后套 `diff-add`/`diff-del`/`diff-hunk`/`diff-meta` span；`review` 默认展开 `open`，其他状态默认收起。配色用 `color-mix(in srgb, var(--ok|--bad|--accent) …, transparent)` 语义 token，字号 `12px`（通过 `ui-ux-refresh` 与 `web-supervisor-i18n` 的禁裸色与禁 <12px 小字门禁）。
2. **`rejectTaskReview` 支持可选 patch，校验先于现场销毁**：
   - 将 `retryTask` 的 patch 校验与组装原样抽为私有方法 `normalizeOperatorTaskPatch`（title ≤200；goal/constraints/acceptance ≤2000；deadlineMs 经 `validateTaskDeadlineMs`，`null` 删除字段），`retryTask` 与 `rejectTaskReview` 共用同一份校验逻辑。
   - `rejectTaskReview(taskId, note?, patch?)` 在调用 `settleWorkspace` **之前**执行 patch 校验：非法 patch 抛 `VALIDATION_FAILED`，任务保持 `review`、`workspacePath` 与磁盘目录均不动；合法 patch 再释放 worktree、清 action cache、清 result/error、应用 title/payload 后转 `pending`。
   - 无 `patch` 的旧调用（含 board 路由 `org.rejectTaskReview(id, note)`）行为与 note 完全不变。
3. **UI 走原子「重开并立即派发」复用 `/dispatch`，`/review/reject` 保留为 API-only 原语**：
   - `dispatchTaskRoute` 的 reopen 逻辑扩展：`retry === true` 时，任务为 `failed` 走 `retryTask(id, retryPatch)`，为 `review` 走 `rejectTaskReview(id, undefined, retryPatch)`；在 `TaskWorker` 路径下重开与 `claim` 在同一个同步块内完成，一次请求返回 202 running 任务并立即重跑，不会停在半截 `pending`。
   - 前端「驳回重跑」打开与「修改后重试」共用的编辑弹窗（`data-retry-mode="review"`），标题/提示/主按钮按模式切换；底部提供 `[保存修改并重跑]`（带 patch 走 `/dispatch {retry:true, patch}`）、`[原样重跑]`（二次 `confirmDialog` 确认丢弃改动后走 `/dispatch {retry:true}`）和 `[取消]`。校验或请求失败在 `[data-retry-error]` 显示并保留输入。
   - `POST /api/v1/org/tasks/:id/review/reject` 仍保留「丢弃 worktree 仅回到 `pending`」的原始 API 语义（并同步支持可选 `patch`），在 `tests/operator-surface-coverage.test.ts` 的 `HTTP_ONLY` 中登记说明（UI 组合动作统一走 `/dispatch` 原子重开派发）。无新增路由、无迁移、无新环境变量。

## 3. 测试与门禁

- 新增/更新测试（净增 3 个用例，不新增测试文件，全量 **394 文件 / 4353 项**）：
  - `org-service.test.ts`：`rejectTaskReview` 非法 patch 在 `release` 前失败且保留 `review` 与目录；合法 patch 释放 worktree、更新 title/goal/deadlineMs、清 result 到 `pending`；无 patch 行为不变。
  - `http-org-worker.test.ts`：真 git worktree + fake spawn 两轮集成——首轮 review 持久化 `diffPatch`（含 `+wrong version`）→ review 状态 `/dispatch` 非法 patch 返回 400 且保留 review 和目录 → `{retry:true, patch}` 原子重跑回 review 得到干净 worktree 新 diff（含 `+right version` 不含 `wrong version`）→ `review/accept` 合回基线。
  - `chat-executor.test.ts`：`collectWorkspaceChanges` 断言 `diffPatch` 含新增行与 hunk 头。
  - `web-supervisor-chat-org-task.test.ts`：diff patch 渲染着色与 XSS 转义（`<script>` 转义为纯文本）、review 默认展开/done 默认收起、驳回弹窗 review 模式与「原样重跑」源码接线、新增 i18n 中英键齐全。
  - `operator-surface-coverage.test.ts`：`HTTP_ONLY` 登记 `POST /api/v1/org/tasks/:id/review/reject` 原语说明。
- 门禁：`npm run lint` 0 errors（1425 warnings 与基线持平）、`npm test` 全绿、`npm run build` 通过、`npm run doc:anchors` 0 漂移。

## 4. 真实 8787 端到端验收（2026-12-31）

- 备份 `~/000mycodes-backups/zeus/zeus-pre-review-edit-20261231.sqlite`（`integrity_check=ok`）后构建并以 launchd 重启 8787，`/healthz` = 200。
- 任务 `task-myb1a7lh-0y0fd`（绑定靶仓 `git-e2e-test`，负责人 doubao `emp-mxmmeq80-3fuw`，`deadlineMs=900000`）：
  1. 首轮目标写 `docs/review-edit-loop.md` 一行 `first version draft` 并提交：UI 派发后真实进入 `review`，`diffPatch` 含 `+first version draft`；详情卡 `[data-org-task-diff-patch]` 默认 `open=true`，`.diff-line.diff-add` 渲染出该行（截图 `review-01-diff-preview.png`）。
  2. UI 点「驳回重跑」：弹出 `data-retry-mode="review"` 的「驳回并重跑任务」弹窗（截图 `review-02-reject-dialog.png`），修改标题/目标/约束/验收为「改为 `edited version after review` 并提交」、截止时间选 15 分钟，点「保存修改并重跑」：弹窗关闭后任务**立即重跑**（无需再手动点派发），再次进入 `review` 时 `aheadCount=1`、`deadlineMs=900000`，新 `diffPatch` 含 `+edited version after review` 且**不含** `first version draft`（旧 worktree 改动已彻底丢弃）。
  3. UI 点「验收合并」：任务进入 `done`，靶仓 `git-e2e-test` 的 `docs/review-edit-loop.md` 精确内容为 `edited version after review\n`；`done` 状态下 diff 快照保留且默认收起，手动展开正常（截图 `review-03-done-diff-kept.png`）。
  - 全程 `pageerror = 0`。截图目录：`materials/zh/chat-review-diff-reject-2026-12-31/`（git 忽略目录）。本次为桌面 1280×1000 视口验收，未宣称物理手机真机测试。
  - 临时登录 session 数据库行与临时脚本在验收后已清理。
