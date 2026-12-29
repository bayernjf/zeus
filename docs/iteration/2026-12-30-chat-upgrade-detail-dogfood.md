# CHAT-UP-05 真实 8787 使用验收与升级详情竞态修复迭代记录（2026-12-30）

状态：已随 PR [#321](https://github.com/bayernjf/zeus/pull/321) 合入 main 并完成发布验证（2026-12-30）
关联：`handoff.md` CHAT-UP-05；`docs/feature-inventory.md` v1.57；`docs/22-collaboration-chat-v2-plan.md` 验收节

## 1. 起点

- PR #319 已关闭 M3 CHAT-UP-05（任务群「升级」面板与 Meeting / Decision / Execution 回链），PR #320 已补齐聊天指标升级统计。
- 本轮按真实 `8787` 使用验收目标推进：在真实任务群走通讨论 → Meeting → Decision → Execution → 组织任务与结果回链，同时检查桌面端与手机端操作体验并记录问题。
- 验收中发现：打开任务群信息/升级面板或创建升级成功后，升级记录区会短暂显示「还没有升级记录」，重新打开弹层后恢复；此时真实库已有 completed 升级记录。

## 2. 真实验收闭环

- 任务群：`cv_545774be-cd59-4964-8a8d-f5f10ffa925a`「M3 任务群真实使用验收」，锚点 `board_card:b-051`「办公室对话验收卡」；参与者 Michael（owner，human）与 doubao（agent，manual）。
- 讨论消息 4 条（seq 1–4，桌面 3 条 + 手机 390×844 视口补充 1 条，发送后即时显示）。
- 升级记录：
  - Meeting：`upg_4dbf1df6-324f-49cb-938a-f7e0c33f06d5` → `mtg-upg-4dbf1df6-324f-49cb-938a-f7e0c33f06d5`（proposing → challenging → converging → decided，decisions=1）。
  - Decision：`upg_11843da2-a2a6-482d-9aef-aae41d413fbb` → `dec_my8ztv09_1`。
  - Execution：`upg_24e416d9-910e-4f2d-9270-e33047d5754f` → pending 组织任务 `task-my8zv9r4-0wt2p`（assignee doubao，按设计不自动派发）。
- 群信息「结果回链」显示看板卡片 `b-051`（primary）、会议、决策、组织任务（context）。
- 桌面 1280×960 与手机 390×844 的会话列表、任务群头部、消息流、底部导航与输入区走查正常；手机端底部导航选中「对话」时图标与文字无重叠。

## 3. 修复

- 根因：`loadChat()` 在并发刷新中用列表 summary 覆盖 `state.chatConversation`，summary 不包含 `upgrades`/`links` 等会话详情集合；同时 `openChatGroupDialog()` 只请求成员信息，不刷新会话详情，弹层渲染早于后台 `loadChatThread()` 完成时读到空数组。
- 修复：
  - 新增 `chatConversationWithDetail()`：summary 替换当前会话时保留同会话的 `upgrades`/`links`/`members`/`anchor` 详情字段。
  - 新增 `fetchChatConversationDetail()`：弹层打开、升级创建/确认/取消后直接请求 `GET /api/v1/chat/conversations/:id?limit=50` 并合并 `upgrades`/`links`；不触碰消息列表与加载序号，切换会话后丢弃陈旧响应。
  - `openChatSearchHit()` 将搜索接口返回的顶层 `upgrades` 合入会话 summary。
- 新增 `tests/web-supervisor-chat-upgrades.test.ts` 3 例回归测试：summary 合并保留详情、弹层刷新与陈旧响应丢弃、调用接线断言。

## 4. 测试与验证

- 全量 `npm test`：**392 文件 / 4314 项全部通过**（较修复前 +3）。
- `npm run typecheck`、`npm run build`、`npm run lint`（0 error / 1424 warning 基线）通过。
- 真实 8787 手机 390×844 视口：reload 后立即点击任务群并打开升级面板，3 条升级记录直接显示，无「还没有升级记录」空态。
- 本地重启排查：本机 `.env` 未配置 `ZEUS_RSK_KEY_FILE` 时，每次启动生成 ephemeral RSK，无法续验已有 `data/decision-audit.jsonl` 导致启动失败。已将旧链备份到 `~/000mycodes-backups/zeus/zeus-decision-audit-ephemeral-20261230-014715.jsonl`，并在本地 `.env` 配置 `ZEUS_RSK_KEY_FILE=data/rsk-ed25519.pem` / `ZEUS_RSK_KEY_ID=zeus-rsk-dev` 后恢复（不随仓库提交）。
- 已知限制：监督台 Meeting 页面为只读视图，Meeting 的 advance / utterance / decision 需走 bearer API 或 `npm run meeting`；Execution 组织任务停留 `pending`，需后续显式派发。

## 5. 提交与发布

- 提交：`3da01217 fix(chat): preserve upgrade details on summary refresh`、`e70019b6 test(chat): cover upgrade detail refresh race`、`73e64dbb docs(chat): record M3 dogfood acceptance and race fix`。
- 合并：`dev → main` PR [#321](https://github.com/bayernjf/zeus/pull/321) 以 merge commit `71f2d44d`（2026-12-29T18:00:04Z）合入；PR CI 18/18 success、`mergeStateStatus=CLEAN`；main CI run [52580728839](https://github.com/bayernjf/zeus/actions/runs/52580728839) 9/9 success。
- 发布：备份 `~/000mycodes-backups/zeus/zeus-pre-pr321-merge-20261230-020029.sqlite`（integrity ok）+ 同名前缀 `.env`（0600）；Node v22.23.4 `npm run build` exit 0；`launchctl kickstart -k gui/$(id -u)/com.bayjf.zeus.tier0.serve`，PID 14668 → 38235。
- 8787 探测：`/healthz` `/` `/supervisor` `/board` `/scheduled` 全 200；`/supervisor` 含 `fetchChatConversationDetail`；真实库 `integrity_check=ok`，任务群升级记录 3 条，组织任务 `task-my8zv9r4-0wt2p` 为 `pending`。