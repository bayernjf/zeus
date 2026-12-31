# CHAT-REVIEW-SPEC-01：任务详情执行规格展示与来源消息跳转（2026-12-31）

## 1. 背景与问题根因

任务群 `org_task` 人审闭环此前已具备：worktree 绑定与变更摘要（P1）、按任务截止时间与修改后重试（P2）、人审代码 diff 预览与驳回修改重跑（CHAT-REVIEW-01）、重跑反馈与上轮失败原因透传（CHAT-RETRY-FEEDBACK-01）。

但走查 `renderChatOrgTaskDetail`（`src/http/client/supervisor.js`）发现：任务详情卡只渲染状态、操作按钮、进度、`deadlineMs`、重跑反馈、`workspace` 路径、`workspaceChanges` 和 `resultText`——**完全没有渲染任务 `payload.goal`、`payload.constraints`、`payload.acceptance` 正文**。人审在详情卡上看不到「约束是什么、验收标准是什么」，只能看到任务标题（如「修改后重跑已验收」）、文件名和 diff，就点「验收合并」；想看验收正文只能误点「驳回重跑」进编辑弹窗查看。同时，任务建卡时的 `payload.sourceMessageIds`（讨论来源）在卡片上也没有展示或回跳入口，隔一段时间复核时难以回溯当初建卡上下文。

## 2. 设计决策

1. **纯前端、零新接口与迁移**：详情接口 `GET /api/v1/org/tasks/:id` 已完整返回 `task.payload`，直接在前端读取 `goal/constraints/acceptance/sourceMessageIds/conversationId` 渲染，不改后端逻辑、不加路由、不改表结构。
2. **可读性与防撑爆平衡**：规格块放在操作按钮行正下方、变更摘要上方，使用与变更摘要统一的容器样式 `chat-workspace-summary chat-org-task-spec`，`<details open>` 默认展开（任何状态均直接可读），`<summary>` 一键收起；正文区 `.chat-org-task-spec-body` 设 `max-height: 240px; overflow: auto; font-size: 12px;`（符合 ≥12px 字号门禁），行内 `white-space: pre-wrap; word-break: break-word` 保留换行且防横向溢出；所有用户文本经 `esc()` 转义防 XSS。
3. **标签与按钮降噪**：字段标签复用已有 `chat.upgrade.goal/constraints/acceptance` i18n 键（仅新增 `specSummary`、`viewSourceMessages` 2 个 zh/en 键）；「查看来源消息」按钮放块内底部（不放 `<summary>` 内，避免点击触发 details 折叠冲突），多条来源消息显示 `(N)` 角标，默认跳转第一条。
4. **复用现成跨页定位与高亮**：点击后先调用群信息弹窗自己的 `close()`（只移除弹窗与轮询定时器，不影响当前会话状态），若 `conversationId` 与当前会话不同则走现有 `openChatSearchHit({ id, conversationId })` 切会话后定位，否则直接 `await jumpToChatMessage(messageId)`——后者已支持最多向前翻 20 页拉取历史消息、设置 `chatSearchHighlightId` 高亮并 `scrollIntoView` 居中，找不到时自带 `chat.searchJumpFail` 提示。
5. **降级安全**：仅当 `payload.goal` 或 `payload.acceptance` 为非空字符串时渲染规格块；无规格的普通非 chat 任务不显示该块和来源按钮。

## 3. 改动文件与验证

- 修改：`src/http/client/supervisor.js`（i18n 2 键 + 详情规格块 + 来源按钮点击分支）、`web/supervisor/index.html`（6 条 `.chat-org-task-spec*` CSS 规则，无裸 `rgba()`、字号 ≥12px）。
- 测试：`tests/web-supervisor-chat-org-task.test.ts` +1 例（净增 1，全量 **394 文件 / 4358 项**）并补 2 个 i18n 键校验——断言默认 `open` 规格块含三段标签与正文、`<script>` 转义、来源按钮属性与多消息计数、无 payload 时不渲染、点击 handler 与 CSS 存在。
- 本地门禁：`npm run lint` 0 error、`npm test` **394 文件 / 4358 项全过**、`npm run build` 通过、`doc-consistency` 18/18。

## 4. 真实 8787 验收（桌面 1280×1000 视口，非物理手机真机）

- 复用库内既有真实任务 **`task-myb1a7lh-0y0fd`**（`done` 状态，payload 含 `goal/constraints/acceptance` 与 `sourceMessageIds: ["msg_cac1025d-db17-483e-ba96-c436be6fd431"]`），未新建任务、未改动任何业务数据。
- 插入临时 `chat_sessions` 会话登录监督台 → 打开任务群 `cv_545774be-cd59-4964-8a8d-f5f10ffa925a` → 打开「群信息」弹窗：
  - 任务卡 `[data-org-task-spec]` 默认展开（`open` 属性存在），正文完整显示目标（`edited version after review`）、约束（`只修改并提交 docs/review-edit-loop.md…`）与验收标准（截图 `materials/zh/chat-review-spec-2026-12-31/spec-01-task-card.png`）。
  - 点击「查看来源消息」后，群信息弹窗关闭（`data-org-task-host` 数量为 0），聊天流自动加载并定位到 `msg_cac1025d-db17-483e-ba96-c436be6fd431`：消息在 DOM 中（count=1）且 boundingBox 在视口内（y ∈ [0, 1000)），带蓝色高亮边框居中展示（截图 `materials/zh/chat-review-spec-2026-12-31/spec-02-jumped-source-msg.png`）。
  - `pageErrors = []`；验收后临时 session 已删除（`changes = 1`），临时脚本与日志已清理。

## 5. 发布

按仓库标准流程从 `feature/chat-review-spec` 经 PR 到 `dev` 与 `dev → main` 发布，具体 PR 号、merge commit 与 CI run 以 GitHub 实际记录为准。
