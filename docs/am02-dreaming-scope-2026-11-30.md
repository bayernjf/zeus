# AM-02 离线 consolidation / dreaming scope（2026-11-30）

> 性质：本项 scope + 决策。活跃待办见 `handoff.md`。
> 上游：`bayjf/docs/tier0/Tier0-Anthropic-Agent-Memory对照与落地建议-2026-11-24.md` §6 AM-02。
> 范围：Tier 0 记忆层，落点 `zeus/src/memory/` + `zeus/scripts/`；只服务本机单人自用。

## 0. 结论

AM-02（离线 consolidation / dreaming，P1）要做：读 transcript + 当前 memory，输出
`merge / supersede / correct / promote` 的可审 diff；先手动 CLI；默认写**新 store**，
不静默改原 store。上游把它放在 AM-03 之后，是因为「整理完要能回滚」依赖 AM-03 的
检疫/溯源与 AM-04 的版本（本次不落码 AM-04，见 §4）。

本次出 scope + 决策，**不落码**；真实验收（≥3 真实长会话、≥1 矛盾纠正）受**数据阻塞**
（当前 z04-long-session 24 轮全同质 `deployment-health`，无多样 transcript 可纠错）。

## 1. 现状（读码结论）

- **transcript 载体已存在**：`npm run daily` 每轮把 `DailyReportModel`
  （`src/daily/report.ts`：instruction / skill / decision / positions.stance /
  branches / intentId / runId）渲染成 markdown，经 `DataDomainStore.write` 落回
  dataDomain（record 页）。这就是 dreaming 的 ground-truth transcript。
- **memory 已有确定性 consolidate**（`src/memory/consolidate.ts`）：claim →
  fact 的 merge/supersede/dispute 已由「later + more-reliable」规则处理，但那是
  **同一次运行内**的整理，不做「跨会话拿 transcript 纠错」。
- **AM-03 已落地可复用**（本批前序）：`ClaimContent.untrusted` → `quarantined` fact
  （不进 recall）；`MemoryStore.promoteFacts` 人工 promote；`source.transcriptId`
  字段已留（AM-02 填）。
- **无 dreaming CLI**：没有「读 transcript + memory → 输出 diff」的离线入口；
  producer 只在执行时把 verdict 转 claim，不回溯历史 transcript。

## 2. 决策（工程甲案）

| 决策点 | 结论 | 依据 |
|---|---|---|
| transcript 定义 | daily record 页（markdown + `DailyReportModel`）即 transcript；dreaming 读 dataDomain 里的 record，不另造格式 | 已落盘的 record 就是 ground truth，且「无 transcript 依据不自动改写」可据此逐条核对 |
| dreaming 模式 | **先确定性**（手动 CLI）：同 subject/predicate 不同 object 的 claim 对比 → 提案；**模型判别后置**（语义矛盾识别不本次做） | 与 AM-05 同口径「载体骨架先行」；确定性可审计、可测试，模型引入语义理解属 P2 |
| diff 四操作 | `merge`=新增 fact；`supersede`=同一 subject/predicate 出现更晚的不同 object；`correct`=transcript 明确推翻旧 object（记录 reason）；`promote`=quarantined fact 被 transcript 再次佐证 | 上游 §6 AM-02 四操作直译；supersede 与 correct 的区别是「更晚值」vs「明确纠错」 |
| 写目标 | 默认写**新 store**（`untrusted: true` → `quarantined` fact），diff 可审后再 `promote` | AM-03 检疫 + AM-02「不静默改原 store」一致；review 门是 promoteFacts |
| CLI | `scripts/dreaming.mjs`：读 record 目录 + 当前 memory → 输出 JSON + markdown diff + token/耗时账本；`--apply` 才落新 store | 手动 CLI 是上游明确要求 |

## 3. 实现清单

1. `scripts/dreaming.mjs`：读 dataDomain 的 record 页（或直接读 `DailyReportModel`
   快照），从 positions/stances 提取 (subject, predicate, object, occurredAt) 候选 claim。
2. 对比 `MemoryStore.facts`：同 subject/predicate 不同 object → `supersede`/`correct`；
   未见过的 → `merge`；quarantined 被佐证 → `promote`。每条提案带 transcript 来源（record itemId + 行）。
3. diff 输出 `outputs/am02-dreaming/diff.json` + `diff.md`（可审）。
4. `--apply`：把提案 claim 以 `untrusted: true` 写入**新** MemoryStore（不碰原 store），
   `consolidateDataDomain` 后落 `quarantined` fact；`source.transcriptId` 填 record itemId。
5. 记账：token（用本地 hashing embedder 字符数近似）+ wall-clock，写进 diff 摘要。

## 4. 边界（明确不做）

- 不做 AM-04 版本/回滚/redact（上游要求与 AM-02 同批，但本次只 scope AM-02；落码时
  需 AM-04 至少给「回滚」一个最小闭环，否则「整理完无法回滚」——列为落码前置）。
- 不做模型语义纠错（deterministic 只认同 subject/predicate 的 object 差异）。
- 不做真实 transcript 采集（数据阻塞，需 owner 提供 ≥3 个多样真实长会话）。

## 5. 验证

```bash
cd /Users/jiangfeng/000mycodes/zeus
npm run build
node scripts/dreaming.mjs --help        # 无 record 目录时给出可读用法，不误写
npm test                                # 定向 dreaming 测试
```

落码判据：至少 1 条「transcript 矛盾 → 提案 correct」+ 1 条「quarantined 被佐证 →
提案 promote」；diff 可审；无 transcript 依据不产出改写；token/耗时记账存在。

## 6. 变更记录

- 2026-11-30：立档，scope + 决策；数据阻塞（缺多样真实 transcript）与「AM-04 回滚
  最小闭环」为落码前置，均未解。
