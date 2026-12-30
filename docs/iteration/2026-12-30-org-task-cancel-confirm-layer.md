# 任务群取消确认框层级修复（2026-12-30）

## 1. 背景

PR #326 合入 main 后，真实 8787 手机端（390×844）对任务群「M3 任务群真实使用验收」走查取消入口：通过 Execution 升级创建 pending 任务 `task-mya7vvfx-07xrs`，点击「取消任务」后确认框已渲染，但被后挂载到 `body` 的任务群弹层 `.chat-group-mask` 拦截指针事件，真实点击无法命中「确定」。

## 2. 根因

`confirmDialog()` 把 `.dlg-mask` 追加到 `#dlgRoot`（位于静态 HTML 中、早于 `body` 末尾动态追加的 `.chat-group-mask`），两者同为 `position: fixed; z-index: 60`（移动端 `.dlg-mask` 为 80），DOM 顺序靠后的任务群弹层覆盖在确认框之上。

## 3. 改动

- `web/supervisor/index.html`：新增 `.dlg-mask.confirm-mask { z-index: 90; }`，保证确认框始终在任务群弹层（桌面 60 / 移动 80）之上。
- `src/http/client/supervisor.js`：`confirmDialog()` 生成 `dlg-mask confirm-mask` 并改为 `document.body.appendChild(mask)`，确保与动态弹层同级并生效最高层级；其余弹窗与 `#dlgRoot` 不变。
- `tests/web-supervisor-chat-org-task.test.ts`：断言 CSS 规则、confirm-mask 类名与 `document.body.appendChild(mask)` 接线。

## 4. 验证

- 全量 `npm test`：**394 文件 / 4329 项通过**；`npm run typecheck`、`npm run lint`（0 error / 1424 warning 基线）、`npm run build` 通过。
- 真实 8787 手机 390×844 复验通过：打开任务群「M3 任务群真实使用验收」回链 pending `task-mya7vvfx-07xrs`，点击「取消任务」→ 确认框 `.dlg-mask.confirm-mask` 计算 `z-index: 90`、按钮中心命中 `BUTTON.btn danger` → 点击「确定」→ 宿主 `data-org-task-status="cancelled"`、取消按钮消失、确认框关闭；无横向溢出、0 pageerror。

## 5. 发布回填

- PR [#327](https://github.com/bayernjf/zeus/pull/327) 已合入 main（merge `cd74cc39`，PR CI 18/18、main CI run `52769627276` 9/9）。
- 备份 `zeus-pre-pr327-merge-20261230-233650.sqlite/.env`（0600，integrity `ok`，备份时 10 会话 / 51 消息 / 5 升级 / 6 links / 67 org_tasks）；Node v22.23.4 重建 dist 后重启 8787 PID `34451 → 47845`；`/healthz` `/` `/supervisor` `/board` `/scheduled` 全 200，served HTML 含 `confirm-mask` 规则与 `data-org-task-cancel`。
- 真实手机复验结果见 §4；真实库 10 会话 / 51 消息 / 5 升级 / 6 links / 67 org_tasks（`cancelled` 1），`.env` 未改。
