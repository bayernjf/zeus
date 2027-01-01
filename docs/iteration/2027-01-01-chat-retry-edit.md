# CHAT-RETRY-EDIT-01：任务群失败/驳回重试支持修改执行员工与工作区

日期：2027-01-01
状态：已实现，本地门禁、真实 8787 只读预检与隔离 8789 副本 UI 验收通过（PR #351 已合入 main，合并提交 `5582150a`）

## 1. 背景与缺口

`RetryOrgTaskPatch` 此前只支持 `title` / `goal` / `constraints` / `acceptance` / `deadlineMs` / `feedback`。失败或驳回任务若因执行员工不可用、human 员工、runtime 不匹配或工作区仓库不在白名单而被预检阻断，操作者在监督台重试弹窗里无法修改 `employeeId` 或 `workspaceBaseRepo`，只能看到单行错误，无法就地修复后重跑。真实库存在 failed 任务 `task-mxo67sw8-0e98q`（仓库 `/tmp/cb-smoke` 缺失）正是该路径。

## 2. 改动

- `src/core/org/types.ts`：`RetryOrgTaskPatch` 增加可选 `workspaceBaseRepo?: string | null` 与 `employeeId?: string`。
- `src/core/org/org-service.ts`：
  - 删除仅处理文本字段的旧 `normalizeOperatorTaskPatch`，新增 `normalizeRetryTaskPatch(task, patch)`：把 title/goal/constraints/acceptance/deadlineMs/workspaceBaseRepo/employeeId 组成 `PendingOrgTaskPatch`，复用 `applyPendingTaskPatch` 校验组织归属、active agent、仓库白名单、runtime 并生成候选任务副本（绑仓库自动 `reviewRequired`），再单独校验 `feedback`（trim 非空 ≤2000），返回 `{ candidate, edited, feedback? }`。
  - `preflightRetryTask` / `applyRetryTaskPatch`、`retryTask` / `rejectTaskReview` 改用候选副本；预检保持零写入、不 acquire worktree；重开时按候选更新 title、payload、employeeId、workspaceBaseRepo/Ref/Policy/reviewRequired、`payload.runtimeId`/`workspaceRepo`，chat 任务继续写入 `payload.rerunContext`。
  - `reopenForPipeline` overrides 改为 `{ candidate?, feedback? }`；检测工作区是否改绑，改绑或 chat 任务先在重开前 settle 旧工作区，仅当原 `workspacePath` 仍存在、非 chat 且工作区未变时复用旧路径。
- `src/http/client/supervisor.js`：
  - 抽出 `renderChatOrgTaskEmployeeOptions` / `renderChatOrgTaskWorkspaceOptions` 并让 `renderChatOrgTaskPrecheckHtml` 复用；当前员工/仓库即使不在列表也保留选中项并转义。
  - 重试/驳回弹窗 `openChatOrgTaskRetryDialog` 打开前加载仓库列表；新增 `data-retry-field="employeeId"` 与 `workspaceRepo` 选择器、`data-retry-precheck-box` 预检盒和 `data-retry-preflight` 手动预检按钮。
  - 本地预检状态：`readRetryPatch()` 校验必填字段，始终带 title/goal（如原任务有）/deadlineMs/feedback，仅在员工或仓库变更时带 `employeeId` / `workspaceBaseRepo`（清仓库传 `null`）；`ensureRetryPreflight` 调 `POST /api/v1/org/tasks/:id/preflight {retry:true, patch}`，按表单签名缓存、请求序号防过期，展示 loading/error/结构化 checks；`change` 自动预检；提交前强制复检，未 ready 保持弹窗、显示阻断错误与 toast、不 POST `/dispatch`；dispatch 返回 `details.preflight` 时同样回填结构化预检。
  - 直接点「重新派发」被预检阻断且 `blockedPreflight.status === 'failed'` 时，缓存结果并自动打开 `openChatOrgTaskRetryDialog(taskId)` 让用户修改员工/仓库。
  - zh/en i18n 各 +2 键：`chat.orgTask.retryPrecheckHint`、`chat.orgTask.precheck.msg.TASK_NOT_RETRYABLE`。
- `web/supervisor/index.html`：重试弹窗高表单在窄屏可纵向滚动（`.dlg-mask.retry-edit-mask` `align-items:flex-start; overflow-y:auto; padding` + `.dlg { margin:auto 0; }`），修复 390×844 时标题被裁到视口上方的问题。
- 无新路由（268 不变）、无迁移、无新环境变量。

## 3. 测试

- `src/core/org/org-service.test.ts` +1：retry/reject 同时改员工/仓库/清仓库/反馈、runtime 更新、非法员工原子失败；扩展 `preflightRetryTask` 断言候选员工/工作区进入 `effective` 且任务不变。
- `tests/http-org-worker.test.ts`：Stack 增加 `teamId`；扩展 CHAT-DISPATCH-PRECHECK-01，新建第二个 agent 员工，对坏仓库 failed 任务做 retry preflight 预览（有效员工/仓库、原任务不变），再 `POST /dispatch {retry:true, patch}` 成功进入 review 且任务 employeeId/workspaceBaseRepo/payload.runtimeId 更新。
- `tests/web-supervisor-chat-org-task.test.ts` 新增 `CHAT-RETRY-EDIT-01` 测试：员工/仓库选项过滤、转义、当前缺失值保留；弹窗新字段、预检端点、提交硬门禁、阻断展示、直接重试打开弹窗的接线；zh/en 新 i18n 键对称；弹窗窄屏滚动 CSS 断言。
- 净增 2 测试（4381 → **4383**，文件 394 不变）。

## 4. 本地门禁

- `npm run typecheck` 通过。
- `npm run lint`：0 error / **1434 warning**（较现有 1437 warning 基线净减 3；新增测试代码本身无新增警告）。
- `npm test`：**394 文件 / 4383 项全绿**。
- `npm run build` 通过；`npm run doc:anchors` 0 drift；`tests/doc-consistency.test.ts` 通过。

## 5. 真实 8787 与隔离 8789 验收

- 备份：`/Users/jiangfeng/000mycodes-backups/zeus/zeus-pre-retry-edit-20270101-173557.sqlite` 与 `.env`（0600，`PRAGMA integrity_check=ok`；备份时 conversations 10 / chat_upgrade_requests 10 / chat_conversation_links 15 / org_tasks 83）。
- 真实 8787：用新构建重启服务（PID 4364 → 30564），`/healthz` 200。
  - 只读 API 针对失败任务 `task-mxo67sw8-0e98q`（原 employee `emp-mxmmeq80-ovwk` / 仓库 `/tmp/cb-smoke`）：
    - 默认配置预检：`ready=false` + `WORKSPACE_REPO_MISSING`；
    - 候选 `employeeId=emp-mxmmeq80-3fuw` + `workspaceBaseRepo=/Users/jiangfeng/000mycodes/git-e2e-test`：`ready=true`，`effective.runtimeId=doubao`，无 blockers/warnings；
    - human 员工：`ready=false` + `EMPLOYEE_HUMAN`；不存在员工：404 `EMPLOYEE_NOT_FOUND`；
    - 预检全程任务行 status/employee/repo/payload 与任务数不变，`task-myb7of18-046i1` 保持 `review`。
- 隔离 8789 副本（真实库快照 + 仅临时添加 failed 任务到任务群 `cv_545774be-cd59-4964-8a8d-f5f10ffa925a` 的 link；未改真实库）：
  - Playwright 桌面 1280×1000 与手机视口 390×844 打开任务群群信息 → 修改后重试弹窗：
    - 打开后自动预检 1 次，默认坏仓库显示结构化 blocked 与「基线仓库目录不存在：/tmp/cb-smoke」；
    - 点击提交强制复检仍 blocked，错误区显示阻止提交文案，`/dispatch` 请求 **0 次**；
    - 切换仓库为 `git-e2e-test`、员工为 `doubao` 后自动 ready，最后一次 preflight payload 含 `employeeId` 与 `workspaceBaseRepo`；
    - 0 pageerror；窄屏 `scrollWidth === innerWidth === 390`，弹窗可滚动且标题顶部 `y=21` 可见；桌面与窄屏按钮可正常操作。
- 保护：未触碰 `task-myb7of18-046i1`；临时 8789 服务与副本在验收后关闭清理。

## 6. 发布收口

- PR #351（`feat(chat): edit retry employee and workspace`）已用 merge commit 合入 `main`（`5582150a`），PR 检查 18/18 SUCCESS / CLEAN；`main` push CI 运行 `53122210275` 成功。
- 合并后备份：`/Users/jiangfeng/000mycodes-backups/zeus/zeus-post-retry-edit-main-20270101-235454.sqlite` 与 `.env`（0600，`PRAGMA integrity_check=ok`；org_tasks 83 / chat_sessions 9 / conversations 10）。
- 收口重建与探测：用 Node v22.23.4 重建 `dist`，`launchctl kickstart -k` 重启 8787（PID 84315 → 47599），`/healthz` 200、`/supervisor` 200 且下发新弹窗滚动 CSS 标记；`task-myb7of18-046i1` 保持 `review`。
