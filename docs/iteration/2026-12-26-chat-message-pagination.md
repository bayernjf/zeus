# 对话 6.16 聊天消息游标分页迭代记录（2026-12-26）

状态：已随 PR #287 合入 main 并验证（2026-12-26，merge `0c55116`，8787 PID 11934 → 98361）
关联：`handoff.md` P4-50；`docs/feature-inventory.md` v1.31 办公室对话行

## 1. 起点

- `ChatStore.listMessages(conversationId)` 只返回全量升序消息；`SqliteChatStore` 用 `ORDER BY created_at ASC, rowid ASC`，内存实现按 `createdAt` 排序。对话变长后，监督台每次打开会话都会把全部消息一次读回并全量重绘。
- 非展示消费者（`chat-turn-service.ts` 历史上下文/幂等查找、`chat-stream.ts` 事件流）依赖完整历史，不能改它们的语义。

## 2. 契约与改动

- **存储端口**：新增 `ChatStore.listMessagesPage(conversationId, { before?, limit })`，返回 `{ messages, nextBefore, hasMore } | null`；`messages` 保持时间升序。`before` 缺省取最新一页；传入消息 id 作为游标，取该消息之前的更早消息；游标不存在或属于其他会话返回 `null`。`listMessages` 原样保留（无参数全量）。
- **SQLite**：分页按 `(created_at, rowid) < (cursor.created_at, cursor.rowid)` 做稳定倒序取 `limit + 1` 再反转，保证同一毫秒内多条消息也不重不漏；先校验游标属于本会话再查。内存实现按同一语义（按 id 找游标下标）。
- **HTTP 读面**：`GET /api/v1/chat/conversations/:id` 与 `GET /api/v1/chat/conversations/:id/messages` 支持 `limit`（1–100 整数）与 `before`（非空消息 id）；**都不传时保持旧行为**（全量、响应结构不变、不附加 `nextBefore`/`hasMore`）。
  - 分页读取响应带 `nextBefore`（更早仍有一页时最旧一条的 id，否则 `null`）与 `hasMore`。
  - 非法 `limit` / 空 `before` → 400 `CHAT_MESSAGE_PAGE_INVALID`；游标不在本会话 → 400 `CHAT_MESSAGE_CURSOR_INVALID`（不区分“不存在”与“属于别的会话”）。默认页大小常量 `CHAT_MESSAGE_PAGE_DEFAULT = 50`，上限 `CHAT_MESSAGE_PAGE_MAX = 100`（`src/http/chat-v1.ts`）。
- **监督台**（`src/http/client/supervisor.js`）：打开/切换会话改为 `GET .../conversations/:id?limit=50`，保存 `chatMessageNextBefore` / `chatMessageHasMore`；消息区顶部在 `hasMore` 时渲染「加载更早消息 / Load earlier messages」按钮（`data-chat-earlier`），点击走 `GET .../messages?limit=50&before=<最旧 id>`，按 id 去重合并后保持升序，滚动位置按新增高度补偿；请求序号 `chatMessageLoadSeq` 防切换会话时旧响应回写；加载中禁用按钮；失败 toast `chat.loadEarlierFail`。新增 zh/en i18n `chat.loadEarlier`、`chat.loadEarlierFail`，样式 `.chat-earlier`（`web/supervisor/index.html`）。
- **没做**：未改 `listMessages` 与执行上下文；未做 Chat 搜索/导出（6.17 候选）；无迁移、无新 env、无新路由（路由普查仍 241）。

## 3. 验证读数（Node v22.23.4）

- `src/core/org/chat-store.test.ts` 新增 1 例：5 条同时间戳消息按 `limit=2` 翻页不跳漏、跨会话游标返回 `null`、旧 `listMessages` 全量不变。
- `src/core/persistence/sqlite-chat-store.test.ts` 新增 1 例：SQLite 与内存同契约（含同时间戳与跨会话游标）。
- `src/http/chat-v1.test.ts` 新增 2 例：两个读面 `limit`/`before`、旧无参数调用响应无分页字段；非法 limit（0/-1/1.5/101/abc/空）与空/不存在/他会话游标全部 400 且错误码正确。
- `tests/web-supervisor-chat-layout.test.ts` 新增 1 例：内置脚本含 `?limit=50`、游标合并、`data-chat-earlier` 与中英文案。
- 定向 4 文件 85 例通过；全量 `npm test` **371 文件 / 4079 项全绿**（+5 项）；`npm run lint` 0 errors / 1394 warnings；`npm run build` 通过。
- 隔离 serve 真机（临时 SQLite，端口随机，120 条同时间戳消息）：9/9 —— `/healthz`、无参数读 120 条升序、`?limit=50` 返回最新 50 条 + `nextBefore`、`before` 翻页 50/50/20 无重无漏、`hasMore=false` 收尾、`limit=101` 400、缺失游标 400、匿名 401、`/supervisor` 含 `data-chat-earlier` 与 `?limit=50`。

## 4. 提交与发布（2026-12-26）

- **提交**：`7798808 feat(chat): paginate conversation message reads`、`a6c0c75 docs: record 6.16 chat message pagination`。
- **合并**：`dev → main` PR [#287](https://github.com/bayernjf/zeus/pull/287) 用 merge commit `0c55116` 合入（2026-12-26T06:55:57Z）；PR CI 18/18 pass；main CI run [51912155920](https://github.com/bayernjf/zeus/actions/runs/51912155920) 9/9 success。
- **备份与重启**：`~/000mycodes-backups/zeus/zeus-pre-6.16-merge-20261226.sqlite`（`PRAGMA integrity_check` = ok）+ 同名前缀 `.env`（0600）→ Node v22.23.4 重建 dist（exit 0）→ `launchctl kickstart -k`（PID 11934 → 98361）。
- **重启后探测**：`/healthz` `/supervisor` `/board` `/scheduled` 均 200；`/supervisor` HTML 含 `data-chat-earlier` 与 `?limit=50`；带令牌 `GET /api/v1/chat/conversations/:id?limit=1` 200（含 `messages`/`nextBefore`/`hasMore`）、匿名 401。
