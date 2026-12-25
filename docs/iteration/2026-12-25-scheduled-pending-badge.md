# Scheduled 6.6 列表待投递徽标与轮询迭代记录（2026-12-25）

状态：已完成并已随 PR #277 合入 main（2026-12-25）
关联：`handoff.md` P4-39；设计稿 `docs/design-scheduled-triggers.md` §9.9；前置 6.5 见 `docs/iteration/2026-12-25-scheduled-delivery-cancel.md`

## 1. 起点与选题

- 6.4（P4-37）给事件队列补了读面，6.5（P4-38）补了取消；但队列可见性都只在运行历史抽屉里：不打开抽屉就看不到任务还有排队的投递，也看不到队列何时排空。
- 6.6 把「待投递」抬到列表行：列表响应带 `pendingDeliveries`，行头显示徽标，有待投递时沿用既有 3s 轮询让徽标随排空自动消失。不改投递语义、不加路由、无迁移。
- 重放/重试仍不做（重跑走手动运行入口）。

## 2. 改动

- **HTTP 列表视图**（`src/http/scheduled-prompts-v1.ts`）：`ScheduledPromptView` 加可选 `pendingDeliveries?: number`；`GET /api/v1/scheduled-prompts` 的每个 prompt 视图内联 `pendingDeliveries: deps.store.countPendingEventDeliveries(prompt.id)`（`queued` + `running`）；get / create / patch 单任务路由不带该字段。
- **控制台 `/scheduled`**（`src/http/client/scheduled.js` + `src/http/scheduled-page.ts`）：
  - typedef 加 `@property {number} [pendingDeliveries]`。
  - `buildRow` 在启用徽标后渲染 `.badge.pending`「待投递 N / Pending N」（`(p.pendingDeliveries || 0) > 0` 才出现，title「还有事件投递在排队或运行」）；CSS `.badge.pending` 用 accent 色（与 `.badge.on`/`.badge.pause` 同形）。
  - `syncRunningPoll()` 的 `busy` 条件扩为 `!!p.runningSince || Number(p.pendingDeliveries || 0) > 0`：有待投递时继续 3s 轮询，排空后停止；上方注释同步更新。
- **未做**：列表行不直接取消投递（仍在抽屉投递区，见 §9.8）；不改 `GET /:id/runs` 的投递视图；不加路由（普查保持 240）；无迁移。

## 3. 验证读数（Node v22.23.4）

- 定向：`tests/scheduled-prompts-http.test.ts`（+2：list 带 `pendingDeliveries` 且 `queued`+`running` 都计；终态后回落 0）、`tests/scheduled-trigger-console.test.ts`（轮询条件字符串更新；+1：徽标与 CSS 断言）全绿。
- 全量门禁：见下节（提交前实跑）。

## 4. 提交前门禁（实跑，Node v22.23.4）

- [x] `npm run build` ✅
- [x] `npm run typecheck` ✅
- [x] `npm run lint` ✅ 0 errors / 1394 warnings（基线持平）
- [x] `npm test` ✅ 366 文件 / 3991 项全绿（+3）
- [x] `tests/doc-consistency.test.ts` 18/18
- [x] `npm run doc:anchors` 163 锚点 0 漂移

## 5. 本机验证记录

- **备份**：`~/000mycodes-backups/zeus/zeus-pre-6.6-p4-39-20261225.sqlite`（`PRAGMA integrity_check` = ok）与同名前缀 `.env`（0600）。
- **重建与重启**：Node v22.23.4 `npm run build`；`launchctl kickstart -k gui/$(id -u)/com.bayjf.zeus.tier0.serve`，PID 76820 → 29930。`/healthz` `/supervisor` `/board` `/scheduled` 均 200。
- **控制台 HTML**：`/scheduled` 下发的 HTML 含 `badge pending`、`Number(p.pendingDeliveries || 0) > 0`、「待投递 」。
- **列表响应**：带 operator bearer 的 `GET /api/v1/scheduled-prompts` 返回 1 条任务，`pendingDeliveries: 0`（整数），即列表响应已带该字段。
- **提交**：`238a8f6 feat(scheduled): badge pending deliveries in list`（feat 代码+测试）；本记录、设计稿 §9.9 与 handoff 回填走 docs 提交 `f0c21fd`。
- **合并**：`dev → main` PR [#277](https://github.com/bayernjf/zeus/pull/277) 用 merge commit `fed2374` 合入（2026-12-25T11:04:48Z）；PR CI run `51774466021` / `51774488257` 均 success（18/18 pass）；main CI run `51774970326` **9/9 success**。
- **合并后重启**：备份 `~/000mycodes-backups/zeus/zeus-pre-6.6-merge-20261225.sqlite`（integrity ok）+ `.env`（0600）→ Node v22.23.4 重建 dist → `launchctl kickstart -k`（PID 29930 → 66626）→ 四页 200；`/scheduled` 含 `badge pending` 与新轮询条件；带 bearer 的 `GET /api/v1/scheduled-prompts` 返回 `pendingDeliveries: 0`（整数）。本次发布后回填为本地提交（未 push）。
