# AM-01 context assemble 接线 scope（2026-11-29）

> 性质：本项 scope + 实现记录。活跃待办见 `handoff.md`。
> 上游：`bayjf/docs/tier0/Tier0-Anthropic-Agent-Memory对照与落地建议-2026-11-24.md` §6。
> 范围：Tier 0 记忆层，落点 `zeus/src/memory` + `zeus/src/context` +
> `zeus/src/core/orchestrator`；只服务本机单人自用，不按托管多租户生产标准设计。

## 0. 结论

AM-01 分层 memory 索引的**生成器已落地**（2026-11-27，
`src/memory/memory-index.ts` `buildMemoryIndex(dataDomainId, facts)`，12 测试全绿）。
剩余两项：

1. **context assemble 注入顶层索引** —— 纯接线，本次推进。
2. **与 `searchRecall` 的 A/B 评估** —— 依赖 AM-05 评估集 + ≥50 facts 真实
   dataDomain（当前 `z04-long-session` 25 facts / 24 同质 transcript），数据阻塞，
   本次不做。

## 1. 现状（读码结论）

- `buildMemoryIndex` 返回 `{ index, topics }`；`index` 是 `memory-index.md`
  顶层文本，双预算 ≤200 行 / 25KiB，超限截断并报 omitted；`topics` 是按需读取的
  topic 文件数组。
- `orchestrator.ts` dispatch boundary（约 740 行）已注入 `searchRecall` 的
  memory appendix（`assembleBranchContext`），**未注入顶层索引**。
- `MemoryStore.facts(readerDataDomainId, targetDataDomainId)` 返回该 dataDomain
  全部 `FactRecord[]`（不按 status 过滤，跨域读抛 `MemoryBoundaryError`）；
  `buildMemoryIndex` 内部只索引 `INDEXABLE_STATUSES`（active/disputed）。

## 2. 决策（工程甲案）

| 决策点 | 结论 | 依据 |
|---|---|---|
| 注入字段 | `DispatchRequest` 新增 `memoryIndex?: string` | 顶层索引随 outbound 层传递，executor 每次预加载 |
| 注入点 | orchestrator dispatch boundary，与 `contextAppendix` 并列（memoryStore 分支内） | 复用现有 memory appendix 同层组装路径 |
| 预算 | **不参与** `allocateContextBudget`（hits 预算）；自身 ≤200 行 / 25KiB 已是固定小预算 | Anthropic MEMORY.md 口径：顶层总是注入，细节按需 |
| watermark | `estimateContextChars` 计入 `memoryIndex` 字符数 | 顶层索引是 outbound context 一部分，需记账 |
| guardrail | 索引文本**不重复跑** `classifyContentRisk`；fact 已在 consolidation 分类，索引只含 subject / predicate / status 摘要 | 写边界统一在 AM-03 处理，本项不加第二道扫描 |
| topics | **不注入**；按需读取属后续工具能力 | 本次只接顶层索引，topic 读取不接 |
| 空 store | `facts` 为空时不注入 `memoryIndex`（`factCount: 0` 的 header 只浪费 token，无链接） | token 不膨胀；与「顶层小索引」口径一致 |

## 3. 实现清单

1. `src/dispatch/dispatcher.ts`：`DispatchRequest` 新增 `memoryIndex?: string`
   （注释标 S1 V4 / AM-01：runtime 在 dispatch 时从 fact store 确定性重建，
   caller 不可供，replay 可缺）。
2. `src/core/orchestrator/orchestrator.ts`：
   - dispatch boundary 的 memoryStore 分支内，`memoryStore.facts(id, id)` +
     `buildMemoryIndex(id, facts).index`；store 失败 / 缺 dataDomainId 时降级
     `undefined`（与 `searchRecall` 同一降级语义，零 appendix 零审计）。
   - 新增 `memoryIndex` 局部变量，沿 `runBranch` 参数链传入，构造
     `DispatchRequest` 时条件展开。
   - `estimateContextChars` 增加 `memoryIndex` 入参，watermark 记账。
3. 测试：orchestrator 层新增用例，验证注入确定性、无 memoryStore / 无
   dataDomainId 时 `undefined`、顶层索引不挤占 `contextAppendix` 的
   `maxEntries` cap。

## 4. 边界（明确不做）

- `searchRecall` A/B 评估（AM-05 评估集前置；25 facts < 50 门槛）。
- topic 按需读取工具（模型 read topic 的路径）。
- 索引文本的 content-risk 二次扫描（AM-03 写边界统一处理）。
- 跨 dataDomain 索引合并、多 store 限额（本地单人无必要，Anthropic 托管限额不照搬）。

## 5. 验证

```bash
cd /Users/jiangfeng/000mycodes/zeus
npx tsc --noEmit
npm test
npm run lint
```

## 6. 变更记录

- 2026-11-29：立档，scope + 决策；实现见 `handoff.md` 本日段。
