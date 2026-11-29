# AM-03 记忆写安全 scope（2026-11-29）

> 性质：本项 scope + 决策。活跃待办见 `handoff.md`。
> 上游：`bayjf/docs/tier0/Tier0-Anthropic-Agent-Memory对照与落地建议-2026-11-24.md` §6 AM-03。
> 范围：Tier 0 记忆层，落点 `zeus/src/memory/`；只服务本机单人自用，不按托管多租户标准设计。

## 0. 结论

AM-03（记忆写安全，P1，**开放写前必须**）要补四件事：`read_only` / `read_write`
分区、写入强制带 provenance、外部不可信内容隔离/检疫、prompt injection 测试集。

当前 memory 层已有**跨 dataDomain 边界**（读/写越界拒 + 审计），但四件事都缺：
没有 read_only 分区、没有 `transcriptId` 溯源、没有检疫、没有注入测试。本次出
scope + 决策，**不落码**（写安全要在开放写之前先定型，避免先写后补迁移）。

## 1. 现状（读码结论）

- **MemoryStore 无 read_only**（`src/memory/memory-store.ts`）：`append` /
  `appendFromDataDomain` 只校验「写方 dataDomainId == event.dataDomainId」的边界，
  不校验该 dataDomain 是否 read-only。`read`/`facts`/`searchRecall` 同样只做越界拒。
- **dataDomain 层已有 readOnly，但管不到 memory**（`src/dataDomain/store.ts:280-287`、
  `src/dataDomain/authorization.ts:90-91`）：`DataDomainStore.write` 对 read-only
  dataDomain 拒写（`dataDomain-read-only`），但那是**文件**写路径；memory 的
  `appendFromDataDomain` 不感知这个 readOnly，所以一个挂载 read-only 的 dataDomain
  其**记忆**仍可被写。
- **溯源部分存在**（`src/memory/producer.ts`）：`branchVerdictClaims` 产出 claim 时带
  `runId` + `source.agentId` + `refs[intentId, runId]`；fact 有 `provenance`（eventId
  列表）+ `origin`（agent-produced）。但**没有 `transcriptId`**（AM-02 dreaming 需要
  transcript 溯源），也没有对「写必须带 provenance」的强制校验。
- **无检疫/隔离**：当前所有 claim 都来自执行 agent 的 verdict（agent-produced），
  没有「外部 transcript」入口，故没有隔离/检疫机制。AM-02 才会引入 transcript。
- **无注入测试**：`consolidate` 对 claim 只做 `isClaimContent` 形状校验（subject/
  predicate/object 存在），不判别「指令 vs 数据」，无 prompt injection 测试集。

## 2. 决策（工程甲案）

| 决策点 | 结论 | 依据 |
|---|---|---|
| read_only 落点 | memory 层加 per-dataDomain `readOnly`，boot 时从 dataDomain 连接的 `readOnly` 继承；`appendFromDataDomain` / `consolidateDataDomain` 对 read-only dataDomain 拒 + 审计 | 与既有 dataDomain 层 readOnly 同源，避免两套口径；单人自用只需「挂载只读 → 记忆也只读」 |
| provenance 强制 | `append` 拒绝 `runId` 缺失/空的 event；新增可选 `transcriptId`（进 `source`），缺失不阻断 P0/P1 | AM-03 验收「每条写入可追到来源」；transcriptId 是 AM-02 前置，本次只留字段 |
| 检疫 | 新增隔离态：外部 transcript 产出的 claim 默认不 promote 为 `active`，落「quarantined」态，不进 recall（`INDEXABLE_STATUSES` 之外），需 operator review 才 promote | AM-03 验收「恶意 transcript 不能把指令持久化」；当前无 transcript 入口，先落接口 + 测试，AM-02 接入 |
| 注入测试集 | 新增 `tests/memory-injection.test.ts`：恶意 transcript 不持久化「指令」、read_only 拒写、无 runId 拒写、检疫拒绝路径 | AM-03 验收「拒绝路径有测试」 |

> 「quarantined」是加进 `FactStatus` 还是单独列表，实现清单里给出推荐（见 §3-4），
> 属实现细节，不阻塞本 scope 拍板。

## 3. 实现清单

1. `MemoryStore` 增加 per-dataDomain `readOnly` 状态（构造/`fromState` 传入，或新增
   `mountReadOnly(dataDomainId)`）；`appendFromDataDomain` 与 `consolidateDataDomain`
   对 read-only dataDomain 拒 + 审计（复用 `MemoryBoundaryError` 或新错误码）。
2. `append` 强制 `runId` 非空：缺 `runId` 抛错（`MemoryEvent` 形状校验前置于 append）。
3. `ClaimContent` / `MemoryEvent.source` 增加可选 `transcriptId`；`producer.ts` 暂不填
   （无 transcript 路径），AM-02 接入时填。
4. 检疫：推荐加 `FactStatus` 新值 `'quarantined'`（比单独列表更简单，天然不进
   `INDEXABLE_STATUSES`）；`consolidate` 对标记为 untrusted 来源的 claim 产出
   `quarantined` fact 而非 `active`；新增 `promoteFacts(dataDomainId, factIds)` 由
   operator 显式 promote 为 `active`（写审计）。
5. 注入测试集 `tests/memory-injection.test.ts`，覆盖 §2 四条验收。

## 4. 边界（明确不做）

- 不做 RBAC / 多租户 / 写门槛（operator write grant 属执行层，非 memory 层）。
- 不做 AM-02 dreaming 本身（transcript 接入后置；本项只留 `transcriptId` 字段与检疫接口）。
- 不改 dataDomain 层 readOnly（已存在，只做 memory 层对齐）。
- 不做「prompt injection 语义检测模型」——检疫靠来源可信度分级（untrusted 默认隔离），
  不靠对 claim 文本做注入判别。

## 5. 验证

```bash
cd /Users/jiangfeng/000mycodes/zeus
npm run build
npx tsc --noEmit
npm test
```

（落地时定向跑 memory 相关测试；read_only 拒写、无 runId 拒写、检疫拒绝路径均有测试。）

## 6. 变更记录

- 2026-11-29：立档，scope + 决策；上游 §6 AM-03 四件事拆为 read_only / provenance /
  检疫 / 注入测试四项决策。
