# 对话 6.17 会话内消息搜索迭代记录（2026-12-26）

状态：已随 PR [#288](https://github.com/bayernjf/zeus/pull/288) 合入 main 并验证（2026-12-26，merge `89cfcef`，8787 PID 98361 → 70323）
关联：`handoff.md` P4-51；`docs/feature-inventory.md` v1.32 办公室对话行；前序 6.16 [聊天消息游标分页](2026-12-26-chat-message-pagination.md)

## 1. 起点

- 6.16 给消息读面加了游标分页，但会话变长后仍无法在会话内定位某句话。
- 上一轮候选清单把「chat 搜索」列为 6.17，与 6.16 的分页并存：分页管首屏重量，搜索管定位。

## 2. 契约与改动

- **存储端口**（`src/core/org/chat-store.ts`）：新增 `ChatMessageSearchResult { hits, hasMore }` 与 `ChatStore.searchMessages(conversationId, { query, limit })`。
  - 匹配规则：ASCII 大小写不敏感（`asciiLower` 只折叠 A–Z，刻意与 SQLite 内置 `lower()` 一致，避免非 ASCII 行为分叉）；空 query 返回空页；`%`/`_` 按字面匹配。
  - 排序：最新在前；同毫秒时间戳按插入序倒序（内存实现升序过滤后 `reverse()`，对齐 SQLite `rowid DESC`）。
  - 只影响搜索：`listMessages` / `listMessagesPage` 原样保留。
- **SQLite**（`src/core/persistence/sqlite-chat-store.ts`）：`WHERE conversation_id = ? AND instr(lower(content), lower(?)) > 0 ORDER BY created_at DESC, rowid DESC LIMIT ?`，取 `limit + 1` 判 `hasMore`。
- **HTTP 读面**（`src/http/chat-v1.ts` + `src/http/server.ts`）：
  - 新路由 `GET /api/v1/chat/conversations/:id/messages/search`，`requireServiceScope('zeus:chat:read')`，挂在 `/messages` 之后；真实 Fastify 测试确认不被 `/:id/messages` 遮蔽。
  - 参数：`q` 必填字符串，trim 后 1–200 字符；`limit` 匹配 `^[1-9]\d*$` 且 ≤100，默认 20（`CHAT_MESSAGE_SEARCH_DEFAULT=20`、`CHAT_MESSAGE_SEARCH_MAX=100`、`CHAT_MESSAGE_SEARCH_QUERY_MAX=200`）。
  - 响应：`{ query, results: [{ id, role, createdAt, snippet, matchCount }], hasMore }`；只回片段（首个命中前后约 80 字符窗口、折叠空白、前后加 `…`），不吐整段正文；`matchCount` 为非重叠匹配数。
  - 错误：未知会话 404 `CONVERSATION_NOT_FOUND`；参数非法 400 `CHAT_MESSAGE_SEARCH_INVALID`。
- **监督台**（`src/http/client/supervisor.js` + `web/supervisor/index.html`）：
  - 会话头部下新增搜索栏（`form#chatSearchForm` / `input#chatSearchInput` / 清除按钮 / `#chatSearchResults` 面板），移动端输入 44px 高。
  - `runChatSearch` 调 `/messages/search?q=&limit=20`，序号 `chatSearchSeq` 防切换会话时旧响应回写；`renderChatSearch` 渲染命中（先转义再用 `<mark>` 包命中，`highlightChatSnippet`）。
  - 点击命中 → `jumpToChatMessage` 按 `?limit=50&before=` 最多回溯 20 页合并历史，把目标消息滚到中心并加 `jump-target` 高亮；找不到 toast `chat.searchJumpFail`。
  - 切换/新建/删除会话共 5 处调 `resetChatSearch()`；渲染函数用 `typeof state !== 'undefined'` 守卫，兼容既有从脚本切片求值的单测沙箱。
  - i18n zh/en 新键：`chat.searchPlaceholder`、`chat.searchGo`、`chat.searchClear`、`chat.searching`、`chat.searchEmpty`、`chat.searchCount`、`chat.searchMore`、`chat.searchFail`、`chat.searchJumpFail`。按钮键用 `chat.searchGo`，避开既有 `chat.search`（员工/会话过滤框，防 TS1117 重名）。
- **没做**：Chat 导出仍留候选；无迁移、无新 env、无 export 变更。

## 3. 验证读数（Node v22.23.4）

- `src/core/org/chat-store.test.ts` +1（大小写折叠、同时间戳最新在前、`limit` 截断 `hasMore`、空 query、`%` 字面、非 ASCII 大小写敏感、`listMessages` 全量不变）。
- `src/core/persistence/sqlite-chat-store.test.ts` +1（同契约）。
- `src/http/chat-v1.test.ts` +2（片段命中 / `matchCount` / 长文截断 / 非法 q 与 limit / 404 / 200 字符合法空结果）。
- `tests/web-supervisor-chat-layout.test.ts` +1（搜索栏标记、i18n、请求路径、转义高亮、`data-chat-msg-id` / `jump-target`、`resetChatSearch` 调用数）。
- 新 `tests/http-chat-message-search.test.ts` +3：真实 `createHttpServer` 挂载——`/messages/search` 不被 `/messages` 遮蔽、旧分页/全量读面不变、匿名 401、board-only 令牌 403、400 `CHAT_MESSAGE_SEARCH_INVALID`、404 `CONVERSATION_NOT_FOUND`。
- 全量 `npm test` **372 文件 / 4087 项全绿**（+8）；`npm run lint` 0 errors / 1394 warnings；`npm run typecheck`、`npm run build` 通过；`doc-consistency` 18/18；`npm run doc:anchors` 0 漂移。

## 4. 约定与后续

- 提交拆原子：代码一个 commit、文档一个 commit，英文 Conventional Commits，subject ≤50 字符、必须有 body。
- 发布走单航班：提交 `7d1638a` + `06db648` → push `dev` → 开 PR #288 → PR CI 18/18 绿 → 停下等 operator 授权合并 main。

## 5. 合并与发布（2026-12-26）

- **授权**：operator 回复“你接着搞”授权合并 PR #288。
- **合并**：`dev → main` PR [#288](https://github.com/bayernjf/zeus/pull/288) 用 merge commit `89cfcef` 合入（2026-12-26T07:32:28Z）；PR CI 18/18 pass；main CI run [51916004906](https://github.com/bayernjf/zeus/actions/runs/51916004906) 9/9 success。
- **备份**：`~/000mycodes-backups/zeus/zeus-pre-6.17-merge-20261226.sqlite`（`PRAGMA integrity_check` = ok）+ 同名前缀 `.env`（0600）。
- **重启**：Node v22.23.4 重建 dist（exit 0）→ `launchctl kickstart -k`（PID 98361 → 70323）→ 启动日志 `listening`、无新 error/warn。
- **重启后探测**：`/healthz` `/supervisor` `/board` `/scheduled` 均 200；`/supervisor` HTML 含 `chatSearchInput` / `chatSearchResults` / `chat-search-hit` / `jump-target` 与 `messages/search`；带令牌搜索 200（`{ query, results, hasMore }`）、已有会话空 `q` / `limit=101` 400 `CHAT_MESSAGE_SEARCH_INVALID`、不存在会话 404、匿名 401、6.16 分页 `?limit=1` 200。
- **验证素材**：`materials/zh/6.17-chat-message-search-verification.md`、`materials/en/6.17-chat-message-search-verification.md`（本地，`.gitignore` 忽略）。
