# 组织模型（org / team / employee / profile / role / skill / authority / reportTo）

> 状态：**现行 · v1.0（2026-12-14）**
> 性质：规范性文档。本文定义 zeus 的组织层级、员工、设定与权限语义；实现进度只记 [handoff.md](../handoff.md)。
> 取代：[design-profile-role-model.md](design-profile-role-model.md)（旧版把 Profile 当成“角色=员工”，术语已被本文化解）。

## 一、结论

zeus 的组织模型只有三层，且只有一个“成员/执行者”主体：

```
org（组织，可多个）
└── team（团队）
    └── employee（员工，最小单元，agent 或 human）
```

- **employee 是唯一主体**：`agent`（数字员工）与 `human`（真人）平级，都是员工。
- **profile 是员工的“设定”**，不是员工本身，也不是第二层角色。
- **role 是 profile 里的一个字段**，回答“干什么的”，是业务职务，不是权限角色。
- **runtime 只是 agent 的执行底座**，放在 profile 里，不是可派单对象。
- **authority 是管理权限**（owner/admin/lead/member），挂在 employee 上，不是新层级。
- **reportTo 是汇报链**，表达“谁对谁负责”，是树，不是权限。

## 二、层级总览

一个 zeus 实例可建**多个 org**，每个 org 是隔离边界：team / employee / 看板 / 任务都归属某个 org，彼此不可见。runtime（Agent Harness）是全局底座，不归属任何 org，可被各 org 的员工复用。

```
org（可多个，orgCode 全局唯一）
├── name
├── code                 —— 3 个字母，如 bay / tst（staffId 前缀，全局唯一）
└── team（name 在 org 内唯一）
    └── employee（单归属一个 team）
```

employee 字段：

```
employee
├── staffId   —— 工号：<orgCode><序号>，org 内唯一、永不改
├── name      —— 显示名：org 内唯一（跨 team、跨 agent/human）、可改
├── type      —— agent | human
├── teamId    —— 归属团队（单归属）
├── reportTo  —— 汇报给谁（可选；树形，根是 org owner）
├── authority —— 管理权限（org 级 + team 级）
└── profile   —— 设定，与 employee 1:1
```

## 三、术语表

| 术语 | 定义 | 明确不是什么 |
|---|---|---|
| org | 组织。一个 zeus 实例可有多个 org，每个 org 是隔离边界（team / employee / 看板 / 任务按 org 隔离）；orgCode 全局唯一。 | 不是项目；不对外提供多租户 SaaS。 |
| team | 团队。org 下的协作分组；成员是 employee。team 名在 org 内唯一。 | 不是执行单元；不直接当卡片负责人；不产生独立运行。 |
| employee | 员工。最小单元；`agent`（数字员工）或 `human`（真人），两者平级。 | 不是 runtime；不是 profile。 |
| profile | 员工的一份“设定”，与 employee 1:1。含 role、skills；agent 型还含 runtime、系统提示词、模型参数、工具权限、预算、并发。 | 不是员工本身；不是 runtime 别名；不是岗位。 |
| role | profile 里的字段，回答“干什么的”，是业务职务（如 TypeScript 开发工程师）。预置常见模板 + 可自定义，可带默认 skills。 | 不是权限角色；不是可派单实体；不是 employee。 |
| skill | 员工的技能。按 SKILL.md 目录规范（name + description frontmatter + instructions + 可选 scripts/references）；由 zeus 的 skill registry 管理，挂到 profile。 | 不是 MCP 工具；MCP 只是可选传输层。 |
| runtime | 本机安装的 Agent Harness（Codex / Claude Code / codebuddy / doubao / OpenCode / Pi…）。是 agent 的执行底座。 | 不是角色；不是员工；不能被看板/CLI/nudge/HTTP 直接选为负责人。 |
| authority | 管理权限：org 级 `owner`/`admin`，team 级 `lead`/`member`。 | 不是业务 role；不是汇报链。 |
| reportTo | 汇报链：指向直接上级 employee，形成树，根是 org owner。 | 不是权限；不携带放权语义。 |

## 四、employee 详细规则

### 4.1 唯一性（员工花名册）

在一个 org 内：

- `name` 唯一，且 **agent 与 human 统一命名空间**——跨 team 也不能重名。
- `staffId` 唯一。
- 重名判定按归一化：`trim` 空格 + 大小写不敏感 + Unicode 归一化（中文全角/半角、音调等算同一个）。

### 4.2 staffId（工号）

- 格式：`<orgCode><序号>`，如 `bay001`。
- `orgCode` 固定 **3 个字母**、**全局唯一**，建 org 时定。
- 位宽自适应：默认 3 位（`bay001`），员工超过 999 后，**新员工**自动用 4 位（`bay1000`）。
- **已发放工号永不改动**：扩位只影响之后新发的工号；历史卡片与审计引用不因扩位而断。

### 4.3 name vs staffId 分工

- `name`：给人看的名字，**可改**，负责“这个员工叫什么”。
- `staffId`：稳定身份标识，**不可改**，负责“系统里这个员工是谁”；引用、派单、审计都认它。

### 4.4 删除

员工**软停用**，保留历史引用，不物理删。

## 五、profile 与 role / skill

### 5.1 字段

| 字段 | 谁有 | 作用 |
|---|---|---|
| `role` | agent + human | 业务职务：干什么的；预置模板 + 可自定义；带默认 skills。 |
| `skills` | 仅 agent | 技能 id 列表；挂到 zeus skill registry；按 SKILL.md 规范。 |
| `runtime` | 仅 agent | 基于哪个 Agent Harness。 |
| `systemPrompt / model / tools / budget` | 仅 agent | 行为、模型参数、工具权限、单次运行预算。 |
| `concurrency` | 仅 agent | 同时可跑几张卡；默认 2，范围 1–5（上限可调）。 |
| 常用身份字段 | human | role、联系方式（邮箱/电话）、简介等；不过多，后续按需增加。 |

- human 的 profile **不含** runtime/skills/systemPrompt 等 agent 专属项。
- profile 与 employee **1:1**：一个员工一份设定；需要换设定就改这份 profile。

### 5.2 role 定位

- role 是**业务职务标签**，不是可派单实体；派单永远指向 employee。
- 预置几个常见 role 模板，选中可带入默认 skills，之后可手动改。
- role 与 authority 是两个正交维度：role 说“干什么”，authority 说“能管什么”。

### 5.3 skill 规范

- skill 采用 **SKILL.md 目录规范**：目录 + `SKILL.md`（YAML frontmatter 必填 `name`、`description`，正文 `Instructions` + 可选 `Examples`，可带 `scripts/`、`references/`、`assets/`）。
- zeus 侧建 **skill registry** 管理，挂到 employee 的 profile。
- MCP 只是可选的传输层（后续按需接 MCP skills 暴露），不改变 skill 格式。

### 5.4 runtime 位置

- runtime 放进 profile，且只有 agent 型需要；human 型不需要。
- runtime 只回答“这个数字员工跑在哪个 CLI 上”，不回答“这个员工是谁”。
- 一个 runtime 可被多个 agent employee 复用，且可跨 org（runtime 是全局底座，不归属任何 org）。

## 六、authority（管理权限，不是新层级）

authority 是挂在 employee 上的权限字段，不改变 human/agent 平级。分两级：

| 层级 | 权限值 | 能做什么 |
|---|---|---|
| org | `owner` | 建 org 的人，**每个 org 唯一**；管理本 org。 |
| org | `admin` | 建/管 team、employee、全局配置。 |
| team | `lead` | 审批该 team 的卡片、管 team 成员、看 team 预算/报告。 |
| team | `member` | 默认；干活、被 review。 |

- 一个 employee 单归属一个 team，其 team 级 authority 就是它在该 team 里的角色（lead / member）；org 级 authority 对该 org 全局生效。
- review 权限：owner/admin 可 review org 内所有卡片；lead 可 review 自己 team 的卡片；member 不能 review。
- **review 决策上限可配置**：默认 D3 及以上强制升级到 owner，避免数字员工替你做了不可逆的高风险决定。

## 七、reportTo（汇报链，树）

- `reportTo` 指向直接上级 employee，形成一棵**汇报树**，根是 org owner（owner 无 reportTo）。
- 约束：单上级、不能指向自己、不能成环、只能指向同 org 的 employee。
- 用途：问责链、升级路径、组织图上“谁管谁”。
- **reportTo 不携带放权语义**：一个 agent employee 要替 owner review，靠的是 authority，不是 reportTo。

### 7.1 汇报链示例

```
你 (owner，根，无 reportTo)
└── 员工甲 (agent，authority=admin，reportTo=你)
    ├── 工程师A (reportTo=员工甲)
    ├── 工程师B (reportTo=员工甲)
    └── 测试   (reportTo=员工甲)
```

- `员工甲` `reportTo=owner`，表示它对 owner 负责；
- `员工甲` `authority=admin`，表示它能 review org 内卡片、替 owner 决策（这是 authority 赋予的能力，与 reportTo 无关）；
- 其他员工 `reportTo=员工甲`，产出先到 `员工甲` 这一层再上到 owner。

## 八、并发与顺序

- **agent employee 默认并行**：一个员工可同时接多张卡，上限由 `concurrency` 控制（默认 2）。
- **顺序只来自卡片 `dependsOn`**：执行者本身无先后；需要严格顺序时给卡片加依赖。
- 这是对旧模型的修正：并发单位是 **employee（角色/员工）**，不是岗位/席位。

## 九、派单与执行

- 卡片负责人 = **employee**；引用用**姓名（name）**。
- 执行时读该 agent employee 的 profile 启动 runtime；human employee 只参与 review/决策，不启动 CLI。
- 权限合成：`runtime 能力上限 ∩ profile 工具权限 ∩ authority 决策上限`，只能收窄，不能扩张；冲突时 fail-closed。

## 十、暂缓与待细化

- **human 与登录账号的关系**：暂缓，留接口；human/agent 保持平级。
- **reportTo 的完整语义**：字段保留；agent employee 的自动化决策/授权范围在阶段二细化。
- **delegation**：阶段一用 authority 静态表达“放权/收权”；将来要做限时授权、只授权某几个 team 的 review，再引入 delegation 对象，不影响已定结构。

## 十一、与旧文档的关系

本文取代 [design-profile-role-model.md](design-profile-role-model.md)。旧文档的“Profile=角色”与本文“employee=员工、profile=设定、role=职务”语义冲突，以下旧概念按新语义重新落位：

| 旧叫法 | 新叫法 |
|---|---|
| Profile = 角色（员工） | employee（员工）；profile（设定） |
| Position = 岗位/席位 | 取消；由 employee 直接承接 |
| role = 职务 | role（profile 里的业务职务字段） |
| Team = 角色协作图 | team（团队，成员是 employee） |

## 十二、反模式清单（评审直接拒绝）

- 把 runtime 直接作为看板/卡片负责人；
- 把 profile 当员工、或引入第二套“角色”实体；
- 把 role（业务职务）当权限角色，或把 authority（管理权限）当业务职务；
- 让 employee 同时挂多个 team（当前单归属）；
- 让 profile 与 employee 多对多；
- 用岗位/席位做并发单位，重新引入串行桶；
- 执行顺序写在员工/团队上（顺序只能写在卡片 `dependsOn`）；
- 允许 org 内重名 employee 或重名 team；
- 改动已发放的 staffId；
- 物理删除有历史引用的 employee。
