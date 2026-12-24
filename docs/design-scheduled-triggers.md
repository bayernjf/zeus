# 定时任务触发模型 v2（scheduled triggers）

状态：v1（2026-12-24 首批落地）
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
| 任务级 | `triggerKind` | `schedule` \| `event` | 这条任务**被什么**触发 |
| 运行级 | `run.trigger` | `schedule` \| `manual` \| `event` | **这一次**运行是怎么来的 |

`manual` 永远是运行级：手动跑一次不能改变任务自己的触发类型，也不占用窗口键。

### 2.2 触发类型

- `schedule`：v1 行为不变。本机墙上时间到点、每窗口一次、错过不补跑。
- `event`：等一个领域事件。已实现 `board.task.review`（看板卡片进入「待评审」列）与 `board.task.done`（看板卡片进入「完成」列）。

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

事件来源只负责**发**，不负责匹配、不负责跑。首批的来源是看板：

- `BoardService.move` / `BoardService.setStatus` 是看板改列的两条路径，都经过一个私有写入点；
- 卡片进入 `in_review` 时发出 `board.task.review`，进入 `done` 时发出 `board.task.done`，载荷带卡片号、标题、组织；
- 看板模块**不导入**定时任务模块：它只调用注入进来的回调（依赖倒置，和看板读花名册的方式一致）。

## 三、运行与失败语义

- 事件到达即触发，不等下一次 30 秒扫描（扫描是给 `schedule` 用的）。
- 成功：写一行 run（`trigger='event'`），`last_fired_key` 记事件键。
- 失败：同样写一行 run，带 `failure_kind`（复用 `classifyRunFailure` 的八类），并写 `last_error`。**失败不重放**：事件触发是「至多一次」，重试由操作者手动跑。
- 来源路径不被拖慢：事件触发是 detached 的，跑多久都不影响看板写列的响应。
- 一条事件可以匹配多条任务，每条各跑一次（没有全局节流；节流是将来另一个话题）。

## 四、边界（明确不做）

1. **尽力而为，不是队列**。事件到达与运行开始之间进程崩溃，这次事件就丢了，不补跑。这与 `schedule`「错过不补跑」是同一套诚实语义：本地优先的系统不假装自己能保证投递。想要不丢，就用 `schedule` 或手动。
2. **事件目录目前只有两个事件**。`board.task.review` 与 `board.task.done` 之外的事件名一律拒绝（400），不留「以后再说」的占位。目录刻意保持封闭：加一个事件等于加一条注册表项 + 看板映射 + 测试。
3. **入站 webhook 不在本批**。将来做的时候注意方向：`decision-webhooks` 是**出站**投递（决策结果通知出去），本设计的事件触发是**入站**（外部把活递进来），两套东西不能互相复用投递器，也不能共用一个名字。
4. **事件触发没有节假日/时区概念**。它不看墙上时间，`timezone`/`weekdays`/`skipHolidays` 对事件任务无意义。
5. **组织隔离**：事件带 `organizationId` 时只有同组织的任务响应；不带组织的事件（如未来的全局事件）会匹配所有组织。

## 五、数据与迁移

- `scheduled_prompts` 加两列：`trigger_kind`（TEXT，NOT NULL，默认 `'schedule'`）、`event_name`（TEXT，可空）。迁移 `0039_scheduled_prompt_triggers`。
- 旧行不需要回填：默认就是 `'schedule'`，行为不变。
- `scheduled_prompt_runs.trigger` 是 TEXT 且无 CHECK 约束，`'event'` 直接落库；读取时按白名单归一（`manual` / `event` / 其余按 `schedule`）。
- 事件任务不写 `hour_local`/`minute_local`（列是 NOT NULL，写 0/0）；`nextRunAt` 对事件任务恒为 `undefined`，控制台据此隐藏时间字段。
- 运行生命周期另有两列（迁移 0040）：run 行的 `status`、任务行的 `running_since`，见第六节。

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

### 6.4 同一任务同时只跑一个

真机验证时撞到的一件事：事件触发和手动「立即运行」撞在一起，两个运行时都被唤起，而 **CLI 自己会排队**——后一个等了约 100 秒才拿到答案。操作者要等两份自己没要过的答案，而且完全看不出在等什么。

所以每个任务同时只允许一个 fire（`scheduled-fire-guard.ts`）：

- **手动跑**：任务在跑 → 直接 409 `SCHEDULED_PROMPT_RUNNING`（"这个任务正在跑，等它结束再手动跑一次"），不排队、不静默等待。
- **定时**：任务在跑 → 这一轮跳过，**窗口仍然开着**，下一个 tick（30 秒后）自然会补上——定时路径自愈。
- **事件**：任务在跑 → 这次发生被**丢弃**（不写 run、不消费事件键），结果里有 `skipped` 计数，dispatcher 的日志会报。事件不排队、不重放。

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
