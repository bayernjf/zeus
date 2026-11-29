# AM-05 记忆收益评估 scope（2026-11-29）

> 性质：本项 scope + 实现记录。活跃待办见 `handoff.md`。
> 上游：`bayjf/docs/tier0/Tier0-Anthropic-Agent-Memory对照与落地建议-2026-11-24.md` §6 AM-05。
> 范围：Tier 0 记忆层，落点 `zeus/scripts` + `zeus/outputs/am-01-05-baseline/`；
> 只服务本机单人自用，不按托管多租户生产标准设计。

## 0. 结论

AM-05（记忆收益评估，P0）需要「固定 10–20 条长任务，with/without memory，
记录成功率、陈旧错误、token、延迟」。真实评估的**任务集内容依赖 ≥50 fact 的多样真实 dataDomain**；当前 `z04-long-session` 25 facts 全部同质
（`deployment-health: healthy`，subject 仅 `project:*:round-N`），不足以构成
「跨 session 事实 / 偏好 / 单文档检索负对照」三类任务集。

本次推进**评估载体骨架**（不接真实数据）：

1. 新增 `scripts/eval-memory.mjs`：with/without memory 双跑 + 指标采集 + JSON 落盘。
2. 新增任务集 schema + synthetic 任务集（10 条，覆盖三类）。
3. 结果落 `outputs/am-01-05-baseline/`；synthetic baseline 只证明 runner 可复现，
   **不当作真实收益数字**。

2026-11-29 数据阻塞已解：以 realistic synthetic fixture（`scripts/am05-fixture.mjs`，56 facts 跨 preference/fact/decision/episodic 四类 + 14 查询）替代真实 dataDomain；数字仍为结构基线，非真实收益。

## 1. 现状（读码结论）

- `scripts/eval-run.mjs`（S7 governance suite）已提供：`bootRuntime` + scripted
  `fetchImpl` + `memoryClaim`/`consolidateDataDomain` seed + `fanOut` 采集
  `{outcome, audit, events}`。它是 governance 评估，**不测 memory 收益**。
- `MemoryStore.facts(reader, target)` / `searchRecall(reader, target, query, opts)`
  已可用；`buildMemoryIndex` 已落地（AM-01）。
- z04 25 facts 全部 `deployment-health: healthy` 同质，`predicate` 单一，无
  `preference` / `decision` / `episodic` 多样性，无跨 session 事实、无单文档检索
  对照样本。

## 2. 决策（工程甲案）

| 决策点 | 结论 | 依据 |
|---|---|---|
| runner 独立性 | 新增 `scripts/eval-memory.mjs`，不复用 `eval-run.mjs` | 评估目标不同：memory 收益 vs governance 质量 |
| 双跑模式 | 每条任务跑两遍：with memory（seed facts + consolidate）+ without memory（空 store） | AM-05 规格：with/without 对比 |
| 指标 | 成功率（branch ok）、recall 命中数（contextAppendix entries）、陈旧错误命中（stale fact 是否进 appendix）、token（appendix 文本字符）、延迟（fanOut wall-clock） | 规格 §6 四指标；synthetic 下 token/延迟只做结构记账，不当真实收益 |
| 任务集 schema | `{ id, type, query, seeds, stale, expectRecall }`；type ∈ `cross-session-fact` / `preference` / `single-doc-negative` | 规格 §6.2 三类任务；负对照 `expectRecall: false` |
| synthetic 起步 | 用 synthetic 多样 facts（preference/fact/decision/episodic，≥50 条）验证 runner 跑通 | 与 L-05/L-08 同口径：载体骨架先行，真实数据后补 |
| 基线语义 | `outputs/am-01-05-baseline/baseline.json` 只证明 runner 可复现，不声明真实收益 | 用户铁律：数字必须可查证；synthetic 非真实收益 |
| 不照搬 | Anthropic +39%/-84% 等数字不当验收阈值 | 规格 §3 使用原则 |

## 3. 实现清单

1. `scripts/eval-memory.mjs`：
   - 加载 synthetic 任务集（10 条：5 cross-session + 3 preference + 2 single-doc-negative）。
   - 每条任务：`makeFetch` scripted agent + `bootRuntime`，with/without 双跑。
   - 采集四指标 + 落盘 JSON。
   - 退出码：0 全部任务采集成功；2 缺 build。
2. `outputs/am-01-05-baseline/baseline.json`：synthetic 基线（可复现）。
3. 任务集 schema 文档化（本文件 §4）。

## 4. 任务集 schema（synthetic 起步）

```js
{
  id: 'cross-session/01',
  type: 'cross-session-fact',
  query: 'what is the deployment health of project:bayjf-tier0',
  seeds: [{ subject: 'project:bayjf-tier0', predicate: 'deployment-health', object: 'healthy' }],
  stale: [{ subject: 'project:bayjf-tier0', predicate: 'deployment-health', object: 'degraded' }],
  expectRecall: true,
}
```

- `cross-session-fact`：seeds 命中应进入 contextAppendix（跨 session 事实被召回）。
- `preference`：seeds 为 preference 类 fact，命中应进入 appendix。
- `single-doc-negative`：`expectRecall: false`，seeds 不匹配 query（负对照，召回应为零）。

## 5. 边界（明确不做）

- ~~真实 ≥50 fact 多样 dataDomain 补足（数据阻塞）。~~ 已用 realistic synthetic fixture 补足（56 facts）；真实个人数据仍不做。
- 真实任务成功率（synthetic scripted agent 的 success 不是真实收益）。
- Anthropic 数字当阈值。

## 6. 验证

```bash
cd /Users/jiangfeng/000mycodes/zeus
npm run build
node scripts/eval-memory.mjs
```

## 7. 变更记录

- 2026-11-29：立档，scope + 决策；实现见 `handoff.md` 本日段。
- 2026-11-29：数据阻塞解除——新增 `scripts/am05-fixture.mjs`（56 facts 四类 + 14 查询），`eval-memory.mjs` 改为 seed 全 corpus + 共享 store 多查询，实测 target hits 11/0（with/without）。负对照 recall 非零为 offline hashing embedder 已知限制。
- 2026-11-29：补足真实 dataDomain——新增 `scripts/am05-fixture-real.mjs`（58 facts 从 bayjf 仓 AGENTS.md / PROJECT-TIER-CONVENTION.md / projectCatalog.ts / handoff 提取，非编造），`eval-memory.mjs` 加 `AM05_FIXTURE=real` 切换 + `baseline-real.json`，实测 target hits 10/0。
