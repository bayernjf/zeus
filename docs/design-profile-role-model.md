# Profile 角色模型（Runtime / Profile / Position）

> 状态：**已被取代（2026-12-14）**。术语已由 [design-org-model.md](design-org-model.md) 重构：employee=员工、profile=设定、role=业务职务、team=团队、authority=管理权限、reportTo=汇报链。本文仅作历史记录保留，不再作为规范依据。
> 性质：历史文档。
> 关系：[design-board.md](design-board.md) 管看板状态机与运行；[design-org.md](design-org.md) 管组织、部门与岗位；[design-executor-protocol.md](design-executor-protocol.md) 管执行握手。

## 一、结论

zeus 默认且唯一可派单的主体是 **Profile（角色）**。

Runtime 只是 Profile 的执行底座；Position 是角色的组织岗位；Team 是角色之间的协作图。任何绕过 Profile 直接指派 runtime 的路径都是缺陷，不是“快捷方式”。

```
Runtime（本机 Agent Harness）
  └── Profile（角色；1 个 runtime 可建 N 个角色）
        ├── Position（岗位；1 个角色可挂 N 个岗位）
        └── Team membership（角色可加入多个 Team）
```

## 二、术语与边界

| 术语 | 定义 | 明确不是什么 |
|---|---|---|
| Runtime | 本机安装并可被 zeus 调用的 Agent Harness，例如 Codex、Claude Code、codebuddy、doubao、OpenCode、Pi。由 `src/execution/apollo/agent-runtime/runtime-registry.ts` 发现，带 `verified / candidate / experimental / unsupported` 状态。 | 不是角色；不是可指派对象；不能被看板、CLI、nudge 或 HTTP 直接选为负责人。 |
| Profile | **角色**。在某个 runtime 之上声明角色说明、系统提示词、技能、模型参数与工具权限。字段见 `src/execution/apollo/agent-runtime/profiles.ts`。 | 不是 runtime 的别名；不是“运行时配置副本”；不是岗位。 |
| Position | **岗位**。角色在某个组织/部门中的落位，承载职责、岗位工具权限、凭据引用、决策级别与预算。字段见 `src/core/org/types.ts` 的 `Position`。 | 不是角色本身；不能脱离 Profile 执行；不能让权限越过 Profile。 |
| Team | 角色协作图：成员、交接边、最终交付角色、团队预算。字段见 `src/execution/apollo/agent-runtime/teams.ts`。 | 不是执行单元；不能把 Team 直接作为看板负责人；不产生独立运行。 |
| AgentRole | **历史遗留模型**（`src/execution/apollo/agent-runtime/roles.ts`）。它和 Profile 争夺“角色”语义，不属于目标架构。 | 不是第二个角色层；不得新增写入；必须合并进 Profile 或删除。 |
| Assignment | 看板卡上的负责人引用，指向一个 Profile 或一个 Position。 | 不是 runtime 引用；不是命令名。 |

### 2.1 Runtime

Runtime 提供三类东西：

1. **可执行性**：CLI 路径、argv 形状、非交互运行能力、流式/结构化输出能力；
2. **默认配置**：默认模型、默认工具映射、默认环境；
3. **能力上限**：这个 CLI 原生能表达的工具与审批能力。

Runtime 的职责到“能力上限”为止。它不携带角色说明，不携带组织岗位，不携带业务职责。一个 runtime 可以被多个 Profile 复用，这是正常形态，不是重复建设。

### 2.2 Profile = 角色

Profile 是唯一承载“角色”语义的实体。最小字段：

| 字段 | 作用 |
|---|---|
| `id` | 稳定标识，可被卡片引用（目标引用形式 `@role:<profileId>`）。同一 runtime 下可建多个 Profile，id 不得冲突。 |
| `name` | 角色名，人类可读。 |
| `description` | 角色说明：这个角色负责什么、不负责什么。 |
| `baseAgentId` | 角色所基于的 runtime id。创建时必须指向已知且 `verified` 的 runtime。 |
| `overrides.systemPrompt` | 角色行为约束与工作方法。 |
| `overrides.model / temperature / maxTokens` | 角色级模型参数；缺省继承 runtime。 |
| `overrides.env` | 角色级非敏感环境变量；不得放密钥。 |
| `overrides.command` | 仅允许单一路径的可执行文件覆盖；不得携带参数。用于 vendor 安装目录等 PATH 外场景。 |
| `overrides.allowedTools / blockedTools` | 角色级工具白名单/黑名单，只能在 runtime 能力内收窄。 |
| `skills`（目标字段） | 角色声明的技能 id 列表；运行时由上下文装配注入技能输入。当前版本尚未落这个字段，技能暂时写在 `systemPrompt` 与 `allowedTools` 中；后续新增时不得再引入第二个角色实体。 |

约束：

- **一个 runtime 可以建任意多个 Profile**；Profile 之间靠 `id` 区分，不靠 runtime 名区分。
- Profile 的 `baseAgentId` 只回答“跑在哪个 CLI 上”，不回答“这个角色是谁”。
- Profile 可以没有岗位（未落编），但一旦被派单，执行层必须能解析出岗位；解析规则见 §四。
- Profile 被禁用或 base runtime 不再可用时，派单必须 fail-closed，不得回退到 runtime 直跑。

### 2.3 Position = 岗位

Position 是角色的**编制席位**，不是岗位类别，也不是职级。一个 Position 只绑定一个 Profile。

字段：

| 字段 | 作用 |
|---|---|
| `organizationId / departmentId` | 属于哪个组织、哪个部门。 |
| `name / responsibilities` | 岗位名与职责说明。 |
| `requiredSkills` | 岗位要求的技能；用于匹配，不替代 Profile 的技能声明。 |
| `allowedTools` | 岗位允许调用的工具；必须包含 `apollo:run-<profileId>` 才能派发该角色。 |
| `credentialRefs` | 岗位可解析的凭据引用；只存引用，不存密钥值。 |
| `decisionScope` | 该岗位可自主决策的最高级别（D0–D3）。 |
| `budget` | 单次运行的成本/Token 上限。 |
| `profileId`（目标字段） | 绑定的角色 id。一个岗位恰好绑定一个 Profile；一个 Profile 可被多个岗位绑定。当前实现仍叫 `agentId`，见 §六。 |

约束：

- 岗位不能扩大权限，只能收窄；权限合成见 §三。
- 岗位未绑定 Profile 时不可派发。
- 岗位的 `allowedTools` 必须显式包含 `apollo:run-<profileId>`；缺失时执行层拒绝，不得用 runtime 名兜底。

### 2.3.1 岗位类别与席位：两个软件工程师怎么放

“软件工程师”是**岗位类别/职级**，不是 Position。两个软件工程师是**两个席位**：

```
岗位类别：软件工程师
  ├── Position seat-1（软件工程师 A）→ Profile engineer-a（base codebuddy）
  └── Position seat-2（软件工程师 B）→ Profile engineer-b（base codebuddy）
```

也就是说：

- 两个工程师各自有独立的 Profile（能力、提示词、工具权限可以不同，也可以相同）；
- 两个 Profile 各自绑定一个独立的 Position；
- 两个 Position 可以同名（都叫“软件工程师”），但 id 不同；UI 可按名称分组，派单仍按 Position id；
- 一个 Profile 可以绑定多个 Position（同一角色在多个部门/席位复用），但**一个 Position 不能绑定多个 Profile**。

不采用 `Position.profileIds[]` 的原因：

1. `allowedTools`、`decisionScope`、`budget`、`credentialRefs` 都是岗位级属性。一个岗位挂两个 Profile 会让两个人共享同一份预算、凭据与决策级别，无法按人隔离。
2. 卡片派单会失去确定性：同一岗位下两个 Profile，执行时必须再选一个，等于把歧义藏进运行时。
3. 审计无法回答“这次是谁做的”：`positionId` 必须能唯一落到 `profileId`。

如果未来需要“岗位类别”这一层，新增一个只用于分组/报表的 `jobFamily` 或 `title` 字段，不改变 `Position ↔ Profile` 的一对一绑定。

### 2.4 Team

Team 是角色协作图，成员是 Profile，不是 runtime，也不是 Position：

- `roleIds` 必须是 Profile id 列表（目标契约）；
- `handoffs` 描述角色之间的交接边；
- `ownerRoleId` 指向最终交付角色；
- `budget` 是团队级上限；
- Team 不产生独立运行，不改变单张卡的负责人语义。

当前 `AgentTeam.roleIds` 仍指向历史 `AgentRole` id，属于迁移遗留，见 §六。

## 三、权限合成：只能收窄，不能扩张

一次运行的有效权限按以下顺序取交集：

```
runtime 能力上限
  ∩ Profile.allowedTools（扣除 Profile.blockedTools）
  ∩ Position.allowedTools
  ∩ Position.decisionScope / Position.budget / Position.credentialRefs
```

规则：

1. 任何一层没有授予的能力，最终都不可用；
2. Profile 不能把 runtime 不支持的工具“声明出来”；
3. Position 不能把 Profile 已禁止的工具“加回来”；
4. 凭据只在 Position 层授予，Profile 的 `env` 不得承载密钥；
5. 发生冲突时 fail-closed，并在审计记录中写明是哪一层拒绝。

## 四、派单与执行路径

### 4.1 引用形式

| 语义 | 目标引用 | 兼容期现状 |
|---|---|---|
| 角色 | `@role:<profileId>` | `@agent:<profileId>`（历史命名，读兼容） |
| 岗位 | `@position:<positionId>` | `@role:<positionId>`（历史命名，读兼容） |
| runtime | **禁止** | `@agent:<runtimeId>` 必须返回 400 或在执行层 blocked |

对象形式 `{type,id}` 与字符串形式走同一套校验，不得出现“对象形式绕过参与者校验”的旁路。

### 4.2 解析顺序

```
卡片 assignee
  → 解析为 Profile（若 assignee 是 Position，则取 Position.profileId）
  → 解析 Position：
       assignee 是 Position：直接使用该岗位
       assignee 是 Profile：找已绑定该 Profile 的岗位；
                            没有则按 §4.3 为该 Profile 建默认岗位
  → 校验 Position.allowedTools 含 apollo:run-<profileId>
  → 创建 org task：
       payload.profileId = profileId
       payload.roleId   = positionId
  → executor 通过 Profile 解析 baseAgentId 与 overrides
  → spawn 对应 runtime CLI
```

执行记录必须能回答三个问题：

- 这张卡派给了哪个角色（`profileId`）；
- 这个角色落在哪个岗位（`positionId`）；
- 实际跑在哪个 runtime（`baseAgentId`）。

只记录 runtime 名、不记录 profileId 的执行记录不合格。

**多席位消歧**：同一个 Profile 绑定多个 Position 时，卡片必须用 `@position:<positionId>` 指定席位；执行层不得取第一个匹配项，必须报 400 或 blocked，要求操作者选岗位。只有 Profile 恰好绑定一个 Position 时才允许自动解析。

### 4.3 默认岗位

Profile 首次被派单且没有任何岗位绑定时，允许为该 Profile 建一个默认岗位：

- 岗位名 = Profile 名；
- `allowedTools = ['apollo:run-<profileId>']`；
- `decisionScope = D2`；
- 取第一个组织、第一个部门；没有部门则建 `board` 部门；
- 幂等：已有岗位时不再创建。

**该规则只适用于 Profile，不适用于 runtime。** 不得因为“这个 CLI 装了但没岗位”就为 adapter 自动建岗。

## 五、HTTP / CLI / UI 契约

### 5.1 Profile

```http
POST /api/v1/apollo/profiles
{
  "name": "代码审核员",
  "baseAgentId": "doubao",
  "description": "只读 diff，输出阻塞问题与建议",
  "id": "reviewer-doubao",
  "overrides": {
    "systemPrompt": "只审查 diff，不修改文件。",
    "allowedTools": ["Read", "Grep"],
    "blockedTools": ["Write", "Edit", "Bash"]
  }
}
```

- `baseAgentId` 必须是已知且 `verified` 的 runtime；
- `id` 可选；显式 id 冲突时报错，不静默加后缀；不填时按名称派生，派生冲突按 `-2`、`-3` 递增；
- Profile 是角色，不是 runtime 的附属配置。

### 5.2 参与者列表

`GET /api/v1/board/participants` 只能返回两类：

```json
{
  "participants": [
    { "type": "role", "id": "reviewer-doubao", "name": "代码审核员", "baseAgentId": "doubao" },
    { "type": "position", "id": "pos:tier0-review", "name": "代码审核岗" }
  ]
}
```

兼容期可能仍返回 `type: "agent"` 表示 Profile、`type: "role"` 表示 Position；新写入必须使用目标语义，读路径保留别名。

### 5.3 建卡与改卡

- `POST /api/v1/board/tasks`：
  - `assignee` 为 `@role:<profileId>` 或 `@position:<positionId>`；
  - `assignee` 为 `@agent:<runtimeId>` → 400，错误信息必须包含 “create a role based on it”；
  - 对象形式同样拒绝。
- `PATCH /api/v1/board/tasks/:id`：同一校验。
- `POST /api/v1/board/tasks/:id/run`：执行前再次校验；即使历史卡残留 runtime 引用，也不得回退直跑。

### 5.4 卡片展示：负责人 + base runtime 两层

卡片必须同时显示两层信息，不能因为禁止 runtime 直派就把 runtime 从界面上删掉：

1. **负责人**：角色的名字（Profile.name）；当前实现若是岗位，则显示岗位名，并可附加其绑定的 Profile 名。负责人永远不是 runtime。
2. **所属 Agent Harness**：该角色基于哪个 runtime，取 `Profile.baseAgentId`。未运行时从 Profile 解析；运行后以执行记录中的实际 runtime 为准。

看板上的绿色 `↗ <runtime>` 标签就是第二层，保留它：它回答“这个角色实际跑在哪个 CLI 上”，是执行事实，不是可选的负责人。允许并鼓励在负责人胶囊里同时显示 `角色名 · baseAgentId`，但 runtime 不能单独成为负责人胶囊。

禁止的两种极端：

- 把 runtime 当负责人（历史缺陷）；
- 为了表示“禁止 runtime 直派”而把 base runtime 从卡片上删掉（丢失执行事实）。

### 5.4 CLI 与 nudge

- `zeus board task new --assignee` 只接受角色/岗位引用；拒绝 runtime。
- nudge 建卡下拉只消费 `GET /api/v1/board/participants`，不得在扩展侧维护第二份 runtime 列表。
- 看板与 nudge 的空态文案必须指向“到运行时页基于 CLI 建角色”，不能写“还没有可指派的对象”。

## 六、遗留与迁移约束

目标架构只保留 Profile 一个角色实体。以下三项是历史遗留，必须按顺序迁走：

### 6.1 `AgentRole` 合并进 Profile

`AgentRole` 当前有 `acceptanceCriteria`、`runtimePolicy`、`budget` 等字段，和 Profile 的 `systemPrompt`、`allowedTools/blockedTools` 重叠。

迁移规则：

1. 新代码不得再写 `AgentRole`；
2. 把 `acceptanceCriteria` 并入 Profile 的验收说明或 `overrides.systemPrompt`；
3. 把 `runtimePolicy.approvalMode` 并入 Profile 的工具策略/审批策略；
4. 把 `budget` 下沉到 Position（岗位预算）或保留为 Profile 默认预算；
5. 数据迁完后删除 `/api/v1/apollo/roles` 与 `AgentRole` store。

### 6.2 `Position.agentId` → `Position.profileId`

当前 `Position.agentId` 是裸字符串，可以塞 adapter id、Profile id 或历史 AgentRole id。这是“runtime 直派”能混进来的根因。

迁移规则：

1. 新写入字段改为 `profileId`，校验必须存在且为 Profile；
2. 存量岗位按 `agentId` 反查 Profile；查不到时创建对应 Profile 再绑定，不得保留 adapter 绑定；
3. 执行层只读 `profileId`；读到 adapter id 时 fail-closed；
4. 迁移完成后删除 `Position.agentId`。

### 6.3 引用前缀迁移

当前 `@agent` 表示 Profile、`@role` 表示 Position，语义与本文相反。

迁移规则：

1. 新写入使用 `@role:<profileId>` / `@position:<positionId>`；
2. 旧引用保留只读别名，避免历史卡无法打开；
3. 历史卡重跑前必须迁移到新引用，不得按旧前缀回退到 runtime；
4. 迁移完成后删除 `@agent` 作为角色引用的语义，只保留“拒绝 runtime”的错误提示。

### 6.4 Team 成员迁移

`AgentTeam.roleIds` 从 `AgentRole` id 迁到 Profile id；迁移期间不得新增指向 adapter 的 Team 成员。

## 七、反模式清单（评审直接拒绝）

- 看板负责人下拉出现 runtime 名（codebuddy、doubao、codex…）；
- nudge / CLI / HTTP 接受 `@agent:<runtimeId>`；
- `ensurePositionForAgent` 为 adapter 自动建岗；
- HTTP 对象形式 assignee 绕过参与者校验；
- 新增 `AgentRole`、`Team.roleIds` 指向 adapter、或任何第三个“角色”实体；
- 用一个 Position 绑多个 Profile（共享预算、凭据与决策级别）；
- Profile 绑定多个 Position 时，执行层取第一个匹配项而不要求显式岗位；
- 把岗位类别/职级直接当成 Position，导致同一“软件工程师”只能放一个人；
- 用 runtime 名当岗位名，制造“看起来像角色”的假象；
- 为了表示“禁止 runtime 直派”而把 base runtime 从卡片上删掉；
- Profile 的 `allowedTools` 比 runtime 能力更宽；
- Position 的 `allowedTools` 把 Profile 已禁止的工具加回来；
- 执行记录只记 `runtimeId`，不记 `profileId` / `positionId`。

## 八、验收标准

1. `GET /api/v1/board/participants` 不出现任何 runtime id；Profile 以角色形式出现，Position 以岗位形式出现。
2. `POST /api/v1/board/tasks` 传 `@agent:codebuddy` 返回 400；对象形式 `{type:"agent", id:"codebuddy"}` 同样 400。
3. `POST /api/v1/board/tasks/:id/run` 对历史 runtime 卡返回 blocked，不 spawn CLI。
4. 同一 runtime 建两个 Profile，两张卡分别派给两个 Profile，执行记录能区分 `profileId`，且各自 `baseAgentId` 相同。
5. Position 绑定 Profile 后，缺少 `apollo:run-<profileId>` 的岗位拒绝派发。
6. 两个“软件工程师”= 两个 Position、两个 Profile；一个 Position 不能绑定两个 Profile。
7. 同一 Profile 绑定两个 Position 时，`@agent:<profileId>` 派单必须报“多个岗位，需指定 @role:<positionId>”，只有 `@role:<positionId>` 能执行。
8. Team 的 `roleIds` 全部是 Profile id；不存在 adapter id。
9. 卡片同时显示负责人（角色/岗位）与其 base runtime；绿色 `↗ <runtime>` 标签保留，且 runtime 不能作为负责人被选中。
10. 代码库中不再有新增的 `AgentRole` 写入路径；迁移完成后旧路由删除。

## 九、与其他文档的关系

| 文档 | 负责 |
|---|---|
| 本文 | Runtime / Profile / Position / Team 的身份与派单语义；权限收窄规则；迁移约束。 |
| [design-board.md](design-board.md) | 看板六态、卡片存储、运行与同步。 |
| [design-org.md](design-org.md) | 组织、部门、岗位编制与组织 API。 |
| [design-executor-protocol.md](design-executor-protocol.md) | 执行器握手、结果回传、审计。 |
| [design-context-engineering.md](design-context-engineering.md) | 技能输入装配与上下文预算。 |
| [handoff.md](../handoff.md) | 实施进度、迁移完成度、待办。 |
