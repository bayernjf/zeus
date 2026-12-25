# 定时任务触发模型 v2（scheduled triggers）

状态：事件持久队列 + 目录扩至四类 + 节流已按 P4-36（6.3）修订（2026-12-25 起；推翻原「忙时丢弃 / 崩溃即丢」边界）；§八入站 webhook 已落码（P4-27）且契约不变；6.4（P4-37）队列可见性已落码（2026-12-25：runs 响应带 `deliveries`/`pendingDeliveries`、控制台渲染事件投递、dropped 写 warn 日志；无新路由、无迁移）；6.5（P4-38）取消排队投递已落码（2026-12-25：新增 `cancelled` 终态与两条 POST 取消路由，路由普查 238 → 240；无迁移）；6.6（P4-39）列表待投递徽标已落码（2026-12-25：列表响应带 `pendingDeliveries`、行头 `.badge.pending`、有待投递时沿用既有 3s 轮询；无新路由、无迁移）；6.7（P4-40）月度触发已落码（2026-12-25：`dayOfMonth` 1–31 与 `weekdays` 互斥、迁移 0043 加 `day_of_month`、parse 认「每月 X 号」、控制台「每月」模式；无新路由）；6.8（P4-41）间隔触发已落码（2026-12-25：`intervalMinutes` 整除一天的 N 分钟网格、与 `weekdays`/`dayOfMonth` 互斥、迁移 0044 加 `interval_minutes`、parse 认「每隔 N 分钟 / 每 N 小时 / 每半小时」、控制台「按间隔」模式；无新路由）；6.9（P4-42）cron 表达式已落码（2026-12-25：`cronExpression` 5 字段按 prompt 时区求值、与 `weekdays`/`dayOfMonth`/`intervalMinutes` 四选一互斥、迁移 0045 加 `cron_expression`、控制台「Cron」模式；无新路由）；6.10（P4-43）跑完通知 webhook 已落码（2026-12-25：run 结算为 `done`/`failed` 时向已注册的决策 webhook 订阅推 `type: "scheduled.run"` 签名通知，复用 `deliverSignedWebhook` 的 HMAC/重放头与有界重试，四条结算路径接 `onRunSettled` 钩子；无新路由、无迁移、无新 env）；隔离 E2E `npm run e2e:scheduled` 已落（2026-12-25：`scripts/e2e-scheduled.mjs`，cron 到点→runner→exec→run 行→导出→重启持久化，21 条断言）；6.13（P4-47）连续失败升级已落码（2026-12-25：同一 prompt 连续 3 次 run 失败时，在每次结算照推的 `scheduled.run` 之外再向决策 webhook 订阅推一条 `type: "scheduled.failure-escalation"`，每段 streak 只推一次、按首条失败 run id 幂等；列表带 `consecutiveFailures` + 顶层 `failureEscalationThreshold`，`/scheduled` 行达到阈值显示「连续失败 N 次」徽标；无新路由、无迁移、无新 env）；6.14 两套定时边界澄清已落码（2026-12-25：§9.16 对比 `ScheduledPromptRunner`（/scheduled 控制台，直接让运行时回答、不建卡不过门）与 `CronOrgScheduler`（`org_goals` 仅 API、按 UTC 窗口建 org task 走派单与门禁；活库 0 行）；`/scheduled` 导语补「组织目标调度器不在这页、互不相通」（zh+en）；两调度器头注释互指 §9.16；无新路由、无迁移、无新 env）
范围：`src/core/org/scheduled-*.ts`、`src/core/persistence/sqlite-scheduled-prompt-store.ts`、`src/http/scheduled-prompts-v1.ts`、`src/http/scheduled-page.ts`、`src/board/service.ts`

## 一、为什么要改

v1 的定时任务只有一种触发：**本机墙上时间到点**（`hourLocal`/`minuteLocal` + `timezone`）。这带来两个真实限制：

1. **时间之外的时机无法表达**。真正想被叫醒的时刻通常不是「几点几分」，而是「某件事发生了」——一张卡进了待评审列、一个审批回来了、一个 Agent 交付了。
2. **外部系统推不进来**。目前外部只能改数据库或调 `POST /:id/run`（手动跑一次），没有「事件驱动」的正式入口，也没有去重语义。

v2 引入**触发模型**：一条定时任务除了「说什么、谁回答」，还要说「什么时候被触发」。首批只做事件触发的一类最小闭环，webhook 入站留到下一批。

## 二、模型

### 2.1 两个层级，别混

| 层级 | 字段 | 取值 | 含义 |
|---|---|---|---|
| 任务级 | `triggerKind` | `schedule` \| `event` \| `webhook` | 这条任务**被什么**触发 |
| 运行级 | `run.trigger` | `schedule` \| `manual` \| `event` \| `webhook` | **这一次**运行是怎么来的 |

`manual` 永远是运行级：手动跑一次不能改变任务自己的触发类型，也不占用窗口键。

### 2.2 触发类型

- `schedule`：v1 行为不变。本机墙上时间到点、每窗口一次、错过不补跑。
- `event`：等一个领域事件。已实现 `board.task.review`（卡片进入「待评审」列）与 `board.task.done`（卡片进入「完成」列）；P4-36（6.3）新增 `board.task.started`（进入「进行中」列）与 `board.task.blocked`（进入「阻塞」列，含执行失败映射阻塞）。
- `webhook`：入站 webhook（P4-27 已落码），见 §八。

事件名来自**封闭注册表** `SCHEDULED_EVENTS`（`src/core/org/scheduled-triggers.ts`）。新增事件必须同时加目录项和测试——这是刻意的：事件名会写进数据库和 API 契约，事后改名等于改历史。

### 2.3 事件契约

```ts
interface ScheduledEvent {
  name: string;            // 注册表里的名字
  id: string;              // 本次发生唯一标识（同一事件重投时必须相同）
  at: string;              // ISO 时刻
  summary: string;         // 一行人类可读摘要，进指令上下文
  organizationId?: string; // 事件发生的组织；只有同组织的任务会响应
  details?: Record<string, string>; // 来源已知的结构化字段
}
```

**去重键** = `${name}:${id}`。任务行上的 `last_fired_key` 对事件触发复用为「最近一次响应的事件键」：同一个键只会触发一次。同一张卡第二次进入评审必须是**新的 id**（看板用 `卡片号@updatedAt`），否则「被驳回再跑一遍」会被误判成重复投递。

### 2.4 上下文怎么进指令

事件触发时，指令 = 原指令 + 事件上下文块，由纯函数 `composeEventInstruction` 拼（`scheduled-triggers.ts`）：

```text
<原指令>

---
事件 / event: board.task.review
摘要 / summary: 卡片 b-032《每日巡检》进入待评审
卡片 / card: b-032
标题 / title: 每日巡检
```

拼装是纯函数，所以「上下文有没有真的进到运行时命令行里」可以用测试钉住，不需要真跑一次运行时。

### 2.5 谁发事件

事件来源只负责**发**，不负责匹配、不负责跑。来源仍是看板：

- `BoardService.move` / `BoardService.setStatus` 都经过一个私有写入点与 `onStatusChange` 回调；同状态重复 `setStatus` 不触发回调；
- `boardStatusEvent`（`scheduled-board-events.ts`）把进入 `in_review` / `done` / `in_progress` / `blocked` 四类转换分别翻译为 `board.task.review` / `board.task.done` / `board.task.started` / `board.task.blocked`（P4-36 新增后两者），载荷带卡片号、标题、列名与组织；`backlog` / `todo` 不产出事件（回退待规划/待办多为优先级重排，不应唤醒 agent）；
- 无 `organizationId` 的全局卡不发事件，不跨组织误唤醒；
- 看板模块**不导入**定时任务模块：它只调用注入进来的回调（依赖倒置）；`serve.ts` 把回调接到 `ScheduledEventTrigger.handle`。

## 三、运行与失败语义

- 事件到达即写入持久队列表 `scheduled_event_deliveries` 并立即尝试内联 drain，不等 30 秒定时扫描；看板写列的 HTTP 响应不阻塞等 agent 跑完（回调仍 detached 调 `handle`）。
- 忙时/节流不再丢弃（P4-36 推翻旧「忙时丢弃」）：任务正在跑或距上次运行不足 `minIntervalMs`（默认 10s）时，投递保持 `queued` 并推迟 `not_before`，由该任务的 per-prompt 串行 drain 链在条件满足时补跑。
- 成功：写一行 run（`trigger='event'`，`window_key = eventKey`），`last_fired_key` 记事件键，delivery 落 `done`。
- 失败（含运行时中断）：写一行 `failed` run，带 `failure_kind`（含第八类 `interrupted`），并写 `last_error`，delivery 落 `failed`。**失败与已启动后的中断都不自动重放**：盲目重跑已执行过外部动作的 agent 可能产生重复副作用，重试由操作者手动跑。队列的承诺严格止于「一次运行真正开始之前」。
- 幂等去重：由投递表 `UNIQUE(prompt_id, event_key)` 跨重启保证同一事件键只入队一次；同一任务串行单飞（`ScheduledFireGuard`），不并行起两个运行时。
- 一条事件可以匹配同组织多条启用中的事件任务，每条各入队一次、各自按本任务节流串行跑。

## 四、边界（明确不做）

1. **队列可靠投递 ≠ 失败自动重试（P4-36 修订，推翻 v2「尽力而为不入队、崩溃即丢」）**。事件到达与运行开始之间进程崩溃，重启后从 SQLite 投递表恢复补跑，不再丢事件；但已开始运行的 runtime 一旦失败或中途崩溃（`failed` / `interrupted`），**不自动重放**，由操作者手动决定重跑。此外队列不做跨进程多 worker 抢活消费（Zeus 为单进程部署，`running` 状态与 Promise 尾链只服务于本进程串行与重启恢复），终态投递保留 24h 后由 boot 清理以防表无限膨胀，每任务未完成投递上限 50 条、超限显式落 `dropped` 并在结果与投递状态可见（绝不静默丢）。
2. **封闭事件目录扩到四类，仍拒绝目录外事件名**。`board.task.review` / `board.task.done` / `board.task.started` / `board.task.blocked` 之外的自定义事件名一律拒绝（400）。目录刻意保持封闭：加一个事件等于加一条注册表项 + 看板映射 + 测试；外部系统自定义事件请走入站 webhook（§八），不把 webhook 名塞进事件目录。
3. **入站 webhook 已独立落码，与事件队列互不复用执行器**（P4-27，见 §八）。它的 HTTP 同步状态码、`409 WEBHOOK_BUSY` 不消费键、失败后消费键不自动重放等契约保持不变，不经过本事件队列表。
4. **事件触发没有节假日/时区概念**。它不看墙上计划时刻（节流/退避用的是最短间隔与到期时间戳，不是日历 cron）；`timezone`/`weekdays`/`skipHolidays` 对事件任务无意义。
5. **组织隔离**：看板事件只在卡片 `organizationId` 非空时产出，且只匹配同组织任务；无组织卡不发事件。不新增 `ZEUS_*` env 配置节流参数，节流参数走 `ScheduledEventTriggerDeps` 注入。

## 五、数据与迁移

- `scheduled_prompts` 加两列：`trigger_kind`（TEXT，NOT NULL，默认 `'schedule'`）、`event_name`（TEXT，可空）。迁移 `0039_scheduled_prompt_triggers`。
- 旧行不需要回填：默认就是 `'schedule'`，行为不变。
- `scheduled_prompt_runs.trigger` 是 TEXT 且无 CHECK 约束，`'event'` 直接落库；读取时按白名单归一（`manual` / `event` / 其余按 `schedule`）。
- 事件任务不写 `hour_local`/`minute_local`（列是 NOT NULL，写 0/0）；`nextRunAt` 对事件任务恒为 `undefined`，控制台据此隐藏时间字段。
- 运行生命周期另有两列（迁移 0040）：run 行的 `status`、任务行的 `running_since`，见第六节。
- 事件持久投递队列表 `scheduled_event_deliveries`（迁移 `0042_scheduled_event_queue`）见 §九：含 `UNIQUE(prompt_id, event_key)` 跨重启幂等索引与到期扫描索引，同步写入 `SCHEMA_SQL` 与增量迁移（不改写任何已上线迁移）。

## 六、运行生命周期（2026-12-24 追加）

触发模型解决的是「什么时候开始跑」，运行生命周期解决的是「跑的时候看得见吗」。

### 6.1 问题

v1 的 run 行在**运行时回答完之后**才落库。于是：卡移进待评审 6 秒后查历史是 0 条，20:00 的定时任务在跑的那一分钟里也查不到任何东西。操作者只能盯着空历史猜「到底触发没有」——上一批真机验证时就是这么误判过一次。

### 6.2 状态机

```
        运行时开始
            │
            ▼
        status='running'   ← 行先落库，答案还没有
            │
     ┌──────┴──────┐
     ▼             ▼
 status='done'  status='failed'   （带 error + failure_kind 八类之一）
```

- 任务行多一个 `running_since`：这个任务此刻有火在飞，列表能直接说「运行中」。
- 三条触发路径（定时 runner / 事件派发器 / 手动 HTTP）走同一套：先写 `running` 行 + 标记 `running_since`，结束再 `finishRun` 结算，`finally` 里清标记。
- 手动路径的响应仍是 202 + `pending: true`，但历史里已经有一行 `running`。

### 6.3 进程死了怎么办

进程在运行期间退出会留下永远 `running` 的行——子进程已经没了，这次运行不可能有答案。boot 时 `reconcileInterruptedRuns()` 把这些行结算为 `failed` + `failure_kind='interrupted'`（第八类失败），并清掉任务行的 `running_since`。这一步和聊天模块的 `reconcileInterruptedTurns` 同一个套路：**不留一个永远不会结束的「运行中」**。

P4-36 起 boot 紧接着调 `reconcileEventDeliveries(nowIso)`：把投递表里残留 `running` 的行退回 `queued`（`not_before = nowIso`），drain 时用 `findRunByWindowKey` 对齐已存在的 `done`/`failed` run——已成功但没落终态的直接标 `done` 不重跑，已启动并中断（`interrupted`）的标 `failed` 不盲重放；只有 `recordRun` 前就崩掉（查无 run 行）的投递才真正补跑运行时（详见 §9.4）。

### 6.4 同一任务同时只跑一个

真机验证时撞到的一件事：事件触发和手动「立即运行」撞在一起，两个运行时都被唤起，而 **CLI 自己会排队**——后一个等了约 100 秒才拿到答案。操作者要等两份自己没要过的答案，而且完全看不出在等什么。

所以每个任务同时只允许一个 fire（`scheduled-fire-guard.ts`）：

- **手动跑**：任务在跑 → 直接 409 `SCHEDULED_PROMPT_RUNNING`（"这个任务正在跑，等它结束再手动跑一次"），不排队、不静默等待。
- **定时**：任务在跑 → 这一轮跳过，**窗口仍然开着**，下一个 tick（30 秒后）自然会补上——定时路径自愈。
- **事件（P4-36 修订）**：任务在跑 → 这次发生**持久入队不丢弃**（不写 run、不消费 `last_fired_key`），投递保持 `queued` 并设 `not_before = now + busyRetryMs`（默认 2s）；`handle` 返回值在 `queued` 数组中报告它仍在排队。当前运行结束释放 guard 后由该任务的 drain 链补跑，兜底 timer 周期补扫。已启动过的运行失败仍按失败契约落 `failed` 不自动重放。

护栏有两层真相：进程内的 in-flight 集合（同一进程内无竞态）与任务行的 `running_since`（别的进程开的火）。

### 6.5 边界

1. `running` 只是「已经开始」，不保证成功；失败仍然是 `failed` + 失败分类。
2. 运行中的 run 不可导出（409 `SCHEDULED_RUN_RUNNING`）——没有答案的文件没有意义。
3. 控制台在**有任务在跑时**每 3 秒刷新一次列表（没有在跑的任务就不轮询），这样答案自己会冒出来，不用手动刷新。

## 七、验收

- 模型：触发类型与事件名校验（未知事件名拒绝；`schedule` 带事件名拒绝）。
- 存储：两列读写、更新改触发类型、run 的 `trigger='event'` 落库并能读回。
- 派发：匹配同组织同事件的启用任务；同一事件键只触发一次；失败写 run 且带 failure kind；`schedule` 任务不受事件影响。
- 来源：卡片进 `in_review` 发一次 `board.task.review`、进 `done` 发一次 `board.task.done`；同状态重复设置不再发。
- 执行：事件上下文真的进了运行时命令行（`composeEventInstruction` 的纯函数测试 + 执行器装配测试）。
- HTTP：创建事件任务不再要求 `hourLocal`/`minuteLocal`；未知事件名 400。
- 控制台：能选触发类型与事件；列表显示事件徽标；运行历史区分「事件」。
- （P4-36 / 6.3）目录：`SCHEDULED_EVENTS` 与 API `events` 下发四类事件，`boardStatusEvent` 覆盖 `in_progress` / `blocked` 且 `backlog`/`todo` 与无组织卡不发，未知事件名仍 400。
- （P4-36 / 6.3）持久队列与迁移：0042 落表与索引；同一事件键跨重启重复投递只跑一次；忙时事件入队并在运行结束后 FIFO 补跑且运行峰值并发恒为 1；重启（真实重开 SQLite 文件）后未执行投递恢复补跑；已 `done` 的 run 对齐投递不重跑 runtime、已 `interrupted` 的不盲重放。
- （P4-36 / 6.3）节流与溢出：默认 `minIntervalMs` 内同任务多条事件按间隔串行排布而非齐发；超每任务队列上限显式落 `dropped` 并出现在 `result.dropped`；停用任务的积压投递落 `dropped` 不执行；`start`/`stop` 定时器幂等清理；`npm run build` / `typecheck` / `lint`（warnings 不超基线）/ 全量 `npm test` 与 `doc:anchors` / `doc-consistency` 全绿。

## 八、入站 webhook 触发（P4-27，已落码 2026-12-24）

> 状态：**已落码（P4-27，2026-12-24）**，按 §8.8 推荐项实现。目标是让外部系统（脚本、GitHub、n8n、另一台机器上的 cron）可以把「开始干活」递进来，但不把 `ZEUS_INTERNAL_TOKEN`（全量内部 API 凭证）交出去。
>
> **方向边界**：`decision-webhooks` 是 **Zeus 出站**投递（决策结果通知出去，带 HMAC 签名、重试、`x-zeus-delivery-id`）；本设计是 **Zeus 入站**（外部把任务递进来，带认证和调用方幂等键）。两者**不共用模块、不共用表、不共用 header 名、不共用投递器**；本设计统一使用 `scheduled-webhook` / `SCHEDULED_WEBHOOK_*` 命名，避免和 `decision-webhook` 混淆。

### 8.1 模型：新增第三种 triggerKind，而不是塞进 event 目录

现有任务级触发类型是 `schedule | event`，运行级 `run.trigger` 是 `schedule | manual | event`。

**推荐**：增加 `triggerKind = 'webhook'`，运行级 `run.trigger = 'webhook'`。

- 不复用 `event` + 一个假的 `webhook` 事件名：`SCHEDULED_EVENTS` 是封闭的**领域事件**目录（board.task.review / board.task.done），webhook 是外部输入源，认证、幂等语义、UI 文案都不同；混在一起会让 `eventName` 同时代表「系统事件」和「外部入口」。
- `webhook` 任务不需要 `eventName`，也不需要 `hourLocal` / `minuteLocal` 有意义（沿用 `event` 的落库方式写 0/0，`nextRunAt` 恒为 `undefined`）。
- `normalizeTriggerKind` 白名单扩为 `schedule | event | webhook`；`normalizeEventName` 对 `webhook` 与 `schedule` 一样拒绝非空 `eventName`。
- 运行历史里 `trigger='webhook'` 明确区分「外部递进来的」和「定时/手动/看板事件」；`windowKey = webhook:<Idempotency-Key>`。

### 8.2 HTTP 契约

**推荐端点**：`POST /api/v1/scheduled-webhooks/:promptId`（一个 webhook 任务一个固定地址；promptId 即 `sp-...`）。

请求头：

```http
Content-Type: application/json
X-Zeus-Scheduled-Webhook-Token: <ZEUS_SCHEDULED_WEBHOOK_TOKEN>
Idempotency-Key: github:owner/repo:push:abc123
```

请求体（可选、小且扁平）：

```json
{
  "summary": "main 分支收到一次 push",
  "details": { "repo": "owner/repo", "branch": "main", "commit": "abc123" }
}
```

- `summary` 可选，trim 后 ≤500 字符；`details` 可选，扁平 string → string，最多 20 个键，键 ≤64 字符、值 ≤500 字符；拒绝嵌套对象/数组/未知字段（400 `VALIDATION_FAILED`），防止外部把任意大对象塞进指令。
- 不接收 `prompt`、`runtime`、`assignee`、`organizationId`、`repo` 等覆盖字段；这些只认任务自身配置。
- 时间由服务端取当前时刻（`fired_at`），外部只能通过 `summary` / `details` 说明发生时间；避免伪造审计时间。
- 认证通过后才查任务；未知/非 webhook 类型返回 404 `SCHEDULED_WEBHOOK_NOT_FOUND`（不泄漏内部信息）。
- 任务 `enabled=0` 返回 409 `SCHEDULED_PROMPT_DISABLED`，不写 run、不消费幂等键（外部 provider 收到 4xx 会停止重试，重新启用后可重用同一 key）。
- 413/400 处理 body 超限；请求体上限建议 16 KiB。
- **响应**：
  - 首次接收：`202 { accepted: true, duplicate: false, promptId, key, runId, status: "running", firedAt }`，立即返回；runtime 在后台跑完写 run 行（与手动 `202 pending` 同一模式）。
  - 重复幂等键：`200 { accepted: false, duplicate: true, promptId, key, runId, status }`，不再写 run、不再唤起 runtime。
  - 正在跑：`409 { code: "SCHEDULED_PROMPT_RUNNING", ... }`；**不消费幂等键**，外部可用同一个 key 退避重试（与手动跑撞单飞返回 409 一致）。
  - 缺/错 token：`401 { code: "UNAUTHORIZED" }`；缺 `Idempotency-Key` 或非法 body：`400`；不落库。

### 8.3 认证：先推荐单环境变量 token

**推荐甲（v0.1，先跑通）**：服务启动时读取 `ZEUS_SCHEDULED_WEBHOOK_TOKEN`（要求非空、建议 ≥24 字符；未配置则不挂载入站路由，404 fail-closed）。请求头 `X-Zeus-Scheduled-Webhook-Token` 用 `constantTimeEqual` 比较（两侧先 SHA-256，再 `timingSafeEqual`，避免长度差异）。

- 不与 `ZEUS_INTERNAL_TOKEN` 复用：即使 webhook token 泄漏，攻击面也只是触发 `triggerKind='webhook'` 的启用任务，拿不到全量内部 API。
- token 只从 header 读取，不允许 query string；不写日志、不出现在列表响应、不写进 run 的 error/message。
- 没有配置 token 时路由不挂载；启动日志只 warn 不打印 token 值。

**备选乙（以后多发送方再升级）**：每任务独立 token（`webhook_token_hash` 存 SHA-256，创建/轮换时明文只显示一次），每个发送方撤销不影响其他任务。代价是迁移 + 创建/轮换 UI + 密钥展示/复制，不适合作为本机自用 v0.1 的第一刀。

**不要**：让外部直接调用现有 `POST /api/v1/scheduled-prompts/:id/run` 并复用 `ZEUS_INTERNAL_TOKEN`；那会把内部全量 API 凭证递到外部，也没有幂等语义。

### 8.4 幂等：必填 Idempotency-Key + 持久化 run 唯一约束

- **必填 header** `Idempotency-Key`（trim 后 1..200 个可打印 ASCII；大小写敏感）。缺失直接 400，不允许「好心默认生成」——外部重试用新 key 会重复唤起 runtime，必须由调用方显式表达一次发生。
- 去重键：`window_key = webhook:<Idempotency-Key>`；同一 prompt 的同一 key 只允许一条 run。复用 `scheduled_prompt_runs` 表，新增**部分唯一索引** `(prompt_id, window_key) WHERE trigger = 'webhook' AND window_key IS NOT NULL`（迁移 `0041` 建议编号，实施时按当时最新编号续）。
- 接收流程：认证 → 校验 prompt / enabled → 校验 body 与 key → **查已有同 key run**（有则 200 duplicate，带原 runId/status）→ `ScheduledFireGuard.claim`（失败 409，不消费 key） → 写 running run（含 window_key）→ 后台 fire → finishRun。
- 并发同 key 两个请求：由部分唯一索引兜底，输家捕获唯一冲突后回读 run 行，返回 duplicate；绝不起第二次 runtime。
- **失败语义与事件触发一致**：run 失败也消费该 key（run 已是 failed），不自动重放；操作者要重跑就用新的 `Idempotency-Key`，或走手动「立即运行」。
- 去重窗口与 run 历史保留策略一致（默认每任务保留最近 200 条 run）：超过保留窗口后被裁剪的古老 key 不再命中，本机自用可接受；若以后要求「7 天内绝不重复」，再加 `scheduled_webhook_deliveries(prompt_id, key, received_at, run_id, status)` 独立表并按时间清理（当前不做）。
- 不消费 key 的情况：401/400/404/409（含 disabled / busy）。消费 key 的情况：202（即使后台跑失败）。

### 8.5 指令上下文

用独立纯函数 `composeWebhookInstruction(prompt, { summary?, details?, key })`，不要复用 `composeEventInstruction` 的 `event:` 文案（避免看起来像 `SCHEDULED_EVENTS` 注册表里的事件）：

```text
<原指令>

---
触发 / trigger: webhook
请求 / request: <Idempotency-Key>
摘要 / summary: main 分支收到一次 push
repo: owner/repo
branch: main
```

- 拼装纯函数可单测；`ScheduledPromptFire` 接口增加可选的 webhook 上下文参数（与 event 的 `context` 同一扩展点）。
- 外部传入内容只作为指令上下文，不改变 runtime/仓库/权限；长度上限已由 body 校验兜底。

### 8.6 触发执行器与 UI

- 新增 `src/core/org/scheduled-webhook-trigger.ts`（或等价模块）：只做「单 prompt 单次触发」，不匹配多任务、不导入 `decision-service`；复用 `ScheduledFireGuard`、`ScheduledPromptStore.recordRun/finishRun`、`classifyRunFailure`。
- HTTP 路由放在公开路由段（不走 `requireServiceScope`），只挂载于配置了 `ZEUS_SCHEDULED_WEBHOOK_TOKEN` 时；需要登记 routing census / operator-surface 的只读/协议面白名单，避免路由普查测试红。
- 控制台 `/scheduled`：触发方式下拉增加「Webhook」；选中后隐藏时间、时区、重复、节假日与事件下拉，显示只读的 `POST /api/v1/scheduled-webhooks/<promptId>` 与说明「请求头 X-Zeus-Scheduled-Webhook-Token + Idempotency-Key」；列表徽标显示 Webhook，运行历史显示「Webhook 触发」。
- `GET /api/v1/scheduled-prompts` 的 `events` 目录保持不变（webhook 不是领域事件）；不需要在 `SCHEDULED_EVENTS` 注册表加 `webhook`。
- `.env.example` 登记 `ZEUS_SCHEDULED_WEBHOOK_TOKEN`（空值注释：不配置则不挂载入站 webhook）。

### 8.7 验收清单

- 认证：无 token/错 token 401；未配置 env 时路由不存在（404）；token 不落日志/响应。
- 校验：未知 prompt 或非 webhook 任务 404；disabled 409 且不消费 key；缺 Idempotency-Key 400；非法 body / 超长字段 400。
- 幂等：同 key 第一次 202、第二次 200 duplicate 且只有一条 run；不同 key 两次都触发；并发同 key 只产生一条 run；重启后同 key 仍去重（唯一索引持久）。
- 单飞：运行中收到请求 409 且不消费 key；结束后同 key 重试可首次成功（若此前 409 未消费）。
- 执行：run 生成 `trigger='webhook'` + `window_key='webhook:<key>'`；上下文块进指令（纯函数 + 装配测试）；失败写 failed + failure_kind，key 仍消费。
- 回归：`schedule` / `event` 行为不变；`events` 目录不变；运行历史导出、控制台、路由普查/operator-surface/doc-consistency 全绿。
- 边界：不触碰 `decision-webhooks` 模块/表/header；不新增出站请求；不创建卡、不创建 org task。

### 8.8 拍板结果（2026-12-24 已按推荐落码）

1. **认证**：采用甲——单环境变量 `ZEUS_SCHEDULED_WEBHOOK_TOKEN`（<24 字符按未配置处理，路由不挂载）。
2. **禁用任务响应**：采用 409 `SCHEDULED_PROMPT_DISABLED`（不消费 key）。
3. **幂等持久化**：采用复用 `scheduled_prompt_runs` + `window_key='webhook:<key>'` + 迁移 0041 部分唯一索引（随 200 条 run 保留窗口）。
## 九、事件持久队列、目录扩展与节流（P4-36 / 6.3）

### 9.1 为什么推翻「事件不排队」

v2 写「不排队」时的两个顾虑——「N 次排队评审是否等价」与「怕无限积压/重试风暴」——不需要靠「丢事件」解决：

- **FIFO 串行 + 最小间隔节流**把同一任务的并发压成 1。每次运行都把当次事件详情拼进指令，而 agent 运行时读到的看板/组织状态仍是当前最新状态，自然向最新业务事实收敛。
- **显式上限与可审计丢弃**代替暗丢：单任务最多 50 条未完成投递（`queued` + `running`），溢出写入 `dropped` 终态行并写明原因，`handle` 返回值 `dropped` 数组同步返回。
- **实现成本低**：`ScheduledPromptStore` 接口本来就有 `SqliteScheduledPromptStore` 与 `MemoryScheduledPromptStore` 两个实现（serve 在无 `db` 时用 Memory），迁移走 `schema.ts` 既有 `INCREMENTAL_MIGRATIONS` 数组，不引入外部 broker。

### 9.2 表结构与索引（迁移 `0042_scheduled_event_queue`）

```sql
CREATE TABLE IF NOT EXISTS scheduled_event_deliveries (
  id TEXT PRIMARY KEY,
  prompt_id TEXT NOT NULL REFERENCES scheduled_prompts(id) ON DELETE CASCADE,
  event_key TEXT NOT NULL,
  event_name TEXT NOT NULL,
  event_json TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'queued',       -- queued | running | done | failed | dropped
  not_before TEXT NOT NULL,                    -- ISO 时间：到点才可执行（节流/忙时退避共用此字段）
  attempts INTEGER NOT NULL DEFAULT 0,
  enqueued_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  settled_at TEXT,
  last_error TEXT,
  UNIQUE (prompt_id, event_key)
);
CREATE INDEX IF NOT EXISTS idx_scheduled_event_deliveries_due
  ON scheduled_event_deliveries(status, not_before, enqueued_at);
CREATE INDEX IF NOT EXISTS idx_scheduled_event_deliveries_prompt
  ON scheduled_event_deliveries(prompt_id, status);
```

- `event_json` 存完整 `ScheduledEvent`（含 `summary`、`details`、`at`、`organizationId`），重启补跑不依赖原进程内存对象。
- `scheduled_prompt_runs.window_key` 的唯一索引只覆盖 `trigger='webhook'`（0041 部分索引），事件幂等由本表 `UNIQUE(prompt_id, event_key)` 承担。
- `schema.ts` 同时导出常量 `MIGRATION_0042_SCHEDULED_EVENT_QUEUE = '0042_scheduled_event_queue'`，加入 `INCREMENTAL_MIGRATIONS` 末尾，不改写 0001–0041 任何迁移；`SCHEMA_SQL` 同步含此表与索引（新库直建 + 老库 `IF NOT EXISTS` 收敛一致）。`persistence.test.ts` 的全量迁移序列断言同步追加 0042。

### 9.3 Store 接口扩展（Sqlite 与 Memory 同步实现）

`ScheduledPromptStore` 新增以下方法（接口签名所在文件：`src/core/persistence/sqlite-scheduled-prompt-store.ts`；`delete` 删除 prompt 时 Memory 同步清该 prompt 的投递行，Sqlite 依赖外键级联并做显式兜底）：

- `enqueueEventDelivery(input: { promptId: string; event: ScheduledEvent; notBefore: string; status?: 'queued' | 'dropped'; lastError?: string; nowIso: string }): { delivery: ScheduledEventDelivery; created: boolean }`：SQLite 用 `INSERT OR IGNORE` 判 `changes`，再 `SELECT` 读回权威行。已存在同 `(prompt_id, event_key)` 行时返回 `created: false` 与原行，**永不重置状态、永不二次触发**。`status='dropped'` 入队时直接写 `settled_at = nowIso`。`id` 形如 `sed-<timestamp36>-<seq>`（SQLite 与 Memory 各自用安全唯一序号）。
- `getEventDelivery(promptId: string, eventKey: string): ScheduledEventDelivery | undefined`；`listEventDeliveries(promptId?: string): ScheduledEventDelivery[]`（按插入序/rowid 返回；供节流链计算、控制台/测试读状态）。
- `listDueEventDeliveries(nowIso: string, limit = 100): ScheduledEventDelivery[]`：只返回 `status='queued' AND not_before <= nowIso` 的行，排序 `not_before ASC, enqueued_at ASC, rowid ASC`。
- `countPendingEventDeliveries(promptId: string): number`：统计 `status IN ('queued', 'running')` 数量。
- `updateEventDelivery(id: string, patch: { status?: ScheduledEventDeliveryStatus; notBefore?: string; lastError?: string | null; incrementAttempts?: boolean }, nowIso: string): void`：显式传入时钟时间；`status` 变为 `done`/`failed`/`dropped` 时写 `settled_at = nowIso`（改回非终态时清空 `settled_at`）；`lastError` 传 `null` 表示清空，传字符串更新，传 `undefined` 保持原值。
- `reconcileEventDeliveries(nowIso: string, settledRetentionMs = DEFAULT_EVENT_SETTLED_RETENTION_MS): { requeued: number; pruned: number }`（`DEFAULT_EVENT_SETTLED_RETENTION_MS = 86_400_000` = 24h）：boot 调用（**必须在 `reconcileInterruptedRuns()` 之后**）。① 把残留 `status='running'` 的投递重置为 `queued` 且 `not_before = nowIso`（记 `requeued`）；② 删除 `prompt_id` 不在 `scheduled_prompts` 的孤儿行（计入 `pruned`）；③ 删除 `settled_at` 非空且早于 `nowIso - settledRetentionMs` 的终态行（计入 `pruned`）。

### 9.4 状态机与一次投递的执行契约

```
事件到达 ──(UNIQUE 命中已有 delivery 或 prompt.lastFiredKey === eventKey)──> result.skipped（幂等去重，不重跑）
   │
   ├─(任务 pending >= maxQueuedPerPrompt，默认 50)──> 落 dropped 行（last_error 记上限原因）+ result.dropped
   └─(其余)──> queued（not_before = 按 nowMs、lastFiredAt+minIntervalMs、待执行队尾 not_before+minIntervalMs 链式计算）
                  │
       per-prompt drain 链按入队插入序（rowid ASC / 插入数组序）取该任务 FIFO 队头（忙退避只推后队头 not_before 不改插入序，队头未到期即停、后项绝不插队）：
         ├─ 任务已删或 enabled=false          -> delivery=dropped（last_error 记原因），继续下一条
         ├─ 同 windowKey 已有 done run        -> delivery=done（不跑 runtime，记入本 drain 的 skipped 对齐说明），继续下一条
         ├─ 同 windowKey 已有 failed run      -> delivery=failed（沿用 run.error，含 interrupted：已启动过的不盲目重放），继续下一条
         ├─ 距 lastFiredAt < minIntervalMs    -> 保持 queued，not_before = lastFiredAt + minIntervalMs，停本 prompt 本轮（不跳号）
         ├─ guard.claim 失败（正在跑）        -> 保持 queued，not_before = now + busyRetryMs，停本 prompt 本轮（不跳号）
         └─ 可执行 -> 先 recordRun(status='running', trigger='event', windowKey=eventKey, firedAt=event.at)
                      -> updateEventDelivery(running, incrementAttempts=true) -> markRunning(prompt.id, {at: event.at}) -> fire(prompt, event)：
                         成功：finishRun(done, output, runtime, durationMs) + markFired(key, at=event.at) + delivery=done + 记入 drainResult.fired
                         抛错：classifyRunFailure + finishRun(failed, error, failureKind) + markFired(key, error) + delivery=failed + onError + 记入 drainResult.failed
                         finally：clearRunning(prompt.id) + guard.release(prompt.id)（不泄漏 inFlight！）
```

- **崩溃窗口对齐（at-least-once 到达，恰好一次已完成运行，不盲重放已启动运行）**：
  - 进程死在「已入队、未 `recordRun`」之间 → 重启后 delivery 是 `queued`，`findRunByWindowKey` 查无 run 行 → 正常补跑。
  - 进程死在「已 `recordRun(running)`、runtime 没跑完」→ boot 先 `reconcileInterruptedRuns()` 把该 run 改成 `failed(interrupted)`、清 `running_since`；再 `reconcileEventDeliveries()` 把 delivery 退回 `queued`；drain 时 `findRunByWindowKey` 看到该 run 是 `failed` → delivery 直接对齐 `failed`（`last_error` 沿用 run 错误），**不把已启动过的 agent 调用盲跑第二遍**。执行顺序严格为「先 `recordRun` 再标 delivery `running`」，保证 delivery 为 `running` 时 run 行一定已存在。
  - 进程死在「runtime 已成功返回并 `finishRun`/`markFired`、delivery 还没标 `done`」→ `findRunByWindowKey` 看到 `done` run（或 `prompt.lastFiredKey === eventKey`）→ delivery 直接标 `done`，**绝不重跑 runtime**。
  - 若 `findRunByWindowKey` 返回 `running`（例如跨进程或 reconcile 之后新产生的运行中行）→ 按忙处理（保持 `queued` + `busyRetryMs` 退避，不并发起第二个）。
- **执行顺序细节**：先判终态对齐（已有 done/failed run），再判节流（`minIntervalMs > 0` 且 `Date.parse(prompt.lastFiredAt) + minIntervalMs > nowMs`），再 `guard.claim`。避免只被节流挡住时还去抢/释放 guard。
- **`handle(event)` 返回结构**：保留 `fired` / `failed` / `skipped` 三个数组（元素形状均沿用 `{ id, name, event, chars }` / `{ id, name, event, error, failureKind }` / `{ id, name, event }`），并新增两个数组：
  - `queued: { id: string; name: string; event: string; eventKey: string }[]`：本次 `handle` 返回时仍留在队列里未跑完的**本次新投递**。
  - `dropped: { id: string; name: string; event: string; eventKey: string; reason: string }[]`：本次入队即因队列深度超限落 `dropped` 的投递。
  - `skipped` 只记录**因幂等去重未新入队**的匹配任务（或匹配阶段显式跳过项）；忙时事件不再进 `skipped`。`handle` 的 `fired`/`failed` 只汇总**本次 `eventKey` 对应投递**在内联 drain 中跑出的结果（之前积压、在本次顺带补跑完成的其它 occurrence 已写进各自 run 历史，不冒名计入本次 `handle` 的 `fired`）。

### 9.5 节流与 drain 调度参数（`ScheduledEventTriggerDeps`）

| 参数 | 默认常量 | 默认 | 含义 |
|---|---|---|---|
| `clock` | — | `() => new Date()` | 时钟注入，测试用假时钟推进 `minIntervalMs` / 退避，不用真实 sleep |
| `minIntervalMs` | `DEFAULT_EVENT_THROTTLE_MS` | `10_000`（10s） | 同一任务相邻两次事件运行的最小间隔；`0` 关闭。入队时 `not_before` 取 `max(nowMs, lastFiredAtMs + minIntervalMs, 已有 queued/running 投递最大 notBeforeMs + minIntervalMs)`（当有 `minIntervalMs > 0` 且有未完结投递时），防同秒涌入的 N 条事件到点齐发 |
| `maxQueuedPerPrompt` | `DEFAULT_EVENT_MAX_QUEUED` | `50` | 单任务 `queued`+`running` 上限，超出显式 `dropped` |
| `busyRetryMs` | `DEFAULT_EVENT_BUSY_RETRY_MS` | `2_000` | 忙时退避间隔 |
| `pollIntervalMs` | `DEFAULT_EVENT_POLL_MS` | `2_000` | 兜底 drain 定时器周期（`start()` 启动，`stop()` 清理；timer 句柄 `unref?.()` 不阻止进程退出） |
| `setIntervalFn` / `clearIntervalFn` | — | 全局 `setInterval` / `clearInterval` | 与 `ScheduledPromptRunner` 一致的注入位 |

运行协调（无竞态串行保证）：
- **per-prompt Promise 尾链**：触发器内部维护 `chains: Map<string, Promise<DrainResult>>`。所有针对某 prompt 的 drain（`handle` 内联触发、`start()` timer 周期触发、公开 `drain()`）都通过 `schedulePromptDrain(promptId)` 串接到该 prompt 上一条 Promise 之后（前链 catch 吞错记日志后继续，绝不让一次异常把尾链永久卡死）。同一 prompt 的 drain 循环任意时刻最多一个在跑。
- `drainPrompt(promptId)`：循环从 `listEventDeliveries(promptId)`（插入/rowid 升序）过滤 `status==='queued'` 取首行队头；若队头 `not_before > nowIso` 立即返回（不跳号）。逐条按 §9.4 处理；遇到节流推迟或忙退避即 `break` 停本趟。
- `handle(event)`：同步匹配入队 → 对本次有新增 `queued` 投递的每个 prompt `await schedulePromptDrain(promptId)` → 汇总各 prompt drain 结果中 `eventKey === 本次 eventKey` 的 `fired`/`failed`；再查本次新投递的当前状态，仍为 `queued` 的填 `result.queued`。
- `drain()`（公开方法）：查 `listDueEventDeliveries(nowIso, 500)` 的 distinct `promptId` 逐个 `await schedulePromptDrain(id)`，合并各趟新执行的 `fired`/`failed` 返回（后台补跑结果不落 `handle`，但 run 与 delivery 状态完整持久化）。
- `start()` 幂等启动定时器（回调 `void this.drain().catch(err => log)`）并立即 `void this.drain().catch(...)`；`stop()` 幂等清定时器并置 `started=false`（不取消在途 `fire` Promise，让其自然收尾落库）。
- `serve.ts` 装配：`reconcileInterruptedRuns()`（既有）之后、构造 `eventTrigger` 前调 `scheduledStore.reconcileEventDeliveries(new Date().toISOString())`（有 `requeued`/`pruned` 时写启动日志）→ 构造 `eventTrigger` 存外层 `let scheduledEventTrigger` → 在 `if (defaultOrganizationId)` 内调 `scheduledEventTrigger.start()` → 优雅停机 `orgScheduler?.stop()` 旁调 `scheduledEventTrigger?.stop()`。

### 9.6 明确不做的事

- **不做失败/中断运行的自动重试**：业务失败或进程中断都已产生过一次运行尝试，写 `failed` run 并消费事件键，不盲目重放外部副作用；重跑走既有手动运行入口。
- **不做跨进程抢活消费者**：Zeus 为单进程部署模型（`ScheduledFireGuard` 防同任务并发）；`delivery` 的 `running` 状态与 Promise 尾链用于崩溃恢复与进程内串行，不宣称多 worker 分布式消费队列。
- **不改 webhook 入站契约**：§八 的 HTTP 状态码、`409 WEBHOOK_BUSY` 不消费键、失败消费键不重放保持不变；webhook 不经过事件队列表。
- **节流阈值不暴露 env、不加 `scheduled_prompts` 列**：用进程级默认常量 + `Deps` 注入；未来若需按任务单独调最小间隔，再加列与 UI 表单。

### 9.7 队列可见性（P4-37 / 6.4，2026-12-25）

6.3 把事件放进了持久队列，但操作者在界面上看不见队列状态，也不知道事件为什么没跑（dropped 只是 SQLite 里的一行）。6.4 只做「读面」，**不改 9.4 的投递状态机与任何投递语义**：

- **不新增路由**：`GET /api/v1/scheduled-prompts/:id/runs` 的响应加两个字段（路由普查 238 不变）：
  - `deliveries`：最近 N 条投递的视图（N 与 `limit` 同窗：默认 20、最多 100），取自 `listEventDeliveries(promptId)` 插入序的尾部，反转为最新在前。
  - `pendingDeliveries`：`countPendingEventDeliveries(promptId)`，`queued` + `running` 的计数。
- **视图字段**：`{ id, eventKey, eventName, summary?, status, attempts, enqueuedAt, notBefore, settledAt?, lastError? }`；`event_json` 原始对象（`details` / `organizationId`）不下发，`summary` 只取事件的一行摘要。
- **控制台 `/scheduled`**：运行历史抽屉在 run 列表上方渲染「事件投递」区（有投递才出现）：状态徽标 `queued 排队中 / running 运行中 / done 已完成 / failed 失败 / dropped 已丢弃`，事件标签 + 摘要 + 入队时间；`queued` 行显示 `notBefore`（最早可执行时间，即节流 / 忙退避）；`attempts > 0` 显示尝试次数；有 `lastError` 显示错误（dropped 的上限原因、failed 的错误）。「未完成 N」来自 `pendingDeliveries`。
- **丢弃日志**：`serve.ts` 看板状态回调在 `eventTrigger.handle(event)` 返回 `dropped.length > 0` 时写一条 `scheduled-event` warn 日志（`event`、`card`、`dropped: [{ promptId, eventKey, reason }]`），不再只是表里的静默行。
- **明确不做**：不加新 HTTP 路由；不做「从界面取消 / 重放投递」的写操作（重跑仍走既有手动运行入口）；不改 webhook 入站契约与投递终态对齐规则。（「取消排队投递」已在 6.5 补上，见 §9.8；重放仍不做。）

### 9.8 取消排队投递（P4-38 / 6.5，2026-12-25）

6.4 让操作者看见了队列，但看见之后只能干等，或者把整个任务停用（连以后的新事件一起停）。6.5 补上**取消**这条写操作：只取消还在排队的投递（`queued`），不打断正在跑的 runtime，也不改 9.4 的投递状态机与入队/去重语义。

- **新增终态 `cancelled`**：`SCHEDULED_EVENT_DELIVERY_STATUSES` 增加 `cancelled`（`queued | running | done | failed | dropped | cancelled`）。**无 schema 迁移**：`status` 是 TEXT、无 CHECK 约束；取消写 `settled_at = nowIso`，24h 终态清理照常生效。`countPendingEventDeliveries` 只数 `queued`+`running`，取消即腾出队列容量；`listDueEventDeliveries` / `drainPrompt` 都只看 `queued`，被取消的行永远不会被执行；`UNIQUE(prompt_id, event_key)` 不变——**取消后同一事件发生仍被去重，不会重新入队**。
- **Store（SQLite 与 Memory 双实现）**：
  - `cancelEventDelivery(promptId, deliveryId, nowIso): CancelEventDeliveryOutcome` → `{ kind: 'cancelled' | 'not-cancellable' | 'not-found', delivery? }`：只把属于该任务的 `queued` 行改成 `cancelled` 并写 `settled_at`；`running` / 终态行返回 `not-cancellable`；id 不存在或属于别的任务返回 `not-found`。
  - `cancelQueuedEventDeliveries(promptId, nowIso): number`：批量只取消 `queued` 行，返回移动行数。
  - `updateEventDelivery` 的终态集合补上 `cancelled`；`isDeliveryStatus` 认 `cancelled`（老库读回不被误判成 `queued`）。
- **HTTP（新增 2 条路由，路由普查 238 → 240：11 公开 + 229 bearer；两条都要 `zeus:scheduled:write`）**：
  - `POST /api/v1/scheduled-prompts/:id/deliveries/:deliveryId/cancel` → 200 `{ delivery: ScheduledEventDeliveryView }`（与 6.4 投递视图同形，不下发原始 `event`）；未知任务 404 `SCHEDULED_PROMPT_NOT_FOUND`；未知投递或不属于该任务 404 `SCHEDULED_DELIVERY_NOT_FOUND`；非 `queued` 409 `SCHEDULED_DELIVERY_NOT_CANCELLABLE`（消息带当前状态）。
  - `POST /api/v1/scheduled-prompts/:id/deliveries/cancel` → 一次取消该任务全部 `queued` 投递，200 `{ cancelled: number }`；未知任务 404。
  - 两条都是操作者面写路由，由 `/scheduled` 控制台驱动（operator-surface 反向覆盖闸门自动纳入）。
- **控制台 `/scheduled`**：运行历史抽屉的事件投递区里：`queued` 行尾加「取消」按钮（`data-cancel-delivery`）；有排队项时区头加「取消全部排队」按钮（`data-cancel-all`）。点击后 POST 对应路由、toast 提示并在原地重画抽屉（`loadHistory(id)` 从 `openHistory` 拆出作为刷新路径；重画把焦点按钮删掉时焦点交回抽屉关闭按钮）。`cancelled` 徽标「已取消」（虚线边框、muted 色，不当错误渲染）；`running` 行没有取消按钮。
- **触发结果**：`handle()` 在等待 drain 期间若某条投递已被操作者取消，不归入 `queued`（fired / failed / skipped / queued / dropped 都不计）；重投同一 `eventKey` 走既有 `skipped` 去重。
- **明确不做**：不取消 `running` 投递（不杀正在跑的 runtime 调用，运行中的 run 等它自然结束）；不做「重放 / 重试」按钮（重跑仍走手动运行入口）；不改 webhook 入站契约；不加 env、不加 `scheduled_prompts` 列。

### 9.9 列表行的待投递徽标与轮询（P4-39 / 6.6，2026-12-25）

6.4/6.5 的队列可见性只做在运行历史抽屉里：不打开抽屉，就看不到某个任务还有排队的投递，也看不到队列何时排空。6.6 把这一位可见性抬到列表行，**不改任何投递语义、不加路由、无迁移**：

- **列表响应**：`GET /api/v1/scheduled-prompts` 的每个 prompt 视图新增 `pendingDeliveries`（`countPendingEventDeliveries(prompt.id)`，`queued` + `running` 的计数）；单任务路由（get / create / patch）不带该字段。
- **控制台 `/scheduled`**：`buildRow` 在启用徽标后渲染 `.badge.pending`「待投递 N / Pending N」（`(p.pendingDeliveries || 0) > 0` 才出现，title 说明「还有事件投递在排队或运行」）；CSS 用 accent 色，与 `.badge.on`/`.badge.pause` 同形。
- **轮询**：`syncRunningPoll()` 的 `busy` 条件从 `!!p.runningSince` 扩为 `!!p.runningSince || Number(p.pendingDeliveries || 0) > 0`——有待投递时沿用既有 3s 轮询，徽标随队列排空自动消失；既没运行中也没待投递时照旧停止轮询（不新增定时器）。
- **明确不做**：不在列表行直接取消投递（取消仍在运行历史抽屉的投递区，见 §9.8）；不改 `GET /:id/runs` 的投递视图；不加新 HTTP 路由（普查保持 240）。

### 9.10 月度触发：每月 X 号（P4-40 / 6.7，2026-12-25）

时间触发此前只有「每天 / 工作日 / 每周 X + 时分」。6.7 补上**每月 X 号**：`dayOfMonth`（1–31）与 `weekdays` 互斥；迁移 0043 给 `scheduled_prompts` 加 `day_of_month INTEGER`（NULL = 原来的每天 / 每周规则）；**无新路由**（普查保持 240）、无新 env。

- **模型**（`src/core/org/scheduled-prompts.ts`）：`ScheduledPrompt.dayOfMonth?: number`；`normalizeDayOfMonth` 校验 1–31 整数、`null`/空清除；`assertDayRule` 在创建与 patch 合并后都拒绝 `dayOfMonth + weekdays` 同时非空。`matchesLocalDay` 先看 `dayOfMonth`：日期数字相等才命中；`skipHolidays` 仍生效（法定假日跳过），但**调休补班日不会把月度任务拉出来跑**（补班只对 weekday 规则有意义）。`nextRunAt` 在 `dayOfMonth` 下把日历扫描窗口从 32 天放宽到 62 天（3/31 之后的下一次是 5/31，隔 61 天）。
- **月份缺该日期**：自然跳过（2 月、4 月没有 31 号），不挪到月末。
- **一句话解析**：`parseScheduleText` 认「每月 1 号 09:00」「每个月15号晚上8点」「每月31日 8:30」（中文数字、`号`/`日` 均可），返回 `dayOfMonth`；月度句式不再顺带解析星期词。
- **HTTP**：`POST /api/v1/scheduled-prompts` 透传 `dayOfMonth`；`PATCH` 可传数字改日期、`null` 清除（切回 weekday 规则时同一 patch 里把 `weekdays` 一起清掉；否则 400 `VALIDATION_FAILED`）；列表 / 单条视图随 prompt 原样带 `dayOfMonth`。
- **控制台 `/scheduled`**：重复区在「每天」旁新增「每月」模式（`#e-monthly`）与「每月几号」下拉（`#e-dom`，1–31，仅每月模式显示）；选「每天」或任一周几会退出每月模式；编辑回填 / 脏检查 / 保存（`dayOfMonth: state.monthly ? N : null`、`weekdays: []`）与一句话解析回填同步；行时间标签显示「每月 15 号 09:00」，`skipHolidays` 后缀照旧。
- **明确不做**：不做「每月最后一个工作日 / 第 N 个周 X」相对日期；不做间隔 N 分钟 / cron 表达式（仍为后续候选）；无新路由、无新 env。

### 9.11 间隔触发：每隔 N 分钟 / 小时（P4-41 / 6.8，2026-12-25）

`schedule` 的第二条时间扩展：**间隔模式** `intervalMinutes`（1–1440 且必须整除一天，如 5/10/15/30/60/120/180/360/720）。它是一条纯节奏规则：按 `timezone` 本地午夜对齐的 N 分钟网格（每 30 分钟 = 每小时 :00/:30；每 2 小时 = 00:00/02:00/…），与 `weekdays`、`dayOfMonth` 互斥；**不参与星期 / 节假日过滤**（`skipHolidays` 在间隔模式下无效）。迁移 0044 给 `scheduled_prompts` 加 `interval_minutes INTEGER`；无新路由（普查保持 240）、无新 env。

- **窗口键**：`fireKey` 在间隔模式下用「当前本地分钟」而不是表单里存着的 `hourLocal:minuteLocal`（那两个字段对间隔任务没有意义），键仍是 `${day}T${hh}:${mm}`，所以每个网格分钟只跑一次。
- **`isDue`**：`(local.hour * 60 + local.minute) % intervalMinutes === 0` 且 `lastFiredKey !== fireKey(...)`；不走 `matchesLocalDay`。
- **`nextRunAt`**：从今天起最多翻 3 天逐网格分钟找第一个 `> now` 的时刻（跨午夜与 DST 由 `zonedInstant` 兜底）。
- **一句话解析**：`parseScheduleText` 认「每隔 30 分钟」「每2小时」「每隔两小时」「每小时」「每半小时」，返回 `intervalMinutes`（`hourLocal/minuteLocal` 置 0，句子里同时写时间也不混进频率）；不能整除一天的写法（如「每7分钟」）拒绝，不取整。
- **HTTP**：create 透传 `intervalMinutes`；patch 可设可清（`null`），与 `weekdays`/`dayOfMonth` 冲突 400 `VALIDATION_FAILED`，不能整除一天也 400；列表 / 单条视图原样带该字段。
- **控制台 `/scheduled`**：重复区「按间隔」模式（`#e-interval`）+ 间隔下拉（`#e-interval-minutes`：5/10/15/30 分钟与 1/2/3/6/12 小时）；间隔模式下隐藏时间输入（`#e-time-field`）与节假日复选（`#e-holidays-field`）；行标签「每 30 分钟 / 每 2 小时」；解析回填时若解析值不在下拉里动态补选项；保存 `intervalMinutes: state.interval ? N : null`、`weekdays: []`、`dayOfMonth: null`。
- **明确不做**：不做「每 N 天的某时刻」；不做 cron 表达式；UI 间隔下限 5 分钟（API 接受 1 分钟起，但节流/并发仍由 `ScheduledFireGuard` 与单任务串行兜底）。

### 9.12 cron 表达式（P4-42 / 6.9，2026-12-25）

时间触发第三刀：**5 字段 cron 表达式** `cronExpression`（`分 时 日 月 周`，`*`/`?`/列表/区间/步长，`7`＝周日），按 prompt 的 `timezone` 本地墙上时钟求值（不是 UTC）。与 `weekdays`、`dayOfMonth`、`intervalMinutes` 四选一互斥；节假日日历在 cron 模式下不生效。迁移 0045 给 `scheduled_prompts` 加 `cron_expression TEXT`；无新路由（普查保持 240）、无新 env。

- **求值器**（新 `src/core/org/scheduled-cron.ts`）：`parseCronExpression` 沿用 orchestrator UTC 求值器同款语法解析成集合；`cronDayMatches(fields, day, weekday)` 把 localParts 的 `1=Mon…7=Sun` 换成 cron 的 `0=Sun…6=Sat`，`日` 与 `周` 同时受限时取 **OR**（手写 crontab 的语义），月份字段先过滤。
- **`isDue`**：`cronDayMatches` + `hours.has(local.hour)` + `minutes.has(local.minute)` + `lastFiredKey !== fireKey(...)`；`fireKey` 在 cron 模式下用当前本地分钟（同间隔模式），每个命中分钟只跑一次。
- **`nextRunAt`**：从今天起按天走最多 1464 天（覆盖闰日 `0 0 29 2 *` 的 4 年周期），命中日按升序的 `hours × minutes` 用 `zonedInstant` 找第一个 `> now` 的时刻。
- **校验**：`normalizeCronExpression` 去首尾空白、压缩连续空白，用同一解析器校验，非法 400 `VALIDATION_FAILED`；`null`/空清除；与其它规则同时给出一律 `cannot be combined`。
- **HTTP**：create 透传 `cronExpression`；patch 可设可清；列表 / 单条视图原样带该字段。
- **控制台 `/scheduled`**：重复区新增「Cron」按钮（`#e-cron`）+ 文本框（`#e-cron-expr`，placeholder `0 9 * * 1-5`，hint 说明 5 段含义与时区）；Cron 模式隐藏时间输入与节假日复选；行标签 `Cron 0 9 * * 1-5`；保存 `cronExpression: state.cron ? cronValue : null`、`weekdays: []`、`dayOfMonth: null`、`intervalMinutes: null`；空表达式在表单侧拦截；一句话解析会退出 Cron 模式。
- **明确不做**：不支持 `@daily`/`@reboot` 宏、秒级（6 字段）与年字段；不做月份 / 星期英文缩写（`JAN`/`MON`）；节假日日历不参与 cron。

### 9.13 跑完通知 webhook：run 结算即推送（P4-43 / 6.10，2026-12-25）

`scheduled` 的「跑完了」过去只有 `/scheduled` 页面的未读红点（`zeus_sched_seen` 在 localStorage），人不开页面就不知道 20:00 那趟失败。6.10 把**结算事件**接到已经存在的**决策 webhook 订阅注册表**：scheduled prompt 的一轮 run 结算为 `done` 或 `failed` 时，向每个 `active` 订阅 POST 一条 `type: "scheduled.run"` 的签名 JSON。接收方不需要新注册，用 body 的 `type` 区分两条频道（决策生命周期 vs 定时跑完）。无新路由（普查保持 240）、无迁移、无新 env。

- **载荷**（`ScheduledRunNotification`，`src/core/org/scheduled-run-notify.ts`）：`type:"scheduled.run"`、`runId`、`promptId`、`promptName`、`organizationId`、`trigger`（`schedule`/`event`/`webhook`/`manual`）、`status`（`done`|`failed`）、`firedAt`、`settledAt`；可选 `runtime`、`durationMs`、`failureKind`、`error`（截 500 字符）、`outputPreview`（答案前 200 字符，空答案不带）。`scheduledRunNotification(prompt, run, settledAt)` 是纯函数；run 仍是 `running` 时返回 undefined。
- **签名与幂等**：复用 `deliverSignedWebhook`（从 `DecisionWebhookDispatcher.deliver` 抽出的共享函数）——同样的 `x-zeus-signature`（body-only）、`x-zeus-webhook-timestamp` / `x-zeus-webhook-nonce` / `x-zeus-webhook-signature`（v2 新鲜度签名）、`content-type`；投递幂等键 `x-zeus-delivery-id = scheduled:<runId>:<status>`（done 与 failed 不撞）；重试仍有界（默认 3 次、200ms 起指数退避），4xx（非 429）直接放弃。
- **纪律**：`ScheduledRunNotifier.notify()` fire-and-forget（后台投递，不阻塞 run 路径），任何异常（注册表读失败、网络失败、订阅方失败）fail-soft 吞掉；只有 `active` 订阅收件；注册表为空即 no-op；无订阅时本机行为与 6.9 完全一致（`/scheduled` 红点照旧）。
- **四条结算路径统一**（`onRunSettled?: ScheduledRunSettledHook` 钩子）：`ScheduledPromptRunner.tick`（到点）、`ScheduledWebhookTrigger.settle`（入站 webhook）、`ScheduledEventTrigger.drain`（事件队列）、`runScheduledPromptRoute`（手动 run，`wait:true` 与 202 分离路径都照样结算）。每条路径在 `finishRun` / `markFired` 之后回读结算行再调钩子；钩子抛错不影响 run 结果。
- **装配**（`src/http/serve.ts`）：scheduled 块内用既有 `decisionWebhookStore` 构造一个 `ScheduledRunNotifier`，同一个 `onRunSettled` 回调传给四个构造点；不新增 env、不改迁移。
- **明确不做**：不做每订阅的频道过滤（`type` 由接收方筛）；不做失败死信/重发；不做「连续 N 次失败才推」的抑制（每次结算各推一条，`trigger` 与 `failureKind` 随 payload 下发）；不改变 `/scheduled` 未读红点语义。

### 9.14 隔离 E2E：`npm run e2e:scheduled`（2026-12-25）

`scripts/e2e-scheduled.mjs`（21 条断言）把定时任务链钉在真实 `dist/http/serve.js` 上：临时目录 + 临时端口 + 临时 SQLite，PATH 前缀放一个假 `doubao`（忽略 argv，打印固定 marker；只替代模型调用）。流程：`POST /api/v1/scheduled-prompts` 建 `cronExpression: "* * * * *"`（timezone UTC，`hourLocal/minuteLocal: 0`）→ 等一次 30s runner tick 真到点触发 → 断言 `trigger=schedule`、`runtime=doubao`、`windowKey` 为本地分钟、输出含 marker → `PATCH enabled:false` → `GET /:id/runs/:runId/export` 校验 `text/markdown`、`attachment` 与标题/触发/答案 → 停服重启后 run 行仍在且不再触发 → `DELETE` 204 后 runs 404。隔离环境清 `NODE_ENV` / `ZEUS_AUDIT_GATE_*` / `ZEUS_APOLLO_ARM` / `ZEUS_DECISION_WEBHOOK_URL` / `ZEUS_SCHEDULED_WEBHOOK_TOKEN`，不触碰 8787 常驻服务与生产库。

### 9.15 连续失败升级（P4-47 / 6.13，2026-12-25）

6.10 的 `scheduled.run` 每次结算都推一条，所以「连挂 5 天」和「挂 1 天」在接收方看来同样只是一条 `failed`。6.13 把**连续失败次数**变成独立信号：同一条 prompt 连续 3 次 run 失败时，在 `scheduled.run` 之外**再**推一条 `type: "scheduled.failure-escalation"`，并在 `/scheduled` 行上加红徽标。无新路由（普查保持 240）、无迁移、无新 env。

- **streak 口径**（`src/core/org/scheduled-failure-escalation.ts` 纯函数 `consecutiveFailureStreak(runs)`）：`runs` 按 `listRuns` 的新→旧顺序；只数开头连续的 `status === 'failed'` 行；遇到 `done` 或 `running` 即停。四种触发（`schedule`/`event`/`webhook`/`manual`）都参与：手动失败延长 streak、手动成功清零（两者都是「这个任务现在能不能跑」的真实证据）。`failureKind`、截断后的 `error`（500）与 `runtime` 取自最新一条失败 run。
- **只在跨越那一刻推一次**：`scheduledFailureEscalation(prompt, runs, escalatedAt, threshold = SCHEDULED_FAILURE_ESCALATION_THRESHOLD)` 仅当 `streak.length === threshold`（默认 3）时返回 payload；streak 继续变长不重发（一次故障一条升级）；成功后新 streak 的首条失败 run id 变了，自然得到新的投递键。
- **载荷**（`ScheduledFailureEscalationNotification`）：`type:"scheduled.failure-escalation"`、`promptId`、`promptName`、`organizationId`、`consecutiveFailures`、`threshold`、`firstFailedRunId`/`firstFailedAt`（streak 起点）、`lastRunId`/`lastFiredAt`（跨阈值那一条）、`escalatedAt`，可选 `failureKind`/`error`（截 500）/`runtime`。
- **投递**：复用同一个 `ScheduledRunNotifier` 与 `deliverSignedWebhook`；幂等键 `x-zeus-delivery-id = scheduled:<firstFailedRunId>:failure-escalation`（与 `scheduled:<runId>:<status>` 不撞）；只发 `active` 订阅；`listRuns` 读历史抛错时只丢升级、`scheduled.run` 照发。
- **装配**（`src/http/serve.ts`）：`ScheduledRunNotifier` 加 `listRuns: promptId => scheduledStore.listRuns(promptId)`；四条结算路径共用 `onRunSettled`，只改一处、四路全得。
- **控制台**（`/api/v1/scheduled-prompts` + `src/http/client/scheduled.js`）：列表每条 prompt 带 `consecutiveFailures`（为 0 时缺省），响应顶层带 `failureEscalationThreshold`；行内徽标只在达到阈值时出现（「连续失败 N 次」/ `Failed ×N`）。
- **明确不做**：不自动暂停任务（升级只是通知，暂停仍由操作者决定）；不补发上线前已存在的 streak；不做每 prompt 自定义阈值或静默窗口；不改变 `scheduled.run` 每次结算照推的语义（§9.13）。

### 9.16 两套定时的边界：`ScheduledPromptRunner` vs `CronOrgScheduler`（6.14，2026-12-25）

仓库里有两个都叫「调度器」的东西，操作者（和后来读代码的人）容易把它们当成一套。6.14 把边界钉死：**并存、互不相通、本次不合并**——两者各自回答一个不同的问题。

| 维度 | `ScheduledPromptRunner`（`/scheduled` 控制台） | `CronOrgScheduler`（F5.2，组织目标） |
|---|---|---|
| 入口 | `/scheduled` 页面 + `/api/v1/scheduled-prompts`（11 条） | 只有 API：`/api/v1/org/goals`（5 条）+ `/api/v1/org/goal-templates`，**没有控制台** |
| 存储 | `scheduled_prompts` + `scheduled_prompt_runs` + `scheduled_event_deliveries` | `org_goals` |
| 触发 | 每日/每周/每月/间隔/cron（按 prompt 自己时区）+ 事件队列 + 入站 webhook + 手动 | 只扫 `status=active` 的 daily/weekly goal，按 **UTC** 窗口，`ZEUS_ORG_SCHEDULER_INTERVAL_MS`（默认 60s） |
| 触发后做什么 | 直接 spawn 运行时回答 → 写 run 行与答案（不建卡、不过门、不占仓库） | 每窗口建一张 **org task**（或按 `goal-templates` 逐步建 task）→ `claim` + `TaskWorker` 派单 → 走执行器与评审门 |
| 结果面 | `/scheduled` 历史抽屉 + 导出 `.md` + `scheduled.run` / 失败升级 webhook | 组织任务面（`/api/v1/org/tasks`、监督台组织页） |
| 幂等键 | `fireKey`（本地分钟窗口 / 事件键 / webhook 幂等键） | `goal:<id>:<window ISO>` 或 `goal:<id>:<window ISO>:<stepId>` |
| 活库现状（2026-12-25） | `scheduled_prompts` 1 行 | `org_goals` **0 行**；每次 boot 仍装配 `org-scheduler assembled intervalMs=60000 execution=worker` |

怎么选：
- 「到点让运行时给一段答案 / 一条通知」→ 用 `/scheduled`。
- 「到点给组织派一张有工作区、执行器、审批门禁的任务」→ 走 `org_goals` API（目前没有控制台）。

明确不做（6.14 只澄清，不迁移）：
- 不把 goal 搬进 `/scheduled`，也不把未过门的 prompt 答案伪装成 org task；
- 不删 `CronOrgScheduler`/`org_goals`（F5.3 目标模板测试仍在钉，删除是另一个决策）；也不像 6.12 的 apollo 面那样加开关——空表时它只每 60s 扫一次空表；
- 历史 handoff 的 P4-01 段写过「定时任务要产出可读可审的看板卡、不复用 cron 的 goal」——P4-03 已改成「定时任务直接让运行时回答、不建卡」，真实边界以本节为准（handoff 已补后注）。
- 守卫：`/scheduled` 页面导语用「API-only, no console」描述 goal 调度器而**不写它的路由字面量**——`tests/operator-surface-coverage.test.ts` 会把页面里出现的 `/api/v1/org/goals` 字样判成「控制台驱动了这条写路由」；`tests/scheduled-trigger-console.test.ts` 的边界用例同时钉住「导语含边界说明」与「导语不含该路径」。
