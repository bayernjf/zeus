# 组织模型 · 阶段二实现与迁移规格

> 状态：**现行 · v1.0（2026-12-14）**
> 性质：实现规格。本文定义阶段二的落码范围、目标数据模型、迁移映射与验收标准；语义模型见 [design-org-model.md](design-org-model.md)（阶段一），实施进度只记 [handoff.md](../handoff.md)。
> 范围：**核心执行路径迁移**。清旧收尾（删除旧表/旧路由/旧 JSON store）属阶段三，不在本文展开。

## 一、目标

把看板 → 派单 → 执行 → 并发这条链路切到新语义：

1. **employee 是唯一参与者/负责人主体**（agent + human 平级）；
2. **profile 挂到 employee（1:1）**，`role / skills / runtime / concurrency` 落到 profile；
3. 派单与执行从「Profile / Position」切到「employee + profile.runtime」；
4. 并发单位从 Position 换成 **employee**，agent 默认并行；
5. `authority` / `reportTo` 字段落地（数据层 + 校验，完整授权流后置）；
6. **支持多 org**：每个 org 是隔离边界（team / employee / 看板 / 任务按 org 隔离），runtime 全局共享。

## 二、现状盘点（要动的面）

| 面 | 现状 | 位置 |
|---|---|---|
| 角色模型 | `AgentProfile`（id/name/baseAgentId/overrides） | `src/execution/apollo/agent-runtime/profiles.ts` |
| 历史角色 | `AgentRole`（baseAgentId/profileId/acceptanceCriteria/runtimePolicy/budget） | `src/execution/apollo/agent-runtime/roles.ts` |
| 角色模板 | 预置 `roleTemplates`（architect/implementer/reviewer/tester/…） | `src/execution/apollo/agent-runtime/role-templates.ts` |
| 团队 | `AgentTeam`（roleIds 指 AgentRole） | `src/execution/apollo/agent-runtime/teams.ts` |
| 组织层级 | `Organization → Department → Position` | `src/core/org/types.ts` |
| Profile 存储 | JSON 文件 `data/agent-profiles.json` | `src/execution/apollo/store/profiles-store.ts` |
| Team/Role 存储 | JSON 文件 `data/agent-teams.json` / roles store | `src/execution/apollo/store/teams-store.ts`、`roles-store.ts` |
| org 存储 | SQLite：`organizations / departments / positions / org_tasks` | `src/core/persistence/schema.ts` |
| 看板卡片 | `BoardTask.assignee` 四类 `human/agent/role/team`；`dependsOn` | `src/board/model.ts` |
| 参与者投影 | `participantsFromPositions` 输出 agent(Profile) + role(Position) | `src/board/participants.ts` |
| 派单校验 | `resolveAssignable` / `positionForTask`；多席位消歧 | `src/board/service.ts` |
| 执行 | `ensurePositionForAgent` / `requirePosition`；自动建岗 | `src/board/exec.ts` |
| 并发 | `TaskWorker` 按 `positionId` 分桶、桶内串行 | `src/core/org/task-worker.ts` |
| HTTP | org 的 `organizations/departments/positions/assign-agent`；apollo 的 `profiles/roles/teams`；board 的 `participants/tasks` | `src/http/org-v1.ts` 等 |

**核心矛盾**：Profile/Team/Role 存在 JSON 文件，Organization/Department/Position 存在 SQLite，两套存储互相不认；`org_tasks.position_id` 是「按岗位串行」的根因。

## 三、目标数据模型

### 3.1 organizations（改造）

新增两列：

- `code`：TEXT，3 个字母（工号前缀，如 `bay` / `tst`）；org 内固定、**全局唯一**。
- 员工工号序号计数器（用于 staffId 单调递增，软停用占号不重用）。

一个 zeus 实例可有多个 org；team / employee / 看板 / 任务都归属某个 org。runtime 不归属 org，全局共享。

### 3.2 teams（新表）

```
teams(
  id TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL,
  name TEXT NOT NULL,
  name_norm TEXT NOT NULL,          -- 归一化后，用于唯一索引
  description TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  FOREIGN KEY (organization_id) REFERENCES organizations(id)
);
UNIQUE (organization_id, name_norm)   -- team 名 org 内唯一
```

### 3.3 employees（新表）

```
employees(
  id TEXT PRIMARY KEY,               -- 内部主键
  organization_id TEXT NOT NULL,
  team_id TEXT,                      -- 单归属 team（agent 建角色时必填；human 可后挂）
  staff_id TEXT NOT NULL,            -- <orgCode><序号>
  name TEXT NOT NULL,
  name_norm TEXT NOT NULL,           -- trim + lowercase + NFC
  type TEXT NOT NULL,                -- 'agent' | 'human'
  authority_json TEXT NOT NULL,      -- { org: 'owner'|'admin'|null, team: 'lead'|'member' }
  report_to TEXT,                    -- 引用 employees.id，可空；根是 owner
  status TEXT NOT NULL DEFAULT 'active',  -- active | disabled（软停用）
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  FOREIGN KEY (organization_id) REFERENCES organizations(id),
  FOREIGN KEY (team_id) REFERENCES teams(id),
  FOREIGN KEY (report_to) REFERENCES employees(id)
);
UNIQUE (organization_id, staff_id)
UNIQUE (organization_id, name_norm)  -- 员工名册：org 内 name 唯一（跨 team、跨 agent/human）
```

约束：`reportTo` 不能自指、不能成环；`authority.org='owner'` 每个 org 恰好一个。

### 3.4 employee_profiles（新表，与 employee 1:1）

```
employee_profiles(
  employee_id TEXT PRIMARY KEY,
  role TEXT,                         -- 业务职务（干什么的）
  skills_json TEXT NOT NULL DEFAULT '[]',  -- 技能 id 列表，挂 skill registry
  runtime_id TEXT,                   -- 仅 agent：基于哪个 Agent Harness
  system_prompt TEXT,                -- 仅 agent
  model TEXT, temperature REAL, max_tokens INTEGER,  -- 仅 agent
  allowed_tools_json TEXT, blocked_tools_json TEXT,  -- 仅 agent
  budget_json TEXT,                  -- 仅 agent：单次运行成本上限
  concurrency INTEGER NOT NULL DEFAULT 2,  -- 仅 agent：同时可跑几张卡，范围 1–5
  contact_json TEXT,                 -- 仅 human：邮箱/电话
  bio TEXT,                          -- 仅 human：简介
  updated_at TEXT NOT NULL,
  FOREIGN KEY (employee_id) REFERENCES employees(id)
);
```

### 3.5 org_tasks（改造）

- 删除 `position_id`，新增 `employee_id TEXT`（执行主体）；保留 `assigned_agent_id` 作运行期实际 adapter 记录。
- `TaskWorker` 分桶键改为 `employee_id`，桶内并发取该 employee 的 `profile.concurrency`（缺省 2）。

### 3.6 预置 role 模板

复用现有 `roleTemplates`，把「Role 模板」的语义迁到「employee 的 profile.role 模板」：建 agent employee 时可选一个 role 模板，带入默认 skills 与工具策略；模板只做预填，不生成独立实体。

### 3.7 board_tasks（改造）

- 新增 `organization_id TEXT NOT NULL`：**每张卡归属一个 org**（当前代码没有独立 board 实体，看板即 board_tasks 集合；若将来引入 board 实体，再让 board 归属 org、卡继承）。
- 参与者列表、派单校验、执行都以卡片的 org 为作用域，跨 org 不可见。

## 四、迁移映射

> **实际存量（2026-12-14 实测）**：`data/agent-profiles.json` / `data/agent-teams.json` 不存在（无 Profile/Team 存量）；真实数据在 SQLite：1 个 org、1 个部门、4 个岗位、30 条 org_tasks、16 张卡，岗位 `agent_id` 全是裸 runtime（auriga/codebuddy/doubao）。因此**真正要迁的是 Position → employee**，下表 JSON 映射仅作字段对齐参考，不产生数据迁移。

| 旧 | 新 |
|---|---|
| `AgentProfile.name` | `employees.name` |
| `AgentProfile.id` | 内部 id 或 staffId（引用统一走 name / staffId） |
| `AgentProfile.baseAgentId` | `employee_profiles.runtime_id` |
| `AgentProfile.overrides.systemPrompt/model/temperature/maxTokens` | `employee_profiles` 同名字段 |
| `AgentProfile.overrides.command` | `employee_profiles.runtime_id` 的命令覆盖（保留单路径约束） |
| `AgentProfile.overrides.allowedTools/blockedTools` | `employee_profiles.allowed_tools_json/blocked_tools_json` |
| `AgentRole.budget` | `employee_profiles.budget_json` |
| `AgentRole.acceptanceCriteria / runtimePolicy` | 并入 profile.systemPrompt 或工具策略 |
| `AgentTeam`（roleIds 指 AgentRole） | `teams` + 成员关系（employee 的 `team_id`） |
| `Position` | 删除；组织挂载由 `teams` 承接 |
| `Department` | 删除；由 `teams` 承接 |
| `BoardTask.assignee`（agent=Profile / role=Position） | `BoardTask.assignee`（human / agent=employee） |
| `org_tasks.position_id` | `org_tasks.employee_id` |
| `board_tasks`（无 org 列） | `board_tasks.organization_id`（卡归属 org） |

### 4.1 org 初始化与存量迁移

- **org:tier0-daily（现有，测试）**：原地升级为测试 org，`code=tst`；4 个岗位按「1 runtime = 1 employee」合并为 3 个 agent employee（auriga / codebuddy / doubao），「文档部」迁为 team。
- **bay（正式）**：新建 org，`code=bay`，初始建一个 human owner employee（当前用户）。
- **30 条历史 org_tasks**：保留只读，`position_id` 旧列不动，新任务才写 `employee_id`；历史卡可打开，不强行改写。
- **skill registry**：阶段二后置，`skills_json` 先留空，不建 registry 表。

## 五、HTTP 契约

### 5.1 新增 employee / team 面

多 org 下，org 面路由统一以 `?org=<orgId>`（或 `/org/:orgId`）携带作用域；缺省时用当前请求的默认 org。

```http
POST   /api/v1/org/teams?org=<orgId>      # { name, description? }  → 建 team（org 内名唯一）
GET    /api/v1/org/teams?org=<orgId>      # 列出 org 下 team
PATCH  /api/v1/org/teams/:id              # 改名/改描述（改名查重）

POST   /api/v1/org/employees?org=<orgId>  # 建 employee：{ name, type, teamId?, profile? }
GET    /api/v1/org/employees?org=<orgId>  # 列出 employee（可按 team 过滤）
PATCH  /api/v1/org/employees/:id          # 改 name/authority/reportTo/status/profile
```

建 agent employee 时 `teamId` 必填；profile 里 `runtime_id` 必填且须指向已安装 harness。建 human employee 时 profile 只收 `role/contact/bio`。

### 5.2 看板参与者

`GET /api/v1/board/participants?org=<orgId>` 只返回该 org 内的两类：

```json
{ "participants": [
  { "type": "human", "id": "<staffId>", "name": "…" },
  { "type": "agent", "id": "<staffId>", "name": "…", "baseAgentId": "<runtimeId>" }
] }
```

不再出现 Position（`type:"role"`）、不再出现裸 runtime；跨 org 的 employee 不返回。

### 5.3 派单引用

- `assignee` 用 **姓名（name）** 或 `@<staffId>` 引用 employee；
- 保留旧 `@agent:` / `@role:` 前缀只读兼容，但语义统一为 employee 引用，且 runtime 裸 id 一律 400。

### 5.4 旧路由

`profiles / roles / departments / positions` 及 `positions/:id/assign-agent` 标记 deprecated，阶段三删除；阶段二先保留读路径避免历史卡打不开。

## 六、执行路径

```
卡片 assignee（employee）
  → 解析 employee（human 只参与 review，不启动 CLI）
  → agent employee：读 employee_profiles.runtime_id + overrides
  → 权限合成：runtime 能力 ∩ profile 工具策略 ∩ authority 决策上限（fail-closed）
  → 创建 org task，记录 employee_id + runtime_id
  → TaskWorker 按 employee_id 入池，桶内并发 = profile.concurrency
  → spawn runtime CLI
```

删除 `ensurePositionForAgent`（不再自动建岗）；`requirePosition` 改为 `requireEmployeeProfile`。执行记录必须能回答：派给了哪个 employee（staffId）、用了哪个 profile.runtime、实际跑在哪个 adapter。

## 七、实施步骤（阶段二内拆分子阶段）

- **2.1 数据层**：schema 新增 `teams / employees / employee_profiles`，`organizations` 加 `code` 与序号；`org_tasks` 加 `employee_id`；`board_tasks` 加 `organization_id`。写迁移 `0020_org_employee_model`。
- **2.2 参与者投影**：`participantsFromPositions` 改为 `participantsFromEmployees`，只出 human + agent(employee)。
- **2.3 派单/执行**：`resolveAssignable` / `requirePosition` 切 employee；`ensurePositionForAgent` 删除；执行解析走 `profile.runtime_id`。
- **2.4 并发**：`TaskWorker` 分桶键 `positionId → employeeId`，桶内并发取 `concurrency`。
- **2.5 校验**：唯一性（org 内 name/staffId/team 名）、reportTo 防环、authority 合法性、concurrency 范围 1–5。
- **2.6 迁移与初始化**：初始化 org（`tst` 原地升级 + 新建 `bay`）；4 个 Position 按「1 runtime = 1 employee」合并为 3 个 agent employee；「文档部」迁为 team；历史 org_tasks 保留 `position_id` 只读。

## 八、验收标准

1. `GET /api/v1/board/participants` 不出现 runtime、不出现 Position；只出现 human + agent(employee)。
2. 建 agent employee 缺 `teamId` 或 `runtime_id` 时报错；建 human 不收 runtime/skills。
3. org 内同名 employee、同名 team、同 staffId 均被拒；归一化后重名同样被拒。
4. `@agent:<runtimeId>` 派单返回 400，不 spawn CLI。
5. 同一 agent employee 连派多张卡，并行数受 `concurrency` 限制，超出部分排队；卡片 `dependsOn` 生效。
6. 执行记录含 `employee_id`（staffId）+ `runtime_id` + 实际 adapter。
7. `reportTo` 自指/成环被拒；`authority.org='owner'` 唯一。
8. 存量迁移：4 个 Position 收敛为 3 个 agent employee（auriga/codebuddy/doubao），30 条历史任务保留只读可打开。
9. 多 org 隔离：`tst` 与 `bay` 的 employee/team/卡片互不可见；`GET participants` 按 org 过滤，跨 org 不串。

## 九、风险与回滚

- **Position → employee 迁移**是主要风险：4 个岗位合并为 3 个员工会改变历史任务的执行主体语义；迁移前备份 `zeus.sqlite`（JSON store 无存量，无需迁）。
- **历史卡兼容**：`b-020`~`b-027` 等旧卡 assignee 仍是旧形状，读路径保留别名，跑前必须迁移，不得按旧前缀回退到 runtime 直跑。
- **常驻实例**：新代码落地前不重启；重启前确认迁移已执行、旧数据已落新表。（该实例当时在 8790，2026-12-15 端口整改后回到规范口 8787，见 P4-11。）
- **并发语义变化**：从「岗位串行」到「employee 池并行」，需补并发时序测试，防止同 repo 并行提交互相冲突。
