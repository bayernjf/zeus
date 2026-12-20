# Agent Instructions

Zeus 项目的 AI 协作规范。写任何代码或文档前先读本节。

## 本地容器运行时（macOS）

本机 macOS 开发只用 OrbStack，不再使用 Docker Desktop。`docker` / `docker compose`
命令不变（`docker context` 为 `orbstack`）。拉公共镜像直连失败时，用
`docker.m.daocloud.io` 等镜像站前缀兜底。完整约定与恢复步骤见
`../bayjf/AGENTS.md` 的「本地容器运行时约定（macOS）」和
`~/000mycodes-backups/README.md`。

## 任务追踪与文档分层

**任务追踪与待办的主入口是 `handoff.md`**（状态、进度、待办、文档索引都在这里）；**方案/设计/规格的全文放 `docs/` 的独立文档**，handoff 只索引、不复制全文。

- 活跃待办 → `handoff.md`「Active work」区
- 缓做/低优项 → `docs/deferred-items.md`（每条带触发条件；handoff 只给索引）
- 产品定位/画像 → `docs/product-portrait.md`（可迭代活文档，演进日志在文末）
- 方案/设计/规格 → `docs/design-*.md`，一个主题一份（单一事实源）
- 触发条件满足 → 从 deferred-items 移回 handoff 待办区并标注重启日期

**新增文档后**：在 `handoff.md`「Project documents」区补一行索引（`docs/README.md` 文档地图同步）。

一句话：handoff = 索引 + 状态 + 待办，docs = 方案 + 设计 + 明细。接手先读 handoff，再按索引跳转。

## 文档锚点

`docs/` 与 `handoff.md` 里的代码锚点写成 `src/path.ts:12-20 #symbol`；`tests/doc-consistency.test.ts` 要求所引区间内含校验词。在锚点引用的文件上方增删行，锚点就漂移判红。

- 先 `npm run doc:anchors` 看报告（有漂移时退出码 1），再 `npm run doc:anchors:write` 原地重钉，然后复查 diff。
- 新区间保持原长度、从校验词所在行开始。校验词在文件里已不存在、只在 400 行以外出现、或短路径对应多个文件时脚本不改，列入 needs a person 交人工判断。
- 新写锚点一律带校验词；只写裸文件名（如 `registry.ts:210`）的引用门禁不解析，不要写。

## 文档状态约定

- **现行**：当前事实，以此为准；改动直接更新。
- **历史**：决策过程记录，结论已体现在现行文档；改结论改现行文档。
- **归档**：冻结内容，只读参考，不追加。
- **实施进度**：统一记在 handoff.md，设计文档只写设计，不重复记进度。

## 设计约束不可违反（见 docs/product-portrait.md）

1. **数据主权在用户**：给一个本地目录即可使用；用户的正文不出用户机器，备份与恢复是一等能力，不是附加特性。
2. **每个概念必须可执行**：文档里的任何抽象都要对应一个可运行的工程原语（可调用、可验证、可恢复），否则不写进文档与代码。
3. **能力接入只有三条通道**：MCP（连接外部系统）、Skill（能力与权限声明）、A2A（跨 Agent 协作）。任何新能力必须落到这三条通道之一，不允许私有旁路。
4. **个人数据域与企业数据域不互通**：默认单向隔离，跨域读写需要显式、签名、一次性的授权，且企业域数据不得回流到个人域。
5. **所有出站 HTTP 默认走 `guardedFetch`**（`src/util/outbound-dns.ts`）：`src/` 下禁止直接调用或引用裸全局 `fetch`——包括 `fetch(`、`?? fetch`、`?? globalThis.fetch`、`= fetch`、`cond ? fetch : …`、`fetch.bind`；也不要从 `undici` 导入 `fetch` / `request` / `stream` / `pipeline`。仅 `src/util/outbound-dns.ts` 自身豁免，浏览器侧内联脚本文本不受此限。DNS 重绑定守卫需在 connect 期钉住已检地址；内网对端走 `ZEUS_OUTBOUND_ALLOW_HOSTS` 放行。该约定由两层机器判红：`eslint.config.js` 的 `no-restricted-globals` / `no-restricted-syntax` / `no-restricted-imports`（语法树，随 `npm run lint` 执行）与 `tests/outbound-guard-drift.test.ts`（文本，另覆盖内联脚本文本）。

## 写作语言：只用专业术语

**文档、注释、提交信息、对外回答使用行业术语；不使用会暗示假机制的叙事隐喻，也不写"专业词（隐喻）"式括注**（2026-09-25 用户定的口径，判定标准见 terminology）。

判据是一条：**读者要不要做一次映射，以及那次映射会不会暗示一个并不存在的机制**——不是"词源是不是比喻"。因此：

- **清除**：封臣 / 效忠 / 战报 / 藏宝图 / 宝藏 / 封神榜 / 驾驶员 / 拍板 / 避风港 / 审计脊 / 立国三纲 / 交回 → 换专业用语。
- **保留**：编制 / 岗位 / 上岗 / 名册 / 导师带教 / 日记 / 移交（客观词），以及 内核 / 插件 / 连接器 / 扇出 / 底座（行业死隐喻）。像 `内核`→`运行时核心` 这类改动是**精确性修正**，理由要写对。
- **不得为了去隐喻改错语义**：例如把 `越界`（目录边界）替换成 `越权`（权限边界）是错的。任何替换先进 [docs/terminology.md](docs/terminology.md) 的判定表核对档位。
- 代码标识符、环境变量、HTTP 路径与协议字段（`executor` / `handshake` / `ZEUS_EXECUTOR_SEEDS` / `x-zeus-handshake` 等）是**接口的一部分**：不在措辞改造时顺手改名，要改单独批准（代价四档见 terminology）。

## Commit 规范

- 英文 `<type>(<scope>): <subject>`，如 `docs: add product portrait v0.1`
- 原子提交：一次只做一件事；docs/config/test/feature 分组提交
- 不 push（除非用户明确说）
- 作者保持用户身份，不加 AI co-author

git commit message 详细规范，看 [git-commit-message.md](./git-commit-message.md)

## 全局文档与 Git 规范

- Git 分支、提交、PR：优先读本地 `../bayjf/docs/GIT-CONVENTION.md`；远程/CI 兜底读 [GitHub](https://github.com/bayernjf/bayjf/blob/dev/docs/GIT-CONVENTION.md)。
- 文档目录、命名、handoff 与归档：遵循 [`bayjf/docs/DOC-CONVENTION.md`](../bayjf/docs/DOC-CONVENTION.md)。
- 本仓文档入口：[`docs/README.md`](docs/README.md)。
