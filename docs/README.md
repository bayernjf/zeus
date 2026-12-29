# Zeus 文档地图

> **场景导航 + 文档状态约定**。完整文档清单（每个文档的一句话定位）的单一事实源是 [handoff.md](../handoff.md) 的「Project documents」区——本文档不重复维护清单，只回答「我想做某事该看哪个」。

## 怎么读这个仓库（按场景）

| 我想… | 看 |
| --- | --- |
| 知道 Zeus 是什么、愿景与设计哲学 | [product-portrait.md](product-portrait.md) v0.12 ★ |
| 决定日常该从哪个入口进、其余入口什么时候用 | [entrypoints.md](entrypoints.md)（Z-03：`npm run daily` 为日常默认，其余面按操作者/自动化/协议/开发定位保留） |
| 用看板管交付：建卡、委派、派发运行、同步证据 | [design-board.md](design-board.md)（2026-12-05：apollo 产品面 P-1 反转后仅回归六列看板 + CLI；六态/org 七态投影、`board_tasks` 0014、`/api/v1/board/*`、`/board`、`npm run board`） |
| 分清 org / team / employee / profile / role，避免把运行时直接派单 | [design-org-model.md](design-org-model.md)（**现行 v1.0，2026-12-14**：三层层级 org → team → employee；employee 是唯一主体（agent/human 平级）；profile 是设定；role 是业务职务；runtime 只是 agent 底座；authority 管权限、reportTo 管汇报链；`@agent:<runtime>` 属缺陷，必须拒绝。旧文档 [design-profile-role-model.md](design-profile-role-model.md) 已被取代） |
| 把 org/team/employee 模型落到代码：数据表、迁移、执行路径 | [design-org-model-phase2.md](design-org-model-phase2.md)（**现行 v1.0，2026-12-14**：阶段二实现与迁移规格；employee/profile/team 表结构、JSON→SQLite 迁移映射、HTTP 契约、TaskWorker 并发键 position→employee、分步实施 2.1–2.6 与验收） |
| 规划阶段三：清旧收尾、skill registry、authority/reportTo 执行化、历史退役 | [design-org-model-phase3.md](design-org-model-phase3.md)（**v0.4，2026-12-14**：决策点 2/3 已落码；① position 路由已删（P3-07）、旧表已 drop（P3-07b）、旧 `/api/org/*` 13 条面整体退役（P3-09，监督台组织页改读 v1），apollo roles/profiles 面**冻结**（P3-06：实测 roles/teams/profiles 全空，不删不迁）；② skill registry MVP（目录扫描 + registry 表，独立于运行时 SkillRegistry）；③ authority/reportTo 执行语义（review 权限 + D3 沿 reportTo 升级）；④ 历史归档与 drop 已完成：P3-05 归档 31 条 + P3-07b drop；P3-08 employee 执行面 E2E 另起） |
| 改定时任务的触发模型（每天/每周/每月/间隔/cron/事件/入站 webhook）与跑完通知/连续失败升级/两套调度器边界 | [design-scheduled-triggers.md](design-scheduled-triggers.md)（v2 设计稿，2026-12-25 6.3–6.14：触发类型、事件目录、持久事件队列、§9.1–9.14 的月度/间隔/cron/跑完通知契约与隔离 E2E、§9.15 连续失败升级、§9.16 两套定时边界 ScheduledPromptRunner vs CronOrgScheduler） |
| 分清 zeus 的界面谁是宿主（面板）、谁是功能面，新界面该加在哪 | [ui-surfaces.md](ui-surfaces.md)（**现行，2026-12-27**：宿主是 `GET /` 直接返回、默认 chat 视图的 Zeus Web 界面（`GET /supervisor` 同页兼容别名）；`/board`、`/scheduled`、`web/portal` 是功能面；新功能先进宿主侧栏菜单，不要新起顶层页；含 `/app` 壳页反例；§9 记录组织写面的操作者权限口径） |
| 查两个 Web 面的 Tier 0 UI/UX 评审与修复状态 | [ui-ux-review-2026-12-01.md](ui-ux-review-2026-12-01.md)（portal ZP / supervisor ZS，10 条；ZP-01–ZP-05、ZS-01–ZS-04 已修） |
| 查立项 vs 当前差距与待办（本地自用口径） | [review-2026-11-23-original-gap.md](review-2026-11-23-original-gap.md)（Z-04、Z-05、Z-07 已 ✅；Z-04 见 [z04-long-session-acceptance.md](z04-long-session-acceptance.md)，矩阵见 [z07-matrix-acceptance.md](z07-matrix-acceptance.md)） |
| 盘点全部功能点：有什么、在哪、什么状态 | [feature-inventory.md](feature-inventory.md) v1.42 ★（2026-12-29 CHAT-V2 M1：本地 principal/session/CSRF、human employee 绑定、Human DM 投递/未读/已读、对象级授权与监督台账号/Human DM UI；human 消息零 runtime，0046 兼容旧 Agent DM；真实库 0046 与旧版回滚读取演练通过；session/cookie 使用注入时钟，+2y wall-clock 门禁通过；路由 254；全量 384 文件 / 4180 项；typecheck/lint/build 与 Playwright 360/390/1440 通过；上一条 2026-12-29 CHAT-V2 P0：跨员工最近会话侧栏、新对话员工弹层、简化头部与设置面板、Agent 内容优先布局与约 4 行预览、搜索默认收起；会话列表 API 兼容扩展 `lastMessage`/`activeTurn`/`employee`；路由 244；全量 381 文件 / 4163 项；typecheck/lint/build 与 Playwright 360/390/1440 通过；上一条 2026-12-29 CHAT-V2 M0：长回复折叠、用户消息 rail、跨会话搜索与范围/角色/日期过滤；全量 381 文件 / 4159 项；上一条 2026-12-28 P4-68：监督台 P2 设计系统收口；全量 380 文件 / 4145 项；无新路由、无迁移、无新 env） |
| 看代码审出了哪些缺陷、哪几条要先修 | [audit-2026-09.md](audit-2026-09.md) v0.12（首轮全量静态审计：A 12 / B 34 / C 22 条，逐条带 `file:line` 与复检命令；**A 级 12 条、B 级 34 条已于 2026-10-01 全部修复，C 级 22 条已于 2026-10-02 全部修复**（1–17 条于 2026-10-01 晚间随 A/B 批次落地、12/19/20/22 于 2026-10-02 修复，commit 对照与植入证据见 audit §5/§8）；§6「注释承诺了代码没做的事」中 `startServer()` 一行已于 2026-10-02 闭合；**§4.2 row3 的数据二极管收缩已于 2026-10-03 修复闭合**（Active work 103：policy×origin 判档、`dataDomainHitsOrigin`、两条审计值）；§10–§12 为 2026-10-04 三轮复审：三个新出货面（B-35–B-37、C-23–C-26）、执行授权闸与重启在途可靠性的真进程实测（B-38、C-27 已修，B-39 当轮登记）、B-39 合并落地，新发现 B-40（README 缺闭合围栏，已当场修）与 B-41（正文 `file:line` 锚点漂移：37 处里 19 处指向无关实现，六份现行事实源文档共 90 条已转成带校验词的可机检形状，解析断言覆盖全库 303 条可解析引用；144 条只写文件名的引用只计数不判定），B-43（上线清单的活基线与 deferred 销项状态两处过期）、六条文档完整性闸门入库（`doc-consistency` 11 → 17 例），§11.3/§12.4 明写仍未覆盖项） |
| 查看需求拆解、优先级与验收标准 | [prd.md](prd.md) ★ |
| 查看项目级评审：MVP 判定、复核史与可上线理由清单 | [review-mvp-2026-09.md](review-mvp-2026-09.md) v0.57 ★（2026-10-19，评审对象 Active work 252–257：基线 2054/177、冒烟 50/50、doc 18/18、eval 31 例/56 checks 十族含 --baseline no regression、容量 bench:gate 43 项 42 绿 + 1 告警、镜像四件套脚本化 verify-image 11/11 PASS（CI job image-verify）、P0 26/26 零翻转；**优化清单 A 类全部落地**（A1 contentGrant dataDomain 级 / A2 容量门禁进 CI / A3 镜像脚本化进 CI / A4 Windows 三族收敛）、deferred #10 首获实测判据（P50 7.1ms 未触发）；核心 MVP ✅ / 可上线 ❌ 理由清单全仓库外无新增无划除（A5 进展维持：R2 代码已在 bayjf 仓落地、剩公开）；253–256 批 7 枚 commit 未 push。上一条 v0.56（2026-10-19，评审对象 Active work 250–251：基线 2051/177、冒烟 50/50、doc 18/18、eval 31 例/56 checks 十族、P0 26/26 零翻转、镜像 zeus:review-v056 实构实跑全过（S8 V3 本区间落地）；核心 MVP ✅ / 可上线 ❌ 理由清单全仓库外无新增无划除（A5 进展维持：R2 代码已在 bayjf 仓落地、剩公开）。上一条 v0.55（2026-10-17，评审对象 Active work 243–249：基线 2034/176、冒烟 50/50、doc 18/18、eval 31 例/56 checks 十族、P0 26/26 零翻转、镜像 zeus:review-v055 实构实跑全过（E9.4 本区间翻 ✅）；核心 MVP ✅ / 可上线 ❌ 理由清单全仓库外无新增无划除（A5 进展：R2 代码已在 bayjf 仓落地、剩公开）；249 批未 commit。上一条 v0.54（2026-10-15，评审对象 Active work 230–242：基线 2008/174、冒烟 50/50、doc 18/18、eval 31 例/56 checks 十族、P0 26/26 零翻转、镜像 zeus:review-v054 实构实跑全过；核心 MVP ✅ / 可上线 ❌ 理由清单全仓库外无新增无划除。上一条 v0.53（2026-10-12，评审对象 Active work 224–228：基线 1778/159、冒烟 47/47、doc 18/18、eval 31 例/56 checks、CI 六 job 全绿；判定维持）。） |
| 梳理 Agent 技术议题与探索优先级 | [tech-exploration-map.md](tech-exploration-map.md) ★ |
| 理解多 Agent 记忆如何沉淀与整理 | [design-memory-consolidation.md](design-memory-consolidation.md) |
| 理解 supervisor 与 subagent 的控制关系 | [design-supervision.md](design-supervision.md) |
| 何时打断人、何时异步介入（tech map S10，现行 v0.2：设计稿 + V1 落码 `src/oversight/interrupt.ts`） | [design-hil.md](design-hil.md) |
| 工具/Skill 发现与组合（tech map S11，现行 v0.2：设计稿 + V1 落码 `src/core/orchestrator/discovery.ts`） | [design-tool-discovery.md](design-tool-discovery.md) |
| 每执行 Agent 装配什么上下文：四源装配 / 共享裁剪 / 预算分配 / 长任务换入换出（tech map S1，**V1+V2 已落地 v0.4 §10/§11**——V1 记忆装配进分支上下文；V2 技能声明输入装配（显式补全 / unavailable 不臆造）+ 共享裁剪完整规则（去重取最新 / 相关度闸 / 敏感面），V3 预算分配与换入换出待分期） | [design-context-engineering.md](design-context-engineering.md) |
| 内容侧护栏：注入跨 Agent 传播 / 越权工具调用 / PII（tech map S8，现行 v0.1 设计稿：内容来源分级 + `classifyContentRisk` 判定链 + 传播三不变量，V1 纯函数待落码） | [design-guardrails.md](design-guardrails.md) |
| 分布式 trace 与调用链（tech map S6，现行 v0.5 设计稿：V1/V2/V3 + TracePort v1 + Prometheus 抓取面已落码——`buildTraceTree` 纯函数 + tool/model/decision-step 子 span + 出站透传 traceparent + 只读端点 + exporter/指标史 + `GET /api/v1/traces` 跨意图查询 + G2 OTLP 导出/G6 MCP 工具面（v0.4），Active work 180/187/190/277/278） | [design-observability.md](design-observability.md) |
| token 预算 / 执行中闸门 / 异常熔断（tech map S9，现行 v0.1 设计稿：可信与自报双层口径 + 与 S4 同构的 CostLedger，阈值标定挂 #9） | [design-cost-governance.md](design-cost-governance.md) |
| 长流程 checkpoint / 崩溃恢复 / 断点续跑（tech map S13，现行 v0.2 设计稿：崩溃恢复四分类 `classifyRecoverable`，execute 默认等人、零僵尸；V1 纯函数已落码（Active work 178）、V2 启动恢复接线已落地（`src/state/boot.ts` + recovery-boot 测试）） | [design-long-running.md](design-long-running.md) |
| 离线 eval 集与质量回归（tech map S7，**v0.8（2026-10-31，Tier0 M4 核心批：LLM-as-judge 打分器 + runs 持久化/查询面 + 成本账本接入，eval 集 31 例基线不动）**：上一条 v0.7（2026-10-12）：EvalCase 固定世界 + 双侧错误率指标族 + `scoreEvalRun`；V1 纯函数已落码（Active work 181）、V2 runner + eval 集 + 基线已落地（Active work 189，`npm run evals`）、V3 CI 门禁已落地（Active work 205：eval-gate job + blocked 退化 exit 1 + --baseline-file）、对抗样本经 Active work 206/208/211 扩到 **31 例/56 checks 十族全覆盖**（FAMILIES 6→10：planning/recovery/streaming/isolation）、**V3 PR 评论指标 diff 已落地（Active work 221：eval-run `--comment-out` 评论体 + 零依赖 `ci-pr-comment.mjs` 按固定标记幂等 upsert + ci.yml `if: always()` 发布步，V3 至此全部完成）**；V4 真机录制留后） | [design-evals.md](design-evals.md) |
| 规划：计划生成 / 多计划竞争 / replan（tech map S12，现行 v0.1 设计稿：规划即扇出 + `validatePlan`/`scorePlans`/`replanDelta`，冻结已完成节点） | [design-planning.md](design-planning.md) |
| 流式体验：部分结果 / 流式合并 / 思考态（tech map S15，现行 v0.4 设计稿：增量帧归并不变量 + `streamWindow`，全落定与 mergeBranches 等价；V1 纯函数已落码（Active work 177）、V2 真实 SSE 面已落地（ProgressHub + boot-streaming + http 全事件透传）；V3 两个操作者面均已落地——监督台侧作战室思考态视图（Active work 212）+ TUI 侧随轮询取 `GET /api/active-intents` 的 StreamView 只读投影（Active work 220，不引入 EventSource）） | [design-streaming.md](design-streaming.md) |
| 沙箱与代码执行隔离（tech map S16，现行 v0.1 设计稿：执行体四级隔离 + IsolationManifest 启动前 fail-closed 校验，stdio 子进程为首要缺口） | [design-sandbox.md](design-sandbox.md) |
| Agent 测试：契约 / 录制重放 / mock / 混沌（tech map S17，现行 v0.3：V1 Recording 格式 + `withChaos` 七类故障注入器；V2 协议兼容矩阵 + 脚本化 DecisionBackend 已落地（夹具迁移经盘点不做硬迁）） | [design-agent-testing.md](design-agent-testing.md) |
| 理解一个意图如何扇出多 Agent 并行并聚合成决策 | [design-fan-out.md](design-fan-out.md)（扇出/幂等/取消传播/合并流/规则聚合/冲突升级，PRD E1） |
| 理解执行 Agent 饱和时如何把溢出意图分流给同技能最优提供方 | [design-backpressure.md](design-backpressure.md)（deferred #9：饱和信号、候选集过滤、可靠度×延迟评分重排、显式靶硬钉、全饱和回退拒绝+审计） |
| 显式启用背压前，先拿三个阈值的取值依据 | [backpressure-tuning-card.md](backpressure-tuning-card.md) **v0.1**（cap 对齐下游槽位数、queueLimit `1×cap` 起步与尾延迟取舍、`maxConcurrentPerExecutor` 待真机标定、重标定触发条件；建议非默认值） |
| 理解出站长任务如何经回调把结果异步回传（PRD E4.11） | [design-a2a-push.md](design-a2a-push.md)（出站显式选择 plain tasks/send + 本侧 bearer 回调端点按 taskId+状态幂等落审计与 E6.1 队列；未配密钥不挂载，SSE/轮询不变） |
| 理解决策后端抽象层（模型无关）怎么接入决策能力 | [design-decision-backend.md](design-decision-backend.md)（DecisionBackend 端口：noul/choice/score、两类实现家族——专用决策模型 Jev（快层）/ 传统 LLM 适配（慢层）、四接线位、数据主权硬线） |
| 探讨 AI 时代多系统怎么沟通、Agent 与确定性原语边界划在哪 | [design-agentic-integration.md](design-agentic-integration.md)（Agent 作编排层的两层架构、划边界四轴、确定性闸门、钉死/交给清单、MCP/A2A/Skill 插座） |
| 给数据目录（含内核状态文件）出备份清单、做备份与恢复演练 | [design-backup.md](design-backup.md) v0.2（`MapSource`：DataDomain 或文件白名单、图只存引用 + 指纹、AES-GCM 密钥分离、`LiveSource` 原地校验/漂移检测、加密备份包跨位恢复，E8.1/E8.2 + deferred #13）；CLI 操作（build/check/backup/restore、`--files` 白名单、cron 示例）见 [deployment.md](deployment.md) §7（E3.7） |
| 把记忆按天写成可回溯的日记，落盘 / 导出 / 经 HTTP 读取生成 | [design-diary.md](design-diary.md)（事件按天分桶/排序、内容不臆造、锚 eventId、经 DataDomain.write 落 `diary/YYYY-MM-DD.md`；H2 `GET /api/diary`、`POST /api/diary/generate`，E8.3） |
| 建立虚拟部门编制、持久化、经 HTTP 建编安置、把任务结果追到责任人和操作者 | [design-org.md](design-org.md)（部门单 lead/成员唯一、org chart 编制可视、OrgRegistry 持久化重启不丢、H2 chart/建编/安置、traceAccountability 责任链，E9.3） |
| 决策记录留多久：出窗归档设计（方案 C，append-only JSONL、双条件出窗、被引用/被裁决不出窗、触发条件与 B 开关口径） | [design-intent-retention.md](design-intent-retention.md)（deferred #42，2026-10-07 落稿，实现待触发条件；§6 验收口径） |
| 企业用 Zeus 是每客户一套进程还是同实例多租户：决策矩阵与开工面 | [design-enterprise-shape.md](design-enterprise-shape.md)（deferred #41，2026-10-08 裁定 **v0.2 方向已固化：A 隔离实例**，已销项；B=per-tenant principal 重构降级为触发候选路径，升 B 地基=MCP 面 actor 原语） |
| 复跑运行时可靠性实测，或看"并发闸真配置 / 升级队列跨重启 / SSE 断流与取消 / 增长斜率"四格读数 | [audit-2026-09.md](audit-2026-09.md) **v0.12** §13 + `npm run verify:reliability`（按需跑、未进 CI；每格自带正控，"过"= 工装看得见它声称能看见的差别） |
| 知道内核能扛多少并发、怎么复跑压测 | [capacity-baseline.md](capacity-baseline.md)（E10.4 本机 mock 回环基线 **v0.7**（2026-11-08 增 §11 背压阈值标定：cap/queueLimit 扫描、拒绝率与队列等待、指标补齐），五场景：A 扇出宽度 / B 并发意图 / C H2 门面全链路吞吐 / D 高并发取消传播 / **E 并发闸门代价（`--cap` 显式开启）** / **F 等待线有限值（`--queue`）**；v0.5 三连跑对照确认 A1 批无回归 + **防退化门禁入库**（`capacity-baseline.json` 按指纹钉基线、`scripts/bench-gate.mjs` 正确性硬闸 + 延迟/吞吐 ±30% 红 / ±15% 告警、CI job `bench-capacity`）；v0.4 worktree 同机对照确认 §7 无回归、容量跨机对照方法论、绝对值散布与不变量、`npm run bench:capacity` 复跑方法、真机重测条件） |
| 回放一个历史决策（谁参与、什么输入、什么立场、怎么聚合的） | `src/core/orchestrator/replay.ts`（E1.6：replayDecision/replaySnapshot/renderReplay，从内核快照离线重建确定性时间线） |
| 了解行业内决策层现状与分化趋势 | [research-decision-layer-industry.md](research-decision-layer-industry.md)（LLM-as-judge 主流 + 四条分化路线、对决策后端设计的印证、来源清单） |
| 了解 Agent 与模型的「记忆 / 自进化」四个象限怎么说、有哪些技术 | [research-memory-self-evolution.md](research-memory-self-evolution.md)（2026-10-14 两轮外部咨询问答的整理稿，**只整理问答、不含本项目判断**：四象限与聚焦 Agent 层的理由 · Agent 记忆三层 + 四张技术栈表 + 好记忆五条标准 + MVP 选型 · Agent 自进化 L1–L3 + 五步最小闭环 + 四张技术栈表 · **模型的记忆与自进化（了解不做）** · 架构图 · 四个技术坑 · 三条实话 · 开放问题） |
| 看这些记忆 / 自进化需求怎么接到本产品上（映射、缺口、硬口径、阶段路径） | [design-memory-self-evolution-integration.md](design-memory-self-evolution-integration.md)（草案，**设计待裁定未开工**：外部能力 ↔ 本项目部件逐项映射（记忆九项已有七项半）· zeus 独有的两个落点（同题可比数据 → 可靠度可量化；写回 = 决策参数而非提示词）· 四项真缺口与各自触发条件（#40/#10）· 三条硬口径（托管记忆服务与外部模型出域不可抄）· S1–S4 阶段路径与四条待裁定事项） |
| 逐条勾定记忆写回与复盘的裁定事项（D1–D4），再开工 S2 | [decision-memory-writeback.md](decision-memory-writeback.md)（**待裁定清单**：外部模型能否参与复盘 S1 / 写回默认强度 / 经验卡是否进用户目录 / 是否立新 deferred；裁定后定 S1 复盘原语契约，代码仍挂 #40 真实样本触发） |
| 给产品入口（`npm run daily`）补一条显式规格登记通道，让中文指令在零出域下也能命中 | [design-daily-spec-registration.md](design-daily-spec-registration.md)（E2.7 / --spec：白名单抽取为共享清单、拒绝即 exit 2、重复跳过、对照例与冒烟第 50 步） |
| 用浏览器做端到端功能验证（Agent 可执行：核心功能 → 操作 → 预期 → 判定） | [e2e-browser-verification.md](e2e-browser-verification.md) v0.1（会话启动 + Web 监督台九视图核对表 + 签名链/记忆/恢复 + 质量回归 + 失败诊断） |
| 上线前要跑哪些验收、哪几条是硬阻塞、每次必跑的回归门 | [pre-launch-checklist.md](pre-launch-checklist.md)（A 硬阻塞 / B 部署运营 / C 阈值标定 / D 待决定 / E 发布动作 / F 每次必跑的验证门；每条带证据分级：实测 / 记录 / 待做） |
| 知道现在做到哪、接下来做什么 | [handoff.md](../handoff.md) ★ 交接必读 |
| 看历史批次归档（Active work 1–212，2026-09-21 – 2026-10-10） | [handoff-archive.md](../handoff-archive.md) 归档/只读 |
| 看历史批次归档第二卷（Active work 213–276，2026-10-11 – 2026-10-27） | [handoff-archive-2.md](../handoff-archive-2.md) 归档/只读 |
| 理解个人版与企业版的差异 | [product-portrait.md](product-portrait.md) §4 用户画像 |
| 理解产品矩阵如何并入 Zeus | [product-portrait.md](product-portrait.md) §7 执行 Agent 式协同 |
| 查看开放问题 / 缓做项 | [deferred-items.md](deferred-items.md) |
| 接手某个模块的设计决策 | 对应 [design-\*.md](design-executor-protocol.md)（执行 Agent 协议：A2A 超集，handshake/结果回传/升级/治理） |
| 看 UI 候选方案 | [design-ui.md](design-ui.md)（草案：A 实时监督台 **已落地** / B 多视图工作台 / C 双门户 / D 终端 TUI **已落地**；立项条件见 deferred #34） |
| 统一 UI 的颜色/间距/字号与多语言，避免各页样式对不齐 | [design-ui-foundations.md](design-ui-foundations.md) v0.2（现行：design token 三层模型、light/dark + TUI 子集、i18n key/ICU、无裸值与审计等价校验闸门；v0.2 补 §9 实施进展——方案 A Web 监督台 v1.5 首批落地） |
| 理解执行型 Agent 的不可逆写操作怎么获得一次性授权 | [design-execution-delegation.md](design-execution-delegation.md)（v0.1 现行：操作者一次性短时授权票据，Ed25519 签名/能力白名单/单 nonce 防重放/fail-closed；纯原语已落，派发与 A2A 投递待 pr-helper 凭据接口，deferred #33） |
| 外部 Agent 接入时怎么定信任档位与沙箱边界（PRD E9.4） | [design-external-trust.md](design-external-trust.md)（v0.3 现行，2026-10-16，V1+V2+V3 全部实施：**V3 签名锚接线已于 2026-10-16 实施（Active work 247）**——RosterAnchor 可信只读视图 + trustTierOf 三参版 + buildRosterAnchor 装配（每请求现签现验，公钥缺失/验签失败/异常三路 fail-closed），attestation 与携卡内容精确匹配升 tier-3、失配回落 tier-2，E9.4 翻 ✅、deferred #5 销项；上一条 v0.2，2026-10-08，V2 只读 tag 已实施（Active work 163）；v0.1，2026-10-08，deferred #5 前置守卫裁定：四档判型 拒绝/形状信任/注册执行者/签名在册，每档绑定能力/数据/资源/操作四面上限，V1 已实施（Active work 161）） |
| 理解 DataDomain 数据域（目录即数据库）的接口契约 | [design-dataDomain.md](design-dataDomain.md) v0.8（connect/search/read/write、数据二极管执行点与 **§3.1 `dataPolicy` 收缩契约（2026-10-03 已落地）**、企业域三级租户与双域授权 §7、**签名且一次性的企业写凭证 §7.7**、**§6.5 MCP 暴露侧主体判定（deferred #18，2026-10-07 落地 streamable HTTP + `x-zeus-dataDomain-actor`）**、备份清单依赖） |
| 决定要不要把历史标识符（`executor`/`backup`/`ZEUS_*`/`x-zeus-handshake`）改成工程术语 | [design-naming-migration.md](design-naming-migration.md)（四档代价 + 逐档迁移机制 + 本轮结论 T2/T3/T4 不做）|
| 看懂一个 Agent 怎么"上岗即用"：四道门与首日简报 | [design-onboarding.md](design-onboarding.md)（seat/account/authorization/mentorship 现算不缓存、显式豁免、first-task 真派发） |
| 理解 bayjf 如何从陈列馆升级为公开签名目录名册 | [design-bayjf-roster.md](design-bayjf-roster.md)（名册字段映射、内外双视图、签名链闸门、R0–R2） |
| 设计/实现名册公开前的签名验签链 | [design-handshake-signing.md](design-handshake-signing.md)（威胁模型、Zeus 单签 v1、Ed25519+JCS、两层信封、吊销失效语义、验收用例） |
| 设计/裁定 Zeus 的入站 A2A 面（别的 Agent 派任务给 Zeus） | [design-inbound-a2a.md](design-inbound-a2a.md)（deferred #19，v0.3：机制已于 2026-10-07 落地——Zeus 自己的 agent card、`tasks/send` 落 H2 意图面、handshake 形状闸 fail-closed；2026-11-23 Z-05 已补真实 socket 的本地/内网上游调用者与在册名册验签证据，剩公网真实上游 + 外部名册） |
| 出站 A2A 真机联调（Zeus 派任务给 loom）运行手册 | [design-loom-interop.md](design-loom-interop.md)（checklist A3，**v0.2（2026-10-08 实跑销项：隔离真机栈 18/18 PASS exit 0，`x-zeus-report` 原文回传；含域/审计前置、skill id 口径）**） |
| 真实核对 Jev 决策后端（等 key，规程已备） | [verify-jev-backend.md](verify-jev-backend.md)（v0.1：四个未证实假设逐项核对步骤 + 判定矩阵与不符处置；复用 `npm run verify:decision-backend`，无新代码） |
| 让一个真实用户把 Zeus 当自己的 Agent 底座跑起来，并验收它 | [verify-self-host-pilot.md](verify-self-host-pilot.md) **v0.11**（P0 八步已实跑全过（Active work 138）；P0-4 另有**不起服务进程的一条命令入口** `npm run daily`（Active work 147，含四档反向对照与一条分裂正控），其入口的中文指令边界随 Active work 148 收窄——显式 `--model` 且配了后端时词法零命中改为整目录交给模型；P1 `watch` HTTP 面（139）与 TUI/Web 控件（140）全部就位；P2 全部就位；每步带"必须能失败"的反向对照并各附一条现在就应返回 404 的证伪探针；§1 把"内核无调度器"锚到 `src/backup/cli.ts:7-7 #scheduler` 的明文设计） |
| 设计"无人在场时的合法意图来源"与"有界的自主授权" | [design-self-host-loop.md](design-self-host-loop.md) **v0.8（契约原语 + watch 三源 + step 4 execute 派生 + step 5 HTTP 签发/撤销面 + TUI/Web 契约控件 + step 6 smoke 增步已落（冒烟 37→40）——六步全部完成）**（`watch` 触发器：谓词源限 metrics/dataDomain/connector、预算与到期进结构；`DelegationContract`：子票据上限/窗口/撤销三闸，超限落回升级台；四条不变量各挂断言 + 六步实施切分；与 deferred **#41** 企业形态无关） |
| 把 Zeus 接入我已有的个人助手（Claude Desktop / Cursor），当个人 Agent 用 | [runbooks/personal-mcp-access.md](runbooks/personal-mcp-access.md)（本机只读 stdio MCP，含可抄配置与实测验收）；为什么这么做、远程/多设备怎么走见 [design-personal-agent-host.md](design-personal-agent-host.md) |
| 了解 Zeus 服务端 HTTP 栈怎么选、端点怎么长 | [design-http-transport.md](design-http-transport.md)（网络面划分、Fastify+长驻裁决、薄传输层、H1–H3 端点） |
| 把 Zeus 进程真正跑起来 / 上线（Docker、密钥、状态卷、备份调度） | [deployment.md](deployment.md)（部署手册：Dockerfile 与 compose、RSK 密钥生成与生产守卫、systemd 备选、§7 Backup 备份恢复 CLI 与 cron、上线检查清单） |
| 让外部系统经 MCP 接进 Zeus，或把 Zeus 的数据域接进别人的宿主 | [mcp-integration.md](mcp-integration.md) **v0.3**（2026-10-31 增 §1.10 内核只读工具面 `POST /api/mcp`（G6：memory.recall / traces.query，无写工具）；对接方视角的契约与用法：stdio 服务端的根授权两条入口 / 资源与工具参考 / 快照 vs 实时读取 / 7 个错误码 / 四条"这里没有"的边界；客户端连接器的 HTTP 与 stdio 两种 transport、封闭权限词汇与能力裁剪层次、第三方上游的最小权限分组样板；请求-响应原文与复跑命令） |
| 翻译项目术语（执行 Agent/结果回传/备份清单 → 行业用语） | [terminology.md](terminology.md)（31 行映射表：叙事隐喻 ↔ 工程原语 ↔ 行业标准用语 + **冲突风险分级 A/B/C**（哪些可直说、哪些要加注、哪些与既有术语同名异义必须改写）+ 使用约定：内部保留隐喻、对外用专业词） |
| 了解 AI 协作 / commit 约定 | [AGENTS.md](../AGENTS.md) + [GIT-CONVENTION](https://github.com/bayernjf/bayjf/blob/dev/docs/GIT-CONVENTION.md)（本地优先 `../../bayjf/docs/GIT-CONVENTION.md`） |
| 查 2026-11 及更早的日期段，或 handoff 已滚出的变更记录（2026-12-14 之前的 179 条） | [handoff-archive-2026-12-20.md](handoff-archive-2026-12-20.md)（2026-12-20 滚出，原样搬运、冻结只读；handoff.md 只保留最新 5 条变更） |
| 接手或跨模块排查：看板、组织、对话各由哪些文件组成、怎么依赖、关键路径怎么走 | [architecture-chat-org-apollo.md](architecture-chat-org-apollo.md) v1.8（2026-12-25：模块总览、依赖方向、三个模块的规则与路径、连接层、测试覆盖；含审查修复后的函数与边界；server.ts / task-lifecycle.ts 拆出 route-support.ts、sse.ts、task-lifecycle-model.ts、task-lifecycle-executor.ts，server.ts 路由 handler 体外置为 memory-routes.ts、diary-routes.ts、skills-routes.ts、intents-routes.ts、escalations-routes.ts、connectors-routes.ts、data-domain-routes.ts、delegation-routes.ts、watches-routes.ts、roster-routes.ts、inbound-a2a-routes.ts、executor-routes.ts、mcp-routes.ts、observability-routes.ts、page-routes.ts、auth-routes.ts、event-stream-routes.ts） |
| 设计 Human 单聊、任务型群聊、Agent 参与策略与聊天 UX（长回复折叠 / 用户消息定位 / 搜索） | [21-collaboration-chat-v2-design.md](21-collaboration-chat-v2-design.md)（草案：principal 与 employee 分离、human 消息零 runtime、任务锚点群、上下文投影、权限审计与结构化升级） |
| 查看协作聊天 V2 的分阶段任务、依赖与验收安排 | [22-collaboration-chat-v2-plan.md](22-collaboration-chat-v2-plan.md)（规划基线：M0 Chat UX → M1 Human DM → M2 Task Group → M3 结构化升级；通用群聊延后；实施状态只记 handoff） |
| 查看看板 / 组织 / 对话三模块的代码审查发现与处置 | [reviews/2026-12-20-chat-org-apollo-review.md](reviews/2026-12-20-chat-org-apollo-review.md)（审查加修复：20 条发现已处置，deferred #48/#49 已销项并有隔离 E2E 覆盖，另有 2 条保留边界） |

## 文档状态约定

- **现行**：当前事实，AI 与开发者以此为准；改动直接更新。
- **历史**：决策过程记录，结论已体现在现行文档；如需修改结论，改现行文档而非历史记录。
- **归档**：冻结内容，只读参考，不追加新内容。
- **实施进度**：统一记在 [handoff.md](../handoff.md)，设计文档只写设计，不重复记进度。
- **完整清单**：所有文档（含一句话定位）见 [handoff.md](../handoff.md)「Project documents」区——那是清单的单一事实源，新增文档先在那里登记。
