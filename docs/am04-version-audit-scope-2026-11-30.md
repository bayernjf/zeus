# AM-04 记忆版本 / 审计 / 脱敏 scope（2026-11-30）

> 性质：本项 scope + 决策。活跃待办见 `handoff.md`。
> 上游：`bayjf/docs/tier0/Tier0-Anthropic-Agent-Memory对照与落地建议-2026-11-24.md` §6 AM-04。
> 范围：Tier 0 记忆层，落点 `zeus/src/memory/`；只服务本机单人自用。

## 0. 结论

AM-04（记忆版本/审计/脱敏，P1/P2）要做：不可变版本、回滚、redact 保留审计哈希、
谁/何时/来源可查、保留期可配置。上游把它与 AM-02 同批，因为「dreaming 整理完要能回滚」。

当前**部分能力已存在**：事件日志 append-only 不可变、`FactRecord.version` 计数、
`provenance`（eventId 溯源）、`RetractionRecord` 墓碑（right-to-be-forgotten）、
`reconcileMemoryStates`/`verifyMemoryState` 漂移与一致性校验。**缺的是**：版本**快照**
（只有计数没有历史）、回滚、redact 审计哈希、保留期配置。

本次出 scope + 决策，**不落码**；聚焦「回滚最小闭环」（AM-02 落码前置），redact 历史与
保留期归 P2 后置。

## 1. 现状（读码结论）

- **版本只有计数**（`src/memory/types.ts` `FactRecord.version` + `consolidate.ts` merge
  时 `version += 1`）：没有上一版 object/status 的快照，无法回滚。
- **事件日志不可变**（`memory-store.ts` `append` + `MemoryEventConflictError`）：可 replay
  重建事实（`replay(dataDomainId, runId)`），但那是「按 run 回放」，不是「按版本回滚」。
- **retraction 已有墓碑**（`RetractionRecord`：reason/requestedBy/at），但不保留被 redact
  内容的哈希——删了内容就彻底没了审计锚点。
- **溯源可查**：`provenance`（eventId）+ `updatedAt` + `source.agentId` 已覆盖「谁/何时/来源」。
- **无保留期**：`decayDataDomain` 只做 episodic 半衰期降权/驱逐，没有「事实历史保留多久」。

## 2. 决策（工程甲案）

| 决策点 | 结论 | 依据 |
|---|---|---|
| 版本快照落点 | 新增 `FactVersion` 类型 + `factVersions` 追加日志（与 `retractions`/`writebacks` 同构，进 `MemoryState`） | 追加日志可 replay、可导出、可审计，不破坏现有 fact 结构 |
| 捕获时机 | consolidate 的 merge/supersede、`promoteFacts`、`retractFacts` 变更前把**旧版本**（object/status/updatedAt/provenance）压入 `factVersions` | 只在「事实将变」时记快照，避免为未变事实造版本 |
| 回滚 | `rollbackFact(dataDomainId, factId, toVersion)`：恢复旧 object/status/provenance，`version += 1`，写审计 | AM-02 落码前置的「整理完能回滚」最小闭环 |
| redact 审计哈希 | `RetractionRecord` 加 `contentHash`（被 redact 事实 `factText` 的 SHA-256） | 「redact 保留审计哈希」——删内容留锚点，可证「曾有此条」而内容已脱敏 |
| 保留期 | **P2 后置**：单人自用无硬需求，等真实规模触发再做 | 上游 §5「不该照搬托管保留期」；本地不做 100KB/30 天类硬限 |

## 3. 实现清单（回滚最小闭环优先）

1. `FactVersion` 类型 + `MemoryState.factVersions`（`types.ts`）。
2. `memory-store.ts` 在 `consolidateDataDomain`（经 consolidate 返回的 changed 集合）、
   `promoteFacts`、`retractFacts` 变更前捕获旧版本。
3. `rollbackFact(dataDomainId, factId, toVersion)`：校验版本存在、恢复旧值、`version += 1`、
   审计（谁/何时）。
4. `RetractionRecord.contentHash`：`retractFacts`/`forgetSubject` 计算被 redact 事实的
   `factText` SHA-256 写入墓碑。
5. 测试：merge 后 rollback 恢复旧 object；retract 墓碑带 contentHash 且可验；rollback 到
   不存在版本拒绝；回滚后 `verifyMemoryState` 仍通过。

## 4. 边界（明确不做）

- 不做保留期配置（P2，触发条件：真实规模 / 存储增长）。
- 不做全量快照（不复制整个 state 当版本；只记 per-fact 变更快照）。
- 不做 redact 内容恢复（redact 是不可逆删除，只留哈希审计）。

## 5. 验证

```bash
cd /Users/jiangfeng/000mycodes/zeus
npm run build
npx tsc --noEmit
npm test
```

判据：回滚最小闭环——merge/supersede/promote/retract 四类变更都有旧版本快照；rollback
恢复正确；redact 墓碑带 contentHash；`verifyMemoryState` 在回滚后无新增 violation。

## 6. 变更记录

- 2026-11-30：立档，scope + 决策；聚焦回滚最小闭环（AM-02 前置），redact 历史与保留期 P2 后置。
