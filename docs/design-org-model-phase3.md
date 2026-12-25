# 组织模型 · 阶段三清旧收尾与授权落地规格

> 状态：**草案 · v0.4（2026-12-14）** —— 决策点 2/3 已落码（P3-02 基础 + P3-03 权限）；决策点 1：position 路由已删（P3-07）、旧表已 drop（P3-07b）、旧 `/api/org/*` 13 条面已整体退役（P3-09），apollo roles/profiles 面**冻结**（P3-06，实测 roles/teams/profiles 全空，不删不迁，真要做串行流水线时再评估）；决策点 4 已完成：31 条归档 + 旧 schema drop。
> 性质：实现规格。本文只定方案（删除清单、兼容窗口、skill registry 形态、authority/reportTo 语义、历史退役顺序），**不落码**；语义模型见 [design-org-model.md](design-org-model.md)（阶段一），阶段二落码见 [design-org-model-phase2.md](design-org-model-phase2.md)，实施进度只记 [handoff.md](../handoff.md)。
> 前置状态：阶段二 2.1–2.8 已落码并实测，`typecheck` / `build` 通过、全量 3337/3337 绿；真实库已完成 `tst` / `bay` 初始化。

## 〇、四个决策点（先拍板，再动刀）

阶段三的核心风险不在「写码」，而在「删错了东西」与「两套 skill 概念打架」。开工前先对下面四个问题拍板，其余都是机械活：

1. **删除清单与兼容窗口**：旧路由 / 旧 JSON store 分几批删、删到哪一步为止？尤其是 apollo 的 `roles/profiles` 面仍背靠一个活跃的 team pipeline（见 §一、§二），不是死代码。
2. **skill registry 存储形态**：目录扫描 + registry 表，还是只保留 `skills_json` id 列表？以及「员工技能目录」与现有运行时 `SkillRegistry`（卡片注册的能力目录）是什么关系。
3. **authority / reportTo 执行语义**：review 权限怎么判、D3 升级路径怎么走、组织图 UI 做不做。
4. **历史退役与 drop 时机**：`position_id` / `departments` / `positions` 何时归档、何时 drop，迁移拆几步。

每个决策点下给出**推荐方案 + 替代方案 + 代价**，便于 owner 圈选。

## 一、现状盘点（2026-12-14 实测）

### 1.1 旧路由（deprecated，阶段二只保留读路径）

| 路由 | 承载 | 背靠 |
|---|---|---|
| `GET/POST /api/v1/org/departments` | 部门列表/建部门 | `OrgService.listDepartments`（读 SQLite `departments` 表） |
| `GET/POST /api/v1/org/positions` | 岗位列表/建岗 | `OrgService.listPositions`（读 SQLite `positions` 表） |
| `POST /api/v1/org/positions/:id/assign-agent` | 岗位绑 agent | `positions` 表 |
| `GET/POST /api/v1/apollo/roles` 及 `roles/:id` 族（`resolve`/`test`） | 角色面 | `RoleStore`（JSON `data/agent-roles.json`） |
| `GET/POST /api/v1/apollo/profiles` 及 `profiles/:id` 族 | Profile 面 | `ProfileStore`（JSON `data/agent-profiles.json`） |
| 旧 `/api/org/departments/...` 遗留块 | seatGrants / briefing / first-task / members / lead | `server.ts` 内联，M2 时代遗留 |

位置：`src/http/apollo-control-v1.ts`（roles/profiles 路由）、`src/http/server.ts:1816–2022`（旧 `/api/org/departments/...` 遗留块）、`src/http/server.ts` 的 v1 org 面（**departments/positions 五条路由已删，见 §六 P3-07**）、`src/http/server.ts:3715–3760`（v1 apollo roles/profiles 面）。

### 1.2 旧 JSON store（不是死代码）

`src/execution/apollo/store/profiles-store.ts`（`ProfileStore`）、`teams-store.ts`（`TeamStore`）、`roles-store.ts`（`RoleStore`），以及 `agent-runtime/roles.ts` / `profiles.ts` / `teams.ts` / `role-templates.ts` 的旧角色模型。

**关键结论：这三个 store 仍被 apollo 控制面的 team pipeline 使用，不能盲删。**

- `src/execution/apollo/control-plane/task-lifecycle.ts`（2626 行）在运行时调用 `roles.getRole` / `teams` / `orderTeamRoles`，支撑并行 lane、pipeline template、Role/Team 预算聚合。
- `src/http/serve.ts:829–843` 在 SQLite 模式下仍装配 `RoleStore` / `TeamStore` / `ProfileStore` 并实例化 `TaskLifecycleService`。
- `src/execution/apollo/index.ts` re-export 这三个 store。

也就是说，阶段二只把「看板派单 → 执行」这条主链路切到了 employee + profile.runtime，**apollo 的 team pipeline（角色流水线）是尚未迁移的活跃功能**。删 `roles/profiles` 面与旧 store 前，必须先决定 team pipeline 的去留（迁移到 teams/employees，还是 sunset），否则会删掉一个还能用的功能。

### 1.3 存储层现状

- `OrgStore` 接口（`src/core/org/store.ts`）+ 两个实现：`MemoryOrgStore`（测试/demo，含 departments/positions 内存 Map + snapshot）与 `SqliteOrgStore`（生产，T-M6-01）。
- 生产走 `SqliteOrgStore`（`serve.ts:466`），它**仍读写 `departments` / `positions` 表**（`sqlite-org-store.ts:113/159/…`）与 `org_tasks.position_id`（`sqlite-org-store.ts:230–312`）。
- `schema.ts:186` 仍定义 `org_tasks.position_id TEXT`；`departments`（`schema.ts:100`）、`positions`（`schema.ts:110`）两张表仍在。

### 1.4 执行路径现状

`OrgService.executionPlan()`（`org-service.ts:853`）：

```
task.employeeId ? employeePlan(task)          // 新：employee + profile.runtime
: task.positionId ? positionPlan(getPosition(positionId))  // 旧：历史 position 兼容
: 报错（既无 employee 也无 position）
```

- `employeePlan()`（`org-service.ts:865`）：fail-closed，disabled/human/缺 runtime/跨 org 一律拒绝；`decisionScopeForEmployee`（owner/admin→D3，其余→D2）。
- `positionPlan()`（`org-service.ts:911`）：历史 position 任务的兼容路径，读 `position.agentId` / `decisionScope` / `allowedTools`。
- `matchPosition()`（`org-service.ts:1066` 附近）也是旧 Position 读路径。

### 1.5 历史存量（真实库 `data/zeus.sqlite`）

- 31 条历史 `org_tasks`：`position_id` 非空、`employee_id` 为空（阶段二保留只读）。
- `org:tier0-daily`（`code=tst`）：1 team、3 agent employee（`tst1` auriga / `tst2` codebuddy / `tst3` doubao）。
- `org:bay`（`code=bay`）：human owner `bay1`。
- 17 张无 org 卡回填 `tst`。
- 历史看板卡（`b-020`~`b-027` 等）assignee 仍是旧形状，读路径保留别名兼容。

### 1.6 skill 概念现状（三套并存，是阶段三的主要语义冲突）

1. **运行时 `SkillRegistry`**（`src/skills/registry.ts`）：能力目录，`SkillSpec` = id/name/description/version/domain/tags/aliases/inputs/outputs/permissions/dependencies/status/providedBy/hardening。来源是执行器 Agent Card 注册（`registerFromCard`）+ 意图识别。**没有 Instructions 正文、没有目录扫描、不持久化 SKILL.md**。
2. **`employee_profiles.skills_json`**：员工技能 id 列表，阶段二默认 `'[]'`，**没有任何 registry 支撑**，写入不校验、执行不解析。
3. **`org_tasks.required_skill` + SOP**：任务技能门（`assertSopFits`，`sopBySkill`/`sopByWorkflow`），是又一套按 skill id 匹配 SOP 的逻辑。

阶段三要落地的是第 2 套（员工技能目录），但必须说清它和第 1、3 套的关系，否则会再养出一个 `SkillRegistry`。

### 1.7 authority / reportTo 现状

- `roster-service.ts` 只做**字段校验**：`authority.org ∈ {owner, admin}`、`authority.team ∈ {lead, member}`、每 org 一个 owner、`reportTo` 防自指/防环/防跨 org。
- **没有 review 权限判定**、**没有组织图 UI**、**没有升级（escalation）路径语义**。
- 分级：`Grade ∈ {D0, D1, D2, D3}`（`org-service.ts:98`），`decisionScopeForEmployee`：owner/admin→D3、其余→D2。

### 1.8 一致性门禁（删路由 / 改文档必触达）

- `tests/doc-consistency.test.ts` 18 例，其中「keeps the inventory route and export census equal to the code」强制 `docs/feature-inventory.md` 的路由标题（`N 条路由（X 公开 + Y bearer）`）+ 分组表与实际注册一致。
- `tests/operator-surface-coverage.test.ts`：每个写路由要有 operator 面覆盖（新写路由不在白名单就红）。
- `scripts/fix-anchors.mjs`：修漂移的代码锚点。
- 迁移从 `0022` 起，必须幂等、单事务，真实库操作前先备份并停服务（`launchd com.bayjf.zeus.tier0.serve`）。

## 二、删除清单与兼容窗口（决策点 1）

### 二.0 消费者盘点（2026-12-14 实测，先于删除）

删除清单里的每一条都不是死代码，盘点结果如下：

| 面 | 实际消费者 | 结论 |
|---|---|---|
| `POST/GET /api/v1/org/departments`、`/positions`、`assign-agent` | `scripts/tier0-daily-card.mjs`（launchd `com.bayjf.zeus.tier0.daily` 每日调用）、`scripts/e2e-m7.mjs`（建 org + 5 岗位 + `positionId` 任务）、`tests/org-contract-v1.test.ts` | 每日卡的 dept/pos 调用**已被证明是阶段二后的残留**（board 派单走 employee），本批已摘除；e2e-m7 以 position→agent-world 直连路径为被测对象，**判定退役不迁移**（employee 走 apollo 执行器，机制不同），随 P3-07 删路由同批退役 |
| 旧 `/api/org/departments/...` 遗留块 | `web/supervisor/index.html` 组织视图（chart / 建部门 / 成员 / lead / seatGrants / briefing / first-task，v1.10–v1.18 已交付）、`src/state/stats.ts` | 有前端读者，不是死面；删前要先把监督台组织视图迁到 teams/employees |
| `/api/v1/apollo/roles`、`/api/v1/apollo/profiles` 与三个 JSON store | `task-lifecycle.ts`（2626 行）+ `serve.ts` 装配（§1.2） | 活跃 team pipeline，须先拍板 A/B |

因此「第一批可先删」的原判断不成立：position 创建面是 `positionPlan()` 兼容路径的唯一黑盒入口，而 `e2e-m7` 正是在测这条兼容路径；旧 `/api/org` 面则有监督台读者。**本批只做消费者迁移（每日卡已摘除 dept/pos 调用），路由删除顺延到 P3-07（与 `position_id`/`departments`/`positions` drop 同批）**，避免删掉仍被使用的面。

**P3-07 执行时的新发现（2026-12-14）**：`/api/org/*` 那段读的是 `OrgRegistry`（原 `src/org/registry.ts` 的内存部门数组，经 runtime state 快照持久化；模块已于 P3-11 删除），**与 `departments`/`positions` 两张 SQLite 表没有交集**；apollo 的 roles/profiles 也是 JSON store。因此原先把「监督台迁移」「team pipeline 拍板」写成 drop 的前置条件是把两套存储看混了——两者都不挡 v1 路由下线与旧表退役。真正的耦合只有三处：`migrate-phase2.ts` 读 `positions`、`tests/org-contract-v1.test.ts` 覆盖这五条路由、`positionPlan()`/`matchPosition()` 是唯一执行分支。

### 推荐方案：分两批删，批次与 team pipeline 去留解耦

**第一批（消费者迁移，P3-04 本批）**

- ✅ `scripts/tier0-daily-card.mjs`：摘除 `POST /departments`、`POST /positions`、`assign-agent` 三处阶段二后残留的调用；board 派单本来就只认 employee，组织仍保留。
- ✅ `scripts/e2e-m7.mjs`：**判定退役，不迁移**（已 tombstone：脚本只剩说明 + `exit 2`，`npm run e2e:m7` 会直接讲明原因；最后可用版本留在 P3-07 之前的 git 历史里）。它端到端验证的是 position → agent-world **直连**路径（spawn agent-world 真进程 + `WORKER=fake`，工具面是 `agent-world:run-graph` 等），而 employee 面走 apollo 执行器（`apollo:run-<runtime>` + Agent Harness），是另一套执行机制；把 e2e-m7 改 employee 等于换掉被测对象，产出伪覆盖。employee 面的 E2E 已另起（不属于本阶段清旧范围，见 P3-08）：`npm run e2e:employee` = `scripts/e2e-employee.mjs`（2026-12-14）——真实 `dist/http/serve.js` + 真 SQLite + 真 git worktree，PATH 上放一个假 `codebuddy` 只替代模型调用，其余（技能目录扫描、员工派单、tool/grade 双闸、run 证据、review 结算、看板同步）都真跑。原阻塞点「employee profile 不携带 `credentialRefs`」已由 0023 解除，但该阻塞只影响凭证链等价性，不改变「执行机制不同、不可迁移」的结论。
- ⏳ 旧 `/api/org/departments/...` 块：先把监督台组织视图迁到 teams/employees（chart/members/lead/seatGrants 全有读者），再删块。
- ⏳ `MemoryOrgStore` 的 departments/positions 内存 Map、`OrgService.listDepartments`/`listPositions` 出口：`migrate-phase2.ts` 与 `matchPosition()` 仍用，随 P3-07 一起删。

原先计划的 `/api/v1/org/departments`、`/positions`、`assign-agent` 删除**顺延到 P3-07**：届时 `positionPlan()`/`matchPosition()` 兼容路径已随历史数据退役，`e2e-m7` 已随删路由退役，删除才有意义。

**第二批（须先定 team pipeline 去留）**

- `/api/v1/apollo/roles*`、`/api/v1/apollo/profiles*`（`apollo-control-v1.ts` + `server.ts:3715–3760`）。
- `profiles-store.ts` / `teams-store.ts` / `roles-store.ts` + `agent-runtime` 旧角色模型。
- 前提二选一：
  - **A（迁移）**：把 team pipeline 的 Role/Team 引用迁移到 teams/employees（pipeline step 的 `roleId` → `employeeId`，`orderTeamRoles` → 按 team 成员排序）。工作量大（task-lifecycle 2626 行 + 预算聚合），建议单开切片。
  - **B（sunset）**：明确 team pipeline 是遗留功能，连同其 HTTP/MCP 面一起下线。需 owner 确认没有生产在用它。

### 兼容窗口

- **历史卡只读**：`b-020`~`b-027` 等旧 assignee 形状、31 条 position_id 历史任务，在 drop 前必须保持可打开。
- **`positionPlan()` 兼容路径**：在 `org_tasks.position_id` 历史数据退役完成前不得删（见决策点 4）。
- **旧前缀派单**：`@agent:` / `@role:` 只读兼容在阶段二已统一为 employee 引用；阶段三可继续收窄，但 runtime 裸 id 一律 400 的规则不放松。

### 替代方案

- **一次性全删**：风险高，会把仍活跃的 team pipeline 一起删掉，不推荐。
- **只删路由、保留 store**：store 若还有 task-lifecycle 调用，删路由只删了控制面入口，治标不治本；作为过渡态可接受，但最终仍要走到第二批。

## 三、skill registry MVP（决策点 2）

### 推荐方案：目录扫描 + registry 表，独立成「员工技能目录」，不与运行时 `SkillRegistry` 合并

**SKILL.md 目录规范**

```
<skillsDir>/<skill-name>/SKILL.md
  frontmatter（YAML）:
    name: string          # 必填，目录内唯一
    description: string   # 必填，一句话能力说明
    version: string       # 可选，semver-ish，默认 0.1.0
    tags: string[]        # 可选
  正文:
    Instructions          # 必填，注入给执行器的指令
    可选 scripts/ references/ assets 子目录
```

- 默认目录 `data/skills`（或环境变量 `ZEUS_SKILLS_DIR` 指定），先做 zeus 本地目录，**不接 MCP**。
- 发现：启动时（或显式 `refresh`）扫描目录；每个 skill 记录 `source_dir`、`content_sha`（正文哈希，用于变更检测）、frontmatter 快照。
- 校验（fail-closed，非法 skill 不入目录、写 profile 时拒绝）：
  - frontmatter 缺失 / `name` 或 `description` 缺失 → 报错；
  - 目录内重复 `name` → 报错；
  - `skills_json` 引用不存在的 skill id → 报错；
  - 正文 Instructions 为空 → 报错。

**存储形态：registry 表**

```
skill_registry(
  id TEXT PRIMARY KEY,        # skill id（= name，稳定）
  name TEXT NOT NULL,
  description TEXT NOT NULL,
  version TEXT NOT NULL,
  tags_json TEXT NOT NULL DEFAULT '[]',
  source_dir TEXT NOT NULL,
  content_sha TEXT NOT NULL,
  instructions TEXT NOT NULL, # SKILL.md 正文（或存 content_sha 指向文件，见取舍）
  status TEXT NOT NULL DEFAULT 'active',  -- active | deprecated
  discovered_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
```

- `employee_profiles.skills_json` 只存 skill id 列表；写入时校验 id 在 registry 中 active；执行时按 id 解析 instruction 注入。
- **接线状态（2026-12-14）**：启动扫描 + `skills_json` 写入校验 + 执行期解析已落码——`syncSkillCatalog` 在 `serve.ts` 启动时扫描 `ZEUS_SKILLS_DIR`（默认 `data/skills`）并 upsert；`RosterService` 写 profile 时按 registry 校验（未知/已废弃 id 拒绝，无 catalog 时非空列表 fail-closed）；`OrgService.employeePlan` 把 id 解析成 Instructions 放进 `ExecutionTarget.skillInstructions`，apollo 执行器将其前置到 instruction（employee `systemPrompt` → skill Instructions → Profile preset）；声明了 skill 但注册表漂移时 claim 阶段 fail-closed。
- **控制台读侧（6.15，2026-12-25）**：新增 `GET /api/v1/org/skill-catalog`（`zeus:org:read`，注入 `skillCatalogStore` 才挂载；只回 id/name/description/version/tags/status，不含 instructions/sourceDir）。监督台组织页 `loadOrg` 并行拉该目录，员工表单「技能」从逗号文本换成 `orgFormDialog` 的 `type:'checks'` 复选组——活跃技能可选；已有但不在目录 / 已弃用的 id 带「（不在目录）」「（已弃用）」后缀保留在选项里，避免保存时静默丢失；目录为空时退化为文本框并提示 `ZEUS_SKILLS_DIR`。
- 迁移 `0022` 建表（或并入 3.1 的第一个迁移）。

**与现有 `SkillRegistry` 的关系（关键）**

- 现有 `SkillRegistry` 是「运行时能力目录」（执行器卡片注册 + 意图识别），**不是**「员工技能目录」。
- 阶段三**不合并**两者，避免把「卡片广告的 capability」和「员工 SKILL.md 的 instruction」强行塞进一个 `SkillSpec`。命名上区分：新目录叫 `SkillCatalog`（或 `EmployeeSkillSource`），`employee_profiles.skills_json` 引用的是它。
- 若后续要打通（员工技能可被意图识别命中），在 `SkillCatalog` 之上再挂一层适配，不回头改 `SkillRegistry`。

**instructions 存表还是存文件**

- 推荐**存表**（`instructions` 列），单次查询即可拿到正文，避免表/文件双源漂移；`content_sha` 负责变更检测。目录里保留 SKILL.md 作为人类可读源，表是扫描后的缓存镜像。
- 替代：表只存 `content_sha` + 路径，正文按需读文件。少一份正文冗余，但查询多一次文件 IO，且「表 vs 文件」可能漂移。MVP 阶段存表更简单。

### 替代方案

- **只保留 `skills_json` id 列表**：最简单，但无法校验「引用不存在的 skill」、无法发现重复 name、无法记录版本/来源，等于把校验责任推给调用方。不推荐（交接文档也点出要补这三条校验）。
- **复用现有 `SkillRegistry` 加目录扫描**：复用 id/version/依赖校验逻辑，但要给它加 `instructions` 正文 + 目录 source + 持久化，改动面大且污染运行时语义。留作后续合并选项。

## 四、authority / reportTo 执行语义（决策点 3）

### 4.1 review 权限判定（推荐）

| 角色 | 可审范围 |
|---|---|
| org `owner` / `admin` | 全 org 任意卡 |
| team `lead` | 仅本 team 成员（含本 team agent）产生的卡 |
| `member` / 无 authority | 不能审 |

- 判定落在服务层（`RosterService` 或新增 `AuthorityService`），看板 review 按钮 + HTTP 层按此判定显隐与放行。
- `org owner/admin` 可审全 org：`authority.org ∈ {owner, admin}`；`team lead`：`authority.team === 'lead'` 且卡片执行者 `team_id` 与其一致；其余一律 403。
- **接线状态（2026-12-14）**：`reviewPermission` 已落码并被 `board-v1` 的 accept/reject 调用。reviewer 解析顺序：请求显式 `reviewer`（staffId 或内部 id；查不到→400）→ 否则回落 `defaultReviewer()`，即 org 内**唯一活跃 owner/admin**。org 既无 owner/admin（或不止一个）时保留单操作者开放路径——此时没有可判定的主体，硬判会把人锁在门外。真机现状：`org:bay` 有 `bay1`(owner)，`org:tier0-daily` 补了 `tst4`(human owner)，两个 org 都已走判定；实测 team member `tst1` 审卡返回 403 且卡片状态不变。

### 4.2 D3 升级路径（推荐）

- 现行 `decisionScopeForEmployee`：owner/admin→D3、其余→D2。即**只有 org owner/admin 能做 D3 决策**。
- 语义：任务要求 D3（不可逆/对外动作）时，若执行者不是 owner/admin，**沿 `reportTo` 链向上找第一个 authority 足以决策的人**做 review，找不到（树顶非 owner/admin）则 fail-closed 到 org owner。
- 实现上：`assertGradeScope` / `grade-guard.ts` 已有「required grade vs approvedCeil」的判定骨架，补一个「把 D3 请求路由到 owner/admin 的 review」环节即可，不改 Grade 分级本身。
- 边界：`reportTo` 树根必须是 owner（阶段二已保证每 org 一个 owner、防环），所以升级链必然有终点。
- **接线状态（2026-12-14）**：`escalateForDecision` 已接生产入口 `OrgService.claimResume`——审批前若决策 grade 高于执行员工自身 ceiling，必须由 `reportTo` 链上第一个活跃 owner/admin 签；找不到则 fail-closed 并给出可读原因（`decision grade D3 exceeds tst1's ceiling D2 and must be approved by tst4 (Michael)`）。
  - `RosterReader` 增加可选 `listEmployees(orgId)`，供升级链遍历；未装配时升级审批一律 fail-closed。
  - `reportTo` 缺省语义对齐 `roster.ts` 的「缺省=向 org owner 汇报」：没有 `reportTo` 时升级目标就是该 org 唯一的活跃 owner/admin；org 有多个 owner/admin 时不猜（返回 undefined → fail-closed）。
  - 旁路已堵：`POST /api/v1/decisions/:id/approval` 可以绕过 org 审批入口直接结算决策，因此 `claimResume` 在**没有** `approval` 参数时会复核决策记录上最后一个 approver——不合规同样拒绝，任务停在 `awaiting_decision`。
  - 前置数据已补：`org:tier0-daily` 新增 human owner `tst4`（Michael），此前该 org 无任何 owner/admin，硬启用会让 D3 决策永久无法结算。
  - 未改 position 兼容路径：无 `employeeId` 的历史任务不走此判定，随 P3-07 一并退役。

### 4.3 组织图 UI 与升级路径 UI

- **推荐：phase 3 只做「review 权限判定 + D3 升级」的服务层与看板按钮判定，组织图 UI 后置**（单开切片或阶段四）。
- `reportTo` 树已有防环校验，但还没有渲染；若本阶段要出组织图，仅做只读视图（树形列出 employee + team），不做拖拽编辑，避免和名册写面抢范围。
- **2026-12-24 落地（P4-28）**：监督台组织视图从只读升级为**操作者写面**——新建组织/团队/员工 + 编辑团队/员工（表单 + 二次确认），仍**不做拖拽编辑**；写权限由服务端 `zeus:org:write` 控制，仅操作者面（supervisor 内部令牌或带该 scope 的 service token）可用，员工与看板 MCP 令牌无此 scope。口径详见 `ui-surfaces.md` §9。

## 五、历史退役与 schema 收口（决策点 4）

### 推荐顺序：先归档 → 再 drop，拆成两个迁移

**第一步（归档，迁移 `0022`，或 0022+0023 之一）**

- 把 31 条 `position_id` 非空、`employee_id` 为空的历史 `org_tasks` 归档到只读视图/归档表（如 `org_tasks_archive`，或加 `archived` 标记 + 只读读路径）。
- 归档后历史卡仍可打开，但不再进入派单/执行面。
- `departments` / `positions` 表在归档期仍保留（历史卡的组织层级引用）。

**第二步（drop，迁移 `0023` 或更晚）**

- 前置条件全部满足后才 drop：
  - `positionPlan()` / `matchPosition()` 兼容路径已移除；
  - 旧 Position 测试夹具已清理；
  - `MemoryOrgStore` 的 departments/positions 映射已删；
  - team pipeline 去留已拍板（若迁移到 teams/employees，则 roles/profiles 面已下线）。
- drop 目标：`org_tasks.position_id` 列、`departments` 表、`positions` 表。
- **不要在同一迁移里既搬历史又 drop 旧列**：归档与 drop 必须分两个迁移，各自幂等、单事务、可回滚。

### 迁移铁律

- 新迁移从 `0022` 起，保持幂等 + 单事务 + 备份。
- 真实库操作前先备份到 `~/000mycodes-backups/zeus/zeus-pre-phase3-YYYYMMDD.sqlite`、`integrity_check` ok、停 `com.bayjf.zeus.tier0.serve`，再执行。

## 六、实施顺序与切片

按「不互相阻塞、每片保持绿」拆分，建议顺序：

1. **P3-01 设计文档**（本文档）——纯文档，src/tests 零改动。
2. **P3-02 skill registry MVP**（决策点 2）：迁移建 `skill_registry` 表 + `SkillCatalog` 目录扫描 + 校验 + `skills_json` 写入校验。不依赖删除。
3. **P3-03 authority / reportTo 执行化**（决策点 3）：review 权限判定 + D3 升级 + 看板按钮判定。不依赖删除。
4. **P3-04 第一批清旧（消费者迁移，决策点 1 第一批）**：摘除每日卡的 dept/pos 残留调用（✅ 本批）；`e2e-m7` 迁移/退役、监督台组织视图迁移后置；`/api/v1/org/departments|positions|assign-agent` 与旧 `/api/org` 块的**删除顺延到 P3-07**。同步 route census / 锚点 / doc-consistency。
5. **P3-05 历史归档**（决策点 4 第一步）：归档 31 条历史任务，保留只读打开。
6. **P3-06 team pipeline 决策 + 第二批清旧**（决策点 1 第二批）：owner 拍板迁移或 sunset，再删 roles/profiles 面与旧 JSON store。
7. **P3-07 缩窄版已落地（2026-12-14）**：删 `POST/GET /api/v1/org/departments`、`POST/GET /api/v1/org/positions`、`POST /api/v1/org/positions/:id/assign-agent` 五条路由与对应 handler（`org-v1.ts`），路由普查 226 → **221**（6 公开 + 215 bearer）；`tests/org-contract-v1.test.ts` 改成 employee 口径（建 org → team → employee → 派发 → D2 决策 → done），并新增一条 fail-closed 断言：带 `positionId` 建任务现在直接 404 `POSITION_NOT_FOUND`。**未做（P3-07b）**：drop `position_id` 列与 `departments`/`positions` 两表、删 `positionPlan()`/`matchPosition()`。顺延的理由不是犹豫，而是：① 31 条归档卡还靠 `position_id` 保留「它原来属于哪个岗位」这一历史信息，drop 会让归档失去可读性；② `positionPlan`/`matchPosition` 仍被 14 个测试文件的 32 处 `assignAgent` 夹具使用，整体改写是一次独立的重构批，混在这里会把路由下线这个可回滚的小改动变成大爆改。

8. **P3-09 旧 `/api/org/*` 面整体退役已落地（2026-12-14）**：`/api/org/chart`、`/api/org/accountability/:intentId`、部门建编/成员/lead、seatGrants 四条（GET/POST/waive/seatGrant/withdraw）、`/:id/briefing/:agentId`、`/:id/first-task` 共 **13 条**整块删除，路由普查 221 → **208**（6 公开 + 202 bearer）。监督台「组织」页改为**只读**消费 v1 `GET /api/v1/org/organizations|teams|employees`（按 org → team 列 staffId/姓名/类型/authority/runtime/skills/status，员工行可展开完整 profile JSON）；作战室「责任链」面板随之删除（它读的是已空的 `OrgRegistry` 部门表，恒返回 unassigned，属于会说谎的面）。**退役判断依据**：实测 `GET /api/org/chart` 返回 `{"departments":[]}`、`runtime-state.json` 的 registry 为空数组，而真实名册在 v1（`org:tier0-daily` 4 名员工），旧页既能写"幽灵部门"、又显示空组织，**比没有更糟**。seatGrant/简报/first-task 这套上岗门是给多 Agent 招聘场景设计的，4 个固定成员从未签发过 grant，随部门面一并退役，语义重设计登记在 `deferred-items.md #46`。

每片结束都要 `typecheck` / `test` / `build` 绿，涉及路由删除同步 `docs/feature-inventory.md` census 与 `doc-consistency` 18/18。

## 七、验收标准

1. 第一批清旧：每日卡不再依赖 departments/positions 路由（P3-04 已达成）；`/api/v1/org/departments|positions|assign-agent` 与旧 `/api/org/departments/...` 在 P3-07 前保持可用，删除后返回 404；路由 census、`doc-consistency` 18/18、operator-surface 覆盖同步绿。
2. skill registry：目录扫描能发现 + 校验 SKILL.md；frontmatter 缺失 / 重复 name / 引用不存在 skill 分别报错；`skills_json` 写入校验 id 存在；执行时能按 id 解析 instruction 注入。
3. authority：member 审卡 403；team lead 只能审本 team；owner/admin 可审全 org；D3 请求沿 reportTo 升级到 owner/admin，树顶非 owner 时 fail-closed。
4. 历史退役：31 条历史任务归档后仍只读可打开；drop 前 `positionPlan()` 兼容路径已移除；归档与 drop 分两个迁移，各自幂等。
5. 全量测试、`typecheck`、`build` 每片绿；真实库任何操作前有备份 + 停服务记录。

## 八、风险与回滚

- **误删活跃功能**（最高风险）：apollo team pipeline 仍用 `RoleStore`/`TeamStore`/`ProfileStore`。第二批清旧必须等决策点 1 的 team pipeline 去留拍板，否则删掉可用功能。回滚：git revert + 备份库恢复。
- **历史卡打不开**：drop 前必须验证历史卡只读打开；归档表/视图先行，drop 后置。
- **两套 skill 概念打架**：明确「员工技能目录」与运行时 `SkillRegistry` 边界，不合并；命名区分，避免后人误用。
- **route census / doc-consistency 漂移**：删路由同步更新 `docs/feature-inventory.md` 标题 + 分组表，跑 `doc-consistency` 与 `operator-surface-coverage`。
- **迁移非幂等 / 破坏历史**：归档与 drop 分两个迁移、单事务、先备份；不在一迁移里既搬又删。
