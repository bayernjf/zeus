// @ts-check
(/** @this {any} */ function () {
  'use strict';

  // ===== 设计基础：i18n / 主题 / 确认对话框（契约 docs/design-ui-foundations.md §3/§5/§7） =====
  // I18N-RES-BEGIN
  /** @type {Record<string, any>} */
  const RES = {
    "zh-CN": {
      "app.brand": "Zeus",
      "nav.groupWork": "日常工作",
      "nav.groupAdmin": "管理配置",
      "nav.scheduled": "定时任务",
      "sched.newTask": "＋ 新建任务",
      "sched.org": "切换组织",
      "nav.chat": "对话",
      "nav.monitor": "监控",
      "nav.board": "Apollo",
      "board.needConn": "先连接内核，才知道看板在哪",
      "nav.oversight": "裁决",
      "nav.grants": "授权",
      "nav.org": "组织",
      "nav.runtimes": "运行时",
      "nav.catalog": "目录",
      "nav.roster": "名册",
      "nav.connect": "连接",
      "nav.audit": "审计",
      "nav.allFeatures": "全部功能",
      "nav.settings": "设置",
      "nav.theme": "主题",
      "nav.language": "语言",
      "nav.account": "账号",
      "page.sub.chat": "选择员工开始对话，支持技能、运行时与历史会话",
      "page.sub.board": "Apollo 任务看板与评审流转",
      "page.sub.scheduled": "定时任务与触发器管理",
      "page.sub.monitor": "意图识别、内核状态与运行指标",
      "page.sub.oversight": "需要人工处理的裁决队列",
      "page.sub.grants": "跨域授权、委托契约与无人值守触发器",
      "page.sub.org": "团队结构与员工编制",
      "page.sub.runtimes": "本机 Agent CLI 探测与角色绑定",
      "page.sub.catalog": "技能注册、组队解析与 MCP 连接器",
      "page.sub.meetings": "会议列表、发言纪要与决策记录",
      "page.sub.evals": "离线评测运行与失败检查",
      "page.sub.memory": "组织记忆事件、事实与遗忘台账",
      "page.sub.audit": "扇出与决策审计时间线",
      "page.sub.connect": "API 地址与内部令牌配置",
      "page.sub.intent": "单次意图的决策、分支与实时事件",
      "lang.zh": "中文",
      "lang.en": "EN",
      "common.close": "关闭",
      "cmd.title": "命令菜单",
      "cmd.placeholder": "搜索页面或操作…",
      "cmd.empty": "没有匹配的命令",
      "cmd.nav": "前往",
      "cmd.action": "操作",
      "cmd.newTask": "新建 Apollo 任务",
      "cmd.theme": "切换主题",
      "cmd.lang": "切换语言",
      "cmd.refresh": "刷新当前视图",
      "cmd.hint": "<kbd>↑</kbd><kbd>↓</kbd> 选择 · <kbd>Enter</kbd> 执行 · <kbd>Esc</kbd> 关闭",
      "chat.title": "对话",
      "chat.account": "本地账号",
      "chat.login": "登录",
      "chat.logout": "退出登录",
      "chat.bootstrap": "初始化本地账号",
      "chat.bootstrapHint": "仅当本机还没有任何本地账号时可用。密码至少 10 位。",
      "chat.username": "用户名",
      "chat.password": "密码",
      "chat.loggedInAs": "已登录：{name}",
      "chat.notLoggedIn": "尚未登录本地账号。Agent 对话仍可使用；Human DM 需要登录并绑定 human 员工。",
      "chat.bindings": "Human 员工绑定",
      "chat.localUsers": "本地账号",
      "chat.createUser": "新建本地账号",
      "chat.userCreated": "本地账号已创建",
      "chat.principal": "绑定到账号",
      "org.chatBound": "已绑定登录账号",
      "org.chatUnbound": "未绑定登录账号",
      "org.chatBindingUnknown": "登录本地账号后查看",
      "chat.bindEmployee": "绑定员工",
      "chat.unbind": "解绑",
      "chat.noBindings": "尚未绑定 human 员工",
      "chat.human": "Human",
      "chat.agent": "Agent",
      "chat.humanHint": "Human DM 只投递给对方账号，不调用 Agent runtime。",
      "chat.sending": "发送中…",
      "chat.unread": "{n} 条未读",
      "chat.accountFail": "账号操作失败：{msg}",
      "chat.bindFail": "绑定操作失败：{msg}",
      "chat.back": "返回对话列表",
      "chat.hint": "选一名 agent 员工，一对一对话；输入 / 调出技能",
      "chat.search": "搜索会话…",
      "chat.employees": "员工",
      "chat.employeeCount": "{n} 位",
      "chat.recent": "最近会话",
      "chat.conversationCount": "{n} 个",
      "chat.noConversations": "还没有会话",
      "chat.startConversation": "发起新对话",
      "chat.pickEmployeeTitle": "选择员工",
      "chat.pickEmployeeHint": "选择一名 Agent 员工开始新对话",
      "chat.employeeSearch": "搜索员工、角色或团队…",
      "chat.noEmployees": "没有可用的 Agent 员工",
      "chat.employeeUnavailable": "暂不可用",
      "chat.noMessage": "暂无消息",
      "chat.welcomeTitle": "开始一段对话",
      "chat.welcomeHint": "选择左侧最近会话，或发起新对话",
      "chat.viewConfig": "查看员工配置 ↗",
      "chat.artifactPanel": "产物面板（后续）",
      "chat.online": "在线",
      "chat.running": "运行中",
      "chat.offline": "离线",
      "chat.noRole": "Agent 员工",
      "chat.noTeam": "未分配团队",
      "chat.new": "新对话",
      "chat.searchToggle": "搜索消息",
      "chat.userMessages": "用户消息定位",
      "chat.closeUserMessages": "关闭用户消息定位",
      "chat.userMessageN": "第 {n} 条用户消息",
      "chat.expand": "展开",
      "chat.collapse": "折叠",
      "chat.options": "会话设置",
      "chat.send": "发送",
      "chat.placeholder": "说点什么…（/ 调出技能）",
      "chat.runtime": "运行时",
      "chat.runtimeValue": "运行时：{id}",
      "chat.fallbackValue": " · 备用：{id}",
      "chat.pickEmployeeConv": "选择员工后查看历史会话",
      "chat.peopleEmpty": "还没有可用的 agent 员工",
      "chat.conversations": "历史会话",
      "chat.convEmpty": "暂无历史会话",
      "chat.untitled": "新对话",
      "chat.rename": "重命名",
      "chat.renameShort": "改",
      "chat.renameTitle": "重命名会话",
      "chat.renameHint": "输入新的会话标题",
      "chat.renameDone": "已重命名",
      "chat.renameFail": "重命名失败：{msg}",
      "chat.delete": "删除",
      "chat.deleteShort": "删",
      "chat.deleteTitle": "删除会话",
      "chat.deleteConfirm": "删除会话「{title}」？聊天记录、轮次与私有临时工作区会一并清理，仓库目录不受影响。",
      "chat.deleteDone": "已删除会话",
      "chat.deleteFail": "删除失败：{msg}",
      "chat.deleteRunning": "会话正在运行，先停止再删除",
      "chat.skillsLabel": "技能",
      "chat.noSkills": "该员工未配置技能",
      "chat.suggest1": "你能做什么？",
      "chat.suggest2": "帮我梳理一下当前工作区的文件",
      "chat.suggest3": "给我一个今天的工作建议",
      "chat.runtimeUnavailable": "运行时不可用",
      "chat.pickEmployee": "从员工列表选一名开始对话",
      "chat.empty": "还没有消息，说点什么吧",
      "chat.thinking": "正在等 {name}（{runtime}）回话…",
      "chat.thinkingFallback": "正在等 {name}（首选 {runtime}）回话…若被限流会自动改用 {fallback}",
      "chat.runtimeFallback": "{actual} · 备用切换自 {requested}",
      "chat.loadFail": "加载对话失败：{msg}",
      "chat.loadEarlier": "加载更早消息",
      "chat.loadEarlierFail": "更早消息加载失败：{msg}",
      "chat.searchPlaceholder": "搜索本会话消息",
      "chat.searchScope": "范围",
      "chat.searchScopeCurrent": "当前会话",
      "chat.searchScopeAll": "全部会话",
      "chat.searchRole": "角色",
      "chat.searchRoleAll": "全部",
      "chat.searchRoleUser": "用户",
      "chat.searchRoleAgent": "Agent",
      "chat.searchRoleSystem": "系统",
      "chat.searchFrom": "从",
      "chat.searchTo": "到",
      "chat.searchPrev": "上一处",
      "chat.searchNext": "下一处",
      "chat.searchGo": "搜索",
      "chat.searchClear": "清除",
      "chat.searching": "搜索中…",
      "chat.searchEmpty": "没有匹配的消息",
      "chat.searchCount": "命中 {n} 条",
      "chat.searchMore": "仅显示最新 {n} 条命中",
      "chat.searchFail": "搜索失败：{msg}",
      "chat.searchJumpFail": "这条消息已不在保留的历史里",
      "chat.export": "导出",
      "chat.exportTitle": "导出为 Markdown",
      "chat.exportDone": "已下载 {name}",
      "chat.exportFail": "导出失败：{msg}",
      "chat.sendFail": "发送失败：{msg}",
      "chat.emptyInput": "说点什么再发送",
      "chat.chipRemove": "移除技能",
      "chat.thoughts": "思考过程（{n}）",
      "chat.tools": "工具调用（{n}）",
      "chat.permLabel": "需要授权：{tool}",
      "chat.permAnswered": "已应答授权请求",
      "chat.permReject": "拒绝",
      "chat.workspace": "工作区",
      "chat.workspacePrivate": "本次会话私有（临时）",
      "chat.workspacePick": "选择项目",
      "chat.workspaceHint": "当前在临时工作区，文件只保存在本次对话；要改项目点这里选择",
      "chat.workspaceTitle": "切换工作区",
      "chat.workspaceCurrent": "当前：{label}",
      "chat.workspaceConfirm": "{from} → {to}",
      "chat.workspaceImpact": "将停止当前生成（如有）、关闭旧执行会话并按新目录重新打开、清空本会话已授予的权限、开启新的执行上下文（聊天记录保留，但不继承旧 ACP 内部上下文）；旧项目已产生的改动不会回退，旧临时目录文件保留到会话删除。",
      "chat.workspaceSwitch": "切换并重开执行会话",
      "chat.workspaceNewConv": "新开会话",
      "chat.workspaceSwitched": "工作区已切换",
      "chat.workspaceFail": "切换工作区失败：{msg}",
      "chat.workspaceDisabled": "先停止当前生成",
      "chat.workspaceClickHint": "点击切换工作区",
      "chat.workspaceUnavailable": "路径不存在",
      "chat.workspaceDirty": "有未提交改动",
      "chat.workspaceClean": "工作区干净",
      "chat.workspaceActiveRuns": "同仓库有 {n} 个运行中的任务",
      "chat.workspaceRepoMeta": "分支 {branch} · {dirty}",
      "chat.permAllowOnce": "允许一次",
      "chat.permAllowSession": "本会话允许",
      "chat.permExpired": "授权请求已过期（已按拒绝处理）",
      "chat.permPath": "路径：{path}",
      "chat.permCommand": "命令：{cmd}",
      "chat.permAnswerFail": "授权应答失败：{msg}",
      "chat.streaming": "正在输出（{runtime}）· {s}s",
      "chat.streamDenied": "无权访问流（HTTP {status}）",
      "chat.skillsNone": "该员工没有可用技能",
      "chat.skillsNoMatch": "没有匹配的技能",
      "chat.copy": "复制",
      "chat.copied": "已复制",
      "chat.copyFail": "复制失败，请手动选中代码",
      "chat.stop": "停止",
      "chat.stopFail": "停止失败：{msg}",
      "chat.retry": "重试",
      "chat.retryFail": "重试失败：{msg}",
      "chat.concurrencyLimit": "当前对话并发已满（{running}/{limit}），等正在运行的一轮结束后再试",
      "chat.concurrencyLimitEmployee": "该员工的对话并发已满（{running}/{limit}），等正在运行的一轮结束后再试",
      "chat.failDetail": "查看原始错误",
      "chat.fail.rate_limit": "运行时被限流，这一轮没答完",
      "chat.fail.auth": "运行时鉴权失败，先修好凭证再重试",
      "chat.fail.timeout": "运行时超时，没有按时答完",
      "chat.fail.runtime_missing": "运行时未注册，这一轮没法执行",
      "chat.fail.empty_output": "运行时没有输出任何内容",
      "chat.fail.exit_error": "运行时异常退出",
      "chat.fail.unknown": "运行时没有答上来",
      "chat.fail.cancelled": "这一轮已停止",
      "chat.newGroup": "新建任务群",
      "chat.newGroupShort": "任务群",
      "chat.taskGroup": "任务群",
      "chat.groupInfo": "群信息",
      "chat.groupInfoTitle": "任务群信息",
      "chat.groupLoginRequired": "请先登录本地账号后再使用任务群",
      "chat.groupNeedBinding": "请先在「本地账号」绑定一个 human 员工后再创建任务群",
      "chat.groupNeedAnchor": "请选择一个任务锚点（看板卡片或组织任务）",
      "chat.groupNeedTitle": "请输入任务群标题",
      "chat.groupCreateTitle": "新建任务群",
      "chat.groupCreateHint": "任务群必须绑定一个看板卡片或组织任务；创建后可在群信息里调整参与者与 Agent 策略。",
      "chat.groupOrg": "所属组织",
      "chat.groupAnchorLabel": "任务锚点",
      "chat.groupTitleLabel": "群标题（可选）",
      "chat.groupTitlePlaceholder": "默认沿用任务标题",
      "chat.groupParticipantsLabel": "邀请参与者",
      "chat.groupPolicyLabel": "策略",
      "chat.groupNoTasks": "该组织暂无可绑定的看板卡片或组织任务",
      "chat.groupLoading": "正在加载任务锚点…",
      "chat.groupCreate": "创建任务群",
      "chat.groupCreated": "任务群已创建",
      "chat.groupCreateFail": "创建任务群失败：{msg}",
      "chat.anchor.board_card": "看板卡片",
      "chat.anchor.org_task": "组织任务",
      "chat.noAnchor": "未找到任务锚点",
      "chat.upgrades": "升级",
      "chat.upgradeTitle": "结构化升级与结果",
      "chat.upgradeSources": "选择来源消息",
      "chat.upgradeNoMessages": "当前没有可选消息，请先发送群消息。",
      "chat.upgradeKind": "升级类型",
      "chat.upgrade.kind.meeting": "会议",
      "chat.upgrade.kind.decision": "决策",
      "chat.upgrade.kind.execution": "执行任务",
      "chat.upgrade.rationale": "理由",
      "chat.upgrade.rationalePh": "为什么要升级这些消息",
      "chat.upgrade.chosen": "采纳方案（每行一项）",
      "chat.upgrade.rejected": "否决方案（每行一项）",
      "chat.upgrade.goal": "目标",
      "chat.upgrade.constraints": "约束",
      "chat.upgrade.acceptance": "验收标准",
      "chat.upgrade.workspaceRepo": "绑定工作区仓库（可选）",
      "chat.upgrade.workspaceRepoNone": "不绑定仓库（仅对话/命令）",
      "chat.upgrade.workspaceHint": "绑定后任务在隔离 git worktree 修改代码并提交，完成后需在此人工验收合并回主仓。",
      "chat.upgrade.deadline": "截止时间",
      "chat.upgrade.deadlineDefault": "默认（使用服务配置）",
      "chat.upgrade.deadlineMinutes": "{m} 分钟",
      "chat.upgrade.assignee": "负责人",
      "chat.upgrade.assigneePick": "选择负责人",
      "chat.upgrade.title": "任务标题（可选）",
      "chat.upgrade.submit": "发起升级",
      "chat.upgrade.confirm": "确认创建任务",
      "chat.upgrade.retry": "重试确认",
      "chat.upgrade.cancel": "取消请求",
      "chat.upgrade.created": "升级已创建",
      "chat.upgrade.confirmed": "组织任务已创建（待派发）",
      "chat.upgrade.cancelled": "升级请求已取消",
      "chat.upgrade.failed": "操作失败：{msg}",
      "chat.upgrade.needSources": "请至少选择一条来源消息",
      "chat.upgrade.needRationale": "请填写升级理由",
      "chat.upgrade.needDecision": "请填写采纳与否决方案",
      "chat.upgrade.needExecution": "请填写目标、约束、验收标准与负责人",
      "chat.upgrade.empty": "还没有升级记录",
      "chat.upgrade.results": "结果回链",
      "chat.upgrade.sourceCount": "{n} 条来源消息",
      "chat.upgrade.target": "结果对象",
      "chat.upgrade.error": "错误码：{code}",
      "chat.upgrade.confirmHint": "确认后只创建待派发组织任务，不会自动执行。",
      "chat.upgrade.precheck": "预检",
      "chat.upgrade.precheckHint": "选择员工、仓库和截止时间后自动预检，确认前还会再次校验。",
      "chat.upgrade.precheckReady": "预检通过，可以确认创建任务。",
      "chat.upgrade.precheckBlocked": "预检未通过，已阻止提交；请修正阻塞项后再确认。",
      "chat.upgrade.precheckFailed": "预检失败：{msg}",
      "chat.upgrade.ownerOnly": "只有任务群 Owner 可以发起或确认升级；其他成员只读。",
      "chat.upgrade.jumpSource": "定位来源消息",
      "chat.upgrade.status.requested": "待确认",
      "chat.upgrade.status.completed": "已完成",
      "chat.upgrade.status.failed": "失败",
      "chat.upgrade.status.cancelled": "已取消",
      "chat.upgrade.link.meeting": "会议",
      "chat.upgrade.link.decision": "决策",
      "chat.upgrade.link.org_task": "组织任务",
      "chat.upgrade.link.board_card": "看板卡片",
      "chat.orgTask.loading": "加载任务状态…",
      "chat.orgTask.refresh": "刷新",
      "chat.orgTask.dispatch": "派发",
      "chat.orgTask.retry": "重新派发",
      "chat.orgTask.retried": "已重新派发任务",
      "chat.orgTask.cancel": "取消任务",
      "chat.orgTask.cancelConfirm": "确定取消这个任务？运行中的执行会被中止。",
      "chat.orgTask.cancelled": "任务已取消",
      "chat.orgTask.workspace": "工作区仓库",
      "chat.orgTask.workspaceChanges": "代码变更摘要",
      "chat.orgTask.workspaceCommits": "领先提交",
      "chat.orgTask.workspaceFiles": "变更文件",
      "chat.orgTask.workspaceUncommitted": "有未提交改动（验收合并可能被阻止，可驳回重跑）",
      "chat.orgTask.workspaceUntracked": "含未跟踪文件（需提交才会合入）",
      "chat.orgTask.workspaceDiffStat": "查看 diff 统计",
      "chat.orgTask.workspaceDiffPatch": "查看代码改动 (diff)",
      "chat.orgTask.reviewAccept": "验收合并",
      "chat.orgTask.reviewReject": "驳回重跑",
      "chat.orgTask.reviewAcceptConfirm": "确认将 worktree 的提交合并回基线仓库？合并成功后任务转为已完成并清理工作区。",
      "chat.orgTask.reviewRejectConfirm": "确认驳回并按原指令重跑？本次未合并的 worktree 改动将被丢弃，任务会立即重新派发。",
      "chat.orgTask.reviewAccepted": "已验收合并到基线，任务已完成",
      "chat.orgTask.reviewRejected": "已驳回，任务回到待派发",
      "chat.orgTask.reviewFailed": "操作失败：{msg}",
      "chat.orgTask.rejectEditTitle": "驳回并重跑任务",
      "chat.orgTask.rejectEditHint": "本次未合并的 worktree 改动将被丢弃并重新签出干净工作区。可修改下方字段后保存重跑，或点「原样重跑」按原指令重跑；截止时间选默认会清除自定义截止时间。",
      "chat.orgTask.rejectSubmit": "保存修改并重跑",
      "chat.orgTask.rejectOriginal": "原样重跑",
      "chat.orgTask.rejectedRerunning": "已驳回并重新派发任务",
      "chat.orgTask.deadlineLabel": "截止时间",
      "chat.orgTask.deadlineMinutes": "{m} 分钟（任务级）",
      "chat.orgTask.retryEdit": "修改后重试",
      "chat.orgTask.retryEditTitle": "修改后重新派发任务",
      "chat.orgTask.retryEditHint": "修改仅作用于本次重试，保存后立即重开并派发。截止时间选默认会清除该任务此前的自定义截止时间。",
      "chat.orgTask.retryPrecheckHint": "修改执行员工、工作区或任务内容后会自动预检；预检通过后才能保存并重新派发。",
      "chat.orgTask.retrySubmit": "保存并重新派发",
      "chat.orgTask.retryNeedFields": "请填写任务标题，以及完整的目标、约束与验收标准",
      "chat.orgTask.retryFeedback": "补充反馈（传给执行 agent）",
      "chat.orgTask.retryFeedbackHint": "可选。只填这句反馈、不改上方目标字段时，直接点主按钮重跑也会把反馈带给本轮 agent；重跑后详情卡会显示最近一次重跑反馈。",
      "chat.orgTask.lastRunFeedback": "上轮重跑反馈",
      "chat.orgTask.specSummary": "执行要求与验收标准",
      "chat.orgTask.viewSourceMessages": "查看来源消息",
      "chat.orgTask.titleField": "任务标题",
      "chat.orgTask.cancelFailed": "取消失败：{msg}",
      "chat.orgTask.assignee": "负责人",
      "chat.orgTask.updated": "更新时间",
      "chat.orgTask.progress": "当前阶段",
      "chat.orgTask.result": "执行结果",
      "chat.orgTask.error": "执行失败",
      "chat.orgTask.runningHint": "任务正在执行，状态会自动刷新",
      "chat.orgTask.dispatched": "已派发任务",
      "chat.orgTask.failed": "派发失败：{msg}",
      "chat.orgTask.loadFailed": "加载任务失败：{msg}",
      "chat.orgTask.executorUnconfigured": "当前进程未配置任务执行器，无法派发（需配置执行臂）",
      "chat.orgTask.status.pending": "待派发",
      "chat.orgTask.status.dispatched": "已派发",
      "chat.orgTask.status.running": "执行中",
      "chat.orgTask.status.review": "待复核",
      "chat.orgTask.status.awaiting_decision": "待裁决",
      "chat.orgTask.status.done": "已完成",
      "chat.orgTask.status.failed": "失败",
      "chat.orgTask.status.cancelled": "已取消",
      "chat.orgTask.stripTitle": "组织任务",
      "chat.orgTask.stripShowDone": "显示已完成 ({n})",
      "chat.orgTask.stripHideDone": "收起已完成",
      "chat.orgTask.stripGoReview": "去验收",
      "chat.orgTask.stripToastReview": "任务待人审：{title}",
      "chat.orgTask.stripToastFailed": "任务失败：{title}",
      "chat.orgTask.stripToastDone": "任务已完成：{title}",
      "chat.orgTask.stripViewDiff": "查看 diff",
      "chat.orgTask.stripHideDiff": "收起 diff",
      "chat.orgTask.stripOpenDetail": "完整详情",
      "chat.orgTask.stripInlineReviewAria": "任务内联验收",
      "chat.orgTask.stripInlineClose": "收起内联验收",
      "chat.orgTask.stripInlineFiles": "变更文件 {n} 个",
      "chat.orgTask.stripInlineCommits": "提交 {n} 个",
      "chat.orgTask.stripInlineNoDiff": "未返回文本 diff（可能只有未跟踪文件或无代码改动），可展开执行结果或打开完整详情查看。",
      "chat.orgTask.stripRejectEditSummary": "修改标题 / 目标 / 约束 / 验收 / 截止时间（可选）",
      "chat.orgTask.stripPrecheckConfig": "预检/配置",
      "chat.orgTask.stripPrecheckChipOk": "可派发",
      "chat.orgTask.stripPrecheckChipBlock": "{n} 项阻塞",
      "chat.orgTask.stripPrecheckChipWarn": "仅对话",
      "chat.orgTask.stripPrecheckChipFailed": "预检失败：{msg}",
      "chat.orgTask.stripPrecheckRetry": "重试预检",
      "chat.orgTask.stripPrecheckFailedUnknown": "接口响应异常",
      "chat.orgTask.stripFailSummary": "失败摘要：{msg}",
      "chat.orgTask.stripFailSummaryUnknown": "暂无错误详情",
      "chat.orgTask.ownerOnly": "只有任务群 Owner 可以操作失败任务；其他成员只读。",
      "chat.orgTask.precheckPanelTitle": "派发前预检与配置",
      "chat.orgTask.precheckPanelAria": "任务派发前预检",
      "chat.orgTask.precheckReadyBadge": "预检通过",
      "chat.orgTask.precheckBlockedBadge": "有阻塞项",
      "chat.orgTask.precheckChecking": "正在预检…",
      "chat.orgTask.precheckSummaryEmployee": "执行员工",
      "chat.orgTask.precheckSummaryWorkspace": "工作区",
      "chat.orgTask.precheckSummaryDeadline": "截止时间",
      "chat.orgTask.precheckDeadlineDefaultHint": "默认 {m} 分钟",
      "chat.orgTask.precheckModeWorkspace": "工作区改码（需验收合并）",
      "chat.orgTask.precheckModeChat": "仅对话/命令（不改基线仓库）",
      "chat.orgTask.precheckNoEmployee": "未指派员工",
      "chat.orgTask.precheckEditHint": "保存后立即更新任务；绑定仓库会自动开启人审（改动需验收合并后才会并入基线）。",
      "chat.orgTask.precheckSave": "保存修改",
      "chat.orgTask.precheckSaveDispatch": "保存并派发",
      "chat.orgTask.precheckPreviewEdit": "预览当前填写",
      "chat.orgTask.precheckSaved": "任务配置已保存",
      "chat.orgTask.precheckFailed": "预检操作失败：{msg}",
      "chat.orgTask.precheckBlockedToast": "派发被预检拦截，请在下方处理阻塞项",
      "chat.orgTask.precheck.msg.DEPENDENCIES_OK": "前置依赖已全部完成或未声明依赖",
      "chat.orgTask.precheck.msg.TASK_BLOCKED": "前置依赖未完成：{ids}",
      "chat.orgTask.precheck.msg.ASSIGNEE_OK": "执行员工：{name}（{runtime}）",
      "chat.orgTask.precheck.msg.EMPLOYEE_REQUIRED": "未指派执行员工",
      "chat.orgTask.precheck.msg.EMPLOYEE_NOT_FOUND": "执行员工不存在或已被删除",
      "chat.orgTask.precheck.msg.EMPLOYEE_ORG_MISMATCH": "执行员工不属于本组织",
      "chat.orgTask.precheck.msg.EMPLOYEE_INACTIVE": "员工「{name}」已停用，无法执行任务",
      "chat.orgTask.precheck.msg.EMPLOYEE_HUMAN": "「{name}」是人类员工，只能复核不能执行",
      "chat.orgTask.precheck.msg.RUNTIME_MISSING": "员工「{name}」未配置 Agent Harness（runtimeId）",
      "chat.orgTask.precheck.msg.SKILL_UNRESOLVED": "员工技能配置无法加载：{msg}",
      "chat.orgTask.precheck.fixTaskLabel": "查看依赖任务",
      "chat.orgTask.precheck.fixTaskAria": "查看依赖任务：{title}",
      "chat.orgTask.precheck.fixDependency": "依赖任务：{title}（{status}）",
      "chat.orgTask.precheck.fixDependencyMissing": "依赖任务不可用：{id}（不存在或无权查看）",
      "chat.orgTask.precheck.fixDependencyStatusMissing": "未知",
      "chat.orgTask.precheck.fixOpenTaskUnavailable": "无法打开依赖任务：不在当前任务群或无权查看",
      "chat.orgTask.precheck.fixEmployee": "去修改员工技能",
      "chat.orgTask.precheck.fixEmployeeHint": "到组织页修改「{name}」的技能或运行时",
      "chat.orgTask.precheck.fixEmployeeUnavailable": "无法打开员工配置：员工不存在或无权访问",
      "chat.orgTask.precheck.availableAgents": "可用 agent 建议：{names}",
      "chat.orgTask.precheck.msg.SOP_OK": "SOP 权限匹配通过",
      "chat.orgTask.precheck.msg.SOP_MISSING": "找不到对应工作流 SOP：{msg}",
      "chat.orgTask.precheck.msg.SOP_INCOMPATIBLE": "权限不足以执行 SOP：{msg}",
      "chat.orgTask.precheck.msg.NO_WORKSPACE_CHAT_ONLY": "未绑定工作区仓库：将在临时目录运行，不会修改基线仓库代码",
      "chat.orgTask.precheck.msg.WORKSPACE_MANAGER_UNAVAILABLE": "服务端未配置工作区管理器，无法创建工作区",
      "chat.orgTask.precheck.msg.WORKSPACE_REPO_MISSING": "基线仓库目录不存在：{repo}",
      "chat.orgTask.precheck.msg.WORKSPACE_REPO_NOT_ALLOWED": "基线仓库不在服务端白名单内：{repo}",
      "chat.orgTask.precheck.msg.WORKSPACE_REPO_NOT_GIT": "目标目录不是可用的 git 仓库：{repo}",
      "chat.orgTask.precheck.msg.WORKSPACE_BASE_REF_INVALID": "基线分支或引用不存在：{repo}",
      "chat.orgTask.precheck.msg.WORKSPACE_OK": "工作区仓库可用（{repo}）",
      "chat.orgTask.precheck.msg.PAYLOAD_FIELDS_MISSING": "执行内容缺少必填项：{fields}",
      "chat.orgTask.precheck.msg.RUNTIME_MISMATCH": "员工运行时为 {employeeRuntime}，任务却指定了 {payloadRuntime}（切换或重选员工后保存会自动对齐）",
      "chat.orgTask.precheck.msg.PAYLOAD_OK": "目标 / 约束 / 验收标准齐备",
      "chat.orgTask.precheck.msg.DEADLINE_OVERRIDE": "截止时间：{m} 分钟（按任务自定义）",
      "chat.orgTask.precheck.msg.DEADLINE_DEFAULT": "截止时间：{m} 分钟（服务端默认）",
      "chat.orgTask.precheck.msg.TASK_NOT_PENDING": "任务已不在待派发状态（{status}）",
      "chat.orgTask.precheck.msg.TASK_NOT_RETRYABLE": "任务当前状态不可重试（{status}）",
      "chat.groupParticipantsSummary": "{n} 位参与者 · {names}",
      "chat.groupOwner": "Owner",
      "chat.groupMember": "成员",
      "chat.groupMemberLeft": "已离开",
      "chat.groupAnchorSection": "任务锚点",
      "chat.groupMembersSection": "参与者与策略",
      "chat.groupAddMember": "添加参与者",
      "chat.groupAdd": "添加",
      "chat.groupRemove": "移除",
      "chat.groupRemoveFail": "移除参与者失败：{msg}",
      "chat.groupAdded": "已添加参与者",
      "chat.groupAddFail": "添加参与者失败：{msg}",
      "chat.groupNoAvailable": "没有可添加的成员",
      "chat.groupMeta": "{role} · {type} · {staffId}",
      "chat.anchorDescription": "说明",
      "chat.anchorAcceptance": "验收标准",
      "chat.anchorConstraints": "约束",
      "chat.policy.manual": "手动触发",
      "chat.policy.mention": "提及触发",
      "chat.policy.reply": "回复触发",
      "chat.policyUpdated": "策略已更新",
      "chat.policyUpdateFail": "更新策略失败：{msg}",
      "chat.agentRunning": "运行中",
      "chat.agentQueued": "排队中",
      "chat.agentIdle": "空闲",
      "chat.agentStatus": "{name}：{status}",
      "chat.agentTrigger": "触发",
      "chat.agentTriggered": "已触发 {name}",
      "chat.agentQueuedToast": "{name} 已进入队列",
      "chat.triggerFail": "触发 Agent 失败：{msg}",
      "chat.queueFull": "Agent 队列已满，请等待正在运行的任务结束后再触发",
      "chat.triggerFailed": "Agent 触发失败，请稍后重试",
      "chat.triggerFailedFor": "{names} 触发失败，请稍后重试",
      "chat.queueFullFor": "队列已满：{names}",
      "chat.mention": "提及",
      "chat.mentionTitle": "提及参与者",
      "chat.mentionEmpty": "没有可提及的参与者",
      "chat.reply": "回复",
      "chat.replyTo": "回复此消息",
      "chat.replyCancel": "取消回复",
      "chat.replyBar": "回复 {name}：{preview}",
      "chat.replyTargetUnknown": "未知消息",
      "chat.replyQuote": "{name}：{preview}",
      "chat.unknownMember": "未知成员",
      "chat.groupActivity": "{n} 个进行中",
      "chat.memberSeparator": "、",
      "chat.groupEmptyHint": "在下方输入消息；用 @ 提及参与者，或回复某条消息来触发 Agent。Agent 会在群内按任务上下文接手。",
      "chat.groupRemoved": "已移除参与者",
      "rt.title": "Agent 运行时",
      "rt.hint": "探测 PATH 与常见安装目录；点击查看该 CLI 下的 Agent 员工",
      "rt.createTitle": "新建 Agent 员工（绑定该运行时）",
      "rt.createHint": "type=agent · profile.runtimeId=所选 CLI",
      "rt.org": "所属组织",
      "rt.team": "所属团队",
      "rt.name": "名称",
      "rt.desc": "业务职务（可选）",
      "rt.prompt": "系统提示词",
      "rt.createRun": "创建",
      "rt.col.name": "运行时",
      "rt.col.role": "角色",
      "rt.col.version": "版本",
      "rt.col.status": "状态",
      "rt.col.roles": "员工",
      "rt.col.id": "工号",
      "rt.col.team": "团队",
      "rt.col.prompt": "系统提示词",
      "rt.installed": "已安装",
      "rt.builtIn": "built-in",
      "rt.notInstalled": "未安装",
      "rt.viewRoles": "查看员工",
      "rt.rolesOf": "{n} 位员工",
      "rt.noRoles": "该 CLI 下还没有 Agent 员工，点下方新建一个。",
      "rt.noRuntimes": "运行时发现不可用",
      "rt.empty": "没有运行时候选",
      "rt.pickRuntime": "先点击一个运行时",
      "rt.needName": "给员工起个名字",
      "rt.needTeam": "先选所属组织和团队",
      "rt.created": "已创建员工 {name}",
      "rt.createFailed": "创建失败：{msg}",
      "skill.action.install": "安装",
      "skill.action.uninstall": "卸载",
      "skill.action.deprecate": "弃用",
      "skill.action.harden": "收敛权限",
      "skill.confirmInstall": "确定将技能 {id}（{version}）置为 active 吗？",
      "skill.confirmUninstall": "确定卸载技能 {id}（{version}）吗？卸载立即移出组队解析与默认查询，可重装。",
      "skill.confirmDeprecate": "确定弃用技能 {id}（{version}）吗？弃用后不可新装。",
      "skill.hardenTitle": "收敛技能权限",
      "skill.hardenBody": "技能 {id}（{version}）的权限声明，每行一条（scope 或 scope:action）。harden 只能收窄：越出既有声明的请求会被 400 拒绝。留空则不修改 permissions。",
      "skill.installed": "已安装 {id}",
      "skill.uninstalled": "已卸载 {id}",
      "skill.deprecatedDone": "已弃用 {id}",
      "skill.hardened": "已收敛 {id} 权限",
      "skill.actionFailed": "{action}失败：{msg}",
      "skill.registerTitle": "注册技能（显式规格）",
      "skill.registerBody": "id、name、version（major.minor.patch）、description 必填；tags / aliases / dependencies 用逗号分隔；permissions 每行一条（如 data-domain:read）；inputs / outputs 填 JSON 对象。同 id 同版本不可重复注册，依赖须先注册。",
      "skill.register": "注册技能",
      "skill.id": "技能 ID",
      "skill.idPh": "如 code-review",
      "skill.name": "名称",
      "skill.version": "版本（major.minor.patch）",
      "skill.versionPh": "1.0.0",
      "skill.domain": "域（可选）",
      "skill.domainPh": "如 code",
      "skill.description": "描述",
      "skill.tags": "标签（逗号分隔，可选）",
      "skill.aliases": "别名（逗号分隔，可选）",
      "skill.permissions": "权限（每行一条，可选）",
      "skill.dependencies": "依赖技能 id（逗号分隔，可选）",
      "skill.inputs": "inputs（JSON 对象，可选）",
      "skill.outputs": "outputs（JSON 对象，可选）",
      "skill.registerRequired": "请填写技能 ID、名称、版本和描述",
      "skill.registerBadJson": "{field} 必须是 JSON 对象",
      "skill.registered": "已注册 {id}@{version}",
      "skill.registerFailed": "注册技能失败：{msg}",
      "team.title": "解析技能组队",
      "team.body": "输入一组必需技能 id（逗号或换行分隔），按 active 版本声明的提供方逐槽解析。只有一个提供方的槽位可自动分配，多个提供方需人工明确，缺失会列出。",
      "team.skills": "必需技能 id（逗号或换行分隔）",
      "team.skillsPh": "如 code-review, docs",
      "team.resolve": "解析组队",
      "team.needSkills": "请至少填入一个技能 id",
      "team.failed": "组队解析失败：{msg}",
      "team.summaryComplete": "组队完整：{n} 个槽位均可自动分配",
      "team.summaryIncomplete": "组队不完整：缺失：{missing}；有歧义：{ambiguous}",
      "team.none": "无",
      "team.slotOk": "可自动分配",
      "team.slotAmbiguous": "有歧义（{n} 个提供方）",
      "team.slotMissing": "缺失提供方",
      "team.col.skill": "技能",
      "team.col.providers": "提供方",
      "team.col.status": "状态",
      "app.tagline": "对话 · 看板 · 定时任务 · 监控 · 裁决 · 组织 · 审计",
      "app.apiOnly": "UI 仅消费现有 HTTP API",
      "conn.none": "未连接",
      "top.refresh": "刷新",
      "top.more": "更多操作",
      "recog.title": "意图识别",
      "recog.hint": "仅识别不派发",
      "recog.text": "操作者指令（自然语言）",
      "common.dataDomain": "数据域",
      "recog.run": "识别",
      "dispatch.title": "派发意图",
      "common.skill": "技能",
      "dispatch.executors": "主体（逗号分隔，可选，缺省自动选靶）",
      "common.mode": "模式",
      "dispatch.modePlan": "plan（默认）",
      "dispatch.modeExecute": "execute（需执行授权票据）",
      "dispatch.params": "参数（JSON，可选）",
      "dispatch.run": "派发",
      "state.title": "内核状态",
      "metrics.title": "并发指标",
      "trend.title": "并发趋势",
      "trend.hint": "前端 3s 采样 · 最近 40 个采样点",
      "trend.waiting": "等待采样…",
      "roster.title": "名册",
      "roster.hint": "吊销即刻断流 · 恢复为显式审计动作",
      "audit.title": "扇出 / 决策时间线",
      "audit.hint": "服务端过滤 decision/executor · 关键字前端过滤",
      "audit.allDecisions": "全部决策",
      "audit.apply": "应用",
      "domains.title": "数据域与跨域授权",
      "recent.title": "最近意图",
      "recent.hint": "本浏览器记录",
      "esc.title": "待裁决队列",
      "grant.title": "签发跨域授权",
      "grant.subject": "主体（executor 名 / 身份）",
      "grant.dataDomain": "企业数据域",
      "grant.access": "访问级别",
      "grant.accessRead": "read（读）",
      "grant.accessWrite": "write（写）",
      "common.grantedBy": "签发者",
      "grant.reason": "理由（进审计）",
      "grant.run": "签发授权",
      "grant.active": "生效授权",
      "grant.needSubject": "必须给出主体（执行 Agent 名或身份）",
      "grant.needDataDomain": "没有可授权的企业数据域——先挂载一个企业域",
      "grant.confirm": "确定向 {subject} 开放企业域 {dataDomain} 的 {access} 权限吗？这是一次跨域放行，会进审计。",
      "grant.issued": "已签发授权：{id}",
      "grant.failed": "签发失败：{msg}",
      "contract.title": "签发委托契约",
      "contract.tickets": "子票据上限",
      "contract.concurrent": "并发上限",
      "contract.hint": "能力固定 execute，窗口 24 小时；越界自动停用并升级人工。撤销即刻阻断派生。",
      "contract.run": "签发契约",
      "contract.list": "委托契约",
      "watch.title": "登记无人值守触发器",
      "watch.subject": "意图主题",
      "watch.source": "谓词源",
      "watch.field": "字段",
      "watch.value": "阈值",
      "watch.interval": "间隔（秒）",
      "watch.fires": "触发预算",
      "watch.delegation": "execute 委托契约 ID（execute 模式必填）",
      "watch.hint": "内核不持定时器：登记后由外部调度器周期驱动，也可以在这里手动评估一次。",
      "watch.run": "登记触发器",
      "watch.list": "无人值守触发器",
      "watch.tick": "立即评估一次",
      "org.title": "组织编制",
      "org.titleHint": "组织 · 团队 · 员工",
      "org.newEmployee": "＋ 新建员工",
      "org.writeHint": "写面仅对操作者开放（zeus:org:write）；员工与看板 MCP 令牌无此 scope。结构变更走显式表单与二次确认，不做拖拽。",
      "org.newOrg": "＋ 新建组织",
      "org.newOrgTitle": "新建组织",
      "org.orgName": "组织名称",
      "org.orgCode": "组织编码（3 位小写字母）",
      "org.orgScale": "规模档位",
      "org.orgLimit": "并发上限（可选）",
      "org.optional": "（不设置）",
      "org.codeInvalid": "组织编码必须是 3 位小写字母",
      "org.codeLabel": "编码 {code}",
      "org.confirmOrg": "创建新组织「{name}」？",
      "org.createOrgDone": "已创建组织 {name}",
      "org.newTeam": "＋ 新建团队",
      "org.newTeamTitle": "新建团队",
      "org.editTeam": "编辑团队",
      "org.editTeamTitle": "编辑团队 {name}",
      "org.teamName": "团队名称",
      "org.teamDesc": "描述（可选）",
      "org.confirmTeam": "保存团队「{name}」的结构变更？",
      "org.teamSaved": "已保存团队 {name}",
      "org.noTeams": "尚未创建团队",
      "org.newEmployeeHere": "＋ 新建员工",
      "org.newEmployeeNoOrg": "请先创建组织",
      "org.editEmployee": "编辑",
      "org.newEmpTitle": "新建员工",
      "org.editEmpTitle": "编辑员工 {name}",
      "org.empName": "姓名",
      "org.empType": "类型",
      "org.empStatus": "状态",
      "org.empTeam": "所属团队",
      "org.empTeamNone": "不指定团队",
      "org.empOrgAuthority": "组织权限",
      "org.empTeamAuthority": "团队权限",
      "org.empAuthNone": "无",
      "org.empReportTo": "汇报对象",
      "org.empReportNone": "无",
      "org.empRole": "岗位 / 角色",
      "org.empRuntime": "运行时",
      "org.empConcurrency": "并发（1–5）",
      "org.empSkills": "技能",
      "org.empSkillsHint": "勾选技能目录中的条目（目录来自 ZEUS_SKILLS_DIR 的 SKILL.md；未知或已弃用的 id 保存时会被拒）",
      "org.empSkillsEmpty": "技能目录暂无可选技能：在 ZEUS_SKILLS_DIR 放 SKILL.md 并重启",
      "org.empSkillsStale": "（不在目录）",
      "org.empSkillsDeprecated": "（已弃用）",
      "org.empSystemPrompt": "系统提示（可选）",
      "org.empEmail": "联系邮箱（可选）",
      "org.empBio": "简介（可选）",
      "org.fieldRequired": "请填写必填项：{field}",
      "org.concurrencyInvalid": "并发必须是 1–5 的整数",
      "org.confirmEmployee": "保存员工「{name}」的编制变更？",
      "org.empSaved": "已保存员工 {name}",
      "org.save": "保存",
      "org.advancedTitle": "高级：执行器接入与带教台账",
      "org.advancedHint": "A2A Roster · 注册执行 Agent · 带教",
      "org.idLabel": "组织 ID",
      "org.teamIdLabel": "团队 ID",
      "org.type.human": "人员",
      "org.type.agent": "Agent",
      "org.role.owner": "负责人",
      "org.role.admin": "管理员",
      "org.role.lead": "负责人",
      "org.role.member": "成员",
      "org.status.active": "生效",
      "org.status.disabled": "停用",
      "org.executorsTitle": "执行器接入（A2A Roster）",
      "org.executorsHint": "这里是可派发的执行进程与吊销状态；员工/岗位编制在上方面板维护，二者不是同一层模型。",
      "org.hint": "部门 / lead / 成员 / 岗位技能",
      "org.createTitle": "新建部门",
      "org.deptName": "部门名",
      "org.deptMission": "使命",
      "org.createRun": "新建",
      "org.assignTitle": "任命成员",
      "org.pickDept": "部门",
      "org.agentId": "Agent ID",
      "org.role": "角色",
      "org.postTitle": "岗位（可选）",
      "org.postSkills": "岗位技能（逗号分隔，可选）",
      "org.assignRun": "任命",
      "org.needDeptFields": "请填部门名与使命",
      "org.needAssignFields": "请选部门并填 Agent ID",
      "org.confirmCreate": "确定新建部门「{name}」（使命：{mission}）吗？",
      "org.confirmAssign": "确定将 {agent} 任命为 {dept} 的 {role} 吗？",
      "org.created": "已新建部门 {name}",
      "org.assigned": "已任命 {agent} 到 {dept}",
      "org.actionFailed": "{action}失败：{msg}",
      "org.setLead": "设为 lead",
      "org.confirmSetLead": "确定将 {dept} 的 lead 更换为 {agent} 吗？原 lead 降为 member。",
      "org.leadSet": "已将 {dept} 的 lead 更换为 {agent}",
      "org.removeMember": "移除成员",
      "org.confirmRemoveMember": "确定从 {dept} 移除成员 {agent} 吗？若该成员是 lead，部门将回到未指定 lead 状态。",
      "org.memberRemoved": "已从 {dept} 移除成员 {agent}",
      "cm.title": "委任（上岗）管理",
      "cm.hint": "席位 → 账户 → 授权 → 带教 → 上岗",
      "cm.waiting": "选择部门查看委任",
      "cm.empty": "该部门暂无委任记录",
      "cm.count": "共 {n} 条",
      "cm.agentId": "Agent ID",
      "cm.dataDomainId": "数据域 ID",
      "cm.openedBy": "开设人（openedBy）",
      "cm.requiredSkills": "要求技能（逗号分隔，可空则需豁免带教）",
      "cm.openRun": "开设委任",
      "cm.needOpenFields": "请填 Agent ID、数据域 ID 与开设人",
      "cm.confirmOpen": "确定为 {agent} 在 {dept} 开设委任（数据域 {dataDomain}）吗？",
      "cm.opened": "已开设委任 {agent}",
      "cm.colAgent": "Agent",
      "cm.colDataDomain": "数据域",
      "cm.colStage": "阶段",
      "cm.colOpened": "开设时间",
      "cm.colActions": "操作",
      "cm.waive": "豁免带教",
      "cm.seatGrant": "签发上岗",
      "cm.withdraw": "撤回",
      "cm.waiveTitle": "豁免带教阶段",
      "cm.waiveBody": "委任 {id}：输入豁免理由。豁免是显式审计动作，带教未达标时这是唯一放行方式。",
      "cm.byTitle": "签发上岗",
      "cm.byBody": "委任 {id}：输入签发人（by）。签发前内核会重验四道闸，任一不过即拒签。",
      "cm.withdrawTitle": "撤回委任",
      "cm.withdrawBody": "委任 {id}：输入撤回理由。撤回即刻生效，该席位不能再接活。",
      "cm.byPrompt": "操作人（by）",
      "cm.reasonPrompt": "理由（reason）",
      "cm.waived": "已豁免带教 {id}",
      "cm.seatGranted": "已签发上岗 {id}",
      "cm.withdrawn": "已撤回 {id}",
      "cm.actionFailed": "{action}失败：{msg}",
      "cm.stage.opened": "席位",
      "cm.stage.account": "账户",
      "cm.stage.authorization": "授权",
      "cm.stage.mentorship": "带教",
      "cm.stage.seatGranted": "已上岗",
      "mt.title": "带教台账",
      "mt.hint": "认证才写进技能目录的 provider 列表（原上岗四闸已退役）",
      "mt.waiting": "加载带教台账…",
      "mt.skill": "技能",
      "mt.skillPh": "如 research",
      "mt.version": "规格版本（可空）",
      "mt.mentor": "带教 Agent",
      "mt.mentorPh": "如 a1",
      "mt.learner": "学习 Agent",
      "mt.learnerPh": "如 a2",
      "mt.openRun": "开设带教",
      "mt.needFields": "技能、带教 Agent、学习 Agent 三项都要填",
      "mt.opened": "带教已开设：{id}",
      "mt.empty": "还没有带教记录——上面的表单可以开设第一条",
      "mt.count": "{n} 条带教记录",
      "mt.loadFailed": "带教台账读取失败：{msg}",
      "mt.actionFailed": "{action}失败：{msg}",
      "mt.colRecord": "技能 / 版本",
      "mt.colPair": "带教 → 学习",
      "mt.colStatus": "状态",
      "mt.colProgress": "进度",
      "mt.colScore": "胜任分",
      "mt.colActions": "操作",
      "mt.lessonsN": "{n} 课",
      "mt.noLessons": "尚未记课",
      "mt.status.teaching": "带教中",
      "mt.status.certified": "已认证",
      "mt.status.failed": "未通过",
      "mt.status.dismissed": "已终止",
      "mt.lesson": "记课",
      "mt.lessonTitle": "记录一课：{id}",
      "mt.lessonBody": "每行一课：主题，或 主题 | 参考",
      "mt.lessonNothing": "没有解析出任何一课（每行至少要有主题）",
      "mt.lessonDone": "已记课：{id}（共 {n} 课）",
      "mt.assess": "评估",
      "mt.assessTitle": "胜任评估：{id}",
      "mt.assessBody": "每行一项：判据 | pass 或 fail | 分数（0-1）",
      "mt.assessNothing": "没有解析出任何检查项（例：能独立复现派发 | pass | 0.9）",
      "mt.checkBad": "这一行看不懂，整份评估都没有提交：{line}（要写 判据 | pass 或 fail | 0-1 分数）",
      "mt.assessDone": "评估结论：{status}（分数 {score}）",
      "mt.dismiss": "终止",
      "mt.dismissTitle": "终止带教：{id}",
      "mt.dismissBody": "终止理由（写入台账，不留空）",
      "mt.dismissNeedReason": "终止必须给出理由",
      "mt.dismissDone": "已终止带教：{id}",
      "mt.notTeaching": "带教 {id} 已不在带教中，记课与评估都关闭了",
      "mt.confirmOpen": "开设带教：{skill}（版本 {version}）· {mentor} → {learner}",
      "mt.certifiedHint": "认证之后学习者才算该技能的提供者",
      "common.loading": "加载中…",
      "catalog.skillsTitle": "技能目录",
      "catalog.skillsHint": "本面板即可注册 / 装卸 / 弃用 / 收敛权限与组队解析",
      "catalog.allStatus": "全部状态",
      "catalog.connectorsTitle": "连接器（MCP）",
      "catalog.connectorsHint": "令牌只回显有无，不回显值",
      "intent.back": "← 返回监控",
      "intent.cancel": "取消派发",
      "intent.title": "意图",
      "intent.decision": "决策",
      "intent.decisionHint": "聚合 / 冲突 / 仲裁",
      "intent.branches": "分支",
      "intent.events": "实时事件",
      "intent.dag": "DAG 编排",
      "intent.dagHint": "S3 分层 / 关键路径",
      "intent.acct": "责任链",
      "intent.acctHint": "执行 Agent → 部门 lead → 裁决者",
      "intent.replay": "决策回放",
      "intent.replayHint": "离线重建",
      "conn.title": "连接配置",
      "conn.base": "API 地址",
      "conn.token": "内部令牌（ZEUS_INTERNAL_TOKEN）",
      "conn.save": "保存并测试",
      "conn.clear": "清除",
      "conn.cors1": "若页面提示连接失败：请以",
      "conn.cors2": "（你的页面地址）启动",
      "conn.cors3": "，或使用 ",
      "recog.textPh": "如：帮我审一下 zeus 的 PR 并给合并建议",
      "dispatch.executorsPh": "如 a1, a2",
      "audit.executorPh": "主体过滤（服务端）",
      "audit.keywordPh": "关键字过滤（前端）",
      "grant.subjectPh": "如 jev",
      "grant.reasonPh": "如 review",
      "common.skillPh": "如 research",
      "watch.subjectPh": "如 queue is deep",
      "watch.delegationPh": "delegation contract id",
      "common.none": "暂无数据",
      "common.netFail": "网络/跨域失败：{msg}",
      "common.on": "开",
      "common.off": "关",
      "common.active": "生效",
      "common.revoke": "撤销",
      "common.revokeFailed": "撤销失败：{msg}",
      "conn.cors4": " 等价环境变量。详情见 docs/deferred-items.md #34 方案 A。",
      "top.poll": "轮询：{state}",
      "theme.dark": "深色",
      "theme.light": "浅色",
      "dlg.ok": "确定",
      "dlg.cancel": "取消",
      "common.open": "打开",
      "dag.layer": "层 {n}",
      "dag.overallState": "整体状态：",
      "org.emptyDept": "（空编）",
      "org.headcountLine": "编制 {n} 人",
      "col.staff": "工号",
      "col.name": "姓名",
      "col.runtime": "运行时",
      "org.emptyTeam": "该团队暂无员工",
      "org.noTeam": "未分团队",
      "org.profile": "档案",
      "org.loadFailed": "组织视图加载失败：{msg}",
      "org.missionLine": "使命：",
      "audit.count": "{n} 条",
      "audit.countShown": "{shown} / {total} 条",
      "trend.inflight": "在途",
      "trend.queued": "排队",
      "trend.peakInflight": "峰值在途",
      "trend.samples": "采样",
      "hist.title": "持久指标史",
      "hist.hint": "内核侧随状态保存采点，跨重启可读",
      "hist.waiting": "等待读取…",
      "hist.unconfigured": "该进程未配置 ZEUS_METRICS_HISTORY_FILE——端点不挂载，历史读不到",
      "cost.title": "成本闸门",
      "cost.hint": "窗口累计、上限与拒绝计数（只出聚合）",
      "cost.waiting": "等待读取…",
      "cost.unavailable": "本轮没有取到成本读数",
      "cost.unmounted": "该进程未装配编排器——成本端点不挂载",
      "cost.failed": "成本读数读取失败：{msg}",
      "cost.unconfigured": "未配置成本闸门（ZEUS_COST_MAX_WINDOW_COST 等）：闸门放行一切，因此没有计量台账",
      "cost.summary": "窗口累计 {spent} · 在途估算 {inFlight} · 台账意图 {intents} · 自启动拒绝 {refusals} · 单意图上限 {cap} · 速率上限 {rate}",
      "cost.capNone": "未设",
      "cost.truncated": "窗口表只列最近 8 条，累计覆盖全部台账",
      "cost.noWindows": "当前窗口内没有已计量的意图",
      "cost.colIntent": "意图",
      "cost.colSpent": "窗口累计",
      "cost.colInFlight": "在途估算",
      "cost.colWindowEnds": "窗口截止",
      "hist.failed": "读取失败：{msg}",
      "hist.empty": "端点在，但还没有一次状态保存写入采样点",
      "hist.count": "{n} 个持久采样点",
      "hist.range": "跨度 {from} → {to}",
      "hist.finishedDelta": "完成增量",
      "hist.colTime": "采样时刻",
      "hist.colInFlight": "在途",
      "hist.colPeak": "峰值在途",
      "hist.colQueue": "排队",
      "hist.colFinished": "完成",
      "hist.colFailed": "失败",
      "connect.items": "{n} 项",
      "sse.settled": "意图已结算 · {status}",
      "intent.viewTitle": "意图详情",
      "skill.loading": "（加载中…）",
      "skill.emptyRegistry": "（技能注册中心为空）",
      "skill.deprecated": "（弃用）",
      "skill.loadFailed": "（技能加载失败）",
      "skill.listLoadFailed": "技能列表加载失败：{msg}",
      "dispatch.needSkill": "请先选择技能",
      "dispatch.badJson": "参数不是合法 JSON",
      "dispatch.confirm": "派发意图：{skill} @ {dataDomain}{executors} ？",
      "dispatch.dispatching": "派发中（同步等结算）…",
      "dispatch.ok": "已派发：{id}",
      "dispatch.failed": "派发失败：{msg}",
      "recog.needInput": "请输入操作者指令",
      "recog.running": "识别中…",
      "recog.hit": "识别命中",
      "recog.use": "以此派发",
      "recog.hintSuggest": "识别仅建议形状，参数需人工确认",
      "recog.mode": "模式",
      "recog.confidence": "置信",
      "recog.prefill": "已预填派发表单（技能 {skill}），确认参数后派发",
      "recog.unknown": "未知",
      "recog.miss": "识别未命中",
      "recog.failed": "识别失败：{msg}",
      "org.keyPath": "关键路径",
      "org.noDepartments": "尚未建立任何组织（点右上角「新建组织」）",
      "org.unspecified": "（未指定）",
      "org.noRegistry": "本进程未装配组织注册中心（orgRegistry），无组织面",
      "catalog.count": "共 {total} 个",
      "catalog.showing": " · 显示 {n}",
      "catalog.noneWithState": "无 {status} 状态的技能",
      "catalog.empty": "技能注册中心为空",
      "catalog.noSkillRegistry": "本进程未装配技能注册中心",
      "catalog.skillLoadFailed": "技能目录加载失败：{msg}",
      "conn2.none": "尚未声明任何连接器（这里可声明、握手并调用 MCP 工具）",
      "conn2.caps": "{tools} 工具 / {resources} 资源 / {prompts} 提示",
      "conn2.tokenSet": "已配",
      "conn2.tokenNone": "无",
      "conn2.noRegistry": "本进程未装配连接器注册中心",
      "conn2.loadFailed": "连接器加载失败：{msg}",
      "connector.connect": "握手",
      "connector.revoke": "吊销",
      "connector.call": "调用",
      "connector.declare": "声明连接器",
      "connector.lifecycleHint": "声明 / 握手 / 调用",
      "connector.declareTitle": "声明一个 MCP 连接器",
      "connector.declareBody": "这里只负责声明；令牌随声明提交，永不回显。已声明后可握手、调用工具。",
      "connector.id": "连接器 ID",
      "connector.name": "名称（可选）",
      "connector.endpoint": "HTTP 端点（或填 stdio 命令）",
      "connector.command": "stdio 命令（或填 HTTP 端点）",
      "connector.args": "stdio 参数（每行一条，可选）",
      "connector.perms": "权限（每行一条，如 fs:read）",
      "connector.token": "令牌（可选）",
      "connector.needId": "连接器 ID 必填",
      "connector.needTransport": "HTTP 端点与 stdio 命令至少填一个",
      "connector.declared": "已声明连接器 {id}",
      "connector.confirmConnect": "与 {name}（{id}）跑一次 MCP 握手？(y/N)",
      "connector.confirmRevoke": "吊销连接器 {id}？已发现的能力立即失效 (y/N)",
      "connector.confirmCall": "调用 {id} 的工具 {tool}，参数 {params}？(y/N)",
      "connector.called": "已调用 {tool}：{result}",
      "connector.connected": "已连接 {name}：{tools} 个工具可用",
      "connector.revoked": "已吊销连接器 {id}",
      "connector.needsDeclared": "{name} 当前是 {status}——只有已声明的连接器可以握手",
      "connector.needsConnected": "{name} 当前是 {status}——只有已连接的连接器可以调用工具",
      "connector.noTools": "{name} 握手后没有可调用的工具",
      "connector.unknownTool": "{tool} 不在该连接器已发现的工具集合中",
      "connector.badTool": "格式应为：工具名 {json}",
      "connector.badJson": "参数不是合法 JSON",
      "connector.callTitle": "调用 {id} 的工具",
      "connector.callBody": "已发现工具：{tools}。输入「工具名 {json}」。",
      "connector.failed": "连接器操作失败：{message}",
      "recent.empty": "本浏览器尚无派发记录（派发后自动记录）",
      "task.completed": "完成",
      "task.failed": "失败",
      "task.canceled": "已取消",
      "task.running": "进行中",
      "task.queued": "排队中",
      "task.dispatched": "已派发",
      "task.acknowledged": "已确认",
      "task.timed_out": "超时",
      "task.refused": "拒绝",
      "intent.notFound": "未找到",
      "intent.gone": "意图不存在或已过期",
      "intent.settled": "已结算",
      "intent.connecting": "意图尚未结算，连接实时事件流…",
      "intent.loadFailed": "意图加载失败：{msg}",
      "intent.cancelConfirm": "确定取消意图 {id} 的派发吗？（分支取消会写入审计）",
      "intent.canceled": "已取消 {n} 个分支（{ids}）",
      "intent.noActiveBranches": "无活动分支可取消（意图已结算）",
      "intent.cancelFailed": "取消失败：{msg}",
      "intent.resultState": " · 结果状态 ",
      "intent.execAgents": "执行 Agent（{n}）",
      "intent.deptLeads": "部门 lead（去重）",
      "intent.unassigned": "无编制（不丢弃，单列）",
      "intent.decider": "裁决者",
      "replay.true": "true（回放）",
      "dec.rule": "规则 ",
      "dec.conclusion": "结论",
      "dec.conclusionLine": "结论：",
      "dec.noConclusion": "无结论",
      "dec.reasonLine": "理由：",
      "dec.marginLine": "票差：",
      "dec.none": "尚无决策",
      "dec.conflicts": "冲突 {n} 项",
      "dec.operatorDecided": "操作者已裁决",
      "dec.stanceLine": "立场「{stance}」",
      "dec.backend": "决策后端",
      "dec.confidence": " · 置信 ",
      "dec.judge": "LLM 法官复核",
      "dec.judgeRecommend": "推荐「",
      "dec.judgeReviewed": "已复核",
      "dec.judgeBelow": "未达门限",
      "dec.judgeAgree": " · 同意规则结论",
      "dec.judgeError": "后端错误",
      "branch.none": "尚无分支",
      "sse.branchStart": "分支开始 · {executor} · {skill}",
      "sse.branchEnd": "分支结束 · {executor} · {outcome}",
      "sse.branchReroute": "分支改道 · {from} → {to} · {skill}",
      "sse.intentEnd": "意图结束 · {status}",
      "sse.connecting": "连接实时事件流…",
      "sse.broken": "事件流中断：{msg}，自动重连中…",
      "sse.authDenied": "事件流鉴权被拒绝（HTTP {status}），已停止自动重连，请检查监督令牌",
      "stream.title": "思考态",
      "stream.hint": "分支内增量预览，非结论",
      "stream.empty": "等待事件…",
      "stream.ready": "已就绪 {n}/{m}",
      "stream.done": "意图结束 · {status}",
      "stream.waiting": "未开始",
      "stream.thinking": "思考中 · {n} 帧",
      "stream.settled": "已落定",
      "stream.blocked": "等你输入",
      "stream.failedAgent": "执行 Agent 报失败",
      "stream.failedDispatch": "派发未完成",
      "stream.canceled": "已取消",
      "stream.timeout": "超时",
      "stream.diverted": "已改道 → {to}",
      "stream.previewTag": "预览·非结论",
      "state.persistOn": "持久化开",
      "state.persistOff": "持久化关",
      "state.auditDegraded": "审计降级",
      "state.auditOk": "审计正常",
      "state.signature": "签名 ",
      "state.intents": "意图 ",
      "state.escalations": "裁决 ",
      "state.skills": "技能 ",
      "state.domains": "域 ",
      "state.backend": "决策后端：",
      "state.backendRulesOnly": "决策后端：rules-only（本地规则聚合，无外部模型）",
      "hub.test": "测试 hub 连接（L3/L4）",
      "state.arbitration": "仲裁 ",
      "state.threshold": "（门限 {value}）",
      "metrics.inflight": "在途",
      "metrics.peak": "峰值",
      "metrics.queued": "队列",
      "metrics.done": "完成",
      "metrics.failed": "失败",
      "metrics.timeout": "超时",
      "metrics.canceled": "取消",
      "chatMetrics.title": "协作聊天指标",
      "chatMetrics.hint": "持久数据投影 · 无消息正文",
      "chatMetrics.waiting": "等待读取…",
      "chatMetrics.failed": "聊天指标加载失败：{msg}",
      "chatMetrics.unread": "未读 inbox",
      "chatMetrics.principals": "有未读主体",
      "chatMetrics.queueDepth": "Agent 队列深度",
      "chatMetrics.running": "运行中",
      "chatMetrics.triggers": "策略触发",
      "chatMetrics.triggerBreakdown": "手动 {manual} / 提及 {mention} / 回复 {reply}",
      "chatMetrics.turnFailure": "Turn 失败率",
      "chatMetrics.turnBreakdown": "完成 {completed} · 失败 {failed} · 中断 {interrupted}",
      "chatMetrics.delivery": "投递延迟 p95",
      "chatMetrics.deliverySub": "{count} 条 · 均值 {avg}ms",
      "chatMetrics.search": "搜索延迟 p95",
      "chatMetrics.searchSub": "{count} 次 · p50 {p50}ms",
      "chatMetrics.upgrades": "升级成功率",
      "chatMetrics.upgradeBreakdown": "完成 {completed} · 失败 {failed} · 待确认 {requested} · 取消 {cancelled}",
      "roster.empty": "名册为空（尚未注册任何执行 Agent）",
      "roster.revoked": "已吊销",
      "roster.revoke": "吊销",
      "roster.restore": "恢复",
      "roster.stickyNote": "吊销对重新注册保持粘性；恢复是独立审计动作。",
      "roster.regTitle": "注册执行 Agent",
      "roster.regHint": "拉取卡片 + handshake 校验通过才入册",
      "roster.regCardUrl": "Agent Card URL（必填）",
      "roster.regCardUrlPh": "http://127.0.0.1:9000/api/a2a/agent-card",
      "roster.regTaskUrl": "任务端点 URL（可选，缺省用卡片 url）",
      "roster.regTaskUrlPh": "http://127.0.0.1:9000/api/a2a/tasks",
      "roster.regToken": "对端凭证（可选，派发时作 bearer 带出）",
      "roster.regRun": "注册",
      "roster.regNeedUrl": "请填 Agent Card URL",
      "roster.regConfirm": "确定从 {url} 拉取卡片并注册执行 Agent 吗？",
      "roster.regDone": "已注册 {name}",
      "roster.regFailed": "注册失败：{msg}",
      "roster.confirmAction": "确定{action}执行 Agent「{name}」吗？{warn}",
      "roster.actionDone": "已{action} {name}",
      "roster.actionFailed": "{action}失败：{msg}",
      "audit.noMatch": "无匹配当前关键字的审计条目",
      "audit.empty": "审计为空（尚无扇出 / 决策事件）",
      "audit.notEnabled": "审计日志未启用（服务端未设置 ZEUS_AUDIT_FILE）",
      "audit.loadFailed": "审计加载失败：{msg}",
      "domains.yes": "是",
      "domains.no": "否",
      "domains.empty": "尚未连接任何数据域",
      "domains.grantsTitle": "跨域授权（{n}）",
      "esc.kind.task-input": "任务输入",
      "esc.kind.intent-conflict": "意图冲突",
      "esc.kind.memory-dispute": "记忆争议",
      "esc.kind.delegation-limit": "委托越限",
      "esc.status.pending": "待决",
      "esc.status.approved": "已批准",
      "esc.status.rejected": "已拒绝",
      "esc.count": "共 {total} 条（待决 {pending}）",
      "esc.empty": "没有待处理的裁决",
      "esc.allKinds": "全部类型",
      "esc.noStances": "无可选立场",
      "esc.optionsLine": "选项：",
      "esc.stancesLine": "立场：",
      "esc.notePh": "备注（可选，进审计）",
      "esc.resolveStance": "裁决立场",
      "esc.approveContractBtn": "签新契约并批准",
      "esc.approveContractHint": "签发仅 execute 的新契约（4 张 / 并发 1 / 24h）并换绑 watch；拒绝则放弃本次越界。",
      "esc.approve": "批准",
      "esc.reject": "拒绝",
      "esc.approveResume": "修改参数并批准恢复",
      "esc.resumeTitle": "批准并恢复分支",
      "esc.resumeBody": "裁决 {id}（task-input）：输入恢复用参数（JSON 对象，必填，会并入分支参数后继续执行）。确认后先批准裁决、再以新参数恢复分支。",
      "esc.resumed": "已批准并恢复 {id}",
      "esc.resumeBadJson": "参数必须是合法 JSON 对象",
      "esc.confirmAction": "确定要{action}裁决 {id} 吗？",
      "esc.needStance": "请先选择立场",
      "esc.confirmStance": "确定按立场「{stance}」裁决 {id} 吗？",
      "grant.count": "共 {n} 条",
      "grant.empty": "没有生效中的跨域授权",
      "grant.confirmRevoke": "确定吊销对 {subject} 的授权 {id} 吗？",
      "grant.revoked": "已吊销授权 {id}",
      "grant.revokeFailed": "吊销失败：{msg}",
      "contract.unavailable": "契约面不可用：{msg}",
      "contract.count": "共 {n} 份",
      "contract.empty": "无契约——无人被授权自主执行",
      "contract.revoked": "已撤销",
      "contract.needSkill": "请填写技能",
      "contract.badLimits": "票据上限与并发上限都要 ≥1，且并发 ≤ 票据",
      "contract.confirm": "签发委托契约：{skill}（{tickets} 张 / 并发 {concurrent}，窗口 24h，能力 execute）？",
      "contract.issued": "已签发契约",
      "contract.failed": "签发失败：{msg}",
      "contract.confirmRevoke": "撤销契约 {id} 吗？撤销即刻阻断后续派生。",
      "contract.revokedOk": "已撤销契约 {id}",
      "watch.unavailable": "watch 面不可用：{msg}",
      "watch.count": "共 {n} 条",
      "watch.empty": "还没有无人值守触发器",
      "watch.disabled": "已停用",
      "watch.needFields": "请填写技能、主题与谓词字段",
      "watch.badNumbers": "间隔与触发预算都要 ≥1",
      "watch.needContract": "execute 模式必须填委托契约 ID",
      "watch.confirm": "登记无人值守触发器：{skill}（{mode}，{source}.{field}）？",
      "watch.registered": "已登记 watch",
      "watch.failed": "登记失败：{msg}",
      "watch.tickDone": "已评估 {n}：触发 {fired} · 不可读 {unreadable} · 自动停用 {paused}",
      "watch.tickFailed": "tick 失败：{msg}",
      "watch.confirmRevoke": "撤销 watch {id} 吗？撤销后不再触发。",
      "watch.revokedOk": "已撤销 watch {id}",
      "watch.confirmApprove": "为 {id} 签发仅 execute 的新契约（4 张 / 并发 1 / 24h）并换绑 watch 吗？",
      "watch.approved": "已签新契约 {contract} 并换绑 watch",
      "watch.approveFailed": "approve-contract 失败：{msg}",
      "connect.noDataDomain": "（无企业数据域，先连接域）",
      "connect.failed": "连接失败：{msg}",
      "connect.loadFailed": "加载失败：{msg}",
      "connect.ok": "已连接",
      "connect.fail": "连接失败",
      "action.executed": "已执行：{msg}",
      "action.failed": "操作失败：{msg}",
      "conn.savedTesting": "已保存，正在测试连接…",
      "conn.testOk": "连接成功：{msg}",
      "conn.cleared": "已清除连接配置",
      "col.agent": "Agent",
      "col.role": "角色",
      "col.post": "岗位",
      "col.skill": "技能",
      "col.version": "版本",
      "col.domain": "域",
      "col.status": "状态",
      "col.provider": "提供者",
      "col.perms": "权限",
      "col.connector": "连接器",
      "col.transport": "传输",
      "col.caps": "能力",
      "col.token": "令牌",
      "col.department": "部门",
      "col.intentId": "意图 ID",
      "col.time": "时间",
      "col.actions": "操作",
      "col.subject": "主体",
      "col.stance": "立场",
      "col.weight": "权重",
      "col.reason": "理由",
      "col.result": "结果",
      "col.taskId": "taskId",
      "col.timeout": "超时",
      "col.calls": "调用",
      "col.done": "完成",
      "col.failed": "失败",
      "col.failRate": "失败率",
      "col.latency": "延迟 p50/p95",
      "col.health": "健康",
      "col.registered": "注册时间",
      "col.governance": "治理",
      "col.domainId": "域 ID",
      "col.type": "类型",
      "col.readonly": "只读",
      "col.entries": "条目",
      "col.summary": "内容摘要",
      "col.level": "级别",
      "col.escId": "裁决 ID",
      "col.kind": "类型",
      "col.reasonOptions": "原因 / 选项",
      "col.grantId": "授权 ID",
      "col.granterTime": "签发者 / 时间",
      "col.grantedBy": "授予人",
      "col.contractId": "契约 ID",
      "col.quota": "额度（已用/上限 · 在途/并发）",
      "col.windowState": "窗口至 / 状态",
      "col.watchId": "watch ID",
      "col.mode": "模式",
      "col.firedBudget": "已触发/预算",
      "col.lastFiredState": "上次触发 / 状态",
      "access.title": "访问判定探针",
      "access.hint": "干跑，不触域内容",
      "access.run": "判定",
      "access.subjectPh": "主体（executor 名 / 身份）",
      "access.tenantPh": "租户（可选）",
      "access.needDataDomain": "没有已挂载的数据域——先连接一个数据域",
      "access.noDataDomain": "暂无数据域",
      "access.needSubject": "必须给出主体（执行 Agent 名或身份）",
      "access.allowed": "允许 · {via}",
      "access.denied": "拒绝 · {reason}",
      "access.grant": "凭授权 {grantId}",
      "access.failed": "探针失败：{msg}",
      "intent.trace": "Trace 树",
      "intent.traceHint": "S6 只读投影 · 审计日志 + 进度事件",
      "trace.span": "Span",
      "trace.root": "根",
      "trace.time": "起止",
      "trace.events": "Span 事件",
      "trace.open": "未闭合",
      "trace.noEvents": "无 span 事件",
      "trace.spanCount": "{n} 个 span",
      "skill.versions": "版本史",
      "skill.versionsLoading": "读取中…",
      "skill.versionsEmpty": "该技能没有已登记版本",
      "skill.versionsTitle": "{id} 的版本历史",
      "skill.versionsFailed": "版本史读取失败：{msg}",
      "org.briefing": "首日简报",
      "org.briefingLoading": "读取中…",
      "org.briefingNone": "该席位不存在——无简报可读",
      "org.briefingFailed": "简报读取失败：{msg}",
      "brief.seat": "席位",
      "brief.requiredSkills": "必备能力",
      "brief.competencies": "能力认证",
      "brief.certified": "已认证",
      "brief.missing": "缺失",
      "brief.waived": "已豁免",
      "brief.teammates": "同事",
      "brief.mentors": "可带教",
      "brief.culture": "组织记忆",
      "brief.facts": "命中 {n} / 共 {total} 条事实",
      "brief.emptyCulture": "该域记忆为空",
      "brief.boundaries": "边界",
      "brief.canRead": "可读",
      "brief.canWrite": "可写",
      "brief.needsGrant": "写另需签名凭证",
      "brief.gaps": "内核答不出的部分",
      "brief.noGaps": "无缺口——席位上下文齐备",
      "brief.digest": "摘要",
      "col.predicate": "谓词",
      "col.object": "取值",
      "col.confidence": "置信度",
      "col.occurredAt": "发生时间",
      "col.updatedAt": "更新时间",
      "col.origin": "来源",
      "nav.memory": "记忆",
      "nav.meetings": "会议",
      "nav.evals": "评测",
      "mem.title": "组织记忆",
      "mem.eventsTitle": "事件",
      "mem.factsTitle": "事实",
      "mem.factsHint": "只经整理产生；含争议态",
      "mem.eventsHint": "append-only 日志",
      "mem.retractionsTitle": "遗忘台账",
      "mem.integrityTitle": "完整性",
      "mem.hint": "事件 → 事实 → 混合检索 → 遗忘权 → 完整性；事实只经整理产生，没有公开写入口",
      "mem.eraseTitle": "记忆擦除（不可逆）",
      "mem.eraseBody": "按数据域撤回指定事实（factIds）或按主体遗忘；原因与操作者必填。点击后进入二次确认，确认即写盘且不可撤销，完成后自动刷新本页记忆读数。",
      "mem.eraseOp": "操作",
      "mem.eraseOpRetract": "撤回事实（factIds）",
      "mem.eraseOpForget": "按主体遗忘（subject）",
      "mem.eraseDomain": "数据域",
      "mem.eraseDomainPh": "留空则取上方所选数据域",
      "mem.eraseFactIds": "事实 ID（逗号或换行分隔）",
      "mem.eraseFactIdsPh": "fact-…",
      "mem.eraseSubject": "主体（按主体遗忘时必填）",
      "mem.eraseReason": "原因",
      "mem.eraseBy": "操作者",
      "mem.eraseByPh": "如 operator",
      "mem.eraseStart": "准备擦除…",
      "mem.eraseConfirm": "确认擦除",
      "mem.eraseCancel": "取消",
      "mem.eraseNeedDomain": "请先选择或填写数据域",
      "mem.eraseNeedFacts": "请至少填入一个事实 ID",
      "mem.eraseNeedSubject": "请填写要遗忘的主体",
      "mem.eraseNeedContext": "请填写原因与操作者",
      "mem.eraseConfirmRetract": "确认撤回数据域 {domain} 的 {n} 条事实？此操作不可逆。",
      "mem.eraseConfirmForget": "确认在数据域 {domain} 中遗忘主体 {subject} 的全部事实？此操作不可逆。",
      "mem.eraseDone": "擦除完成：{n} 条事实已撤回",
      "mem.eraseResult": "本次返回 {n} 条撤回记录（0 表示事实 ID 未命中或已撤回）",
      "mem.eraseFailed": "擦除失败：{msg}",
      "meet.title": "会议",
      "meet.hint": "支持新建会议、发言/提案、推进轮次、形成决策与纪要下载；已裁决记录不可修改",
      "meet.colTopic": "议题",
      "meet.colStatus": "状态",
      "meet.colRound": "轮次",
      "meet.colUtterances": "发言",
      "meet.colDecisions": "裁决",
      "meet.colCreated": "创建时间",
      "meet.colActions": "操作",
      "meet.roundValue": "第 {round}/{max} 轮",
      "meet.empty": "暂无会议",
      "meet.loadFailed": "加载会议失败：{msg}",
      "meet.count": "{n} 场",
      "meet.detailTitle": "会议详情",
      "meet.detailFailed": "会议详情加载失败：{msg}",
      "meet.open": "查看",
      "meet.utterancesTitle": "发言",
      "meet.noUtterances": "尚无发言",
      "meet.noDecisions": "尚无裁决",
      "meet.decisionsTitle": "裁决",
      "meet.speaker": "发言者",
      "meet.stance": "立场",
      "meet.round": "轮次",
      "meet.content": "主张 / 证据",
      "meet.rebuts": "反驳",
      "meet.by": "裁决人",
      "meet.chosen": "采纳",
      "meet.rejected": "否决",
      "meet.rationale": "理由",
      "meet.export": "下载纪要 .md",
      "meet.exportDone": "已下载 {name}",
      "meet.exportFail": "下载纪要失败：{msg}",
      "meet.createTitle": "新建会议",
      "meet.topicLabel": "议题",
      "meet.topicPh": "例：确定下周发布范围",
      "meet.maxRoundsLabel": "最大轮次（1–5）",
      "meet.create": "新建会议",
      "meet.topicRequired": "请输入会议议题",
      "meet.maxRoundsInvalid": "最大轮次须为 1–5 的整数",
      "meet.createDone": "已新建会议",
      "meet.actSpeak": "添加发言",
      "meet.actSpeaker": "发言人 ID",
      "meet.actSpeakerPh": "如 human:michael 或 agent-a",
      "meet.actKind": "发言人类别",
      "meet.kindHuman": "人类",
      "meet.kindAgent": "Agent",
      "meet.actStance": "立场",
      "meet.stance.propose": "提案",
      "meet.stance.support": "附议",
      "meet.stance.challenge": "反驳",
      "meet.stance.note": "补充事实",
      "meet.claimText": "主张",
      "meet.claimPh": "一句可验证的主张（提案/反驳必填）",
      "meet.evidenceKind": "证据类型",
      "meet.evidence.fact": "事实",
      "meet.evidence.observation": "观察",
      "meet.evidence.reference": "参考",
      "meet.evidence.counterexample": "反例",
      "meet.evidenceRef": "证据引用",
      "meet.evidenceRefPh": "文件路径 / URL / 事实 ID（反驳必填）",
      "meet.evidenceNote": "证据说明（可选）",
      "meet.rebutsLabel": "反驳的主张 ID",
      "meet.rebutsPh": "逗号分隔，如 c1,c2（反驳必填）",
      "meet.submitUtterance": "提交发言",
      "meet.speakDone": "发言已记录",
      "meet.advance": "推进轮次",
      "meet.advanceDisabled": "本轮至少有一条发言后才能推进轮次",
      "meet.advanceDone": "已推进轮次",
      "meet.commitDecision": "形成决策",
      "meet.decisionClaims": "主张处置",
      "meet.decisionClaimHint": "选择采纳或否决的主张，并填写裁决依据",
      "meet.decisionNone": "不处理",
      "meet.decisionChosen": "采纳",
      "meet.decisionRejected": "否决",
      "meet.byPh": "裁决人（人类）",
      "meet.rationalePh": "裁决依据（必填）",
      "meet.needSpeaker": "请输入发言人 ID",
      "meet.needClaim": "请填写主张文本",
      "meet.needChallengeFields": "反驳需填写主张、要反驳的主张 ID 与证据引用",
      "meet.needDecisionBy": "请填写裁决人与裁决依据",
      "meet.needDecisionClaims": "请至少采纳或否决一个主张",
      "meet.decisionDone": "决策已记录",
      "meet.closedHint": "会议已裁决或关闭，记录不可修改",
      "meet.err.invalidState": "当前状态不允许该操作（会议可能已推进或已裁决）",
      "meet.err.invalidRound": "轮次不合法或超出 1–5 范围",
      "meet.err.claimRequired": "缺少必要的议题或主张文本",
      "meet.err.evidenceRequired": "反驳主张必须提供证据",
      "meet.err.rebuttalRequired": "反驳必须指明要反驳的主张 ID",
      "meet.err.unknownClaim": "引用了不存在的主张 ID",
      "meet.err.duplicateId": "发言、主张或裁决 ID 已重复",
      "meet.err.humanDecisionRequired": "裁决需要人类裁决人和依据",
      "meet.err.emptyDecision": "至少采纳或否决一个主张，且不能同时采纳和否决",
      "meet.err.notFound": "会议不存在或已被删除",
      "eval.title": "评测运行",
      "eval.hint": "只读视图：读取离线评测 runner 写入的运行存储；未配置评测存储时查询面不会挂载",
      "eval.colRanAt": "运行时间",
      "eval.colSuite": "套件",
      "eval.colModel": "模型",
      "eval.colJudge": "判定模型",
      "eval.colRevision": "修订",
      "eval.colCases": "用例",
      "eval.colPassed": "通过",
      "eval.colFailed": "失败",
      "eval.colBlocked": "阻断",
      "eval.colWarned": "告警",
      "eval.colActions": "操作",
      "eval.open": "查看",
      "eval.empty": "暂无评测运行",
      "eval.loadFailed": "加载评测运行失败：{msg}",
      "eval.unconfigured": "评测存储未配置——还没有可读取的评测运行记录",
      "eval.count": "{n} 次",
      "eval.detailTitle": "评测运行详情",
      "eval.familyTitle": "分类统计",
      "eval.colFamily": "分类",
      "eval.colTotal": "总数",
      "eval.noFamilies": "暂无分类统计",
      "eval.failuresTitle": "失败检查",
      "eval.noFailures": "无失败检查",
      "eval.colCase": "用例",
      "eval.colCheck": "检查",
      "eval.colSeverity": "级别",
      "eval.colDetail": "详情",
      "mem.needDataDomain": "没有已挂载的数据域——先连接一个数据域",
      "mem.noDataDomain": "暂无数据域",
      "mem.moreRows": "仅显示最近 {n} 条（共 {total} 条）",
      "mem.summaryActive": "生效事实",
      "mem.disputed": "争议",
      "mem.integrityOk": "无不变量违例",
      "mem.integrityBad": "{n} 条违例——派生索引不可信",
      "mem.integrityFailed": "完整性面读取失败",
      "mem.noFacts": "该域还没有事实",
      "mem.noEvents": "该域还没有事件",
      "mem.noRetractions": "无遗忘记录",
      "mem.provenance": "来源事件",
      "mem.refsUnit": "条",
      "mem.refs": "引用",
      "mem.factId": "事实 ID",
      "mem.requestedBy": "申请方",
      "mem.violation": "违例",
      "mem.detail": "明细",
      "mem.runId": "run ID",
      "mem.content": "内容",
      "mem.loadFailed": "读取失败：{msg}",
      "mem.origin.agent-produced": "执行 Agent 产出",
      "mem.origin.runtime-resolved-dataDomain": "内核解析（旧快照回退）",
      "mem.recallTitle": "混合检索",
      "mem.query": "检索词",
      "mem.queryPh": "如 typescript",
      "mem.limit": "条数",
      "mem.alpha": "语义权重 α",
      "mem.recallRun": "检索",
      "mem.needQuery": "必须给出检索词",
      "mem.recallEmpty": "无命中",
      "mem.recallFailed": "检索失败：{msg}",
      "mem.hits": "{n} 条命中",
      "mem.score": "综合分",
      "mem.lexical": "词汇分",
      "mem.semantic": "语义分",
      "mem.replayTitle": "按 run 回放",
      "mem.replayRun": "回放",
      "mem.needRun": "必须给出 run ID",
      "mem.replayEmpty": "该 run 没有派生事实",
      "mem.replayFailed": "回放失败：{msg}",
      "mem.replayEvents": "{n} 条事件",
      "mem.replayFacts": "{n} 条事实"
    },
    "en": {
      "app.brand": "Zeus",
      "app.tagline": "Chat · board · scheduled · monitor · adjudicate · org · audit",
      "app.apiOnly": "UI consumes existing HTTP APIs only",
      "nav.groupWork": "Work",
      "nav.groupAdmin": "Administration",
      "nav.scheduled": "Scheduled",
      "sched.newTask": "＋ New task",
      "sched.org": "Switch organization",
      "nav.chat": "Chat",
      "nav.monitor": "Monitor",
      "nav.board": "Apollo",
      "board.needConn": "Connect to the kernel first, then the board has an address",
      "nav.oversight": "Adjudication",
      "nav.grants": "Grants",
      "nav.org": "Org",
      "nav.runtimes": "Runtimes",
      "nav.catalog": "Catalog",
      "nav.roster": "Roster",
      "nav.connect": "Connect",
      "nav.audit": "Audit",
      "nav.allFeatures": "All features",
      "nav.settings": "Settings",
      "nav.theme": "Theme",
      "nav.language": "Language",
      "nav.account": "Account",
      "page.sub.chat": "Pick an employee to chat with skills, runtimes and history",
      "page.sub.board": "Apollo task board and review flow",
      "page.sub.scheduled": "Scheduled tasks and trigger management",
      "page.sub.monitor": "Intent recognition, kernel status and runtime metrics",
      "page.sub.oversight": "Queue of decisions that need a human",
      "page.sub.grants": "Cross-domain grants, delegation contracts and watches",
      "page.sub.org": "Teams, employees, and roles",
      "page.sub.runtimes": "Local agent CLI discovery and role binding",
      "page.sub.catalog": "Skill registry, team resolution and MCP connectors",
      "page.sub.meetings": "Meetings, minutes and decision records",
      "page.sub.evals": "Offline eval runs and failure checks",
      "page.sub.memory": "Memory events, facts and erasure ledger",
      "page.sub.audit": "Fan-out and decision audit timeline",
      "page.sub.connect": "API address and internal token",
      "page.sub.intent": "Decision, branches and live events for one intent",
      "lang.zh": "中文",
      "lang.en": "EN",
      "common.close": "Close",
      "cmd.title": "Command menu",
      "cmd.placeholder": "Search pages or actions…",
      "cmd.empty": "No matching commands",
      "cmd.nav": "Go to",
      "cmd.action": "Action",
      "cmd.newTask": "New Apollo task",
      "cmd.theme": "Toggle theme",
      "cmd.lang": "Switch language",
      "cmd.refresh": "Refresh current view",
      "cmd.hint": "<kbd>↑</kbd><kbd>↓</kbd> select · <kbd>Enter</kbd> run · <kbd>Esc</kbd> close",
      "chat.title": "Chat",
      "chat.account": "Local account",
      "chat.login": "Sign in",
      "chat.logout": "Sign out",
      "chat.bootstrap": "Initialize local account",
      "chat.bootstrapHint": "Available only when this machine has no local account yet. Password must be at least 10 characters.",
      "chat.username": "Username",
      "chat.password": "Password",
      "chat.loggedInAs": "Signed in as {name}",
      "chat.notLoggedIn": "No local account signed in. Agent chat still works; Human DM requires signing in and binding a human employee.",
      "chat.bindings": "Human employee bindings",
      "chat.localUsers": "Local accounts",
      "chat.createUser": "Create local account",
      "chat.userCreated": "Local account created",
      "chat.principal": "Bind to account",
      "org.chatBound": "Bound to a local account",
      "org.chatUnbound": "No local account bound",
      "org.chatBindingUnknown": "Sign in to view binding",
      "chat.bindEmployee": "Bind employee",
      "chat.unbind": "Unbind",
      "chat.noBindings": "No human employees bound",
      "chat.human": "Human",
      "chat.agent": "Agent",
      "chat.humanHint": "Human DM is delivered to the other account only and never invokes the Agent runtime.",
      "chat.sending": "Sending…",
      "chat.unread": "{n} unread",
      "chat.accountFail": "Account action failed: {msg}",
      "chat.bindFail": "Binding action failed: {msg}",
      "chat.back": "Back to conversations",
      "chat.hint": "Pick an agent employee and talk one-to-one; type / for skills",
      "chat.search": "Search conversations…",
      "chat.employees": "Employees",
      "chat.employeeCount": "{n}",
      "chat.recent": "Recent conversations",
      "chat.conversationCount": "{n}",
      "chat.noConversations": "No conversations yet",
      "chat.startConversation": "Start a conversation",
      "chat.pickEmployeeTitle": "Choose an employee",
      "chat.pickEmployeeHint": "Choose an Agent employee to start a new conversation",
      "chat.employeeSearch": "Search employees, roles or teams…",
      "chat.noEmployees": "No available Agent employees",
      "chat.employeeUnavailable": "Unavailable",
      "chat.noMessage": "No messages yet",
      "chat.welcomeTitle": "Start a conversation",
      "chat.welcomeHint": "Pick a recent conversation on the left, or start a new one",
      "chat.viewConfig": "Employee settings ↗",
      "chat.artifactPanel": "Artifacts (later)",
      "chat.online": "Online",
      "chat.running": "Running",
      "chat.offline": "Offline",
      "chat.noRole": "Agent employee",
      "chat.noTeam": "No team",
      "chat.new": "New conversation",
      "chat.searchToggle": "Search messages",
      "chat.userMessages": "Jump to user message",
      "chat.closeUserMessages": "Close user message navigation",
      "chat.userMessageN": "User message {n}",
      "chat.expand": "Expand",
      "chat.collapse": "Collapse",
      "chat.options": "Conversation settings",
      "chat.send": "Send",
      "chat.placeholder": "Say something… (/ for skills)",
      "chat.runtime": "Runtime",
      "chat.runtimeValue": "Runtime: {id}",
      "chat.fallbackValue": " · fallback: {id}",
      "chat.pickEmployeeConv": "Pick an employee to see conversations",
      "chat.peopleEmpty": "No active agent employees",
      "chat.conversations": "Conversations",
      "chat.convEmpty": "No conversations yet",
      "chat.untitled": "New conversation",
      "chat.rename": "Rename",
      "chat.renameShort": "Edit",
      "chat.renameTitle": "Rename conversation",
      "chat.renameHint": "Enter a new conversation title",
      "chat.renameDone": "Renamed",
      "chat.renameFail": "Rename failed: {msg}",
      "chat.delete": "Delete",
      "chat.deleteShort": "Del",
      "chat.deleteTitle": "Delete conversation",
      "chat.deleteConfirm": "Delete \"{title}\"? Messages, turns and the private temporary workspace will be removed; repository directories are untouched.",
      "chat.deleteDone": "Conversation deleted",
      "chat.deleteFail": "Delete failed: {msg}",
      "chat.deleteRunning": "This conversation is running — stop it before deleting",
      "chat.skillsLabel": "Skills",
      "chat.noSkills": "This employee has no skills configured",
      "chat.suggest1": "What can you do?",
      "chat.suggest2": "Summarize the files in this workspace",
      "chat.suggest3": "Suggest a plan for today",
      "chat.runtimeUnavailable": "runtime unavailable",
      "chat.pickEmployee": "Pick an employee to start",
      "chat.empty": "No messages yet — say something",
      "chat.thinking": "Waiting for {name} ({runtime})…",
      "chat.thinkingFallback": "Waiting for {name} (primary {runtime})… if rate-limited, {fallback} is tried once",
      "chat.runtimeFallback": "{actual} · fallback from {requested}",
      "chat.loadFail": "Failed to load chat: {msg}",
      "chat.loadEarlier": "Load earlier messages",
      "chat.loadEarlierFail": "Failed to load earlier messages: {msg}",
      "chat.searchPlaceholder": "Search this conversation",
      "chat.searchScope": "Scope",
      "chat.searchScopeCurrent": "This conversation",
      "chat.searchScopeAll": "All conversations",
      "chat.searchRole": "Role",
      "chat.searchRoleAll": "All",
      "chat.searchRoleUser": "User",
      "chat.searchRoleAgent": "Agent",
      "chat.searchRoleSystem": "System",
      "chat.searchFrom": "From",
      "chat.searchTo": "To",
      "chat.searchPrev": "Previous",
      "chat.searchNext": "Next",
      "chat.searchGo": "Search",
      "chat.searchClear": "Clear",
      "chat.searching": "Searching…",
      "chat.searchEmpty": "No matching messages",
      "chat.searchCount": "{n} matches",
      "chat.searchMore": "Showing the newest {n} matches",
      "chat.searchFail": "Search failed: {msg}",
      "chat.searchJumpFail": "That message is no longer in the retained history",
      "chat.export": "Export",
      "chat.exportTitle": "Export as Markdown",
      "chat.exportDone": "Downloaded {name}",
      "chat.exportFail": "Export failed: {msg}",
      "chat.sendFail": "Send failed: {msg}",
      "chat.emptyInput": "Type something before sending",
      "chat.chipRemove": "Remove skill",
      "chat.thoughts": "Thinking ({n})",
      "chat.tools": "Tool calls ({n})",
      "chat.permLabel": "Permission needed: {tool}",
      "chat.permAnswered": "Permission request answered",
      "chat.permReject": "Deny",
      "chat.workspace": "Workspace",
      "chat.workspacePrivate": "Private to this conversation (temporary)",
      "chat.workspacePick": "Choose project",
      "chat.workspaceHint": "You are in a temporary workspace: files stay with this conversation only. Click here to pick a project instead.",
      "chat.workspaceTitle": "Switch workspace",
      "chat.workspaceCurrent": "Current: {label}",
      "chat.workspaceConfirm": "{from} → {to}",
      "chat.workspaceImpact": "This stops any running turn, closes the old execution session and opens a new one in the new directory, clears the permissions granted for this session, and starts a fresh execution context (chat history stays, the old ACP context does not). Changes already made in the old project are kept; files in the old temp directory stay until the conversation is deleted.",
      "chat.workspaceSwitch": "Switch and reopen session",
      "chat.workspaceNewConv": "New conversation",
      "chat.workspaceSwitched": "Workspace switched",
      "chat.workspaceFail": "Failed to switch workspace: {msg}",
      "chat.workspaceDisabled": "Stop the running turn first",
      "chat.workspaceClickHint": "Click to switch workspace",
      "chat.workspaceUnavailable": "Path does not exist",
      "chat.workspaceDirty": "uncommitted changes",
      "chat.workspaceClean": "clean",
      "chat.workspaceActiveRuns": "{n} active task(s) on the same repo",
      "chat.workspaceRepoMeta": "branch {branch} · {dirty}",
      "chat.permAllowOnce": "Allow once",
      "chat.permAllowSession": "Allow for this session",
      "chat.permExpired": "Permission request expired (denied)",
      "chat.permPath": "Path: {path}",
      "chat.permCommand": "Command: {cmd}",
      "chat.permAnswerFail": "Failed to answer permission: {msg}",
      "chat.streaming": "Streaming ({runtime}) · {s}s",
      "chat.streamDenied": "Stream access denied (HTTP {status})",
      "chat.skillsNone": "This employee has no skills",
      "chat.skillsNoMatch": "No matching skill",
      "chat.copy": "Copy",
      "chat.copied": "Copied",
      "chat.copyFail": "Copy failed — select the code manually",
      "chat.stop": "Stop",
      "chat.stopFail": "Stop failed: {msg}",
      "chat.retry": "Retry",
      "chat.retryFail": "Retry failed: {msg}",
      "chat.concurrencyLimit": "Chat concurrency limit reached ({running}/{limit}) — wait for a running turn to finish, then retry",
      "chat.concurrencyLimitEmployee": "This employee's chat concurrency limit is reached ({running}/{limit}) — wait for a running turn to finish, then retry",
      "chat.failDetail": "Show the raw error",
      "chat.fail.rate_limit": "The runtime was rate limited before finishing this turn",
      "chat.fail.auth": "The runtime failed to authenticate — fix the credentials before retrying",
      "chat.fail.timeout": "The runtime timed out before answering",
      "chat.fail.runtime_missing": "The runtime is not registered, so this turn could not run",
      "chat.fail.empty_output": "The runtime produced no output",
      "chat.fail.exit_error": "The runtime exited with an error",
      "chat.fail.unknown": "The runtime did not answer",
      "chat.fail.cancelled": "This turn was stopped",
      "chat.newGroup": "New task group",
      "chat.newGroupShort": "Group",
      "chat.taskGroup": "Task group",
      "chat.groupInfo": "Group info",
      "chat.groupInfoTitle": "Task group info",
      "chat.groupLoginRequired": "Sign in to your local account before using task groups",
      "chat.groupNeedBinding": "Bind a human employee under Local account before creating a task group",
      "chat.groupNeedAnchor": "Choose a task anchor (board card or org task)",
      "chat.groupNeedTitle": "Enter a task group title",
      "chat.groupCreateTitle": "New task group",
      "chat.groupCreateHint": "A task group must be anchored to one board card or org task; adjust participants and agent policies from Group info after creation.",
      "chat.groupOrg": "Organization",
      "chat.groupAnchorLabel": "Task anchor",
      "chat.groupTitleLabel": "Group title (optional)",
      "chat.groupTitlePlaceholder": "Defaults to the task title",
      "chat.groupParticipantsLabel": "Invite participants",
      "chat.groupPolicyLabel": "Policy",
      "chat.groupNoTasks": "No board card or org task is available to anchor in this organization",
      "chat.groupLoading": "Loading task anchors…",
      "chat.groupCreate": "Create task group",
      "chat.groupCreated": "Task group created",
      "chat.groupCreateFail": "Failed to create task group: {msg}",
      "chat.anchor.board_card": "Board card",
      "chat.anchor.org_task": "Org task",
      "chat.noAnchor": "Task anchor not found",
      "chat.upgrades": "Upgrades",
      "chat.upgradeTitle": "Structured upgrades and results",
      "chat.upgradeSources": "Select source messages",
      "chat.upgradeNoMessages": "No messages available; send a group message first.",
      "chat.upgradeKind": "Upgrade type",
      "chat.upgrade.kind.meeting": "Meeting",
      "chat.upgrade.kind.decision": "Decision",
      "chat.upgrade.kind.execution": "Execution task",
      "chat.upgrade.rationale": "Rationale",
      "chat.upgrade.rationalePh": "Why upgrade these messages",
      "chat.upgrade.chosen": "Chosen options (one per line)",
      "chat.upgrade.rejected": "Rejected options (one per line)",
      "chat.upgrade.goal": "Goal",
      "chat.upgrade.constraints": "Constraints",
      "chat.upgrade.acceptance": "Acceptance criteria",
      "chat.upgrade.workspaceRepo": "Bind workspace repo (optional)",
      "chat.upgrade.workspaceRepoNone": "No repo (chat / command only)",
      "chat.upgrade.workspaceHint": "When bound, the task edits code and commits in an isolated git worktree; review and merge here to land changes.",
      "chat.upgrade.deadline": "Task deadline",
      "chat.upgrade.deadlineDefault": "Default (server setting)",
      "chat.upgrade.deadlineMinutes": "{m} min",
      "chat.upgrade.assignee": "Assignee",
      "chat.upgrade.assigneePick": "Choose assignee",
      "chat.upgrade.title": "Task title (optional)",
      "chat.upgrade.submit": "Create upgrade",
      "chat.upgrade.confirm": "Confirm task",
      "chat.upgrade.retry": "Retry confirmation",
      "chat.upgrade.cancel": "Cancel request",
      "chat.upgrade.created": "Upgrade created",
      "chat.upgrade.confirmed": "Org task created (pending dispatch)",
      "chat.upgrade.cancelled": "Upgrade request cancelled",
      "chat.upgrade.failed": "Action failed: {msg}",
      "chat.upgrade.needSources": "Select at least one source message",
      "chat.upgrade.needRationale": "Enter a rationale",
      "chat.upgrade.needDecision": "Enter chosen and rejected options",
      "chat.upgrade.needExecution": "Enter goal, constraints, acceptance criteria and assignee",
      "chat.upgrade.empty": "No upgrades yet",
      "chat.upgrade.results": "Result backlinks",
      "chat.upgrade.sourceCount": "{n} source messages",
      "chat.upgrade.target": "Target object",
      "chat.upgrade.error": "Error code: {code}",
      "chat.upgrade.confirmHint": "Confirmation only creates a pending Org Task; it is not dispatched automatically.",
      "chat.upgrade.precheck": "Preflight",
      "chat.upgrade.precheckHint": "Preflight runs automatically after choosing assignee, workspace or deadline, and again before confirmation.",
      "chat.upgrade.precheckReady": "Preflight passed; ready to confirm.",
      "chat.upgrade.precheckBlocked": "Preflight failed and submission was blocked. Fix the blocking checks and try again.",
      "chat.upgrade.precheckFailed": "Preflight failed: {msg}",
      "chat.upgrade.ownerOnly": "Only a task-group owner can create or confirm upgrades; other members are read-only.",
      "chat.upgrade.jumpSource": "Jump to source message",
      "chat.upgrade.status.requested": "Requested",
      "chat.upgrade.status.completed": "Completed",
      "chat.upgrade.status.failed": "Failed",
      "chat.upgrade.status.cancelled": "Cancelled",
      "chat.upgrade.link.meeting": "Meeting",
      "chat.upgrade.link.decision": "Decision",
      "chat.upgrade.link.org_task": "Org task",
      "chat.upgrade.link.board_card": "Board card",
      "chat.orgTask.loading": "Loading task status…",
      "chat.orgTask.refresh": "Refresh",
      "chat.orgTask.dispatch": "Dispatch",
      "chat.orgTask.retry": "Retry",
      "chat.orgTask.retried": "Task retried",
      "chat.orgTask.cancel": "Cancel task",
      "chat.orgTask.cancelConfirm": "Cancel this task? A running execution will be aborted.",
      "chat.orgTask.cancelled": "Task cancelled",
      "chat.orgTask.workspace": "Workspace repo",
      "chat.orgTask.workspaceChanges": "Code changes",
      "chat.orgTask.workspaceCommits": "Commits ahead",
      "chat.orgTask.workspaceFiles": "Changed files",
      "chat.orgTask.workspaceUncommitted": "Uncommitted changes present (merge may be blocked; you can reject to rerun)",
      "chat.orgTask.workspaceUntracked": "Includes untracked files (must be committed to merge)",
      "chat.orgTask.workspaceDiffStat": "Show diff stat",
      "chat.orgTask.workspaceDiffPatch": "Show code diff",
      "chat.orgTask.reviewAccept": "Approve & merge",
      "chat.orgTask.reviewReject": "Reject & rerun",
      "chat.orgTask.reviewAcceptConfirm": "Merge the worktree commits back into the base repo? On success the task becomes done and the worktree is cleaned up.",
      "chat.orgTask.reviewRejectConfirm": "Reject and rerun with the original instructions? Unmerged worktree changes will be discarded and the task is dispatched again immediately.",
      "chat.orgTask.reviewAccepted": "Merged into base; task done",
      "chat.orgTask.reviewRejected": "Rejected; task returned to pending",
      "chat.orgTask.reviewFailed": "Action failed: {msg}",
      "chat.orgTask.rejectEditTitle": "Reject and rerun task",
      "chat.orgTask.rejectEditHint": "Unmerged worktree changes will be discarded and a clean worktree acquired. Edit fields below and save to rerun, or click \"Rerun as-is\" to rerun unchanged. Default deadline clears a custom task deadline.",
      "chat.orgTask.rejectSubmit": "Save edits & rerun",
      "chat.orgTask.rejectOriginal": "Rerun as-is",
      "chat.orgTask.rejectedRerunning": "Rejected and dispatched again",
      "chat.orgTask.deadlineLabel": "Deadline",
      "chat.orgTask.deadlineMinutes": "{m} min (task override)",
      "chat.orgTask.retryEdit": "Edit & retry",
      "chat.orgTask.retryEditTitle": "Edit task and retry",
      "chat.orgTask.retryEditHint": "Edits apply to this retry only and run immediately on save. Choosing Default clears any previous task-level deadline override.",
      "chat.orgTask.retryPrecheckHint": "Preflight runs automatically after editing the assignee, workspace or task fields; saving and dispatching is blocked until it passes.",
      "chat.orgTask.retrySubmit": "Save & dispatch",
      "chat.orgTask.retryNeedFields": "Enter a task title and fill in goal, constraints and acceptance",
      "chat.orgTask.retryFeedback": "Operator feedback (sent to the agent)",
      "chat.orgTask.retryFeedbackHint": "Optional. Fill only this note without editing the fields above and click the primary rerun button; it is sent to the agent for this run and shown on the task card.",
      "chat.orgTask.lastRunFeedback": "Last rerun feedback",
      "chat.orgTask.specSummary": "Task spec & acceptance criteria",
      "chat.orgTask.viewSourceMessages": "View source message",
      "chat.orgTask.titleField": "Task title",
      "chat.orgTask.cancelFailed": "Cancel failed: {msg}",
      "chat.orgTask.assignee": "Assignee",
      "chat.orgTask.updated": "Updated",
      "chat.orgTask.progress": "Stage",
      "chat.orgTask.result": "Result",
      "chat.orgTask.error": "Failed",
      "chat.orgTask.runningHint": "Task is running; status refreshes automatically",
      "chat.orgTask.dispatched": "Task dispatched",
      "chat.orgTask.failed": "Dispatch failed: {msg}",
      "chat.orgTask.loadFailed": "Failed to load task: {msg}",
      "chat.orgTask.executorUnconfigured": "No task executor is assembled in this process; dispatch is unavailable",
      "chat.orgTask.status.pending": "Pending",
      "chat.orgTask.status.dispatched": "Dispatched",
      "chat.orgTask.status.running": "Running",
      "chat.orgTask.status.review": "Needs review",
      "chat.orgTask.status.awaiting_decision": "Awaiting decision",
      "chat.orgTask.status.done": "Done",
      "chat.orgTask.status.failed": "Failed",
      "chat.orgTask.status.cancelled": "Cancelled",
      "chat.orgTask.stripTitle": "Org tasks",
      "chat.orgTask.stripShowDone": "Show done ({n})",
      "chat.orgTask.stripHideDone": "Hide done",
      "chat.orgTask.stripGoReview": "Review",
      "chat.orgTask.stripToastReview": "Task ready for review: {title}",
      "chat.orgTask.stripToastFailed": "Task failed: {title}",
      "chat.orgTask.stripToastDone": "Task completed: {title}",
      "chat.orgTask.stripViewDiff": "View diff",
      "chat.orgTask.stripHideDiff": "Hide diff",
      "chat.orgTask.stripOpenDetail": "Full details",
      "chat.orgTask.stripInlineReviewAria": "Inline task review",
      "chat.orgTask.stripInlineClose": "Close inline review",
      "chat.orgTask.stripInlineFiles": "{n} files changed",
      "chat.orgTask.stripInlineCommits": "{n} commits",
      "chat.orgTask.stripInlineNoDiff": "No text diff returned (untracked files only or no code changes); expand run output or open full details.",
      "chat.orgTask.stripRejectEditSummary": "Edit title / goal / constraints / acceptance / deadline (optional)",
      "chat.orgTask.stripPrecheckConfig": "Preflight / Edit",
      "chat.orgTask.stripPrecheckChipOk": "Ready",
      "chat.orgTask.stripPrecheckChipBlock": "{n} blockers",
      "chat.orgTask.stripPrecheckChipWarn": "Chat only",
      "chat.orgTask.stripPrecheckChipFailed": "Preflight failed: {msg}",
      "chat.orgTask.stripPrecheckRetry": "Retry preflight",
      "chat.orgTask.stripPrecheckFailedUnknown": "invalid response",
      "chat.orgTask.stripFailSummary": "Failure: {msg}",
      "chat.orgTask.stripFailSummaryUnknown": "No error details",
      "chat.orgTask.ownerOnly": "Only a task-group owner can manage failed tasks; other members are read-only.",
      "chat.orgTask.precheckPanelTitle": "Dispatch preflight & config",
      "chat.orgTask.precheckPanelAria": "Task dispatch preflight",
      "chat.orgTask.precheckReadyBadge": "Preflight passed",
      "chat.orgTask.precheckBlockedBadge": "Blocked",
      "chat.orgTask.precheckChecking": "Checking preflight...",
      "chat.orgTask.precheckSummaryEmployee": "Assignee",
      "chat.orgTask.precheckSummaryWorkspace": "Workspace",
      "chat.orgTask.precheckSummaryDeadline": "Deadline",
      "chat.orgTask.precheckDeadlineDefaultHint": "default {m} min",
      "chat.orgTask.precheckModeWorkspace": "Workspace edit (review required)",
      "chat.orgTask.precheckModeChat": "Chat / command only (no repo edits)",
      "chat.orgTask.precheckNoEmployee": "No employee assigned",
      "chat.orgTask.precheckEditHint": "Saving updates the task immediately. Binding a repo enables human review: changes merge only after you accept them.",
      "chat.orgTask.precheckSave": "Save changes",
      "chat.orgTask.precheckSaveDispatch": "Save & dispatch",
      "chat.orgTask.precheckPreviewEdit": "Preview changes",
      "chat.orgTask.precheckSaved": "Task config saved",
      "chat.orgTask.precheckFailed": "Preflight failed: {msg}",
      "chat.orgTask.precheckBlockedToast": "Dispatch blocked by preflight; resolve the blockers below",
      "chat.orgTask.precheck.msg.DEPENDENCIES_OK": "All dependencies done (or none declared)",
      "chat.orgTask.precheck.msg.TASK_BLOCKED": "Unfinished dependencies: {ids}",
      "chat.orgTask.precheck.msg.ASSIGNEE_OK": "Assignee: {name} ({runtime})",
      "chat.orgTask.precheck.msg.EMPLOYEE_REQUIRED": "No execution employee assigned",
      "chat.orgTask.precheck.msg.EMPLOYEE_NOT_FOUND": "Assigned employee no longer exists",
      "chat.orgTask.precheck.msg.EMPLOYEE_ORG_MISMATCH": "Employee belongs to another organization",
      "chat.orgTask.precheck.msg.EMPLOYEE_INACTIVE": "Employee '{name}' is disabled and cannot run",
      "chat.orgTask.precheck.msg.EMPLOYEE_HUMAN": "'{name}' is a human employee; humans review, they do not execute",
      "chat.orgTask.precheck.msg.RUNTIME_MISSING": "Employee '{name}' has no runtimeId configured",
      "chat.orgTask.precheck.msg.SKILL_UNRESOLVED": "Employee skills could not be loaded: {msg}",
      "chat.orgTask.precheck.fixTaskLabel": "Open dependency",
      "chat.orgTask.precheck.fixTaskAria": "Open dependency task: {title}",
      "chat.orgTask.precheck.fixDependency": "Dependency: {title} ({status})",
      "chat.orgTask.precheck.fixDependencyMissing": "Dependency unavailable: {id} (missing or no access)",
      "chat.orgTask.precheck.fixDependencyStatusMissing": "unknown",
      "chat.orgTask.precheck.fixOpenTaskUnavailable": "Cannot open dependency: not in this task group or no access",
      "chat.orgTask.precheck.fixEmployee": "Edit employee skills",
      "chat.orgTask.precheck.fixEmployeeHint": "Edit {name}'s skills or runtime in Org",
      "chat.orgTask.precheck.fixEmployeeUnavailable": "Cannot open employee config: missing employee or no access",
      "chat.orgTask.precheck.availableAgents": "Available agents: {names}",
      "chat.orgTask.precheck.msg.SOP_OK": "SOP permission fit passed",
      "chat.orgTask.precheck.msg.SOP_MISSING": "No SOP catalogued for workflow: {msg}",
      "chat.orgTask.precheck.msg.SOP_INCOMPATIBLE": "Insufficient grants for SOP: {msg}",
      "chat.orgTask.precheck.msg.NO_WORKSPACE_CHAT_ONLY": "No workspace repo bound: runs in a temporary directory and will not modify a baseline repo",
      "chat.orgTask.precheck.msg.WORKSPACE_MANAGER_UNAVAILABLE": "Workspace manager is not configured on this server",
      "chat.orgTask.precheck.msg.WORKSPACE_REPO_MISSING": "Baseline repo directory does not exist: {repo}",
      "chat.orgTask.precheck.msg.WORKSPACE_REPO_NOT_ALLOWED": "Baseline repo is outside the server allow-list: {repo}",
      "chat.orgTask.precheck.msg.WORKSPACE_REPO_NOT_GIT": "Target directory is not a valid git checkout: {repo}",
      "chat.orgTask.precheck.msg.WORKSPACE_BASE_REF_INVALID": "Baseline branch or ref not found: {repo}",
      "chat.orgTask.precheck.msg.WORKSPACE_OK": "Workspace repo ready ({repo})",
      "chat.orgTask.precheck.msg.PAYLOAD_FIELDS_MISSING": "Missing required execution fields: {fields}",
      "chat.orgTask.precheck.msg.RUNTIME_MISMATCH": "Employee runs on {employeeRuntime} but task names {payloadRuntime} (re-select employee and save to align)",
      "chat.orgTask.precheck.msg.PAYLOAD_OK": "Goal / constraints / acceptance are complete",
      "chat.orgTask.precheck.msg.DEADLINE_OVERRIDE": "Deadline: {m} min (custom per-task)",
      "chat.orgTask.precheck.msg.DEADLINE_DEFAULT": "Deadline: {m} min (server default)",
      "chat.orgTask.precheck.msg.TASK_NOT_PENDING": "Task is no longer pending ({status})",
      "chat.orgTask.precheck.msg.TASK_NOT_RETRYABLE": "Task is not retryable in its current state ({status})",
      "chat.groupParticipantsSummary": "{n} participants · {names}",
      "chat.groupOwner": "Owner",
      "chat.groupMember": "Member",
      "chat.groupMemberLeft": "Left",
      "chat.groupAnchorSection": "Task anchor",
      "chat.groupMembersSection": "Participants & policies",
      "chat.groupAddMember": "Add participant",
      "chat.groupAdd": "Add",
      "chat.groupRemove": "Remove",
      "chat.groupRemoveFail": "Failed to remove participant: {msg}",
      "chat.groupAdded": "Participant added",
      "chat.groupAddFail": "Failed to add participant: {msg}",
      "chat.groupNoAvailable": "No members available to add",
      "chat.groupMeta": "{role} · {type} · {staffId}",
      "chat.anchorDescription": "Description",
      "chat.anchorAcceptance": "Acceptance",
      "chat.anchorConstraints": "Constraints",
      "chat.policy.manual": "Manual",
      "chat.policy.mention": "On mention",
      "chat.policy.reply": "On reply",
      "chat.policyUpdated": "Policy updated",
      "chat.policyUpdateFail": "Failed to update policy: {msg}",
      "chat.agentRunning": "Running",
      "chat.agentQueued": "Queued",
      "chat.agentIdle": "Idle",
      "chat.agentStatus": "{name}: {status}",
      "chat.agentTrigger": "Trigger",
      "chat.agentTriggered": "Triggered {name}",
      "chat.agentQueuedToast": "{name} queued",
      "chat.triggerFail": "Failed to trigger agent: {msg}",
      "chat.queueFull": "Agent queue is full; wait for running turns to finish before triggering again",
      "chat.triggerFailed": "Failed to trigger the agent; try again shortly",
      "chat.triggerFailedFor": "Failed to trigger {names}; try again shortly",
      "chat.queueFullFor": "Queue full: {names}",
      "chat.mention": "Mention",
      "chat.mentionTitle": "Mention a participant",
      "chat.mentionEmpty": "No participants to mention",
      "chat.reply": "Reply",
      "chat.replyTo": "Reply to this message",
      "chat.replyCancel": "Cancel reply",
      "chat.replyBar": "Replying to {name}: {preview}",
      "chat.replyTargetUnknown": "Unknown message",
      "chat.replyQuote": "{name}: {preview}",
      "chat.unknownMember": "Unknown member",
      "chat.groupActivity": "{n} active",
      "chat.memberSeparator": ", ",
      "chat.groupEmptyHint": "Type below; use @ to mention a participant, or reply to a message to trigger an agent. Agents pick up work with the group's task context.",
      "chat.groupRemoved": "Participant removed",
      "rt.title": "Agent runtimes",
      "rt.hint": "Probes PATH and the usual install directories; click to view Agent employees bound to that CLI",
      "rt.createTitle": "New Agent employee (bound to this runtime)",
      "rt.createHint": "type=agent · profile.runtimeId=selected CLI",
      "rt.org": "Organization",
      "rt.team": "Team",
      "rt.name": "Name",
      "rt.desc": "Business role (optional)",
      "rt.prompt": "System prompt",
      "rt.createRun": "Create",
      "rt.col.name": "Runtime",
      "rt.col.role": "Role",
      "rt.col.version": "Version",
      "rt.col.status": "Status",
      "rt.col.roles": "Employees",
      "rt.col.id": "Staff ID",
      "rt.col.team": "Team",
      "rt.col.prompt": "System prompt",
      "rt.installed": "Installed",
      "rt.builtIn": "built-in",
      "rt.notInstalled": "Not installed",
      "rt.viewRoles": "View employees",
      "rt.rolesOf": "{n} employees",
      "rt.noRoles": "No Agent employees on this CLI yet; create one below.",
      "rt.noRuntimes": "Runtime discovery unavailable",
      "rt.empty": "No runtime candidates",
      "rt.pickRuntime": "Pick a runtime first",
      "rt.needName": "Give the employee a name",
      "rt.needTeam": "Pick an organization and a team first",
      "rt.created": "Employee {name} created",
      "rt.createFailed": "Create failed: {msg}",
      "skill.action.install": "Install",
      "skill.action.uninstall": "Uninstall",
      "skill.action.deprecate": "Deprecate",
      "skill.action.harden": "Harden",
      "skill.confirmInstall": "Set skill {id} ({version}) to active?",
      "skill.confirmUninstall": "Uninstall skill {id} ({version})? It leaves team resolution and default queries immediately, and can be reinstalled.",
      "skill.confirmDeprecate": "Deprecate skill {id} ({version})? Deprecated skills cannot be installed.",
      "skill.hardenTitle": "Harden skill permissions",
      "skill.hardenBody": "Permission claims for skill {id} ({version}), one per line (scope or scope:action). Harden can only narrow: claims beyond the current grant are rejected with 400. Leave empty to keep permissions unchanged.",
      "skill.installed": "Installed {id}",
      "skill.uninstalled": "Uninstalled {id}",
      "skill.deprecatedDone": "Deprecated {id}",
      "skill.hardened": "Hardened {id}",
      "skill.actionFailed": "{action} failed: {msg}",
      "skill.registerTitle": "Register skill (explicit spec)",
      "skill.registerBody": "id, name, version (major.minor.patch) and description are required; tags / aliases / dependencies are comma-separated; permissions go one per line (e.g. data-domain:read); inputs / outputs are JSON objects. The same id@version cannot be registered twice, and dependencies must be registered first.",
      "skill.register": "Register skill",
      "skill.id": "Skill ID",
      "skill.idPh": "e.g. code-review",
      "skill.name": "Name",
      "skill.version": "Version (major.minor.patch)",
      "skill.versionPh": "1.0.0",
      "skill.domain": "Domain (optional)",
      "skill.domainPh": "e.g. code",
      "skill.description": "Description",
      "skill.tags": "Tags (comma-separated, optional)",
      "skill.aliases": "Aliases (comma-separated, optional)",
      "skill.permissions": "Permissions (one per line, optional)",
      "skill.dependencies": "Dependency skill ids (comma-separated, optional)",
      "skill.inputs": "inputs (JSON object, optional)",
      "skill.outputs": "outputs (JSON object, optional)",
      "skill.registerRequired": "Fill in skill ID, name, version and description",
      "skill.registerBadJson": "{field} must be a JSON object",
      "skill.registered": "Registered {id}@{version}",
      "skill.registerFailed": "Skill registration failed: {msg}",
      "team.title": "Resolve skill team",
      "team.body": "Enter the required skill ids (comma- or newline-separated) to resolve providers per slot from active versions. A slot with exactly one provider can auto-assign; multiple providers need an explicit choice; missing ones are listed.",
      "team.skills": "Required skill ids (comma- or newline-separated)",
      "team.skillsPh": "e.g. code-review, docs",
      "team.resolve": "Resolve team",
      "team.needSkills": "Enter at least one skill id",
      "team.failed": "Team resolution failed: {msg}",
      "team.summaryComplete": "Team complete: {n} slots can auto-assign",
      "team.summaryIncomplete": "Team incomplete: missing: {missing}; ambiguous: {ambiguous}",
      "team.none": "none",
      "team.slotOk": "Can auto-assign",
      "team.slotAmbiguous": "Ambiguous ({n} providers)",
      "team.slotMissing": "Missing provider",
      "team.col.skill": "Skill",
      "team.col.providers": "Providers",
      "team.col.status": "Status",
      "conn.none": "Not connected",
      "conn.title": "Connection settings",
      "conn.base": "API base URL",
      "conn.token": "Internal token (ZEUS_INTERNAL_TOKEN)",
      "conn.save": "Save & test",
      "conn.clear": "Clear",
      "conn.cors1": "If the page fails to connect, start with",
      "conn.cors2": "(your page origin)",
      "conn.cors3": ", or use the ",
      "conn.cors4": " equivalent env var. See docs/deferred-items.md #34 plan A.",
      "conn.savedTesting": "Saved; testing connection…",
      "conn.testOk": "Connected: {msg}",
      "conn.cleared": "Connection settings cleared",
      "top.refresh": "Refresh",
      "top.more": "More actions",
      "top.poll": "Poll: {state}",
      "theme.dark": "Dark",
      "theme.light": "Light",
      "dlg.ok": "OK",
      "dlg.cancel": "Cancel",
      "common.open": "Open",
      "dag.layer": "Layer {n}",
      "dag.overallState": "Overall state: ",
      "org.emptyDept": "(no members)",
      "org.headcountLine": "Headcount {n}",
      "col.staff": "Staff ID",
      "col.name": "Name",
      "col.runtime": "Runtime",
      "org.emptyTeam": "No employees in this team",
      "org.noTeam": "No team",
      "org.profile": "Profile",
      "org.loadFailed": "Failed to load the org view: {msg}",
      "org.missionLine": "Mission: ",
      "audit.count": "{n} entries",
      "audit.countShown": "{shown} / {total} entries",
      "trend.inflight": "In-flight",
      "trend.queued": "Queued",
      "trend.peakInflight": "Peak in-flight",
      "trend.samples": "Samples",
      "hist.title": "Durable metrics history",
      "hist.hint": "runtime-side sample on state save, survives restarts",
      "hist.waiting": "Waiting for the read…",
      "hist.unconfigured": "This process has no ZEUS_METRICS_HISTORY_FILE - the endpoint is not mounted, so there is no history to read",
      "cost.title": "Cost gate",
      "cost.hint": "window spend, caps and refusal counts (aggregates only)",
      "cost.waiting": "Waiting for the read…",
      "cost.unavailable": "No cost reading was returned for this refresh",
      "cost.unmounted": "This process has no orchestrator - the cost endpoint is not mounted",
      "cost.failed": "Cost readout failed: {msg}",
      "cost.unconfigured": "No cost gate configured (ZEUS_COST_MAX_WINDOW_COST …): the gate admits everything, so there is nothing metered",
      "cost.summary": "window spent {spent} · in-flight est. {inFlight} · metered intents {intents} · refused since boot {refusals} · per-intent cap {cap} · rate cap {rate}",
      "cost.capNone": "none",
      "cost.truncated": "The table shows the newest 8 windows; the totals cover every ledger",
      "cost.noWindows": "No intent charged in the current window",
      "cost.colIntent": "Intent",
      "cost.colSpent": "Window spent",
      "cost.colInFlight": "In-flight est.",
      "cost.colWindowEnds": "Window ends",
      "hist.failed": "History read failed: {msg}",
      "hist.empty": "The endpoint is mounted; no state save has written a sample yet",
      "hist.count": "durable sample points: {n}",
      "hist.range": "span {from} → {to}",
      "hist.finishedDelta": "finished delta",
      "hist.colTime": "Sampled at",
      "hist.colInFlight": "In flight",
      "hist.colPeak": "Peak in flight",
      "hist.colQueue": "Queued",
      "hist.colFinished": "Finished",
      "hist.colFailed": "Failed",
      "connect.items": "{n} items",
      "sse.settled": "intent settled · {status}",
      "common.none": "No data",
      "common.netFail": "Network/CORS failure: {msg}",
      "common.loading": "Loading…",
      "common.skill": "Skill",
      "common.dataDomain": "DataDomain",
      "common.mode": "Mode",
      "common.grantedBy": "Granted by",
      "common.skillPh": "e.g. research",
      "common.on": "on",
      "common.off": "off",
      "common.active": "Active",
      "common.revoke": "Revoke",
      "common.revokeFailed": "Revoke failed: {msg}",
      "recog.title": "Intent recognition",
      "recog.hint": "Recognize only; no dispatch",
      "recog.text": "Operator instruction (natural language)",
      "recog.textPh": "e.g. Review zeus PRs and suggest merges",
      "recog.run": "Recognize",
      "recog.needInput": "Enter an operator instruction",
      "recog.running": "Recognizing…",
      "recog.hit": "Recognition hit",
      "recog.use": "Dispatch with this",
      "recog.hintSuggest": "Recognition only suggests a shape; confirm params before dispatch",
      "recog.mode": "mode",
      "recog.confidence": "confidence",
      "recog.prefill": "Dispatch form prefilled (skill {skill}); confirm params, then dispatch",
      "recog.unknown": "unknown",
      "recog.miss": "No recognition hit",
      "recog.failed": "Recognition failed: {msg}",
      "dispatch.title": "Dispatch intent",
      "dispatch.executors": "Subjects (comma-separated, optional; auto-target by default)",
      "dispatch.executorsPh": "e.g. a1, a2",
      "dispatch.modePlan": "plan (default)",
      "dispatch.modeExecute": "execute (requires execution grant ticket)",
      "dispatch.params": "Params (JSON, optional)",
      "dispatch.run": "Dispatch",
      "dispatch.needSkill": "Select a skill first",
      "dispatch.badJson": "Params are not valid JSON",
      "dispatch.confirm": "Dispatch intent: {skill} @ {dataDomain}{executors}?",
      "dispatch.dispatching": "Dispatching (sync settle)…",
      "dispatch.ok": "Dispatched: {id}",
      "dispatch.failed": "Dispatch failed: {msg}",
      "skill.loading": "(loading…)",
      "skill.emptyRegistry": "(skill registry is empty)",
      "skill.deprecated": "(deprecated)",
      "skill.loadFailed": "(failed to load skills)",
      "skill.listLoadFailed": "Failed to load skills: {msg}",
      "state.title": "Runtime state",
      "state.persistOn": "persistence on",
      "state.persistOff": "persistence off",
      "state.auditDegraded": "audit degraded",
      "state.auditOk": "audit ok",
      "state.signature": "signing ",
      "state.intents": "intents ",
      "state.escalations": "escalations ",
      "state.skills": "skills ",
      "state.domains": "dataDomains ",
      "state.backend": "Decision backend: ",
      "state.backendRulesOnly": "Decision backend: rules-only (local rule aggregation, no external model)",
      "hub.test": "Test hub connection (L3/L4)",
      "state.arbitration": "arbitration ",
      "state.threshold": " (threshold {value})",
      "metrics.title": "Concurrency metrics",
      "metrics.inflight": "In-flight",
      "metrics.peak": "Peak",
      "metrics.queued": "Queued",
      "metrics.done": "Done",
      "metrics.failed": "Failed",
      "metrics.timeout": "Timed out",
      "metrics.canceled": "Canceled",
      "chatMetrics.title": "Chat V2 metrics",
      "chatMetrics.hint": "Persisted-data projection · no message bodies",
      "chatMetrics.waiting": "Waiting…",
      "chatMetrics.failed": "Failed to load chat metrics: {msg}",
      "chatMetrics.unread": "Unread inbox",
      "chatMetrics.principals": "Principals with unread",
      "chatMetrics.queueDepth": "Agent queue depth",
      "chatMetrics.running": "Running",
      "chatMetrics.triggers": "Policy triggers",
      "chatMetrics.triggerBreakdown": "manual {manual} / mention {mention} / reply {reply}",
      "chatMetrics.turnFailure": "Turn failure rate",
      "chatMetrics.turnBreakdown": "completed {completed} · failed {failed} · interrupted {interrupted}",
      "chatMetrics.delivery": "Delivery latency p95",
      "chatMetrics.deliverySub": "{count} deliveries · avg {avg}ms",
      "chatMetrics.search": "Search latency p95",
      "chatMetrics.searchSub": "{count} calls · p50 {p50}ms",
      "chatMetrics.upgrades": "Upgrade success rate",
      "chatMetrics.upgradeBreakdown": "completed {completed} · failed {failed} · pending {requested} · cancelled {cancelled}",
      "trend.title": "Concurrency trend",
      "trend.hint": "3s client sampling · last 40 points",
      "trend.waiting": "Waiting for samples…",
      "roster.title": "Roster",
      "roster.hint": "revocation cuts the wire immediately · reinstate is an explicit audited act",
      "roster.empty": "Roster empty (no execution agents registered)",
      "roster.revoked": "Revoked",
      "roster.revoke": "Revoke",
      "roster.restore": "Reinstate",
      "roster.stickyNote": "Revocation sticks across re-registration; reinstate is a separate audited action.",
      "roster.regTitle": "Register execution agent",
      "roster.regHint": "card fetch + handshake validation must pass before enlistment",
      "roster.regCardUrl": "Agent Card URL (required)",
      "roster.regCardUrlPh": "http://127.0.0.1:9000/api/a2a/agent-card",
      "roster.regTaskUrl": "Task endpoint URL (optional, defaults to card url)",
      "roster.regTaskUrlPh": "http://127.0.0.1:9000/api/a2a/tasks",
      "roster.regToken": "Peer credential (optional, sent as bearer on dispatch)",
      "roster.regRun": "Register",
      "roster.regNeedUrl": "Agent Card URL is required",
      "roster.regConfirm": "Fetch the card from {url} and register the execution agent?",
      "roster.regDone": "registered {name}",
      "roster.regFailed": "register failed: {msg}",
      "roster.confirmAction": "{action} execution agent \"{name}\"?{warn}",
      "roster.actionDone": "{action} done: {name}",
      "roster.actionFailed": "{action} failed: {msg}",
      "audit.title": "Fan-out / decision timeline",
      "audit.hint": "Server-side decision/executor filters · keyword filtered client-side",
      "audit.allDecisions": "All decisions",
      "audit.apply": "Apply",
      "audit.executorPh": "Subject filter (server-side)",
      "audit.keywordPh": "Keyword filter (client-side)",
      "audit.noMatch": "No audit entries match the keyword",
      "audit.empty": "Audit empty (no fan-out / decision events yet)",
      "audit.notEnabled": "Audit log is not enabled (ZEUS_AUDIT_FILE is not set on the server)",
      "audit.loadFailed": "Failed to load audit: {msg}",
      "domains.title": "DataDomains & cross-dataDomain grants",
      "domains.yes": "yes",
      "domains.no": "no",
      "domains.empty": "No dataDomains connected yet",
      "domains.grantsTitle": "Cross-dataDomain grants ({n})",
      "recent.title": "Recent intents",
      "recent.hint": "Recorded by this browser",
      "recent.empty": "No dispatches recorded in this browser yet (recorded automatically after dispatch)",
      "esc.title": "Adjudication queue",
      "esc.kind.task-input": "Task input",
      "esc.kind.intent-conflict": "Intent conflict",
      "esc.kind.memory-dispute": "Memory dispute",
      "esc.kind.delegation-limit": "Delegation limit",
      "esc.status.pending": "Pending",
      "esc.status.approved": "Approved",
      "esc.status.rejected": "Rejected",
      "esc.count": "{total} total ({pending} pending)",
      "esc.empty": "No pending adjudications",
      "esc.allKinds": "All kinds",
      "esc.noStances": "No stances available",
      "esc.optionsLine": "Options: ",
      "esc.stancesLine": "Stances: ",
      "esc.notePh": "Note (optional, audited)",
      "esc.resolveStance": "Resolve stance",
      "esc.approveContractBtn": "Issue new contract & approve",
      "esc.approveContractHint": "Issues a new execute-only contract (4 tickets / concurrency 1 / 24h) and rebinds the watch; rejecting abandons this breach.",
      "esc.approve": "Approve",
      "esc.reject": "Reject",
      "esc.approveResume": "Edit params & approve-resume",
      "esc.resumeTitle": "Approve and resume branch",
      "esc.resumeBody": "Escalation {id} (task-input): enter the resume params (JSON object, required — merged into the branch params before continuing). Confirming approves the escalation, then resumes the branch with the new params.",
      "esc.resumed": "approved and resumed {id}",
      "esc.resumeBadJson": "params must be a valid JSON object",
      "esc.confirmAction": "{action} adjudication {id}?",
      "esc.needStance": "Select a stance first",
      "esc.confirmStance": "Resolve {id} with stance \"{stance}\"?",
      "grant.title": "Issue cross-dataDomain grant",
      "grant.subject": "Subject (executor name / identity)",
      "grant.subjectPh": "e.g. jev",
      "grant.dataDomain": "Enterprise dataDomain",
      "grant.access": "Access level",
      "grant.accessRead": "read",
      "grant.accessWrite": "write",
      "grant.reason": "Reason (audited)",
      "grant.reasonPh": "e.g. review",
      "grant.run": "Issue grant",
      "grant.active": "Active grants",
      "grant.needSubject": "A subject (executor name or identity) is required",
      "grant.needDataDomain": "No enterprise dataDomain available to authorize - mount one first",
      "grant.confirm": "Grant {access} access to {subject} on enterprise dataDomain {dataDomain}? This opens a cross-domain path and is audited.",
      "grant.issued": "Grant issued: {id}",
      "grant.failed": "Issuing failed: {msg}",
      "grant.count": "{n} total",
      "grant.empty": "No active cross-dataDomain grants",
      "grant.confirmRevoke": "Revoke grant {id} for {subject}?",
      "grant.revoked": "Revoked grant {id}",
      "grant.revokeFailed": "Revoke failed: {msg}",
      "contract.title": "Issue delegation contract",
      "contract.tickets": "Ticket limit",
      "contract.concurrent": "Concurrency limit",
      "contract.hint": "Capability fixed to execute, 24h window; out-of-bounds auto-pauses and escalates. Revocation blocks derivation immediately.",
      "contract.run": "Issue contract",
      "contract.list": "Delegation contracts",
      "contract.unavailable": "Contract face unavailable: {msg}",
      "contract.count": "{n} total",
      "contract.empty": "No contracts — no one is authorized to execute autonomously",
      "contract.revoked": "Revoked",
      "contract.needSkill": "Fill in the skill",
      "contract.badLimits": "Ticket limit and concurrency must both be ≥1, and concurrency ≤ tickets",
      "contract.confirm": "Issue delegation contract: {skill} ({tickets} tickets / concurrency {concurrent}, 24h window, execute capability)?",
      "contract.issued": "Contract issued",
      "contract.failed": "Issue failed: {msg}",
      "contract.confirmRevoke": "Revoke contract {id}? Revocation immediately blocks further derivation.",
      "contract.revokedOk": "Revoked contract {id}",
      "watch.title": "Register unattended trigger",
      "watch.subject": "Intent subject",
      "watch.subjectPh": "e.g. queue is deep",
      "watch.source": "Predicate source",
      "watch.field": "Field",
      "watch.value": "Threshold",
      "watch.interval": "Interval (s)",
      "watch.fires": "Fire budget",
      "watch.delegation": "execute delegation contract ID (required in execute mode)",
      "watch.delegationPh": "delegation contract id",
      "watch.hint": "The runtime holds no timers: an external scheduler runs evaluations, or trigger one manually here.",
      "watch.run": "Register trigger",
      "watch.list": "Unattended triggers",
      "watch.tick": "Evaluate once now",
      "watch.unavailable": "Watch face unavailable: {msg}",
      "watch.count": "{n} total",
      "watch.empty": "No unattended triggers yet",
      "watch.disabled": "Disabled",
      "watch.needFields": "Fill in skill, subject and predicate fields",
      "watch.badNumbers": "Interval and fire budget must both be ≥1",
      "watch.needContract": "execute mode requires a delegation contract ID",
      "watch.confirm": "Register unattended trigger: {skill} ({mode}, {source}.{field})?",
      "watch.registered": "Watch registered",
      "watch.failed": "Registration failed: {msg}",
      "watch.tickDone": "Evaluated {n}: fired {fired} · unreadable {unreadable} · auto-paused {paused}",
      "watch.tickFailed": "tick failed: {msg}",
      "watch.confirmRevoke": "Revoke watch {id}? It will not fire again.",
      "watch.revokedOk": "Revoked watch {id}",
      "watch.confirmApprove": "Issue a new execute-only contract (4 tickets / concurrency 1 / 24h) for {id} and rebind the watch?",
      "watch.approved": "Issued new contract {contract} and rebound watch",
      "watch.approveFailed": "approve-contract failed: {msg}",
      "org.title": "Org structure",
      "org.titleHint": "Organizations · teams · employees",
      "org.newEmployee": "＋ New employee",
      "org.writeHint": "Writes are operator-only (zeus:org:write); employee and board MCP tokens have no such scope. Structural changes use explicit forms with confirmation, not drag-and-drop.",
      "org.newOrg": "＋ New organization",
      "org.newOrgTitle": "New organization",
      "org.orgName": "Organization name",
      "org.orgCode": "Organization code (3 lowercase letters)",
      "org.orgScale": "Scale tier",
      "org.orgLimit": "Concurrency limit (optional)",
      "org.optional": "(not set)",
      "org.codeInvalid": "Organization code must be 3 lowercase letters",
      "org.codeLabel": "code {code}",
      "org.confirmOrg": "Create new organization \"{name}\"?",
      "org.createOrgDone": "Created organization {name}",
      "org.newTeam": "＋ New team",
      "org.newTeamTitle": "New team",
      "org.editTeam": "Edit team",
      "org.editTeamTitle": "Edit team {name}",
      "org.teamName": "Team name",
      "org.teamDesc": "Description (optional)",
      "org.confirmTeam": "Save structural change to team \"{name}\"?",
      "org.teamSaved": "Saved team {name}",
      "org.noTeams": "No teams yet",
      "org.newEmployeeHere": "＋ New employee",
      "org.newEmployeeNoOrg": "Create an organization first",
      "org.editEmployee": "Edit",
      "org.newEmpTitle": "New employee",
      "org.editEmpTitle": "Edit employee {name}",
      "org.empName": "Name",
      "org.empType": "Type",
      "org.empStatus": "Status",
      "org.empTeam": "Team",
      "org.empTeamNone": "No team",
      "org.empOrgAuthority": "Organization authority",
      "org.empTeamAuthority": "Team authority",
      "org.empAuthNone": "None",
      "org.empReportTo": "Reports to",
      "org.empReportNone": "None",
      "org.empRole": "Role",
      "org.empRuntime": "Runtime",
      "org.empConcurrency": "Concurrency (1–5)",
      "org.empSkills": "Skills",
      "org.empSkillsHint": "Tick skills from the catalog (SKILL.md under ZEUS_SKILLS_DIR; unknown or deprecated ids are rejected on save)",
      "org.empSkillsEmpty": "No selectable skills in the catalog: add a SKILL.md under ZEUS_SKILLS_DIR and restart",
      "org.empSkillsStale": " (not in catalog)",
      "org.empSkillsDeprecated": " (deprecated)",
      "org.empSystemPrompt": "System prompt (optional)",
      "org.empEmail": "Contact email (optional)",
      "org.empBio": "Bio (optional)",
      "org.fieldRequired": "Required field: {field}",
      "org.concurrencyInvalid": "Concurrency must be an integer from 1 to 5",
      "org.confirmEmployee": "Save structural change to employee \"{name}\"?",
      "org.empSaved": "Saved employee {name}",
      "org.save": "Save",
      "org.advancedTitle": "Advanced: execution endpoints & mentoring",
      "org.advancedHint": "A2A roster · register execution agent · mentoring",
      "org.idLabel": "Organization ID",
      "org.teamIdLabel": "Team ID",
      "org.type.human": "Human",
      "org.type.agent": "Agent",
      "org.role.owner": "Owner",
      "org.role.admin": "Admin",
      "org.role.lead": "Lead",
      "org.role.member": "Member",
      "org.status.active": "Active",
      "org.status.disabled": "Disabled",
      "org.executorsTitle": "Execution endpoints (A2A roster)",
      "org.executorsHint": "Dispatchable processes and revocation state live here; employee/position structure is managed in the panel above. They are different layers.",
      "org.hint": "Departments / leads / members / post skills",
      "org.createTitle": "Create department",
      "org.deptName": "Name",
      "org.deptMission": "Mission",
      "org.createRun": "Create",
      "org.assignTitle": "Assign member",
      "org.pickDept": "Department",
      "org.agentId": "Agent ID",
      "org.role": "Role",
      "org.postTitle": "Post title (optional)",
      "org.postSkills": "Post skills (comma-separated, optional)",
      "org.assignRun": "Assign",
      "org.needDeptFields": "department name and mission are required",
      "org.needAssignFields": "pick a department and enter an agent ID",
      "org.confirmCreate": "Create department \"{name}\" (mission: {mission})?",
      "org.confirmAssign": "Assign {agent} as {role} of {dept}?",
      "org.created": "department {name} created",
      "org.assigned": "{agent} assigned to {dept}",
      "org.actionFailed": "{action} failed: {msg}",
      "org.setLead": "Set as lead",
      "org.confirmSetLead": "Change the lead of {dept} to {agent}? The current lead steps down to member.",
      "org.leadSet": "lead of {dept} changed to {agent}",
      "org.removeMember": "Remove member",
      "org.confirmRemoveMember": "Remove {agent} from {dept}? If they are the lead, the department goes back to having no lead.",
      "org.memberRemoved": "{agent} removed from {dept}",
      "cm.title": "SeatGrants",
      "cm.hint": "seat → account → authorization → mentorship → seatGranted",
      "cm.waiting": "pick a department to view seatGrants",
      "cm.empty": "no seatGrants in this department",
      "cm.count": "{n} total",
      "cm.agentId": "Agent ID",
      "cm.dataDomainId": "DataDomain ID",
      "cm.openedBy": "Opened by",
      "cm.requiredSkills": "Required skills (comma-separated; empty requires a mentorship waiver)",
      "cm.openRun": "Open seatGrant",
      "cm.needOpenFields": "agent ID, dataDomain ID and opened-by are required",
      "cm.confirmOpen": "Open a seatGrant for {agent} in {dept} (dataDomain {dataDomain})?",
      "cm.opened": "seatGrant opened for {agent}",
      "cm.colAgent": "Agent",
      "cm.colDataDomain": "DataDomain",
      "cm.colStage": "Stage",
      "cm.colOpened": "Opened at",
      "cm.colActions": "Actions",
      "cm.waive": "Waive mentorship",
      "cm.seatGrant": "Sign off",
      "cm.withdraw": "Withdraw",
      "cm.waiveTitle": "Waive the mentorship stage",
      "cm.waiveBody": "SeatGrant {id}: enter the waiver reason. Waiving is an explicit audited act — the only way through when certification is short.",
      "cm.byTitle": "Sign off the seatGrant",
      "cm.byBody": "SeatGrant {id}: enter who signs (by). The runtime re-verifies all four gates before signing; any failure refuses.",
      "cm.withdrawTitle": "Withdraw the seatGrant",
      "cm.withdrawBody": "SeatGrant {id}: enter the withdrawal reason. Withdrawal takes effect immediately; the seat can no longer take work.",
      "cm.byPrompt": "Operator (by)",
      "cm.reasonPrompt": "Reason",
      "cm.waived": "mentorship waived {id}",
      "cm.seatGranted": "seatGranted {id}",
      "cm.withdrawn": "withdrawn {id}",
      "cm.actionFailed": "{action} failed: {msg}",
      "cm.stage.opened": "seat",
      "cm.stage.account": "account",
      "cm.stage.authorization": "authorization",
      "cm.stage.mentorship": "mentorship",
      "cm.stage.seatGranted": "seatGranted",
      "mt.title": "Mentorship ledger",
      "mt.hint": "Certification writes the learner into the skill's provider list (the seatGrant gate is retired)",
      "mt.waiting": "Loading mentorships…",
      "mt.skill": "Skill",
      "mt.skillPh": "e.g. research",
      "mt.version": "Spec version (optional)",
      "mt.mentor": "Mentor agent",
      "mt.mentorPh": "e.g. a1",
      "mt.learner": "Learner agent",
      "mt.learnerPh": "e.g. a2",
      "mt.openRun": "Open mentorship",
      "mt.needFields": "Skill, mentor and learner are all required",
      "mt.opened": "Mentorship opened: {id}",
      "mt.empty": "No mentorships yet - the form above opens the first one",
      "mt.count": "{n} mentorships",
      "mt.loadFailed": "Mentorship ledger failed to load: {msg}",
      "mt.actionFailed": "{action} failed: {msg}",
      "mt.colRecord": "Skill / version",
      "mt.colPair": "Mentor → learner",
      "mt.colStatus": "Status",
      "mt.colProgress": "Progress",
      "mt.colScore": "Score",
      "mt.colActions": "Actions",
      "mt.lessonsN": "{n} lessons",
      "mt.noLessons": "No lessons recorded",
      "mt.status.teaching": "teaching",
      "mt.status.certified": "certified",
      "mt.status.failed": "failed",
      "mt.status.dismissed": "dismissed",
      "mt.lesson": "record lesson",
      "mt.lessonTitle": "Record a lesson: {id}",
      "mt.lessonBody": "One lesson per line: topic, or topic | reference",
      "mt.lessonNothing": "No lesson parsed (each line needs at least a topic)",
      "mt.lessonDone": "Lesson recorded: {id} ({n} total)",
      "mt.assess": "assess",
      "mt.assessTitle": "Competency assessment: {id}",
      "mt.assessBody": "One check per line: criterion | pass or fail | score (0-1)",
      "mt.assessNothing": "No check parsed (e.g. can replay a dispatch unaided | pass | 0.9)",
      "mt.checkBad": "Could not read this line, so nothing was submitted: {line} (expected criterion | pass or fail | score 0-1)",
      "mt.assessDone": "Assessment outcome: {status} (score {score})",
      "mt.dismiss": "dismiss",
      "mt.dismissTitle": "Dismiss mentorship: {id}",
      "mt.dismissBody": "Reason for dismissal (stored in the ledger, never blank)",
      "mt.dismissNeedReason": "A dismissal needs a reason",
      "mt.dismissDone": "Mentorship dismissed: {id}",
      "mt.notTeaching": "Mentorship {id} is no longer teaching; lessons and assessment are closed",
      "mt.confirmOpen": "Open mentorship {skill} (version {version}) · {mentor} → {learner}",
      "mt.certifiedHint": "Once certified, the learner counts as a provider of the skill",
      "org.keyPath": "critical path",
      "org.noDepartments": "No organizations yet (click New organization above)",
      "org.unspecified": "(unspecified)",
      "org.noRegistry": "This process has no org registry (orgRegistry) assembled; no org face",
      "catalog.skillsTitle": "Skill catalog",
      "catalog.skillsHint": "Register, install, deprecate, harden and resolve teams happen in this panel",
      "catalog.allStatus": "All statuses",
      "catalog.connectorsTitle": "Connectors (MCP)",
      "catalog.connectorsHint": "Tokens shown as present/absent only, never values",
      "catalog.count": "{total} total",
      "catalog.showing": " · showing {n}",
      "catalog.noneWithState": "No skills with status {status}",
      "catalog.empty": "Skill registry is empty",
      "catalog.noSkillRegistry": "This process has no skill registry assembled",
      "catalog.skillLoadFailed": "Failed to load skill catalog: {msg}",
      "conn2.none": "No connectors declared yet (you can declare, handshake and call MCP tools here)",
      "conn2.caps": "{tools} tools / {resources} resources / {prompts} prompts",
      "conn2.tokenSet": "set",
      "conn2.tokenNone": "none",
      "conn2.noRegistry": "This process has no connector registry assembled",
      "conn2.loadFailed": "Failed to load connectors: {msg}",
      "connector.connect": "Handshake",
      "connector.revoke": "Revoke",
      "connector.call": "Call",
      "connector.declare": "Declare connector",
      "connector.lifecycleHint": "declare / handshake / call",
      "connector.declareTitle": "Declare an MCP connector",
      "connector.declareBody": "This page only declares; the token travels with the declaration and is never echoed back. Once declared you can handshake and call tools.",
      "connector.id": "Connector ID",
      "connector.name": "Name (optional)",
      "connector.endpoint": "HTTP endpoint (or fill the stdio command)",
      "connector.command": "stdio command (or fill the HTTP endpoint)",
      "connector.args": "stdio args (one per line, optional)",
      "connector.perms": "Permissions (one per line, e.g. fs:read)",
      "connector.token": "Token (optional)",
      "connector.needId": "Connector ID is required",
      "connector.needTransport": "Provide at least one of HTTP endpoint or stdio command",
      "connector.declared": "Declared connector {id}",
      "connector.confirmConnect": "Run a single MCP handshake with {name} ({id})? (y/N)",
      "connector.confirmRevoke": "Revoke connector {id}? Its discovered capabilities die with it (y/N)",
      "connector.confirmCall": "Call tool {tool} on {id} with {params}? (y/N)",
      "connector.called": "called {tool}: {result}",
      "connector.connected": "connected {name}: {tools} tools reachable",
      "connector.revoked": "Connector revoked: {id}",
      "connector.needsDeclared": "{name} is {status} - only a declared connector can be handshaked",
      "connector.needsConnected": "{name} is {status} - only a connected connector can serve tools",
      "connector.noTools": "{name} advertises no callable tool",
      "connector.unknownTool": "{tool} is not in this connector's discovered tools",
      "connector.badTool": "format: toolName {json}",
      "connector.badJson": "Arguments are not valid JSON",
      "connector.callTitle": "Call a tool on {id}",
      "connector.callBody": "Discovered tools: {tools}. Enter \"toolName {json}\".",
      "connector.failed": "Connector operation failed: {message}",
      "intent.viewTitle": "Intent detail",
      "intent.back": "← Back to monitor",
      "intent.cancel": "Cancel dispatch",
      "intent.title": "Intent",
      "intent.decision": "Decision",
      "intent.decisionHint": "Aggregation / conflicts / arbitration",
      "intent.branches": "Branches",
      "intent.events": "Live events",
      "intent.dag": "DAG orchestration",
      "intent.dagHint": "S3 layering / critical path",
      "intent.acct": "Accountability chain",
      "intent.acctHint": "Execution agent → department lead → adjudicator",
      "intent.replay": "Decision replay",
      "intent.replayHint": "Offline rebuild",
      "intent.notFound": "Not found",
      "intent.gone": "Intent does not exist or has expired",
      "intent.settled": "Settled",
      "intent.connecting": "Intent not settled yet; connecting live event stream…",
      "intent.loadFailed": "Failed to load intent: {msg}",
      "intent.cancelConfirm": "Cancel dispatch of intent {id}? (Branch cancellation is audited)",
      "intent.canceled": "Canceled {n} branch(es) ({ids})",
      "intent.noActiveBranches": "No active branches to cancel (intent settled)",
      "intent.cancelFailed": "Cancel failed: {msg}",
      "intent.resultState": " · result state ",
      "intent.execAgents": "Execution agents ({n})",
      "intent.deptLeads": "Department leads (deduped)",
      "intent.unassigned": "Unassigned (kept, listed separately)",
      "intent.decider": "Adjudicator",
      "replay.true": "true (replay)",
      "dec.rule": "rule ",
      "dec.conclusion": "conclusion",
      "dec.conclusionLine": "Conclusion: ",
      "dec.noConclusion": "no conclusion",
      "dec.reasonLine": "Rationale: ",
      "dec.marginLine": "Margin: ",
      "dec.none": "No decision yet",
      "dec.conflicts": "{n} conflict(s)",
      "dec.operatorDecided": "Operator adjudicated",
      "dec.stanceLine": "stance \"{stance}\"",
      "dec.backend": "Decision backend",
      "dec.confidence": " · confidence ",
      "dec.judge": "LLM judge review",
      "dec.judgeRecommend": "recommends \"",
      "dec.judgeReviewed": "reviewed",
      "dec.judgeBelow": "below threshold",
      "dec.judgeAgree": " · agrees with rule conclusion",
      "dec.judgeError": "backend error",
      "branch.none": "No branches yet",
      "sse.branchStart": "branch started · {executor} · {skill}",
      "sse.branchEnd": "branch ended · {executor} · {outcome}",
      "sse.branchReroute": "branch rerouted · {from} → {to} · {skill}",
      "sse.intentEnd": "intent finished · {status}",
      "sse.connecting": "Connecting live event stream…",
      "sse.broken": "Event stream interrupted: {msg}; reconnecting…",
      "sse.authDenied": "Event stream access denied (HTTP {status}); stopped reconnecting — check the supervisor token",
      "stream.title": "Live state",
      "stream.hint": "in-branch increment previews, not conclusions",
      "stream.empty": "Waiting for events…",
      "stream.ready": "ready {n}/{m}",
      "stream.done": "intent finished · {status}",
      "stream.waiting": "not started",
      "stream.thinking": "thinking · {n} frames",
      "stream.settled": "settled",
      "stream.blocked": "waiting for your input",
      "stream.failedAgent": "agent reported failure",
      "stream.failedDispatch": "dispatch did not complete",
      "stream.canceled": "canceled",
      "stream.timeout": "timed out",
      "stream.diverted": "diverted → {to}",
      "stream.previewTag": "preview · not a conclusion",
      "task.completed": "completed",
      "task.failed": "failed",
      "task.canceled": "canceled",
      "task.running": "running",
      "task.queued": "queued",
      "task.dispatched": "dispatched",
      "task.acknowledged": "acknowledged",
      "task.timed_out": "timed out",
      "task.refused": "refused",
      "connect.noDataDomain": "(no enterprise dataDomain; connect a dataDomain first)",
      "connect.failed": "Connection failed: {msg}",
      "connect.loadFailed": "Load failed: {msg}",
      "connect.ok": "Connected",
      "connect.fail": "Connection failed",
      "action.executed": "Executed: {msg}",
      "action.failed": "Action failed: {msg}",
      "col.agent": "Agent",
      "col.role": "Role",
      "col.post": "Post",
      "col.skill": "Skill",
      "col.version": "Version",
      "col.domain": "DataDomain",
      "col.status": "Status",
      "col.provider": "Provider",
      "col.perms": "Permissions",
      "col.connector": "Connector",
      "col.transport": "Transport",
      "col.caps": "Capabilities",
      "col.token": "Token",
      "col.department": "Department",
      "col.intentId": "Intent ID",
      "col.time": "Time",
      "col.actions": "Actions",
      "col.subject": "Subject",
      "col.stance": "Stance",
      "col.weight": "Weight",
      "col.reason": "Reason",
      "col.result": "Result",
      "col.taskId": "taskId",
      "col.timeout": "Timeout",
      "col.calls": "Calls",
      "col.done": "Done",
      "col.failed": "Failed",
      "col.failRate": "Fail rate",
      "col.latency": "Latency p50/p95",
      "col.health": "Health",
      "col.registered": "Registered",
      "col.governance": "Governance",
      "col.domainId": "DataDomain ID",
      "col.type": "Type",
      "col.readonly": "Readonly",
      "col.entries": "Entries",
      "col.summary": "Summary",
      "col.level": "Level",
      "col.escId": "Adjudication ID",
      "col.kind": "Kind",
      "col.reasonOptions": "Reason / options",
      "col.grantId": "Grant ID",
      "col.granterTime": "Granted by / time",
      "col.grantedBy": "Granted by",
      "col.contractId": "Contract ID",
      "col.quota": "Quota (used/limit · in-flight/concurrency)",
      "col.windowState": "Window ends / status",
      "col.watchId": "Watch ID",
      "col.mode": "Mode",
      "col.firedBudget": "Fired/budget",
      "col.lastFiredState": "Last fired / status",
      "access.title": "Access verdict probe",
      "access.hint": "dry run, dataDomain content untouched",
      "access.run": "Probe",
      "access.subjectPh": "subject (executor name / identity)",
      "access.tenantPh": "tenant (optional)",
      "access.needDataDomain": "no dataDomain is connected - connect one first",
      "access.noDataDomain": "No data domain",
      "access.needSubject": "a subject (execution agent name or identity) is required",
      "access.allowed": "allowed · {via}",
      "access.denied": "denied · {reason}",
      "access.grant": "via grant {grantId}",
      "access.failed": "probe failed: {msg}",
      "intent.trace": "Trace tree",
      "intent.traceHint": "S6 read-only projection · audit spine + progress events",
      "trace.span": "Span",
      "trace.root": "root",
      "trace.time": "Started → ended",
      "trace.events": "Span events",
      "trace.open": "open",
      "trace.noEvents": "no span events",
      "trace.spanCount": "{n} spans",
      "skill.versions": "Versions",
      "skill.versionsLoading": "loading…",
      "skill.versionsEmpty": "this skill has no registered versions",
      "skill.versionsTitle": "Version history of {id}",
      "skill.versionsFailed": "failed to read version history: {msg}",
      "org.briefing": "First-day briefing",
      "org.briefingLoading": "loading…",
      "org.briefingNone": "no such seat - nothing to brief",
      "org.briefingFailed": "failed to read the briefing: {msg}",
      "brief.seat": "Seat",
      "brief.requiredSkills": "required competencies",
      "brief.competencies": "Competencies",
      "brief.certified": "certified",
      "brief.missing": "missing",
      "brief.waived": "waived",
      "brief.teammates": "Teammates",
      "brief.mentors": "Mentors",
      "brief.culture": "Org memory",
      "brief.facts": "{n} of {total} facts matched",
      "brief.emptyCulture": "this dataDomain's memory is empty",
      "brief.boundaries": "Boundaries",
      "brief.canRead": "can read",
      "brief.canWrite": "can write",
      "brief.needsGrant": "write also needs a signed grant",
      "brief.gaps": "What the runtime could NOT answer",
      "brief.noGaps": "no gaps - the seat context is complete",
      "brief.digest": "Digest",
      "col.predicate": "Predicate",
      "col.object": "Object",
      "col.confidence": "Confidence",
      "col.occurredAt": "Occurred at",
      "col.updatedAt": "Updated at",
      "col.origin": "Origin",
      "nav.memory": "Memory",
      "nav.meetings": "Meetings",
      "nav.evals": "Evals",
      "mem.title": "Org memory",
      "mem.eventsTitle": "Events",
      "mem.factsTitle": "Facts",
      "mem.factsHint": "produced only by consolidation; includes disputed entries",
      "mem.eventsHint": "append-only log",
      "mem.retractionsTitle": "Retraction ledger",
      "mem.integrityTitle": "Integrity",
      "mem.hint": "events → facts → hybrid recall → right to be forgotten → integrity; facts are produced only by consolidation, there is no public write route",
      "mem.eraseTitle": "Memory erasure (irreversible)",
      "mem.eraseBody": "Retract specific facts in a dataDomain (factIds) or forget a subject (subject). Reason and operator are required. A second confirmation is required; confirming flushes to disk immediately and cannot be undone, then refreshes the memory view.",
      "mem.eraseOp": "Operation",
      "mem.eraseOpRetract": "Retract facts (factIds)",
      "mem.eraseOpForget": "Forget subject (subject)",
      "mem.eraseDomain": "DataDomain",
      "mem.eraseDomainPh": "Empty uses the dataDomain selected above",
      "mem.eraseFactIds": "Fact ids (comma- or newline-separated)",
      "mem.eraseFactIdsPh": "fact-…",
      "mem.eraseSubject": "Subject (required when forgetting)",
      "mem.eraseReason": "Reason",
      "mem.eraseBy": "Operator",
      "mem.eraseByPh": "e.g. operator",
      "mem.eraseStart": "Prepare erasure…",
      "mem.eraseConfirm": "Confirm erasure",
      "mem.eraseCancel": "Cancel",
      "mem.eraseNeedDomain": "Select or enter a dataDomain first",
      "mem.eraseNeedFacts": "Enter at least one fact id",
      "mem.eraseNeedSubject": "Enter the subject to forget",
      "mem.eraseNeedContext": "Enter both reason and operator",
      "mem.eraseConfirmRetract": "Retract {n} fact(s) in dataDomain {domain}? This cannot be undone.",
      "mem.eraseConfirmForget": "Forget all facts of subject {subject} in dataDomain {domain}? This cannot be undone.",
      "mem.eraseDone": "Erasure complete: {n} fact(s) retracted",
      "mem.eraseResult": "{n} retraction record(s) returned (0 means the fact ids missed or were already retracted)",
      "mem.eraseFailed": "Erasure failed: {msg}",
      "meet.title": "Meetings",
      "meet.hint": "Create meetings, speak/propose, advance rounds, record decisions and download minutes; decided records are immutable",
      "meet.colTopic": "Topic",
      "meet.colStatus": "Status",
      "meet.colRound": "Round",
      "meet.colUtterances": "Utterances",
      "meet.colDecisions": "Decisions",
      "meet.colCreated": "Created",
      "meet.colActions": "Actions",
      "meet.roundValue": "round {round}/{max}",
      "meet.empty": "No meetings yet",
      "meet.loadFailed": "Failed to load meetings: {msg}",
      "meet.count": "{n} meetings",
      "meet.detailTitle": "Meeting detail",
      "meet.detailFailed": "Failed to load meeting detail: {msg}",
      "meet.open": "Open",
      "meet.utterancesTitle": "Utterances",
      "meet.noUtterances": "No utterances yet",
      "meet.noDecisions": "No decisions yet",
      "meet.decisionsTitle": "Decisions",
      "meet.speaker": "Speaker",
      "meet.stance": "Stance",
      "meet.round": "Round",
      "meet.content": "Claims / evidence",
      "meet.rebuts": "Rebuts",
      "meet.by": "By",
      "meet.chosen": "Chosen",
      "meet.rejected": "Rejected",
      "meet.rationale": "Rationale",
      "meet.export": "Download minutes .md",
      "meet.exportDone": "Downloaded {name}",
      "meet.exportFail": "Failed to download minutes: {msg}",
      "meet.createTitle": "New meeting",
      "meet.topicLabel": "Topic",
      "meet.topicPh": "e.g. Decide next release scope",
      "meet.maxRoundsLabel": "Max rounds (1–5)",
      "meet.create": "Create meeting",
      "meet.topicRequired": "Enter a meeting topic",
      "meet.maxRoundsInvalid": "Max rounds must be an integer from 1 to 5",
      "meet.createDone": "Meeting created",
      "meet.actSpeak": "Add utterance",
      "meet.actSpeaker": "Speaker ID",
      "meet.actSpeakerPh": "e.g. human:michael or agent-a",
      "meet.actKind": "Speaker kind",
      "meet.kindHuman": "Human",
      "meet.kindAgent": "Agent",
      "meet.actStance": "Stance",
      "meet.stance.propose": "Propose",
      "meet.stance.support": "Support",
      "meet.stance.challenge": "Challenge",
      "meet.stance.note": "Note",
      "meet.claimText": "Claim",
      "meet.claimPh": "One testable claim (required for propose/challenge)",
      "meet.evidenceKind": "Evidence kind",
      "meet.evidence.fact": "Fact",
      "meet.evidence.observation": "Observation",
      "meet.evidence.reference": "Reference",
      "meet.evidence.counterexample": "Counterexample",
      "meet.evidenceRef": "Evidence ref",
      "meet.evidenceRefPh": "File path / URL / fact ID (required for challenge)",
      "meet.evidenceNote": "Evidence note (optional)",
      "meet.rebutsLabel": "Claim IDs to rebut",
      "meet.rebutsPh": "Comma-separated, e.g. c1,c2 (required for challenge)",
      "meet.submitUtterance": "Submit utterance",
      "meet.speakDone": "Utterance saved",
      "meet.advance": "Advance round",
      "meet.advanceDisabled": "Add at least one utterance in this round before advancing",
      "meet.advanceDone": "Round advanced",
      "meet.commitDecision": "Record decision",
      "meet.decisionClaims": "Claim dispositions",
      "meet.decisionClaimHint": "Choose claims to adopt or reject, then add a rationale",
      "meet.decisionNone": "Leave",
      "meet.decisionChosen": "Adopt",
      "meet.decisionRejected": "Reject",
      "meet.byPh": "Decision maker (human)",
      "meet.rationalePh": "Decision rationale (required)",
      "meet.needSpeaker": "Enter a speaker ID",
      "meet.needClaim": "Enter the claim text",
      "meet.needChallengeFields": "A challenge needs a claim, rebut targets and an evidence ref",
      "meet.needDecisionBy": "Enter the decision maker and rationale",
      "meet.needDecisionClaims": "Choose or reject at least one claim",
      "meet.decisionDone": "Decision recorded",
      "meet.closedHint": "Meeting is decided or closed; records are immutable",
      "meet.err.invalidState": "The current state does not allow this action (the meeting may have advanced or been decided)",
      "meet.err.invalidRound": "Invalid round or outside the 1–5 range",
      "meet.err.claimRequired": "Required topic or claim text is missing",
      "meet.err.evidenceRequired": "Challenge claims require evidence",
      "meet.err.rebuttalRequired": "A challenge must name claim IDs to rebut",
      "meet.err.unknownClaim": "Unknown claim ID",
      "meet.err.duplicateId": "Duplicate utterance, claim or decision ID",
      "meet.err.humanDecisionRequired": "A decision needs a human owner and a rationale",
      "meet.err.emptyDecision": "Choose or reject at least one claim; a claim cannot be both adopted and rejected",
      "meet.err.notFound": "Meeting not found",
      "eval.title": "Eval runs",
      "eval.hint": "Read-only view over runs written by the offline eval runner; the query face is not mounted when no eval store is configured",
      "eval.colRanAt": "Ran at",
      "eval.colSuite": "Suite",
      "eval.colModel": "Model",
      "eval.colJudge": "Judge",
      "eval.colRevision": "Revision",
      "eval.colCases": "Cases",
      "eval.colPassed": "Passed",
      "eval.colFailed": "Failed",
      "eval.colBlocked": "Blocked",
      "eval.colWarned": "Warned",
      "eval.colActions": "Actions",
      "eval.open": "Open",
      "eval.empty": "No eval runs yet",
      "eval.loadFailed": "Failed to load eval runs: {msg}",
      "eval.unconfigured": "Eval run storage is not configured — no eval runs to read yet",
      "eval.count": "{n} runs",
      "eval.detailTitle": "Eval run detail",
      "eval.familyTitle": "By family",
      "eval.colFamily": "Family",
      "eval.colTotal": "Total",
      "eval.noFamilies": "No family stats",
      "eval.failuresTitle": "Failed checks",
      "eval.noFailures": "No failed checks",
      "eval.colCase": "Case",
      "eval.colCheck": "Check",
      "eval.colSeverity": "Severity",
      "eval.colDetail": "Detail",
      "mem.needDataDomain": "no dataDomain is connected - connect one first",
      "mem.noDataDomain": "No data domain",
      "mem.moreRows": "showing the latest {n} of {total}",
      "mem.summaryActive": "active facts",
      "mem.disputed": "disputed",
      "mem.integrityOk": "no invariant violations",
      "mem.integrityBad": "{n} violations - derived indexes must not be trusted",
      "mem.integrityFailed": "failed to read the integrity face",
      "mem.noFacts": "this dataDomain has no facts yet",
      "mem.noEvents": "this dataDomain has no events yet",
      "mem.noRetractions": "no retractions on record",
      "mem.provenance": "source events",
      "mem.refsUnit": "refs",
      "mem.refs": "Refs",
      "mem.factId": "Fact ID",
      "mem.requestedBy": "Requested by",
      "mem.violation": "Violation",
      "mem.detail": "Detail",
      "mem.runId": "run ID",
      "mem.content": "Content",
      "mem.loadFailed": "load failed: {msg}",
      "mem.origin.agent-produced": "agent-produced",
      "mem.origin.runtime-resolved-dataDomain": "runtime-resolved (legacy snapshot fallback)",
      "mem.recallTitle": "Hybrid recall",
      "mem.query": "Query",
      "mem.queryPh": "e.g. typescript",
      "mem.limit": "Limit",
      "mem.alpha": "Semantic weight α",
      "mem.recallRun": "Recall",
      "mem.needQuery": "a query is required",
      "mem.recallEmpty": "no hits",
      "mem.recallFailed": "recall failed: {msg}",
      "mem.hits": "{n} hits",
      "mem.score": "Score",
      "mem.lexical": "Lexical",
      "mem.semantic": "Semantic",
      "mem.replayTitle": "Replay a run",
      "mem.replayRun": "Replay",
      "mem.needRun": "a run ID is required",
      "mem.replayEmpty": "this run produced no facts",
      "mem.replayFailed": "replay failed: {msg}",
      "mem.replayEvents": "{n} events",
      "mem.replayFacts": "{n} facts"
    }
  };
  // I18N-RES-END
  const LS_LANG = 'zeus-supervisor-lang';
  const LS_THEME = 'zeus-supervisor-theme';
  let lang = 'zh-CN';
  try {
    const saved = localStorage.getItem(LS_LANG);
    if (saved === 'en' || saved === 'zh-CN') lang = saved;
  } catch { /* noop */ }
  /**
   * @param {any} key
   * @param {Record<string, any>} [params]
   * @return {string}
   */
  function t(key, params) {
    const table = RES[lang] || RES['zh-CN'];
    let out = /** @type {string} */ (Object.prototype.hasOwnProperty.call(table, key) ? table[key]
      : (Object.prototype.hasOwnProperty.call(RES['zh-CN'], key) ? RES['zh-CN'][key] : key));
    if (params) for (const k of Object.keys(params)) out = out.split('{' + k + '}').join(String(params[k]));
    return out;
  }
  // 状态枚举：API 原值不变，仅展示层映射标签；未知值回退原值（契约 §5.4）
  /**
   * @param {string} key
   * @param {any} [raw]
   */
function tl(key, raw) { return Object.prototype.hasOwnProperty.call(RES['zh-CN'], key) ? t(key) : raw; }
  /**
   * @param {any} [v]
   */
function taskStateLabel(v) { return tl('task.' + v, v); }
  /**
   * @param {any} [v]
   */
function escKindLabel(v) { return tl('esc.kind.' + v, v); }
  /**
   * @param {any} [v]
   */
function escStatusLabel(v) { return tl('esc.status.' + v, v); }
  function currentTheme() { return document.documentElement.dataset.theme === 'light' ? 'light' : 'dark'; }
  /**
   * @param {any} [frame]
   * @param {any} [msg]
   */
function postToFrame(frame, msg) {
    if (!frame) return;
    try {
      const src = frame.getAttribute('src') || '';
      const origin = src ? new URL(src, location.href).origin : location.origin;
      if (frame.contentWindow) frame.contentWindow.postMessage(msg, origin);
    } catch { /* noop */ }
  }
  /**
   * @param {any} [msg]
   */
function postToFrames(msg) {
    document.querySelectorAll('iframe').forEach(function (frame) { postToFrame(frame, msg); });
  }
  /**
   * @param {any} [th]
   */
function applyTheme(th) {
    document.documentElement.dataset.theme = th;
    try { localStorage.setItem(LS_THEME, th); } catch { /* noop */ }
    refreshChrome();
    postToFrames({ type: 'zeus-theme', theme: th });
  }
  function toggleTheme() { applyTheme(currentTheme() === 'light' ? 'dark' : 'light'); }
  function refreshChrome() {
    const bt = $('btnTheme');
    if (bt) {
      const label = t(currentTheme() === 'light' ? 'theme.light' : 'theme.dark');
      bt.title = label;
      bt.setAttribute('aria-label', label);
      const themeLabel = $('themeLabel');
      if (themeLabel) themeLabel.textContent = label;
    }
    const bl = $('btnLang');
    if (bl) {
      const label = t(lang === 'en' ? 'lang.zh' : 'lang.en');
      const text = $('langLabel'); if (text) text.textContent = label;
      bl.title = label;
      bl.setAttribute('aria-label', label);
    }
    document.querySelectorAll('[data-poll-toggle]').forEach(btn => { btn.textContent = t('top.poll', { state: state.poll ? t('common.on') : t('common.off') }); });
  }
  function applyI18n() {
    document.querySelectorAll('[data-i18n]').forEach(el => { el.textContent = t(el.getAttribute('data-i18n')); });
    document.querySelectorAll('[data-i18n-ph]').forEach(el => { el.setAttribute('placeholder', t(el.getAttribute('data-i18n-ph'))); });
    document.querySelectorAll('[data-i18n-title]').forEach(el => { el.title = t(el.getAttribute('data-i18n-title')); });
    document.querySelectorAll('[data-i18n-aria]').forEach(el => { el.setAttribute('aria-label', t(el.getAttribute('data-i18n-aria'))); });
    document.querySelectorAll('[data-i18n-html]').forEach(el => { el.innerHTML = t(el.getAttribute('data-i18n-html')); });
    document.documentElement.lang = lang;
    document.title = t('app.brand');
    refreshChrome();
    postToFrames({ type: 'zeus-lang', lang: lang });
  }
  /**
   * @param {any} [next]
   */
function setLang(next) {
    lang = next === 'en' ? 'en' : 'zh-CN';
    try { localStorage.setItem(LS_LANG, lang); } catch { /* noop */ }
    applyI18n();
    route();
  }
  // 统一确认对话框：替代 window.confirm，Promise 化、键盘可达（Esc 取消）、E2E 可断言（契约 §7）
  /**
   * @param {any} [opts]
   */
function confirmDialog(opts) {
    const o = typeof opts === 'string' ? { body: opts } : (opts || {});
    return new Promise(resolve => {
      const mask = document.createElement('div');
      mask.className = 'dlg-mask confirm-mask';
      mask.innerHTML = '<div class="dlg" role="alertdialog" aria-modal="true">'
        + (o.title ? '<div class="dlg-title"></div>' : '')
        + '<div class="dlg-body"></div>'
        + '<div class="dlg-actions"><button class="btn" type="button" data-act="no"></button>'
        + '<button class="btn ' + (o.danger ? 'danger' : 'primary') + '" type="button" data-act="yes"></button></div></div>';
      if (o.title) mask.querySelector('.dlg-title').textContent = o.title;
      mask.querySelector('.dlg-body').textContent = o.body || '';
      mask.querySelector('[data-act="no"]').textContent = t('dlg.cancel');
      mask.querySelector('[data-act="yes"]').textContent = o.confirmLabel || t('dlg.ok');
      const done = /** @param {any} [v] */ v => { window.removeEventListener('keydown', onKey, true); mask.remove(); resolve(v); };
      const onKey = /** @param {any} [ev] */ ev => { if (ev.key === 'Escape') { ev.stopPropagation(); done(false); } };
      window.addEventListener('keydown', onKey, true);
      mask.addEventListener('click', ev => {
        if (ev.target === mask) { done(false); return; }
        const act = ev.target && ev.target.dataset ? ev.target.dataset.act : '';
        if (act === 'yes') done(true);
        if (act === 'no') done(false);
      });
      document.body.appendChild(mask);
      mask.querySelector('[data-act="yes"]').focus();
    });
  }
  // 带输入的对话框：技能 harden 收敛权限声明等场景；Esc/取消回 null，确认回文本。
  /**
   * @param {any} [opts]
   */
function promptDialog(opts) {
    const o = opts || {};
    return new Promise(resolve => {
      const mask = document.createElement('div');
      mask.className = 'dlg-mask';
      mask.innerHTML = '<div class="dlg" role="dialog" aria-modal="true">'
        + (o.title ? '<div class="dlg-title"></div>' : '')
        + '<div class="dlg-body"></div>'
        + '<textarea class="dlg-input" rows="4" spellcheck="false"></textarea>'
        + '<div class="dlg-actions"><button class="btn" type="button" data-act="no"></button>'
        + '<button class="btn ' + (o.danger ? 'danger' : 'primary') + '" type="button" data-act="yes"></button></div></div>';
      if (o.title) mask.querySelector('.dlg-title').textContent = o.title;
      mask.querySelector('.dlg-body').textContent = o.body || '';
      const input = mask.querySelector('.dlg-input');
      if (o.placeholder) input.setAttribute('placeholder', o.placeholder);
      mask.querySelector('[data-act="no"]').textContent = t('dlg.cancel');
      mask.querySelector('[data-act="yes"]').textContent = o.confirmLabel || t('dlg.ok');
      const done = /** @param {any} [v] */ v => { window.removeEventListener('keydown', onKey, true); mask.remove(); resolve(v); };
      const onKey = /** @param {any} [ev] */ ev => { if (ev.key === 'Escape') { ev.stopPropagation(); done(null); } };
      window.addEventListener('keydown', onKey, true);
      mask.addEventListener('click', ev => {
        if (ev.target === mask) { done(null); return; }
        const act = ev.target && ev.target.dataset ? ev.target.dataset.act : '';
        if (act === 'yes') done(input.value);
        if (act === 'no') done(null);
      });
      $('dlgRoot').appendChild(mask);
      input.focus();
    });
  }

  // 主题初始化（先于首帧，避免闪烁）：只认显式存储。
  // 不跟 prefers-color-scheme：这个面板的 token 与视觉都以深底为准，浅色是
  // 操作者自己切换后的次要主题。跟随系统会有一个很具体的问题——面板从旧地址
  // （python http.server 的 :5173）搬到内核托管（:8787）后是另一个 origin，
  // localStorage 是空的，这时候跟随系统就会让老用户一打开就发现「深色没了」。
  try {
    const savedTheme = localStorage.getItem(LS_THEME);
    document.documentElement.dataset.theme = savedTheme === 'light' ? 'light' : 'dark';
  } catch { document.documentElement.dataset.theme = 'dark'; }
  setTimeout(function initChrome() {
    applyI18n();
    const bt = $('btnTheme'); if (bt) bt.addEventListener('click', toggleTheme);
    const bl = $('btnLang'); if (bl) bl.addEventListener('click', function () { setLang(lang === 'en' ? 'zh-CN' : 'en'); });
    ['boardFrame', 'scheduledFrame'].forEach(function (id) {
      const frame = $(id);
      if (frame) frame.addEventListener('load', function () {
        postToFrame(frame, { type: 'zeus-theme', theme: currentTheme() });
        postToFrame(frame, { type: 'zeus-lang', lang: lang });
        if (id === 'boardFrame' && state.pendingBoardNew) {
          state.pendingBoardNew = false;
          postToFrame(frame, { type: 'zeus-board-new' });
        }
      });
    });
  }, 0);
  // ===== 状态与配置 =====
  const LS_KEY = 'zeus-supervisor-conn';
  const LS_RECENT = 'zeus-supervisor-recent';
  /**
   * @type {Record<string, any>}
   */
const state = {
    conn: loadConn(),
    view: 'monitor',
    intentId: null,
    poll: true,
    timer: null,
    pendingBoardNew: false,
    scheduledToolbar: null,
    escPending: 0,
    orgOrgs: [],
    orgTeams: [],
    orgEmployees: [],
    orgRuntimes: [],
    orgSkillCatalog: [],
    orgEmployeeFixTarget: null,
    expandedEmployee: null,
    lastRefresh: null,
    recent: loadRecent(),
    sseAbort: null,
    sseRetries: 0,
    sseReconnect: null,
    auditFilter: { decision: '', executor: '', keyword: '' },
    auditLast: null,
    escList: null,
    escKindFilter: '',
    trend: [],
    skillsCache: [],
    connectorsCache: [],
    mtList: [],
    chatEmployees: [],
    chatPrincipal: null,
    chatBindings: [],
    chatRuntimes: [],
    chatDefaultRuntime: '',
    chatFallbackRuntime: '',
    chatEmployeeId: null,
    chatConversations: [],
    chatConversationId: null,
    chatConversation: null,
    chatOrgTaskDetails: {},
    // T0-M10c: workspace view for the open conversation (kind/dir/label + repo status).
    chatWorkspaceInfo: null,
    chatMessages: [],
    chatMessageNextBefore: null,
    chatMessageHasMore: false,
    chatMessageLoadingOlder: false,
    chatMessageLoadSeq: 0,
    chatSearchQuery: '',
    chatSearchResults: null,
    chatSearchHasMore: false,
    chatSearchLoading: false,
    chatSearchSeq: 0,
    chatSearchHighlightId: null,
    chatSearchScope: 'current',
    chatSearchRole: '',
    chatSearchFrom: '',
    chatSearchTo: '',
    chatSearchActiveIndex: -1,
    chatExpandedMessages: {},
    chatUserMessageActiveId: null,
    chatSendingByConversation: {},
    chatPendingSkills: [],
    chatSkills: [],
    chatSkillItems: [],
    chatSkillIndex: 0,
    // CHAT-TG-06: task-group reply target, per-agent active/queued state, mention picker.
    chatReplyTo: null,
    chatActiveTurns: [],
    chatTaskGroupStatus: {},
    chatMentionItems: [],
    chatMentionIndex: 0,
    chatMentionOpen: false,
    chatOrgTaskStripTimer: null,
    chatOrgTaskStripSeen: {},
    chatOrgTaskStripExpandDone: false,
    chatOrgTaskStripReviewId: '',
    chatOrgTaskPrecheckOpenId: '',
    chatOrgTaskPrecheckCache: {},
    chatOrgTaskPrecheckMeta: {},
    chatOrgTaskPrecheckFailed: {},
    chatOrgTaskPrecheckInflight: {},
    chatOrgTaskPrecheckVersion: 0,
    chatUpgradePrechecks: {},
    chatOrgTaskStripRefreshing: false,
    // 弹层为空时显示的 i18n 键（'' = 没有可显示的空态，直接收起弹层）。
    chatSkillEmptyKey: '',
    // M10a a5: the live turn being streamed into the chat log, or null.
    chatStream: null,
    chatStreamAbort: null,
    chatStreamTimer: null,
  };

  function loadConn() {
    // Served by zeus itself (/supervisor) the page can fill this in: the API is
    // the origin it was loaded from, and the process injects the operator
    // token. A page opened from disk or from another host still falls back to
    // the hand-typed form.
    const injected = window.__ZEUS_SUPERVISOR_CONN__ || null;
    const sameOrigin = location.protocol === 'http:' || location.protocol === 'https:'
      ? location.origin
      : 'http://127.0.0.1:8787';
    const injectedToken = injected && typeof injected.token === 'string' ? injected.token : '';
    try {
      const raw = localStorage.getItem(LS_KEY);
      if (!raw) return { base: sameOrigin, token: injectedToken };
      const c = JSON.parse(raw);
      const base = typeof c.base === 'string' && c.base ? c.base : sameOrigin;
      const saved = typeof c.token === 'string' ? c.token : '';
      return { base, token: saved || injectedToken };
    } catch { return { base: sameOrigin, token: injectedToken }; }
  }
  function saveConn() {
    try { localStorage.setItem(LS_KEY, JSON.stringify(state.conn)); } catch { /* noop */ }
  }

  // ===== 基础工具 =====
  /**
   * @type {{ (id: 'chatLog'): HTMLElement; (id: string): any }}
   */
const $ = id => /** @type {HTMLElement} */ (document.getElementById(id));
  /**
   * @param {any} [s]
   */
function esc(s) {
    return String(s ?? '').replace(/[&<>"']/g, c => (/** @type {Record<string, string>} */ ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }))[c] || '');
  }
  /**
   * @param {any} [iso]
   */
function fmtTime(iso) {
    if (!iso) return '—';
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return esc(iso);
    const p = /** @param {any} [n] */ n => String(n).padStart(2, '0');
    return `${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
  }
  /**
   * @param {any} [msg]
   * @param {any} [kind]
   */
function toast(msg, kind) {
    const box = $('toasts');
    const el = document.createElement('div');
    el.className = 'toast' + (kind ? ' ' + kind : '');
    el.setAttribute('role', kind === 'bad' ? 'alert' : 'status');
    el.setAttribute('aria-live', kind === 'bad' ? 'assertive' : 'polite');
    el.setAttribute('aria-atomic', 'true');
    el.innerHTML = `<span class="t">${fmtTime(new Date().toISOString())}</span>${esc(msg)}`;
    box.appendChild(el);
    setTimeout(() => el.remove(), kind === 'bad' ? 7000 : 4000);
  }
  const badge = /** @param {any} [text] @param {any} [cls] */ (text, cls) => `<span class="st ${cls || ''}">${esc(text)}</span>`;
  const emptyRow = /** @param {any} [msg] */ msg => `<div class="empty">${esc(msg || t('common.none'))}</div>`;

  // ===== API =====
  /**
   * @param {string} method
   * @param {string} path
   * @param {any} [body]
   * @return {Promise<any>}
   */
async function api(method, path, body) {
    const { base, token } = state.conn;
    const url = base.replace(/\/+$/, '') + path;
    /** @type {Record<string, string>} */
    const headers = {};
    if (token) headers['authorization'] = 'Bearer ' + token;
    const opts = /** @type {RequestInit} */ ({ method, headers });
    if (body !== undefined) { headers['content-type'] = 'application/json'; opts.body = JSON.stringify(body); }
    let res;
    try {
      res = await fetch(url, opts);
    } catch (/** @type {any} */ e) {
      const err = /** @type {any} */ (new Error(t('common.netFail', { msg: e && e.message ? e.message : e })));
      err.cors = true;
      throw err;
    }
    let json = null;
    const text = await res.text();
    try { json = text ? JSON.parse(text) : null; } catch { /* non-json */ }
    if (!res.ok) {
      const detail = json && typeof json === 'object' && json.detail ? json.detail : (text || res.status);
      const err = /** @type {any} */ (new Error(`${res.status} ${detail}`));
      err.status = res.status;
      if (json && typeof json === 'object') {
        err.body = json;
        if (json.code !== undefined) err.code = json.code;
      }
      throw err;
    }
    return json;
  }

  /**
   * Principal-only chat request. Never sends the operator bearer token: the
   * server deliberately gives explicit bearer credentials precedence, and a
   * human message must be authenticated by the local session cookie instead.
   * @param {string} method
   * @param {string} path
   * @param {any} [body]
   * @return {Promise<any>}
   */
  async function principalApi(method, path, body) {
    const { base } = state.conn;
    const url = base.replace(/\/+$/, '') + path;
    /** @type {Record<string, string>} */
    const headers = {};
    if (method !== 'GET' && state.chatPrincipal && state.chatPrincipal.csrf) headers['x-zeus-csrf'] = state.chatPrincipal.csrf;
    const opts = /** @type {RequestInit} */ ({ method, headers, credentials: 'include' });
    if (body !== undefined) { headers['content-type'] = 'application/json'; opts.body = JSON.stringify(body); }
    let res;
    try { res = await fetch(url, opts); }
    catch (/** @type {any} */ e) { throw new Error(t('common.netFail', { msg: e && e.message ? e.message : e })); }
    const text = await res.text();
    let json = null;
    try { json = text ? JSON.parse(text) : null; } catch { /* non-json */ }
    if (!res.ok) {
      if (res.status === 401 && path !== '/api/v1/chat/auth/me') {
        state.chatPrincipal = null;
        state.chatBindings = [];
      }
      const detail = json && typeof json === 'object' && (json.detail || json.message) ? (json.detail || json.message) : (text || res.status);
      const err = /** @type {any} */ (new Error(`${res.status} ${detail}`));
      err.status = res.status;
      err.body = json;
      if (json && json.code !== undefined) err.code = json.code;
      throw err;
    }
    return json;
  }

  async function refreshChatPrincipal() {
    try {
      const data = await principalApi('GET', '/api/v1/chat/auth/me');
      state.chatPrincipal = data && data.principal ? data : null;
    } catch (/** @type {any} */ e) {
      state.chatPrincipal = null;
    }
    return state.chatPrincipal;
  }

  // 文本面（如决策回放 format=text 返回 text/plain）：同样鉴权，404/500 带 status 抛出。
  /**
   * @overload
   * @param {string} method
   * @param {string} path
    * @param {{ withHeaders: true, principal?: boolean }} options
   * @return {Promise<{ text: string, headers: Headers }>}
   */
  /**
   * @overload
   * @param {string} method
   * @param {string} path
    * @param {{ withHeaders?: false, principal?: boolean }} [options]
   * @return {Promise<string>}
   */
  /**
   * @param {string} method
   * @param {string} path
    * @param {{ withHeaders?: boolean, principal?: boolean }} [options]
   * @return {Promise<string | { text: string, headers: Headers }>}
   */
async function apiText(method, path, options) {
    const { base, token } = state.conn;
    const principal = !!(options && options.principal);
    const url = base.replace(/\/+$/, '') + path;
    /** @type {Record<string, string>} */
    const headers = {};
    if (!principal && token) headers['authorization'] = 'Bearer ' + token;
    let res;
    try {
      res = await fetch(url, { method, headers, credentials: principal ? 'include' : 'same-origin' });
    } catch (/** @type {any} */ e) {
      const err = /** @type {any} */ (new Error(t('common.netFail', { msg: e && e.message ? e.message : e })));
      err.cors = true;
      throw err;
    }
    const text = await res.text();
    if (!res.ok) {
      let detail = text || res.status;
      try { const j = JSON.parse(text); if (j && (j.detail || j.message)) detail = j.detail || j.message; } catch { /* 非 JSON */ }
      const err = /** @type {any} */ (new Error(`${res.status} ${detail}`));
      err.status = res.status;
      throw err;
    }
    if (options && options.withHeaders) return { text, headers: res.headers };
    return text;
  }

  // SSE 打开口：意图流与聊天轮次流共用同一处 fetch，鉴权头只在这里拼。
  // 无令牌（本地免鉴权部署）时不发空头；Authorization 仅在配置了令牌时携带。
  /**
   * @param {string} path
   * @param {AbortSignal} [signal]
   * @param {boolean} [principal]
   * @return {Promise<Response>}
   */
function openSse(path, signal, principal) {
    const { base, token } = state.conn;
    const url = base.replace(/\/+$/, '') + path;
    /** @type {Record<string, string>} */
    const sseHeaders = { accept: 'text/event-stream' };
    /** @type {RequestInit} */
    const init = { headers: sseHeaders, ...(signal ? { signal } : {}) };
    // CHAT-TG-06: principal conversations stream with the human session cookie
    // (never the operator bearer token), matching principalApi.
    if (principal) {
      const csrf = state.chatPrincipal && state.chatPrincipal.csrf;
      if (csrf) sseHeaders['x-zeus-csrf'] = csrf;
      init.credentials = 'include';
    } else {
      if (token) sseHeaders.authorization = 'Bearer ' + token;
    }
    return fetch(url, init);
  }

  /** @type {Record<string, any>} */
  const VIEWS = { scheduled: 1, board: 1, chat: 1, monitor: 1, oversight: 1, grants: 1, org: 1, runtimes: 1, catalog: 1, meetings: 1, evals: 1, memory: 1, audit: 1, connect: 1 };
  function route() {
    const h = location.hash.replace(/^#\//, '');
    // 旧「名册」独立页已并入组织页的执行器接入分区，保留旧链接可达。
    if (h === 'roster') {
      history.replaceState(null, '', '#/org');
    }
    let target = VIEWS[h === 'roster' ? 'org' : h] ? (h === 'roster' ? 'org' : h) : 'chat';
    let intentId = null;
    const m = h.match(/^intent\/(.+)$/);
    if (m) { target = 'intent'; intentId = decodeURIComponent(m[1] || ''); }
    if (!state.conn.token && !h) target = 'connect';
    state.view = target;
    state.intentId = intentId;
    document.body.classList.toggle('chat-mode', target === 'chat');
    document.body.classList.toggle('scheduled-mode', target === 'scheduled');
    if (target !== 'chat') document.body.classList.remove('chat-thread-open');
    closeFeatureMenu(false);
    closeTopbarMenu();
    for (const v of Object.keys(VIEWS)) {
      $('view-' + v).hidden = v !== state.view;
    }
    $('view-intent').hidden = state.view !== 'intent';
    document.querySelectorAll('.nav-item, .rail-item[data-view]').forEach(n => {
      const current = n.dataset.view === state.view;
      n.classList.toggle('active', current);
      if (current) n.setAttribute('aria-current', 'page');
      else n.removeAttribute('aria-current');
    });
    const moreBtn = document.querySelector('[data-open-features]');
    if (moreBtn) {
      const moreActive = !['chat', 'org', 'board', 'scheduled'].includes(state.view);
      moreBtn.classList.toggle('active', moreActive);
      if (moreActive) moreBtn.setAttribute('aria-current', 'page');
      else moreBtn.removeAttribute('aria-current');
    }
    const pageKey = state.view === 'intent' ? 'intent' : state.view;
    $('viewTitle').textContent = state.view === 'intent' ? t('intent.viewTitle') : t('nav.' + state.view);
    const subtitle = $('viewSubtitle');
    if (subtitle) subtitle.textContent = t('page.sub.' + pageKey);
    if (state.view === 'scheduled') {
      // The scheduled console is a page the kernel serves itself; embed it on
      // first visit and keep the frame alive afterwards so paused/edited state
      // in its forms survives a menu round-trip.
      const frame = $('scheduledFrame');
      if (state.conn.base && !frame.getAttribute('src')) {
        frame.setAttribute('src', state.conn.base.replace(/\/+$/, '') + '/scheduled?embed=1&hostToolbar=1');
      }
      syncHostScheduledToolbar();
      // This view fetches nothing itself (the frame does), so nothing in
      // refreshView would ever flip the badge to connected on a cold load.
      setConn(true);
    } else {
      syncHostScheduledToolbar();
    }
    if (state.view === 'board') {
      // Apollo board is a kernel-served page too. Load it inside the host so
      // the sidebar stays put; keep the frame alive so filters, open detail
      // and scroll position survive a menu round-trip.
      const frame = $('boardFrame');
      if (state.conn.base && !frame.getAttribute('src')) {
        frame.setAttribute('src', state.conn.base.replace(/\/+$/, '') + '/board?embed=1');
      }
      if (state.pendingBoardNew && frame.getAttribute('src')) {
        // Give an already-loaded frame one tick to handle the message; a cold
        // frame consumes it in its load handler instead.
        const pending = frame;
        setTimeout(function () {
          if (state.pendingBoardNew) {
            state.pendingBoardNew = false;
            postToFrame(pending, { type: 'zeus-board-new' });
          }
        }, 250);
      }
      setConn(true);
    }
    stopSse();
    if (state.view !== 'connect' && state.conn.base) refreshView();
  }
  window.addEventListener('hashchange', route);

  /**
   * @type {Element | null}
   */
let featureReturnFocus = null;
  function openFeatureMenu() {
    const mask = $('featureMenu');
    if (!mask) return;
    featureReturnFocus = document.activeElement && document.activeElement !== document.body
      ? document.activeElement
      : document.querySelector('[data-open-features]');
    mask.hidden = false;
    const first = mask.querySelector('.nav-item');
    if (first) first.focus();
  }
  /**
   * @param {any} [restoreFocus]
   */
function closeFeatureMenu(restoreFocus) {
    const mask = $('featureMenu');
    if (!mask || mask.hidden) return;
    mask.hidden = true;
    const returnTo = featureReturnFocus;
    featureReturnFocus = null;
    const target = document.querySelector('.rail-item.active');
    const focusTo = (target && target.offsetParent !== null) ? target : returnTo;
    if (restoreFocus !== false && focusTo && focusTo.isConnected && focusTo.offsetParent !== null) focusTo.focus();
  }
  document.querySelectorAll('[data-open-features]').forEach(button => button.addEventListener('click', openFeatureMenu));
  $('featureMenuClose').addEventListener('click', closeFeatureMenu);
  $('featureMenu').addEventListener('click', (/** @type {any} */ event) => { if (event.target === $('featureMenu')) closeFeatureMenu(); });
  document.querySelectorAll('#featureMenu [data-view]').forEach(link => link.addEventListener('click', function () { closeFeatureMenu(false); }));
  document.querySelectorAll('[data-menu-action]').forEach(btn => btn.addEventListener('click', function () {
    const action = btn.getAttribute('data-menu-action');
    closeFeatureMenu(false);
    if (action === 'theme') toggleTheme();
    else if (action === 'lang') setLang(lang === 'en' ? 'zh-CN' : 'en');
    else if (action === 'account') openChatAccountDialog();
  }));
  document.addEventListener('keydown', event => {
    if ($('featureMenu').hidden) return;
    if (event.key === 'Escape') { closeFeatureMenu(); return; }
    if (event.key !== 'Tab') return;
    /**
     * @type {any[]}
     */
const items = [...$('featureMenu').querySelectorAll('a[href], button:not([disabled])')];
    if (!items.length) return;
    const first = items[0], last = items[items.length - 1];
    if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
    else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
  });
  function closeTopbarMenu() {
    const menu = $('topbarMenu');
    const btn = $('btnTopbarMore');
    if (menu) menu.hidden = true;
    if (btn) btn.setAttribute('aria-expanded', 'false');
  }
  const topbarMoreBtn = $('btnTopbarMore');
  const topbarMenuEl = $('topbarMenu');
  if (topbarMoreBtn && topbarMenuEl) {
    topbarMoreBtn.addEventListener('click', function (/** @type {any} */ event) {
      event.stopPropagation();
      const next = topbarMenuEl.hidden;
      topbarMenuEl.hidden = !next;
      topbarMoreBtn.setAttribute('aria-expanded', String(next));
    });
    topbarMenuEl.addEventListener('click', function (/** @type {any} */ event) { event.stopPropagation(); });
    document.addEventListener('click', function () { closeTopbarMenu(); });
    document.addEventListener('keydown', function (event) { if (event.key === 'Escape') closeTopbarMenu(); });
  }

  // ===== 全局命令菜单（Cmd/Ctrl+K）：键盘优先的页面跳转与高频操作入口 =====
  const commandNavItems = [
    ['chat', 'nav.chat'], ['org', 'nav.org'], ['board', 'nav.board'], ['scheduled', 'nav.scheduled'],
    ['monitor', 'nav.monitor'], ['oversight', 'nav.oversight'], ['grants', 'nav.grants'],
    ['runtimes', 'nav.runtimes'], ['catalog', 'nav.catalog'], ['meetings', 'nav.meetings'], ['evals', 'nav.evals'], ['memory', 'nav.memory'],
    ['audit', 'nav.audit'], ['connect', 'nav.connect']
  ];
  /**
   * @type {any[]}
   */
let commandItems = [];
  let commandActive = 0;
  /**
   * @type {Element | null}
   */
let commandReturnFocus = null;
  function commandCatalogue() {
    /**
     * @type {any[]}
     */
const items = commandNavItems.map(function (entry) {
      return { kind: 'nav', label: t(entry[1]), hint: t('cmd.nav'), keywords: entry[0] + ' ' + t(entry[1]), run: function () { location.hash = '#/' + entry[0]; } };
    });
    items.push(
      { kind: 'action', label: t('cmd.newTask'), hint: t('cmd.action'), keywords: 'new task board apollo create', run: function () {
        state.pendingBoardNew = true;
        if (location.hash === '#/board') {
          const frame = $('boardFrame');
          if (frame && frame.getAttribute('src')) {
            state.pendingBoardNew = false;
            postToFrame(frame, { type: 'zeus-board-new' });
          }
        } else {
          location.hash = '#/board';
        }
      } },
      { kind: 'action', label: t('cmd.theme'), hint: t('cmd.action'), keywords: 'theme dark light appearance', run: toggleTheme },
      { kind: 'action', label: t('cmd.lang'), hint: t('cmd.action'), keywords: 'language locale', run: function () { setLang(lang === 'en' ? 'zh-CN' : 'en'); } },
      { kind: 'action', label: t('cmd.refresh'), hint: t('cmd.action'), keywords: 'refresh reload', run: function () {
        const btn = $('btnRefresh'); if (btn) btn.click();
      } }
    );
    return items;
  }
  /**
   * @param {any} [query]
   */
function renderCommandList(query) {
    const q = String(query || '').trim().toLowerCase();
    commandItems = commandCatalogue().filter(function (item) {
      return !q || (item.label + ' ' + item.keywords).toLowerCase().indexOf(q) >= 0;
    });
    commandActive = Math.max(0, Math.min(commandActive, commandItems.length - 1));
    const list = $('commandList');
    if (!list) return;
    if (!commandItems.length) {
      list.innerHTML = '<div class="command-empty">' + esc(t('cmd.empty')) + '</div>';
      return;
    }
    list.innerHTML = commandItems.map(function (item, index) {
      return '<button type="button" class="command-item' + (index === commandActive ? ' active' : '') + '" role="option" data-cmd-index="' + index + '" aria-selected="' + (index === commandActive) + '">'
        + '<span>' + esc(item.label) + '</span><span class="command-kind">' + esc(item.hint) + '</span></button>';
    }).join('');
  }
  function openCommandMenu() {
    const mask = $('commandMenu');
    if (!mask) return;
    if (mask.hidden) {
      commandReturnFocus = document.activeElement && document.activeElement !== document.body ? document.activeElement : null;
    }
    closeFeatureMenu(false);
    mask.hidden = false;
    const input = $('commandInput');
    if (input) { input.value = ''; }
    commandActive = 0;
    renderCommandList('');
    if (input) input.focus();
  }
  /**
   * @param {any} [restoreFocus]
   */
function closeCommandMenu(restoreFocus) {
    const mask = $('commandMenu');
    if (!mask || mask.hidden) return;
    mask.hidden = true;
    const returnTo = commandReturnFocus;
    commandReturnFocus = null;
    if (restoreFocus !== false && returnTo && returnTo.isConnected && returnTo.offsetParent !== null) returnTo.focus();
  }
  /**
   * @param {any} [index]
   */
function runCommandAt(index) {
    const item = commandItems[index];
    if (!item) return;
    closeCommandMenu(false);
    item.run();
  }
  window.addEventListener('message', function (event) {
    if (event.origin !== location.origin || !event.data) return;
    if (event.data.type === 'zeus-command-open') openCommandMenu();
    else if (event.data.type === 'zeus-scheduled-toolbar') {
      state.scheduledToolbar = event.data;
      syncHostScheduledToolbar();
    }
    else if (event.data.type === 'zeus-scheduled-focus') {
      const trigger = $('hostScheduledNew');
      if (trigger && !trigger.hidden && trigger.offsetParent !== null) trigger.focus();
    }
  });
  function syncHostScheduledToolbar() {
    const select = $('hostScheduledOrg');
    const button = $('hostScheduledNew');
    if (!select || !button) return;
    const active = state.view === 'scheduled' && !!state.scheduledToolbar;
    if (!active) {
      select.hidden = true;
      button.hidden = true;
      return;
    }
    /**
     * @type {any[]}
     */
const orgs = Array.isArray(state.scheduledToolbar.orgs) ? state.scheduledToolbar.orgs : [];
    const key = JSON.stringify(orgs);
    if (select.getAttribute('data-org-key') !== key) {
      select.textContent = '';
      orgs.forEach(function (org) {
        const option = document.createElement('option');
        option.value = org.value;
        option.textContent = org.text;
        select.appendChild(option);
      });
      select.setAttribute('data-org-key', key);
    }
    select.hidden = orgs.length === 0;
    if (state.scheduledToolbar.orgId && select.value !== state.scheduledToolbar.orgId) {
      select.value = state.scheduledToolbar.orgId;
    }
    button.hidden = false;
  }
  if ($('hostScheduledOrg')) $('hostScheduledOrg').addEventListener('change', /** @this {any} */ function () {
    if (!this.value) return;
    if (state.scheduledToolbar) state.scheduledToolbar.orgId = this.value;
    postToFrame($('scheduledFrame'), { type: 'zeus-scheduled-org', orgId: this.value });
  });
  if ($('hostScheduledNew')) $('hostScheduledNew').addEventListener('click', function () {
    postToFrame($('scheduledFrame'), { type: 'zeus-scheduled-new' });
  });
  if ($('commandClose')) $('commandClose').addEventListener('click', closeCommandMenu);
  if ($('commandMenu')) $('commandMenu').addEventListener('click', function (/** @type {any} */ event) {
    if (event.target === $('commandMenu')) closeCommandMenu();
  });
  if ($('commandList')) $('commandList').addEventListener('click', function (/** @type {any} */ event) {
    const btn = event.target && event.target.closest ? event.target.closest('[data-cmd-index]') : null;
    if (!btn) return;
    runCommandAt(Number(btn.getAttribute('data-cmd-index')));
  });
  if ($('commandInput')) $('commandInput').addEventListener('input', /** @this {any} */ function () {
    commandActive = 0;
    renderCommandList(this.value);
  });
  document.addEventListener('keydown', function (event) {
    if ((event.metaKey || event.ctrlKey) && String(event.key).toLowerCase() === 'k') {
      event.preventDefault();
      if ($('commandMenu').hidden) openCommandMenu(); else closeCommandMenu();
      return;
    }
    if (!$('commandMenu') || $('commandMenu').hidden) return;
    if (event.key === 'Escape') { event.preventDefault(); closeCommandMenu(); return; }
    if (event.key === 'ArrowDown') {
      if (!commandItems.length) return;
      event.preventDefault();
      commandActive = (commandActive + 1) % commandItems.length;
      renderCommandList($('commandInput').value);
      const active = $('commandList').querySelector('.command-item.active'); if (active) active.scrollIntoView({ block: 'nearest' });
      return;
    }
    if (event.key === 'ArrowUp') {
      if (!commandItems.length) return;
      event.preventDefault();
      commandActive = (commandActive - 1 + commandItems.length) % commandItems.length;
      renderCommandList($('commandInput').value);
      const active = $('commandList').querySelector('.command-item.active'); if (active) active.scrollIntoView({ block: 'nearest' });
      return;
    }
    if (event.key === 'Enter' && document.activeElement === $('commandInput')) {
      event.preventDefault();
      runCommandAt(commandActive);
      return;
    }
    if (event.key === 'Tab') {
      /**
       * @type {any[]}
       */
const items = [$('commandInput'), $('commandClose')].concat([...$('commandList').querySelectorAll('.command-item')]);
      if (!items.length) return;
      const first = items.find(Boolean), last = items[items.length - 1];
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
    }
  });
  $('btnAccount').addEventListener('click', openChatAccountDialog);

  async function openChatAccountDialog() {
    await refreshChatPrincipal();
    const mask = document.createElement('div');
    mask.className = 'dlg-mask';
    mask.innerHTML = '<div class="dlg chat-account-dlg" role="dialog" aria-modal="true" aria-labelledby="chatAccountTitle">'
      + '<div class="dlg-title" id="chatAccountTitle"></div>'
      + '<div class="dlg-body chat-account-body"></div>'
      + '<div class="dlg-actions"><button class="btn" type="button" data-account-close></button></div></div>';
    mask.querySelector('.dlg-title').textContent = t('chat.account');
    mask.querySelector('[data-account-close]').textContent = t('common.close');
    const body = mask.querySelector('.chat-account-body');
    const previousFocus = document.activeElement;
    let closed = false;
    const close = () => {
      if (closed) return;
      closed = true;
      window.removeEventListener('keydown', onKey, true);
      mask.remove();
      if (previousFocus && previousFocus.focus) previousFocus.focus();
    };
    const onKey = /** @param {any} event */ event => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        close();
        return;
      }
      if (event.key !== 'Tab') return;
      const focusable = [...mask.querySelectorAll('button:not([disabled]), input:not([disabled]), select:not([disabled]), summary, [tabindex]:not([tabindex="-1"])')]
        .filter(/** @param {any} element */ element => element.getClientRects().length > 0);
      if (!focusable.length) return;
      const first = focusable[0], last = focusable[focusable.length - 1];
      if (!first || !last) return;
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };

    const renderBindings = async () => {
      const list = body.querySelector('[data-account-bindings]');
      const select = body.querySelector('[data-account-employee]');
      const principalSelect = body.querySelector('[data-account-principal]');
      if (!list || !select) return;
      try {
        const principalId = principalSelect && principalSelect.value
          ? principalSelect.value
          : state.chatPrincipal.principal.id;
        if (principalSelect && state.chatPrincipal.principal.kind === 'local_owner' && !principalSelect.options.length) {
          const principalData = await principalApi('GET', '/api/v1/chat/principals');
          principalSelect.innerHTML = ((principalData && principalData.principals) || []).map(/** @param {any} principal */ principal =>
            `<option value="${esc(principal.id)}">${esc(principal.username)}</option>`).join('');
          principalSelect.value = principalId;
        }
        const [bindingData, employeeData] = await Promise.all([
          principalApi('GET', `/api/v1/chat/principal-employees?principalId=${encodeURIComponent(principalId)}`),
          principalApi('GET', '/api/v1/chat/employees'),
        ]);
        state.chatBindings = (bindingData && bindingData.bindings) || [];
        const humans = ((employeeData && employeeData.employees) || []).filter(/** @param {any} employee */ employee => employee.type === 'human');
        select.innerHTML = humans.map(/** @param {any} employee */ employee => `<option value="${esc(employee.id)}">${esc(employee.name)}</option>`).join('');
        list.innerHTML = state.chatBindings.length
          ? state.chatBindings.map(/** @param {any} binding */ binding => {
              const employee = humans.find(/** @param {any} item */ item => item.id === binding.employeeId);
              return `<div class="chat-account-binding"><span>${esc(employee ? employee.name : binding.employeeId)}</span><button class="btn small" type="button" data-account-unbind="${esc(binding.employeeId)}">${esc(t('chat.unbind'))}</button></div>`;
            }).join('')
          : `<div class="hint">${esc(t('chat.noBindings'))}</div>`;
      } catch (/** @type {any} */ e) {
        list.innerHTML = `<div class="chat-account-error">${esc(t('chat.bindFail', { msg: e.message }))}</div>`;
      }
    };

    const render = () => {
      if (state.chatPrincipal) {
        const owner = state.chatPrincipal.principal.kind === 'local_owner';
        body.innerHTML = `<div class="chat-account-status">${esc(t('chat.loggedInAs', { name: state.chatPrincipal.principal.username }))}</div>`
          + (owner ? '<details class="chat-account-bootstrap"><summary>' + esc(t('chat.localUsers')) + '</summary>'
            + '<form class="chat-account-form" data-account-create-principal>'
            + '<label>' + esc(t('chat.username')) + '<input name="username" autocomplete="username" required minlength="3" maxlength="64"></label>'
            + '<label>' + esc(t('chat.password')) + '<input name="password" type="password" autocomplete="new-password" required minlength="10" maxlength="256"></label>'
            + '<button class="btn primary" type="submit">' + esc(t('chat.createUser')) + '</button></form></details>' : '')
          + '<h3 class="chat-account-heading"></h3><div data-account-bindings></div>'
          + '<div class="chat-account-bind-form">'
          + (owner ? '<select data-account-principal aria-label="' + esc(t('chat.principal')) + '"></select>' : '')
          + '<select data-account-employee aria-label="' + esc(t('chat.bindEmployee')) + '"></select>'
          + '<button class="btn primary" type="button" data-account-bind>' + esc(t('chat.bindEmployee')) + '</button></div>'
          + '<div class="chat-account-actions"><button class="btn" type="button" data-account-logout>' + esc(t('chat.logout')) + '</button></div>';
        body.querySelector('.chat-account-heading').textContent = t('chat.bindings');
        renderBindings();
      } else {
        body.innerHTML = `<div class="hint chat-account-note">${esc(t('chat.notLoggedIn'))}</div>`
          + '<form class="chat-account-form" data-account-login>'
          + '<label>' + esc(t('chat.username')) + '<input name="username" autocomplete="username" required minlength="3" maxlength="64"></label>'
          + '<label>' + esc(t('chat.password')) + '<input name="password" type="password" autocomplete="current-password" required minlength="10" maxlength="256"></label>'
          + '<button class="btn primary" type="submit">' + esc(t('chat.login')) + '</button></form>'
          + '<details class="chat-account-bootstrap"><summary>' + esc(t('chat.bootstrap')) + '</summary>'
          + '<div class="hint">' + esc(t('chat.bootstrapHint')) + '</div>'
          + '<form class="chat-account-form" data-account-bootstrap>'
          + '<label>' + esc(t('chat.username')) + '<input name="username" autocomplete="username" required minlength="3" maxlength="64"></label>'
          + '<label>' + esc(t('chat.password')) + '<input name="password" type="password" autocomplete="new-password" required minlength="10" maxlength="256"></label>'
          + '<button class="btn primary" type="submit">' + esc(t('chat.bootstrap')) + '</button></form></details>';
      }
    };

    body.addEventListener('submit', async event => {
      const eventTarget = /** @type {any} */ (event.target);
      const form = eventTarget && eventTarget.closest ? /** @type {HTMLFormElement} */ (eventTarget.closest('form')) : null;
      if (!form) return;
      event.preventDefault();
      const bootstrap = form.hasAttribute('data-account-bootstrap');
      const createPrincipal = form.hasAttribute('data-account-create-principal');
      const data = new FormData(form);
      const submit = form.querySelector('button[type="submit"]');
      if (submit) submit.disabled = true;
      try {
        const result = await principalApi('POST', createPrincipal ? '/api/v1/chat/principals' : (bootstrap ? '/api/v1/chat/auth/bootstrap' : '/api/v1/chat/auth/login'), {
          username: String(data.get('username') || '').trim(),
          password: String(data.get('password') || ''),
        });
        if (createPrincipal) {
          form.reset();
          toast(t('chat.userCreated'), 'ok');
        } else {
          state.chatPrincipal = result && result.principal ? result : null;
        }
        render();
        if (!createPrincipal && state.view === 'chat') await loadChat();
      } catch (/** @type {any} */ e) {
        toast(t('chat.accountFail', { msg: e.message }), 'bad');
      } finally {
        if (submit && submit.isConnected) submit.disabled = false;
      }
    });

    body.addEventListener('click', async event => {
      const eventTarget = /** @type {any} */ (event.target);
      const target = eventTarget && eventTarget.closest ? eventTarget.closest('[data-account-unbind], [data-account-bind], [data-account-logout]') : null;
      if (!target) return;
      try {
        if (target.hasAttribute('data-account-unbind')) {
          const principalSelect = body.querySelector('[data-account-principal]');
          const principalId = principalSelect && principalSelect.value ? principalSelect.value : state.chatPrincipal.principal.id;
          await principalApi('DELETE', `/api/v1/chat/principal-employees/${encodeURIComponent(target.getAttribute('data-account-unbind'))}?principalId=${encodeURIComponent(principalId)}`);
          await renderBindings();
          if (state.view === 'chat') await loadChat();
        } else if (target.hasAttribute('data-account-bind')) {
          const select = body.querySelector('[data-account-employee]');
          if (!select || !select.value) return;
          const principalSelect = body.querySelector('[data-account-principal]');
          const principalId = principalSelect && principalSelect.value ? principalSelect.value : state.chatPrincipal.principal.id;
          await principalApi('POST', '/api/v1/chat/principal-employees', { employeeId: select.value, principalId });
          await renderBindings();
          if (state.view === 'chat') await loadChat();
        } else {
          await principalApi('POST', '/api/v1/chat/auth/logout', {});
          state.chatPrincipal = null;
          state.chatBindings = [];
          render();
          if (state.view === 'chat') await loadChat();
        }
      } catch (/** @type {any} */ e) {
        toast(t(e.message && e.message.indexOf('bind') >= 0 ? 'chat.bindFail' : 'chat.accountFail', { msg: e.message }), 'bad');
      }
    });

    body.addEventListener('change', async event => {
      const eventTarget = /** @type {any} */ (event.target);
      if (eventTarget && eventTarget.matches && eventTarget.matches('[data-account-principal]')) await renderBindings();
    });

    mask.addEventListener('click', event => {
      if (event.target === mask || (event.target && event.target.closest && event.target.closest('[data-account-close]'))) close();
    });
    window.addEventListener('keydown', onKey, true);
    $('dlgRoot').appendChild(mask);
    render();
    const first = body.querySelector('input, button, select');
    if (first && first.focus) first.focus();
  }

  // ===== 派发意图 =====
  async function loadSkills() {
    /** @type {any} */
    const sel = $('dSkill');
    sel.innerHTML = '<option value="">' + esc(t('skill.loading')) + '</option>';
    try {
      const data = await api('GET', '/api/skills');
      const skills = (data && data.skills) || [];
      if (!skills.length) { sel.innerHTML = '<option value="">' + esc(t('skill.emptyRegistry')) + '</option>'; return; }
      sel.innerHTML = skills.map(/** @param {any} [s] */ s => `<option value="${esc(s.id)}">${esc(s.id)}${s.name && s.name !== s.id ? ' · ' + esc(s.name) : ''}${s.status === 'deprecated' ? t('skill.deprecated') : ''}</option>`).join('');
    } catch (/** @type {any} */ e) {
      sel.innerHTML = '<option value="">' + esc(t('skill.loadFailed')) + '</option>';
      toast(t('skill.listLoadFailed', { msg: e.message }), 'bad');
    }
  }

  async function dispatchIntent() {
    const skill = $('dSkill').value;
    if (!skill) { toast(t('dispatch.needSkill'), 'bad'); return; }
    const dataDomain = $('dDataDomain').value;
    const executors = $('dExecutors').value.split(',').map(/** @param {any} [v] */ v => v.trim()).filter(Boolean);
    const mode = $('dMode').value;
    let params = {};
    const raw = $('dParams').value.trim();
    if (raw) {
      try { params = JSON.parse(raw); } catch { toast(t('dispatch.badJson'), 'bad'); return; }
    }
    if (!(await confirmDialog({ body: t('dispatch.confirm', { skill, dataDomain, executors: executors.length ? ' → ' + executors.join(', ') : '' }) }))) return;
    const btn = $('btnDispatch');
    btn.disabled = true;
    const prevLabel = btn.textContent;
    btn.textContent = t('dispatch.dispatching');
    try {
      // Mint the idempotency key here so the live view can attach while the run is
      // still going: POST /api/intents resolves only after every branch settles, so
      // routing afterwards showed the operator nothing during the whole fan-out
      // (design-streaming §1 gap 1). GET /api/intents/:id answers 404 until it
      // settles, which loadIntent already follows over SSE.
      const intentId = 'web-' + (crypto.randomUUID ? crypto.randomUUID() : Date.now() + '-' + Math.random().toString(16).slice(2));
      /** @type {Record<string, any>} */
      const body = { intentId, skill, dataDomain, params, ...(executors.length ? { executors } : {}), ...(mode === 'execute' ? { mode } : {}) };
      location.hash = '#/intent/' + encodeURIComponent(intentId);
      const r = await api('POST', '/api/intents', body);
      const settledId = (r && r.intentId) || intentId;
      if (settledId !== intentId) location.hash = '#/intent/' + encodeURIComponent(settledId);
      rememberIntent(settledId, r.skill || skill, r.status || 'dispatched');
      toast(t('dispatch.ok', { id: settledId }), 'ok');
    } catch (/** @type {any} */ e) {
      // Nothing was created, so do not leave the operator on a dead intent view.
      location.hash = '#/monitor';
      toast(t('dispatch.failed', { msg: e.message }), 'bad');
    } finally {
      btn.disabled = false;
      btn.textContent = prevLabel;
    }
  }

  // ===== 意图识别（E2.6，仅识别不派发） =====
  async function recognizeIntent() {
    const text = $('rText').value.trim();
    if (!text) { toast(t('recog.needInput'), 'bad'); return; }
    const dataDomain = $('rDataDomain').value;
    const btn = $('btnRecognize');
    const out = $('recognizeResult');
    btn.disabled = true;
    btn.textContent = t('recog.running');
    try {
      const r = await api('POST', '/api/intents/recognize', { text, dataDomain });
      if (r && r.ok && r.intent) {
        const it = r.intent;
        out.innerHTML = `<div style="margin-top:8px;display:flex;gap:8px;align-items:center;flex-wrap:wrap">
          ${badge(t('recog.hit'), 'ok')}<span style="font-size:13px">${esc(t('common.skill'))} <strong class="mono">${esc(it.skill)}</strong> · ${esc(t('recog.mode'))} ${esc(it.mode)} · ${esc(t('recog.confidence'))} ${Math.round((r.confidence || 0) * 100)}%${r.backend && r.backend.model ? ' · ' + esc(r.backend.model) : ''}</span>
          <button class="btn" id="btnUseRecognized">${esc(t('recog.use'))}</button>
          <span class="hint">${esc(t('recog.hintSuggest'))}</span>
        </div>`;
        const use = $('btnUseRecognized');
        use.addEventListener('click', () => {
          // 预填派发表单并聚焦，由操作者确认后派发
          $('dSkill').value = it.skill;
          $('dDataDomain').value = dataDomain;
          $('dParams').value = JSON.stringify(it.params || {}, null, 2);
          $('dParams').focus();
          $('dParams').scrollIntoView({ behavior: 'smooth', block: 'center' });
          toast(t('recog.prefill', { skill: it.skill }), 'ok');
        });
      } else {
        const reason = r && r.reason ? r.reason : t('recog.unknown');
        const detail = r && r.detail ? '：' + r.detail : '';
        out.innerHTML = `<div style="margin-top:8px">${badge(t('recog.miss'), 'bad')} <span style="font-size:12px;color:var(--text-2)">${esc(reason)}${esc(detail)}</span></div>`;
      }
    } catch (/** @type {any} */ e) {
      toast(t('recog.failed', { msg: e.message }), 'bad');
      out.innerHTML = '';
    } finally {
      btn.disabled = false;
      btn.textContent = t('recog.run');
    }
  }

  // ===== DAG 编排视图（S3，非阻塞加载） =====
  /**
   * @param {any} [id]
   */
async function loadDag(id) {
    const panel = $('dagPanel');
    const body = $('dagBody');
    if (!panel || !body) return;
    let dag;
    try {
      dag = await api('GET', '/api/intents/' + encodeURIComponent(id) + '/dag');
    } catch (/** @type {any} */ e) {
      // 404（无 DAG）/ 503（未装配 dagRunner）/ 网络失败：该意图不是 DAG 运行，隐藏面板。
      panel.hidden = true;
      return;
    }
    if (!dag || !dag.layers || !dag.layers.length) { panel.hidden = true; return; }
    panel.hidden = false;
    const nodeClass = /** @param {any} [st] */ st => {
      if (st === 'completed' || st === 'succeeded') return 'node-ok';
      if (st === 'failed' || st === 'skipped') return 'node-bad';
      if (st === 'running' || st === 'queued' || st === 'pending') return 'node-pending';
      return 'node-idle';
    };
    const nodeLabel = /** @param {any} [nodeId] @param {any} [state] */ (nodeId, state) =>
      `<span class="dag-node ${nodeClass(state)}" title="${esc(nodeId)}">${esc(nodeId)}<i>${esc(state || '—')}</i></span>`;
    let html = '';
    if (dag.criticalPath && dag.criticalPath.length) {
      html += `<div style="margin-bottom:8px;font-size:12px">${badge(t('org.keyPath'), 'warn')} <span class="mono" style="font-size:12px">${dag.criticalPath.map(esc).join(' → ')}</span></div>`;
    }
    html += '<div style="display:flex;flex-direction:column;gap:8px">';
    dag.layers.forEach(/** @param {any} [layer] @param {any} [i] */ (layer, i) => {
      html += `<div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">
        <span class="hint" style="flex:none">${esc(t('dag.layer', { n: i + 1 }))}</span>
        ${layer.map(/** @param {any} [nid] */ nid => {
          const node = (dag.nodes || []).find(/** @param {any} [n] */ n => n.nodeId === nid);
          return nodeLabel(nid, node ? node.state : undefined);
        }).join('')}
      </div>`;
    });
    html += '</div>';
    if (dag.state) html += `<div style="margin-top:8px;font-size:12px;color:var(--text-2)">${esc(t('dag.overallState'))}${badge(esc(dag.state), statusClass(dag.state))}</div>`;
    body.innerHTML = html;
  }

  // ===== 组织（team / employee；P3-09 从部门面迁到 v1，P4-28 补操作者写面） =====
  // 写面只给监督台操作者；服务端按 zeus:org:write 兜底（员工/看板 MCP 令牌没有该 scope）。
  // 结构变更走显式表单 + 二次确认，不做拖拽；唯一性、owner 唯一、reportTo 防环与
  // type/profile 校验仍归 RosterService，前端只做必填与格式提示。
  /**
   * @param {any} [e]
   */
function orgEmployeeLabel(e) {
    return (e && e.name ? e.name : e.id) + (e && e.staffId ? ' (' + e.staffId + ')' : '');
  }
  /**
   * @param {any} [raw]
   */
function orgSplitSkills(raw) {
    return String(raw || '').split(/[,，\n]/).map(x => x.trim()).filter(Boolean);
  }
  /**
   * @param {any} [opts]
   */
function orgFormDialog(opts) {
    const o = opts || {};
    return new Promise(resolve => {
      const mask = document.createElement('div');
      mask.className = 'dlg-mask';
      const dlg = document.createElement('div');
      dlg.className = 'dlg org-dlg';
      dlg.setAttribute('role', 'dialog');
      dlg.setAttribute('aria-modal', 'true');
      const title = document.createElement('div');
      title.className = 'dlg-title';
      title.textContent = o.title || '';
      const body = document.createElement('div');
      body.className = 'dlg-body org-dlg-body';
      const form = document.createElement('div');
      form.className = 'org-form';
      /** @type {Record<string, any>} */
      const inputs = {};
      /** @type {Record<string, any>} */
      const rows = {};
      /** @type {Array<Record<string, any>>} */
      const fieldDefs = o.fields || [];
      function readValues() {
        const out = {};
        fieldDefs.forEach(/** @param {any} [f] */ f => { /** @type {Record<string, any>} */ (out)[f.name] = (/** @type {Record<string, any>} */ (inputs)[f.name]).value; });
        return out;
      }
      function syncVisibility() {
        const vals = readValues();
        fieldDefs.forEach(/** @param {any} [f] */ f => {
          if (!f.when) return;
          const show = !!f.when(vals);
          (/** @type {Record<string, any>} */ (rows)[f.name]).hidden = !show;
          inputs[f.name].disabled = !show || !!f.disabled;
          const ctl = /** @type {any} */ (inputs[f.name]);
          if (ctl.classList && ctl.classList.contains('org-form-checks')) {
            const off = !show || !!f.disabled;
            ctl.querySelectorAll('input[type=checkbox]').forEach(/** @param {any} [box] */ box => { box.disabled = off || box.dataset.locked === '1'; });
          }
        });
      }
      fieldDefs.forEach(/** @param {any} [f] */ f => {
        const row = document.createElement(f.type === 'checks' ? 'div' : 'label');
        row.className = 'org-form-row';
        const label = document.createElement('span');
        label.textContent = f.label || f.name;
        /** @type {any} */
let control;
        if (f.type === 'checks') {
          control = document.createElement('div');
          control.className = 'org-form-checks';
          const init = String(f.value || '').split(/[,，\n]/).map(/** @param {string} x */ x => x.trim()).filter(Boolean);
          (f.options || []).forEach(/** @param {any} [opt] */ opt => {
            const item = document.createElement('label');
            item.className = 'org-check';
            const box = document.createElement('input');
            box.type = 'checkbox';
            box.value = opt.value;
            box.checked = init.includes(opt.value);
            if (opt.disabled) box.dataset.locked = '1';
            const txt = document.createElement('span');
            txt.textContent = opt.label;
            item.append(box, txt);
            control.appendChild(item);
          });
          if (f.hint) {
            const hint = document.createElement('div');
            hint.className = 'org-form-hint';
            hint.textContent = f.hint;
            control.appendChild(hint);
          }
          Object.defineProperty(control, 'value', {
            get: /** @returns {string} */ () => {
              /** @type {string[]} */
              const picked = [];
              control.querySelectorAll('input[type=checkbox]').forEach(/** @param {any} [b] */ b => { if (b.checked) picked.push(b.value); });
              return picked.join(',');
            },
            set: /** @param {any} [v] */ v => {
              const want = String(v || '').split(/[,，\n]/).map(/** @param {string} x */ x => x.trim()).filter(Boolean);
              control.querySelectorAll('input[type=checkbox]').forEach(/** @param {any} [b] */ b => { b.checked = want.includes(b.value); });
            },
          });
        } else if (f.type === 'select') {
          control = document.createElement('select');
          (f.options || []).forEach(/** @param {any} [opt] */ opt => {
            const op = document.createElement('option');
            op.value = opt.value;
            op.textContent = opt.label;
            control.appendChild(op);
          });
        } else if (f.type === 'textarea') {
          control = document.createElement('textarea');
          control.rows = f.rows || 3;
        } else {
          control = document.createElement('input');
          control.type = f.type || 'text';
          if (f.min !== undefined) control.min = String(f.min);
          if (f.max !== undefined) control.max = String(f.max);
        }
        control.name = f.name;
        control.autocomplete = 'off';
        if (f.placeholder) control.setAttribute('placeholder', f.placeholder);
        if (f.value !== undefined && f.value !== null) control.value = String(f.value);
        if (f.disabled) control.disabled = true;
        inputs[f.name] = control;
        rows[f.name] = row;
        row.append(label, control);
        form.appendChild(row);
      });
      syncVisibility();
      fieldDefs.forEach(/** @param {any} [f] */ f => {
        inputs[f.name].addEventListener('change', syncVisibility);
      });
      const err = document.createElement('div');
      err.className = 'org-form-error';
      err.setAttribute('role', 'alert');
      body.append(form, err);
      const actions = document.createElement('div');
      actions.className = 'dlg-actions';
      const cancel = document.createElement('button');
      cancel.className = 'btn';
      cancel.type = 'button';
      cancel.textContent = t('dlg.cancel');
      const submit = document.createElement('button');
      submit.className = 'btn primary';
      submit.type = 'button';
      submit.textContent = o.confirmLabel || t('dlg.ok');
      actions.append(cancel, submit);
      dlg.append(title, body, actions);
      mask.appendChild(dlg);
      let busy = false;
      const done = /** @param {any} [v] */ v => { window.removeEventListener('keydown', onKey, true); mask.remove(); resolve(v); };
      const onKey = /** @param {any} [ev] */ ev => { if (ev.key === 'Escape') { ev.stopPropagation(); if (!busy) done(null); } };
      window.addEventListener('keydown', onKey, true);
      cancel.addEventListener('click', () => { if (!busy) done(null); });
      mask.addEventListener('click', ev => { if (ev.target === mask && !busy) done(null); });
      submit.addEventListener('click', async () => {
        if (busy) return;
        const vals = readValues();
        if (o.validate) {
          const msg = o.validate(vals);
          if (msg) { err.textContent = msg; return; }
        }
        busy = true;
        submit.disabled = true;
        err.textContent = '';
        try {
          const result = await o.onSubmit(vals);
          if (result === false) { busy = false; submit.disabled = false; return; }
          done(true);
        } catch (/** @type {any} */ e) {
          err.textContent = e && e.body && e.body.message ? e.body.message : (e && e.message ? e.message : String(e));
          busy = false;
          submit.disabled = false;
        }
      });
      $('dlgRoot').appendChild(mask);
      const first = fieldDefs.length ? inputs[(fieldDefs[0] || {}).name] : submit;
      if (first && !first.disabled) first.focus(); else submit.focus();
    });
  }

  async function openOrgCreateDialog() {
    const scaleOptions = ['single', 'small', 'team', 'division', 'enterprise'].map(v => ({ value: v, label: v }));
    const limitOptions = [{ value: '', label: t('org.optional') }].concat(
      ['1', '2', '3', '4', '5', '6', '7', '8'].map(n => ({ value: n, label: n }))
    );
    await orgFormDialog({
      title: t('org.newOrgTitle'),
      confirmLabel: t('org.save'),
      fields: [
        { name: 'name', label: t('org.orgName'), value: '' },
        { name: 'code', label: t('org.orgCode'), placeholder: 'abc' },
        { name: 'scaleTier', label: t('org.orgScale'), type: 'select', options: scaleOptions, value: 'small' },
        { name: 'concurrencyLimit', label: t('org.orgLimit'), type: 'select', options: limitOptions, value: '' },
      ],
      validate: /** @param {any} [v] */ v => {
        if (!v.name.trim()) return t('org.fieldRequired', { field: t('org.orgName') });
        if (!/^[a-z]{3}$/.test(v.code.trim())) return t('org.codeInvalid');
        return '';
      },
      onSubmit: /** @param {any} [v] */ async v => {
        const name = v.name.trim();
        if (!(await confirmDialog({ body: t('org.confirmOrg', { name }), danger: false }))) return false;
        /** @type {Record<string, any>} */
        const body = { name, code: v.code.trim(), scaleTier: v.scaleTier };
        if (v.concurrencyLimit) body.concurrencyLimit = Number(v.concurrencyLimit);
        await api('POST', '/api/v1/org/organizations', body);
        toast(t('org.createOrgDone', { name }), 'ok');
        await loadOrg();
      },
    });
  }

  /**
   * @param {any} [orgId]
   * @param {any} [team]
   */
async function openOrgTeamDialog(orgId, team) {
    const org = (state.orgOrgs || []).find(/** @param {any} [x] */ x => x.id === orgId);
    if (!org) { toast(t('org.loadFailed', { msg: orgId || '-' }), 'bad'); return; }
    const editing = !!team;
    await orgFormDialog({
      title: editing ? t('org.editTeamTitle', { name: team.name }) : (t('org.newTeamTitle') + ' · ' + org.name),
      confirmLabel: t('org.save'),
      fields: [
        { name: 'name', label: t('org.teamName'), value: editing ? team.name : '' },
        { name: 'description', label: t('org.teamDesc'), type: 'textarea', rows: 2, value: editing ? (team.description || '') : '' },
      ],
      validate: /** @param {any} [v] */ v => !v.name.trim() ? t('org.fieldRequired', { field: t('org.teamName') }) : '',
      onSubmit: /** @param {any} [v] */ async v => {
        const name = v.name.trim();
        if (!(await confirmDialog({ body: t('org.confirmTeam', { name }), danger: false }))) return false;
        const description = v.description.trim();
        if (editing) {
          await api('PATCH', '/api/v1/org/teams/' + encodeURIComponent(team.id), { name, description });
        } else {
          /** @type {Record<string, any>} */
          const body = { organizationId: orgId, name };
          if (description) body.description = description;
          await api('POST', '/api/v1/org/teams', body);
        }
        toast(t('org.teamSaved', { name }), 'ok');
        await loadOrg();
      },
    });
  }

  /**
   * @param {any} [orgId]
   * @param {any} [existing]
   */
async function openOrgEmployeeDialog(orgId, existing) {
    const org = (state.orgOrgs || []).find(/** @param {any} [x] */ x => x.id === orgId);
    if (!org) { toast(t('org.loadFailed', { msg: orgId || '-' }), 'bad'); return; }
    const editing = !!existing;
    const profile = (existing && existing.profile) || {};
    /**
     * @type {any[]}
     */
const teams = (state.orgTeams || []).filter(/** @param {any} [tm] */ tm => tm.organizationId === orgId);
    /**
     * @type {any[]}
     */
const peers = (state.orgEmployees || []).filter(/** @param {any} [e] */ e => e.organizationId === orgId);
    /**
     * @type {any[]}
     */
const runtimeIds = [];
    (state.orgRuntimes || []).forEach(/** @param {any} [r] */ r => { if (r && r.id && !runtimeIds.includes(r.id)) runtimeIds.push(r.id); });
    peers.forEach(e => { const rid = e.profile && e.profile.runtimeId; if (rid && !runtimeIds.includes(rid)) runtimeIds.push(rid); });
    if (profile.runtimeId && !runtimeIds.includes(profile.runtimeId)) runtimeIds.push(profile.runtimeId);
    const runtimeOptions = [{ value: '', label: '—' }].concat(runtimeIds.map(rid => ({ value: rid, label: rid })));
    const teamOptions = [{ value: '', label: t('org.empTeamNone') }].concat(teams.map(tm => ({ value: tm.id, label: tm.name })));
    const reportOptions = [{ value: '', label: t('org.empReportNone') }].concat(
      peers.filter(e => !existing || e.id !== existing.id).map(e => ({ value: e.id, label: orgEmployeeLabel(e) }))
    );
    const orgAuthOptions = [
      { value: '', label: t('org.empAuthNone') },
      { value: 'owner', label: t('org.role.owner') },
      { value: 'admin', label: t('org.role.admin') },
    ];
    const teamAuthOptions = [
      { value: '', label: t('org.empAuthNone') },
      { value: 'lead', label: t('org.role.lead') },
      { value: 'member', label: t('org.role.member') },
    ];
    const typeOptions = [
      { value: 'human', label: t('org.type.human') },
      { value: 'agent', label: t('org.type.agent') },
    ];
    const skillsCatalog = Array.isArray(state.orgSkillCatalog) ? state.orgSkillCatalog : [];
    const activeSkills = skillsCatalog.filter(/** @param {any} [s] */ s => s && s.status !== 'deprecated');
    const existingSkills = Array.isArray(profile.skills) ? profile.skills : [];
    /** @type {Array<{ value: string, label: string }>} */
    const skillOptions = activeSkills.map(/** @param {any} [s] */ s => ({ value: s.id, label: s.id + (s.description ? ' — ' + s.description : '') }));
    existingSkills.forEach(/** @param {string} id */ id => {
      if (skillOptions.some(/** @param {any} [opt] */ opt => opt.value === id)) return;
      const spec = skillsCatalog.find(/** @param {any} [s] */ s => s.id === id);
      skillOptions.push({ value: id, label: id + t(spec ? 'org.empSkillsDeprecated' : 'org.empSkillsStale') });
    });
    const skillsField = skillOptions.length
      ? { name: 'skills', label: t('org.empSkills'), type: 'checks', options: skillOptions, hint: t('org.empSkillsHint'), value: existingSkills.join(','), when: /** @param {any} [v] */ v => v.empType === 'agent' }
      : { name: 'skills', label: t('org.empSkills'), placeholder: t('org.empSkillsEmpty'), value: existingSkills.join(', '), when: /** @param {any} [v] */ v => v.empType === 'agent' };
    /** @type {Array<Record<string, any>>} */
    const fields = [
      { name: 'name', label: t('org.empName'), value: editing ? existing.name : '' },
      { name: 'empType', label: t('org.empType'), type: 'select', options: typeOptions, value: editing ? existing.type : 'human', disabled: editing },
    ];
    if (editing) {
      fields.push({
        name: 'status', label: t('org.empStatus'), type: 'select',
        options: [{ value: 'active', label: t('org.status.active') }, { value: 'disabled', label: t('org.status.disabled') }],
        value: existing.status || 'active',
      });
    }
    fields.push(
      { name: 'teamId', label: t('org.empTeam'), type: 'select', options: teamOptions, value: editing && existing.teamId ? existing.teamId : '' },
      { name: 'orgAuthority', label: t('org.empOrgAuthority'), type: 'select', options: orgAuthOptions, value: (existing && existing.authority && existing.authority.org) || '' },
      { name: 'teamAuthority', label: t('org.empTeamAuthority'), type: 'select', options: teamAuthOptions, value: (existing && existing.authority && existing.authority.team) || '' },
      { name: 'reportTo', label: t('org.empReportTo'), type: 'select', options: reportOptions, value: (existing && existing.reportTo) || '' },
      { name: 'role', label: t('org.empRole'), value: profile.role || '' },
      { name: 'runtimeId', label: t('org.empRuntime'), type: 'select', options: runtimeOptions, value: profile.runtimeId || '', when: /** @param {any} [v] */ v => v.empType === 'agent' },
      { name: 'concurrency', label: t('org.empConcurrency'), type: 'select', options: ['1', '2', '3', '4', '5'].map(n => ({ value: n, label: n })), value: String(profile.concurrency || 2), when: /** @param {any} [v] */ v => v.empType === 'agent' },
      skillsField,
      { name: 'systemPrompt', label: t('org.empSystemPrompt'), type: 'textarea', rows: 2, value: profile.systemPrompt || '', when: /** @param {any} [v] */ v => v.empType === 'agent' },
      { name: 'email', label: t('org.empEmail'), value: (profile.contact && profile.contact.email) || '', when: /** @param {any} [v] */ v => v.empType === 'human' },
      { name: 'bio', label: t('org.empBio'), type: 'textarea', rows: 2, value: profile.bio || '', when: /** @param {any} [v] */ v => v.empType === 'human' },
    );
    await orgFormDialog({
      title: editing ? t('org.editEmpTitle', { name: existing.name }) : (t('org.newEmpTitle') + ' · ' + org.name),
      confirmLabel: t('org.save'),
      fields,
      validate: /** @param {any} [v] */ v => {
        if (!v.name.trim()) return t('org.fieldRequired', { field: t('org.empName') });
        if (v.empType === 'agent') {
          if (!v.teamId) return t('org.fieldRequired', { field: t('org.empTeam') });
          if (!v.runtimeId) return t('org.fieldRequired', { field: t('org.empRuntime') });
          const n = Number(v.concurrency);
          if (!Number.isInteger(n) || n < 1 || n > 5) return t('org.concurrencyInvalid');
        }
        return '';
      },
      onSubmit: /** @param {any} [v] */ async v => {
        const name = v.name.trim();
        if (!(await confirmDialog({ body: t('org.confirmEmployee', { name }), danger: false }))) return false;
        const type = editing ? existing.type : v.empType;
        /** @type {Record<string, any>} */
        const authority = {};
        if (v.orgAuthority) authority.org = v.orgAuthority;
        if (v.teamAuthority) authority.team = v.teamAuthority;
        if (!editing) {
          /** @type {Record<string, any>} */
          const body = { organizationId: orgId, name, type };
          if (v.teamId) body.teamId = v.teamId;
          if (Object.keys(authority).length) body.authority = authority;
          if (v.reportTo) body.reportTo = v.reportTo;
          if (type === 'agent') {
            body.profile = {
              ...(v.role.trim() ? { role: v.role.trim() } : {}),
              runtimeId: v.runtimeId,
              concurrency: Number(v.concurrency),
              skills: orgSplitSkills(v.skills),
              ...(v.systemPrompt.trim() ? { systemPrompt: v.systemPrompt.trim() } : {}),
            };
          } else {
            const p = {};
            if (v.role.trim()) p.role = v.role.trim();
            if (v.email.trim()) p.contact = { email: v.email.trim() };
            if (v.bio.trim()) p.bio = v.bio.trim();
            if (Object.keys(p).length) body.profile = p;
          }
          await api('POST', '/api/v1/org/employees', body);
        } else {
          /** @type {Record<string, any>} */
          const body = {
            name,
            status: v.status,
            teamId: v.teamId,
            reportTo: v.reportTo || null,
            authority: Object.keys(authority).length ? authority : null,
          };
          if (type === 'agent') {
            body.profile = {
              role: v.role.trim(),
              runtimeId: v.runtimeId,
              concurrency: Number(v.concurrency),
              skills: orgSplitSkills(v.skills),
              systemPrompt: v.systemPrompt.trim(),
            };
          } else {
            const contact = { ...(profile.contact || {}) };
            if (v.email.trim()) contact.email = v.email.trim(); else delete contact.email;
            body.profile = { role: v.role.trim(), contact, bio: v.bio.trim() };
          }
          await api('PATCH', '/api/v1/org/employees/' + encodeURIComponent(existing.id), body);
        }
        toast(t('org.empSaved', { name }), 'ok');
        await loadOrg();
      },
    });
  }

  /**
   * @param {any} [data]
   */
function renderOrg(data) {
    const el = $('orgBody');
    /**
     * @type {any[]}
     */
const orgs = data.organizations || [];
    if (!orgs.length) { el.innerHTML = emptyRow(t('org.noDepartments')); return; }
    /**
     * @param {any[]} members
     */
const employeeTable = members => {
      const headCells = ['col.name', 'col.type', 'col.runtime', 'col.skill', 'col.status', 'col.actions']
        .map(key => `<th scope="col">${esc(t(key))}</th>`).join('');
      let rows = '<div class="org-table-wrap"><table class="org-table"><colgroup>'
        + '<col style="width:22%"><col style="width:15%"><col style="width:12%"><col style="width:22%"><col style="width:10%"><col style="width:19%">'
        + '</colgroup><thead><tr>' + headCells + '</tr></thead><tbody>';
      if (!members.length) {
        rows += `<tr class="org-empty-row"><td colspan="6">${esc(t('org.emptyTeam'))}</td></tr>`;
      }
      for (const e of members) {
        const p = e.profile || {};
        const typeLabel = tl('org.type.' + e.type, e.type);
        const authRole = e.authority && e.authority.org;
        const authLabel = authRole ? tl('org.role.' + authRole, authRole) : '';
        const statusLabel = tl('org.status.' + (e.status || ''), e.status || '—');
        const statusCls = e.status === 'active' ? 'ok' : (e.status ? 'warn' : '');
        const chatBindingLabel = e.type === 'human'
          ? t(e.chatBinding === 'bound' ? 'org.chatBound' : (e.chatBinding === 'unbound' ? 'org.chatUnbound' : 'org.chatBindingUnknown'))
          : '';
        const skills = Array.isArray(p.skills)
          ? p.skills.filter(Boolean)
          : String(p.skills || '').split(',').map(/** @param {string} s */ s => s.trim()).filter(Boolean);
        const skillsHtml = skills.length
          ? `<span class="org-skill-list">${skills.map(/** @param {string} s */ s => `<span class="org-skill-chip">${esc(s)}</span>`).join('')}</span>`
          : '—';
        rows += `<tr class="org-employee-row">`
          + `<td class="cell-person" data-label="${esc(t('col.name'))}"><div class="org-person"><span class="org-person-name">${esc(e.name)}</span><span class="org-person-sub mono">${esc(e.staffId)}</span></div></td>`
          + `<td class="cell-type" data-label="${esc(t('col.type'))}"><span class="org-cell-main">${esc(typeLabel)}</span>${authLabel ? `<span class="org-cell-sub">${esc(authLabel)}</span>` : ''}${chatBindingLabel ? `<span class="org-cell-sub">${esc(chatBindingLabel)}</span>` : ''}</td>`
          + `<td class="mono cell-runtime" data-label="${esc(t('col.runtime'))}">${p.runtimeId ? esc(p.runtimeId) : '—'}</td>`
          + `<td class="cell-skill${skills.length ? '' : ' is-empty'}" data-label="${esc(t('col.skill'))}">${skillsHtml}</td>`
          + `<td class="cell-status" data-label="${esc(t('col.status'))}">${badge(statusLabel, statusCls)}</td>`
          + `<td class="cell-actions" data-label="${esc(t('col.actions'))}"><div class="org-row-actions">`
          + `<button class="btn small org-profile-btn" data-read="employee-profile" data-id="${esc(e.id)}">${esc(t('org.profile'))}</button>`
          + `<button class="btn small" data-act="org-edit-employee" data-id="${esc(e.id)}">${esc(t('org.editEmployee'))}</button>`
          + `</div></td></tr>`;
      }
      return rows + '</tbody></table></div>';
    };
    let html = '';
    for (const o of orgs) {
      /**
       * @type {any[]}
       */
const teams = (data.teams || []).filter(/** @param {any} [x] */ x => x.organizationId === o.id);
      const emps = (data.employees || []).filter(/** @param {any} [x] */ x => x.organizationId === o.id);
      let sections = '';
      for (const team of teams) {
        const members = emps.filter(/** @param {any} [e] */ e => e.teamId === team.id);
        sections += `<section class="org-team">`
          + `<header class="org-team-head"><h4 class="org-team-title" title="${esc(t('org.teamIdLabel'))}: ${esc(team.id)}">${esc(team.name)}</h4>`
          + `<button class="btn small org-team-edit" data-act="org-edit-team" data-id="${esc(team.id)}" data-org="${esc(o.id)}">${esc(t('org.editTeam'))}</button></header>`
          + employeeTable(members)
          + `</section>`;
      }
      const unassigned = emps.filter(/** @param {any} [e] */ e => !teams.some(team => team.id === e.teamId));
      if (unassigned.length) {
        sections += `<section class="org-team org-team-unassigned">`
          + `<header class="org-team-head"><h4 class="org-team-title">${esc(t('org.noTeam'))}</h4></header>`
          + employeeTable(unassigned)
          + `</section>`;
      }
      const noTeams = !sections ? `<div class="org-inline-empty">${esc(t('org.noTeams'))}</div>` : '';
      html += `<article class="org-card" data-org-id="${esc(o.id)}">`
        + `<header class="org-card-head">`
        + `<div class="org-card-id"><div class="org-card-name-row">`
        + `<h3 class="org-card-title">${esc(o.name)}</h3>`
        + `<span class="org-meta-pill mono" title="${esc(t('org.idLabel'))}">${esc(o.id)}</span>`
        + `${o.code ? `<span class="org-meta-pill mono">${esc(t('org.codeLabel', { code: o.code }))}</span>` : ''}`
        + `</div><div class="org-card-stats">${esc(t('org.headcountLine', { n: emps.length }))}</div></div>`
        + `<div class="org-card-actions">`
        + `<button class="btn small" data-act="org-new-team" data-org="${esc(o.id)}">${esc(t('org.newTeam'))}</button>`
        + `<button class="btn small" data-act="org-new-employee" data-org="${esc(o.id)}">${esc(t('org.newEmployeeHere'))}</button>`
        + `</div></header>`
        + `<div class="org-card-body">${sections}${noTeams}</div>`
        + `</article>`;
    }
    el.innerHTML = html;
    restoreEmployeeProfile();
  }

  async function loadOrg() {
    const el = $('orgBody');
    try {
      await refreshChatPrincipal();
      const [o, rtRes, skillRes, chatEmployees] = await Promise.all([
        api('GET', '/api/v1/org/organizations'),
        api('GET', '/api/v1/apollo/runtimes').catch(() => null),
        api('GET', '/api/v1/org/skill-catalog').catch(() => null),
        state.chatPrincipal ? principalApi('GET', '/api/v1/chat/employees').catch(() => null) : Promise.resolve(null),
      ]);
      const organizations = o.organizations || [];
      /**
       * @type {any[]}
       */
const teams = [];
      /**
       * @type {any[]}
       */
const employees = [];
      for (const org of organizations) {
        const q = '?organizationId=' + encodeURIComponent(org.id);
        const [tRes, eRes] = await Promise.all([
          api('GET', '/api/v1/org/teams' + q),
          api('GET', '/api/v1/org/employees' + q),
        ]);
        teams.push(...((tRes && tRes.teams) || []));
        employees.push(...((eRes && eRes.employees) || []));
      }
      const chatEmployeeMap = new Map((((chatEmployees && chatEmployees.employees) || [])).map(/** @param {any} employee */ employee => [employee.id, employee]));
      for (const employee of employees) {
        if (employee.type !== 'human') continue;
        const chatEmployee = chatEmployeeMap.get(employee.id);
        employee.chatBinding = chatEmployee ? (chatEmployee.bindingPrincipalId ? 'bound' : 'unbound') : 'unknown';
      }
      state.orgOrgs = organizations;
      state.orgTeams = teams;
      state.orgEmployees = employees;
      state.orgRuntimes = (rtRes && rtRes.runtimes) || [];
      state.orgSkillCatalog = (skillRes && skillRes.skills) || [];
      renderOrg({ organizations, teams, employees });
      await loadMentorships();
      await consumeOrgEmployeeFixTarget();
      return true;
    } catch (/** @type {any} */ e) {
      el.innerHTML = emptyRow(t('org.loadFailed', { msg: e.message }));
      if (state.orgEmployeeFixTarget) {
        state.orgEmployeeFixTarget = null;
        toast(t('chat.orgTask.precheck.fixEmployeeUnavailable'), 'bad');
      }
      return false;
    }
  }

  // ===== 运行时（Agent Harness）：本机发现 + 基于它建角色（agent employee） =====
  /**
   * @type {any[]}
   */
let rtRuntimes = [];
  /**
   * @type {any[]}
   */
let rtOrganizations = [];
  /**
   * @type {any[]}
   */
let rtTeams = [];
  /**
   * @type {any[]}
   */
let rtEmployees = [];
  /**
   * @type {Record<string, any> | null | undefined}
   */
let rtSelected = null;

  /**
   * @param {any} [runtimeId]
   */
function rolesOfRuntime(runtimeId) {
    return rtEmployees.filter(e => e.type === 'agent' && e.profile && e.profile.runtimeId === runtimeId);
  }

  async function loadRuntimes() {
    const el = $('runtimesBody');
    try {
      const [rtData, orgData] = await Promise.all([
        api('GET', '/api/v1/apollo/runtimes'),
        api('GET', '/api/v1/org/organizations'),
      ]);
      rtRuntimes = (rtData && rtData.runtimes) || [];
      rtOrganizations = (orgData && orgData.organizations) || [];
      rtTeams = [];
      rtEmployees = [];
      for (const org of rtOrganizations) {
        const q = '?organizationId=' + encodeURIComponent(org.id);
        const [tRes, eRes] = await Promise.all([
          api('GET', '/api/v1/org/teams' + q),
          api('GET', '/api/v1/org/employees' + q),
        ]);
        rtTeams.push(...((tRes && tRes.teams) || []));
        rtEmployees.push(...((eRes && eRes.employees) || []));
      }
      renderRtOrgOptions();
      renderRuntimes();
    } catch (/** @type {any} */ e) {
      if (e.status === 404) { el.innerHTML = emptyRow(t('rt.noRuntimes')); return; }
      throw e;
    }
  }

  function renderRtOrgOptions() {
    const prev = $('rtOrg').value;
    $('rtOrg').innerHTML = rtOrganizations
      .map(o => '<option value="' + esc(o.id) + '">' + esc(o.name) + ' (' + esc(o.id) + ')</option>')
      .join('');
    if (prev && [...$('rtOrg').options].some(opt => opt.value === prev)) $('rtOrg').value = prev;
    renderRtTeamOptions();
  }

  function renderRtTeamOptions() {
    const orgId = $('rtOrg').value;
    /**
     * @type {any[]}
     */
const teams = rtTeams.filter(tm => tm.organizationId === orgId);
    $('rtTeam').innerHTML = teams
      .map(tm => '<option value="' + esc(tm.id) + '">' + esc(tm.name) + '</option>')
      .join('');
  }

  function renderRuntimes() {
    const el = $('runtimesBody');
    if (!rtRuntimes.length) { el.innerHTML = emptyRow(t('rt.empty')); return; }
    let rows = '<table><colgroup><col style="width:18%"><col style="width:18%"><col style="width:18%"><col style="width:8%"><col style="width:38%"></colgroup><tr><th>' + esc(t('rt.col.name')) + '</th><th>' + esc(t('rt.col.version')) + '</th><th>' + esc(t('rt.col.status')) + '</th><th>' + esc(t('rt.col.roles')) + '</th><th>' + esc(t('col.actions')) + '</th></tr>';
    for (const r of rtRuntimes) {
      const n = rolesOfRuntime(r.id).length;
      const status = r.detected
        ? badge(t('rt.installed'), 'ok') + ' ' + badge(t('rt.builtIn'), 'ok')
        : badge(t('rt.notInstalled'), 'bad');
      const version = r.version ? '<span class="mono">' + esc(r.version) + '</span>' : '—';
      /** @type {any} */
      const sel = rtSelected === r.id ? ' class="branch-ok"' : '';
      rows += '<tr' + sel + '><td class="mono">' + esc(r.id) + '<div class="rt-name-sub">' + esc(r.name) + '</div></td><td class="rt-version">' + version + '</td><td class="rt-status-cell">' + status + '</td><td class="mono">' + n + '</td><td><button class="btn small" data-act="rt-select" data-id="' + esc(r.id) + '">' + esc(t('rt.viewRoles')) + '</button></td></tr>';
    }
    rows += '</table>';
    el.innerHTML = rows;
  }

  /**
   * @param {any} [employees]
   */
function renderRuntimeProfiles(employees) {
    const el = $('rtProfilesBody');
    if (!employees.length) { el.innerHTML = emptyRow(t('rt.noRoles')); return; }
    let rows = '<table><colgroup><col style="width:18%"><col style="width:18%"><col style="width:30%"><col style="width:34%"></colgroup><tr><th>' + esc(t('rt.col.role')) + '</th><th>' + esc(t('rt.col.id')) + '</th><th>' + esc(t('rt.col.team')) + '</th><th>' + esc(t('rt.col.prompt')) + '</th></tr>';
    for (const e of employees) {
      const profile = e.profile || {};
      const team = rtTeams.find(tm => tm.id === e.teamId);
      const role = profile.role || e.name;
      const prompt = profile.systemPrompt || '';
      const shown = prompt ? (prompt.length > 60 ? prompt.slice(0, 60) + '…' : prompt) : '—';
      rows += '<tr><td>' + esc(role) + '</td><td class="mono">' + esc(e.staffId) + '</td><td style="font-size:12px">' + esc(team ? team.name : '—') + '</td><td style="font-size:12px">' + esc(shown) + '</td></tr>';
    }
    rows += '</table>';
    el.innerHTML = rows;
  }

  /**
   * @param {any} [id]
   */
function selectRuntime(id) {
    rtSelected = id;
    renderRuntimes();
    const runtime = rtRuntimes.find(r => r.id === id);
    /**
     * @type {any[]}
     */
const employees = rolesOfRuntime(id);
    $('rtProfilesTitle').textContent = '@' + id + ' · ' + (runtime ? runtime.name : '') + ' · ' + t('rt.rolesOf', { n: employees.length });
    $('rtProfilesPanel').hidden = false;
    $('rtCreatePanel').hidden = false;
    renderRuntimeProfiles(employees);
  }

  async function createRuntimeProfile() {
    const name = $('rtName').value.trim();
    const role = $('rtDesc').value.trim();
    const prompt = $('rtPrompt').value.trim();
    const organizationId = $('rtOrg').value;
    const teamId = $('rtTeam').value;
    if (!rtSelected) { toast(t('rt.pickRuntime'), 'bad'); return; }
    if (!name) { toast(t('rt.needName'), 'bad'); return; }
    if (!organizationId || !teamId) { toast(t('rt.needTeam'), 'bad'); return; }
    /** @type {Record<string, any>} */
    const profile = { runtimeId: rtSelected };
    if (role) profile.role = role;
    if (prompt) profile.systemPrompt = prompt;
    /** @type {Record<string, any>} */
    const body = { organizationId, teamId, name, type: 'agent', profile };
    const btn = $('btnRtCreate');
    btn.disabled = true;
    try {
      await api('POST', '/api/v1/org/employees', body);
      $('rtName').value = ''; $('rtDesc').value = ''; $('rtPrompt').value = '';
      toast(t('rt.created', { name: name }), 'ok');
      await loadRuntimes();
      selectRuntime(rtSelected);
    } catch (/** @type {any} */ e) {
      toast(t('rt.createFailed', { msg: e.message }), 'bad');
    } finally {
      btn.disabled = false;
    }
  }

  // ===== 带教台账（E2.5：技能 provider 认证面；原上岗四闸已随 P3-10 退役） =====
  // The ledger refuses teach/assess/dismiss once a record leaves 'teaching'
  // (requireOpen in src/skills/mentor.ts), so those controls are only rendered
  // while it is open - a button the runtime would reject is not offered.
  async function loadMentorships() {
    const status = $('mtStatus') ? $('mtStatus').value : '';
    const path = '/api/mentorships' + (status ? '?status=' + encodeURIComponent(status) : '');
    try {
      renderMentorships(await api('GET', path));
    } catch (/** @type {any} */ e) {
      $('mtBody').innerHTML = emptyRow(t('mt.loadFailed', { msg: e.message }));
      $('mtCount').textContent = '';
      state.mtList = [];
    }
  }

  /**
   * @param {any} [status]
   */
function mtBadge(status) {
    const cls = status === 'certified' ? 'ok' : status === 'teaching' ? 'warn' : status === 'failed' ? 'bad' : '';
    return badge(tl('mt.status.' + status, status), cls);
  }

  /**
   * @param {any} [data]
   */
function renderMentorships(data) {
    const el = $('mtBody');
    const list = (data && data.mentorships) || [];
    state.mtList = list;
    $('mtCount').textContent = list.length ? t('mt.count', { n: list.length }) : '';
    if (!list.length) { el.innerHTML = emptyRow(t('mt.empty')); return; }
    let html = '<table><tr><th>' + esc(t('mt.colRecord')) + '</th><th>' + esc(t('mt.colPair')) + '</th><th>'
      + esc(t('mt.colStatus')) + '</th><th>' + esc(t('mt.colProgress')) + '</th><th>' + esc(t('mt.colActions')) + '</th></tr>';
    for (const m of list) {
      const progress = (m.lessons || []).length ? t('mt.lessonsN', { n: m.lessons.length }) : t('mt.noLessons');
      const scored = (m.checks || []).length ? ' · ' + t('mt.colScore') + ' ' + Number(m.score || 0).toFixed(2) : '';
      const actions = m.status === 'teaching'
        ? '<button class="btn small" data-act="mt-lesson" data-id="' + esc(m.id) + '">' + esc(t('mt.lesson')) + '</button> '
          + '<button class="btn small primary" data-act="mt-assess" data-id="' + esc(m.id) + '">' + esc(t('mt.assess')) + '</button> '
          + '<button class="btn small danger" data-act="mt-dismiss" data-id="' + esc(m.id) + '">' + esc(t('mt.dismiss')) + '</button>'
        : m.status === 'certified'
          ? '<span style="font-size:12px;color:var(--text-3)">' + esc(t('mt.certifiedHint')) + '</span>'
          : '';
      html += '<tr><td class="mono">' + esc(m.skillId) + (m.version ? '@' + esc(m.version) : '') + '</td>'
        + '<td class="mono">' + esc(m.mentorId) + ' → ' + esc(m.learnerId) + '</td>'
        + '<td>' + mtBadge(m.status) + '</td><td>' + esc(progress) + esc(scored) + '</td><td><div class="table-actions">' + actions + '</div></td></tr>';
    }
    el.innerHTML = html + '</table>';
  }

  // An unrecognised verdict rejects the whole submission rather than defaulting
  // to "failed": a silent false would land in the ledger and drive certification.
  const MT_PASS = /^(?:pass|passed|yes|y|true)$/i;
  const MT_FAIL = /^(?:fail|failed|no|n|false)$/i;

  /**
   * @param {any} [raw]
   */
function parseMentorLessons(raw) {
    return String(raw || '').split('\n')
      .map(line => line.split('|').map(part => part.trim()))
      .filter(parts => parts.length > 0 && !!parts[0])
      .map(parts => (parts[1] ? { topic: parts[0], ref: parts[1] } : { topic: parts[0] }));
  }

  /**
   * @param {any} [raw]
   */
function parseMentorChecks(raw) {
    const checks = [];
    for (const line of String(raw || '').split('\n')) {
      if (!line.trim()) continue;
      const parts = line.split('|').map(part => part.trim());
      const score = Number(parts[2]);
      if (parts.length < 3 || !parts[0] || !Number.isFinite(score) || score < 0 || score > 1) return { checks: [], bad: line };
      const verdict = MT_PASS.test(parts[1] || '') ? true : MT_FAIL.test(parts[1] || '') ? false : null;
      if (verdict === null) return { checks: [], bad: line };
      checks.push({ criterion: parts[0], passed: verdict, score });
    }
    return { checks, bad: null };
  }

  // ===== 目录：技能生命周期 + 连接器可驱动面（声明/握手/调用） =====
  /**
   * @param {any} [skills]
   */
function renderSkills(skills) {
    const el = $('catalogSkillsBody');
    const filter = ($('catSkillStatus') && $('catSkillStatus').value) || '';
    /**
     * @type {any[]}
     */
const all = skills || [];
    const list = filter ? all.filter(s => s.status === filter) : all;
    const countEl = $('catSkillCount');
    if (countEl) countEl.textContent = t('catalog.count', { total: all.length }) + (filter ? t('catalog.showing', { n: list.length }) : '');
    if (!list.length) { el.innerHTML = emptyRow(filter ? t('catalog.noneWithState', { status: filter }) : t('catalog.empty')); return; }
    let rows = '<table><colgroup><col style="width:22%"><col style="width:9%"><col style="width:10%"><col style="width:10%"><col style="width:19%"><col style="width:15%"><col style="width:15%"></colgroup><tr><th>' + esc(t('col.skill')) + '</th><th>' + esc(t('col.version')) + '</th><th>' + esc(t('col.domain')) + '</th><th>' + esc(t('col.status')) + '</th><th>' + esc(t('col.provider')) + '</th><th>' + esc(t('col.perms')) + '</th><th>' + esc(t('col.actions')) + '</th></tr>';
    for (const s of list) {
      const stCls = s.status === 'active' ? 'ok' : s.status === 'deprecated' ? 'warn' : '';
      rows += `<tr>
        <td class="mono">${esc(s.id)}<div class="hint" style="font-family:inherit">${esc(s.name || '')}</div></td>
        <td class="mono">${esc(s.version)}</td>
        <td>${esc(s.domain || '—')}</td>
        <td>${badge(s.status, stCls)}</td>
        <td class="mono" style="font-size:12px">${esc((s.providedBy || []).join(', ') || '—')}</td>
        <td style="font-size:12px">${esc((s.permissions || []).join(', ') || '—')}</td>
        <td><div class="table-actions">${skillActions(s)}<button class="btn small" data-read="skill-versions" data-id="${esc(s.id)}">${esc(t('skill.versions'))}</button></div></td>
      </tr>`;
    }
    el.innerHTML = rows + '</table>';
  }

  // 方案 B 技能治理：按状态给操作（deprecated 不可装，uninstalled 可重装，harden 只收窄）。
  /**
   * @param {any} [s]
   */
function skillActions(s) {
    const id = esc(s.id), v = esc(s.version);
    const btn = /** @param {any} [act] @param {any} [label] @param {any} [cls] */ (act, label, cls) => `<button class="btn small${cls ? ' ' + cls : ''}" data-act="${act}" data-id="${id}" data-version="${v}">${esc(label)}</button>`;
    if (s.status === 'active') return `${btn('skill-harden', t('skill.action.harden'))}${btn('skill-deprecate', t('skill.action.deprecate'), 'danger')}`;
    if (s.status === 'deprecated') return btn('skill-uninstall', t('skill.action.uninstall'), 'danger');
    return btn('skill-install', t('skill.action.install'));
  }

  /**
   * @param {any} [list]
   */
function renderConnectors(list) {
    const el = $('catalogConnectorsBody');
    if (!list.length) { el.innerHTML = emptyRow(t('conn2.none')); return; }
    let rows = '<table><colgroup><col style="width:22%"><col style="width:10%"><col style="width:30%"><col style="width:16%"><col style="width:8%"><col style="width:14%"></colgroup><tr><th>' + esc(t('col.connector')) + '</th><th>' + esc(t('col.status')) + '</th><th>' + esc(t('col.transport')) + '</th><th>' + esc(t('col.caps')) + '</th><th>' + esc(t('col.token')) + '</th><th>' + esc(t('col.actions')) + '</th></tr>';
    for (const c of list) {
      const stCls = c.status === 'connected' ? 'ok' : c.status === 'revoked' ? 'bad' : 'warn';
      const endpoint = c.endpoint || (c.transport && c.transport.endpoint) || '';
      const transport = c.command
        ? 'stdio: ' + c.command + ((c.args && c.args.length) ? ' ' + c.args.join(' ') : '')
        : (endpoint ? 'http: ' + endpoint : '—');
      const caps = c.capabilities
        ? t('conn2.caps', { tools: (c.capabilities.tools || []).length, resources: (c.capabilities.resources || []).length, prompts: (c.capabilities.prompts || []).length })
        : '—';
      const actions = [];
      if (c.status === 'declared') {
        actions.push('<button class="btn small" data-act="connector-connect" data-id="' + esc(c.id) + '">' + esc(t('connector.connect')) + '</button>');
        actions.push('<button class="btn small danger" data-act="connector-revoke" data-id="' + esc(c.id) + '">' + esc(t('connector.revoke')) + '</button>');
      } else if (c.status === 'connected') {
        actions.push('<button class="btn small primary" data-act="connector-call" data-id="' + esc(c.id) + '">' + esc(t('connector.call')) + '</button>');
        actions.push('<button class="btn small danger" data-act="connector-revoke" data-id="' + esc(c.id) + '">' + esc(t('connector.revoke')) + '</button>');
      }
      rows += `<tr>
        <td class="mono">${esc(c.name)}<div class="hint" style="font-family:inherit">${esc(c.id)}</div></td>
        <td>${badge(c.status, stCls)}</td>
        <td class="mono" style="font-size:12px;word-break:break-all">${esc(transport)}</td>
        <td style="font-size:12px">${esc(caps)}</td>
        <td>${c.hasToken ? badge(t('conn2.tokenSet'), 'ok') : badge(t('conn2.tokenNone'), 'warn')}</td>
        <td><div class="table-actions">${actions.join('')}</div></td>
      </tr>`;
    }
    el.innerHTML = rows + '</table>';
  }

  async function loadCatalog() {
    const [skillsRes, connRes] = await Promise.allSettled([
      api('GET', '/api/skills'),
      api('GET', '/api/connectors'),
    ]);
    if (skillsRes.status === 'fulfilled') {
      state.skillsCache = (skillsRes.value && skillsRes.value.skills) || [];
      renderSkills(state.skillsCache);
    } else {
      const e = skillsRes.reason || {};
      $('catalogSkillsBody').innerHTML = emptyRow(e.status === 404 ? t('catalog.noSkillRegistry') : t('catalog.skillLoadFailed', { msg: e.message || e }));
    }
    if (connRes.status === 'fulfilled') {
      state.connectorsCache = (connRes.value && connRes.value.connectors) || [];
      renderConnectors(state.connectorsCache);
    } else {
      const e = connRes.reason || {};
      $('catalogConnectorsBody').innerHTML = emptyRow(e.status === 404 ? t('conn2.noRegistry') : t('conn2.loadFailed', { msg: e.message || e }));
    }
  }

  // ===== 决策回放（作战室，E1.6 只读 text；损坏记录/未装配时静默隐藏） =====
  /**
   * @param {any} [id]
   */
async function loadReplay(id) {
    const panel = $('replayPanel');
    const body = $('replayBody');
    if (!panel || !body) return;
    let text;
    try {
      text = await apiText('GET', '/api/intents/' + encodeURIComponent(id) + '/replay?format=text');
    } catch (/** @type {any} */ e) {
      panel.hidden = true; // 404（未装配 orchestrator / 未知意图）/ 500（损坏记录 fail-loud）：不展示半截。
      return;
    }
    if (!text || !text.trim()) { panel.hidden = true; return; }
    panel.hidden = false;
    body.innerHTML = '<pre style="margin:0;white-space:pre-wrap;word-break:break-word;font-family:var(--mono);font-size:12px;line-height:1.55;color:var(--text-1)">' + esc(text) + '</pre>';
  }

  // ===== Trace 树（作战室，S6 只读投影；未知意图/留存出窗 404 静默隐藏） =====
  /**
   * @param {any} [id]
   */
async function loadTrace(id) {
    const panel = $('tracePanel');
    const body = $('traceBody');
    if (!panel || !body) return;
    let tree;
    try {
      tree = await api('GET', '/api/intents/' + encodeURIComponent(id) + '/trace');
    } catch (/** @type {any} */ e) {
      // 404（未知意图 / 留存出窗）：树的事实随缓冲区一起没了，猜一棵空树比不显示更坏。
      panel.hidden = true;
      return;
    }
    const spans = (tree && tree.spans) || [];
    if (!tree || !tree.root || !spans.length) { panel.hidden = true; return; }
    panel.hidden = false;
    /** @type {Record<string, any>} */
    const kindCls = { intent: 'info', branch: '', 'dag-node': 'warn', decide: 'ok' };
    const spanRow = /** @param {any} [s] */ s => {
      const evts = (s.events || []).map(/** @param {any} [ev] */ ev => `<span class="st" title="${esc(ev.detail || '')}">${esc(ev.kind)} · ${fmtTime(ev.at)}</span>`).join(' ');
      return `<tr>
        <td class="mono" style="font-size:12px">${esc(s.spanId)}${s.spanId === tree.root.spanId ? ' ' + badge(t('trace.root'), 'ok') : ''}</td>
        <td>${badge(s.kind, kindCls[s.kind] || '')}</td>
        <td class="mono">${esc(s.executor || '—')}</td>
        <td class="mono">${esc(s.skill || '—')}</td>
        <td class="mono">${esc(s.dataDomain || '—')}</td>
        <td class="mono" style="font-size:12px">${fmtTime(s.startedAt)} → ${s.endedAt ? fmtTime(s.endedAt) : t('trace.open')}</td>
        <td>${s.outcome ? badge(s.outcome, statusClass(s.outcome)) : '—'}</td>
        <td style="font-size:12px">${evts || '<span style="color:var(--text-3)">' + esc(t('trace.noEvents')) + '</span>'}</td>
      </tr>`;
    };
    let html = '<div style="font-size:12px;color:var(--text-2);margin-bottom:6px"><span class="mono">' + esc(tree.traceId) + '</span> · ' + esc(t('trace.spanCount', { n: spans.length })) + '</div>';
    html += '<table><colgroup><col style="width:16%"><col style="width:9%"><col style="width:11%"><col style="width:10%"><col style="width:10%"><col style="width:17%"><col style="width:9%"><col style="width:18%"></colgroup><tr><th>' + esc(t('trace.span')) + '</th><th>' + esc(t('col.kind')) + '</th><th>' + esc(t('col.agent')) + '</th><th>' + esc(t('col.skill')) + '</th><th>' + esc(t('col.domain')) + '</th><th>' + esc(t('trace.time')) + '</th><th>' + esc(t('col.result')) + '</th><th>' + esc(t('trace.events')) + '</th></tr>' + spans.map(spanRow).join('') + '</table>';
    body.innerHTML = html;
  }

  // ===== 最近意图 =====
  function loadRecent() {
    try {
      const raw = localStorage.getItem(LS_RECENT);
      const arr = raw ? JSON.parse(raw) : [];
      return Array.isArray(arr) ? arr.slice(0, 12) : [];
    } catch { return []; }
  }
  function saveRecent() {
    try { localStorage.setItem(LS_RECENT, JSON.stringify(state.recent.slice(0, 12))); } catch { /* noop */ }
  }
  /**
   * @param {any} [id]
   * @param {any} [skill]
   * @param {any} [status]
   */
function rememberIntent(id, skill, status) {
    state.recent = [{ id, skill: skill || '?', status: status || 'dispatched', at: new Date().toISOString() }, ...state.recent.filter(/** @param {any} [r] */ r => r.id !== id)].slice(0, 12);
    saveRecent();
  }

  function renderRecent() {
    const el = $('recentBody');
    if (!state.recent.length) { el.innerHTML = emptyRow(t('recent.empty')); return; }
    let rows = '<table><colgroup><col style="width:26%"><col style="width:20%"><col style="width:16%"><col style="width:22%"><col style="width:16%"></colgroup><tr><th>' + esc(t('col.intentId')) + '</th><th>' + esc(t('col.skill')) + '</th><th>' + esc(t('col.status')) + '</th><th>' + esc(t('col.time')) + '</th><th>' + esc(t('col.actions')) + '</th></tr>';
    for (const r of state.recent) {
      const cls = /fail/.test(r.status) ? 'bad' : /complet/.test(r.status) ? 'ok' : /needs-operator/.test(r.status) ? 'warn' : '';
      rows += `<tr>
        <td class="mono" style="font-size:12px">${esc(r.id)}</td>
        <td>${esc(r.skill)}</td>
        <td>${badge(r.status, cls)}</td>
        <td class="mono" style="font-size:12px">${fmtTime(r.at)}</td>
        <td><a href="#/intent/${encodeURIComponent(r.id)}">${esc(t('common.open'))}</a></td>
      </tr>`;
    }
    el.innerHTML = rows + '</table>';
  }

  // ===== 意图详情（作战室） =====
  /**
   * @param {any} [st]
   */
function statusClass(st) {
    if (/failed/.test(st)) return 'bad';
    if (/completed|approved/.test(st)) return 'ok';
    if (/needs-operator|partial|pending/.test(st)) return 'warn';
    return 'info';
  }

  /**
   * @param {any} [r]
   */
function renderIntent(r) {
    if (!r) {
      $('intentStatusBadge').textContent = t('intent.notFound');
      $('intentStatusBadge').className = 'st bad';
      $('intentMeta').innerHTML = emptyRow(t('intent.gone'));
      $('intentDecision').innerHTML = '';
      $('intentBranches').innerHTML = '';
      return;
    }
    // S15 V3: a terminal intent never streams, and a page opened after the fact
    // gets the stored snapshot instead of the live spine - fold that so this panel
    // describes what is settled rather than sitting empty next to a finished run.
    if (!state.stream || state.stream.order.length === 0) {
      state.stream = foldStreamEvent(emptyStreamState(), 'intent', r);
      renderStream();
    }
    $('intentIdLabel').textContent = r.intentId + ' · runId ' + (r.runId || '—');
    const st = r.status || 'unknown';
    $('intentStatusBadge').textContent = st;
    $('intentStatusBadge').className = 'st ' + statusClass(st);
    const terminal = st === 'completed' || st === 'failed' || st === 'canceled';
    $('btnCancelIntent').disabled = terminal;
    $('btnCancelIntent').textContent = terminal ? t('intent.settled') : t('intent.cancel');

    const kv = /** @param {any} [k] @param {any} [v] */ (k, v) => `<div class="k">${esc(k)}</div><div class="v">${v}</div>`;
    $('intentMeta').innerHTML = `<div class="kv">
      ${kv('intentId', esc(r.intentId))}
      ${kv('runId', esc(r.runId || '—'))}
      ${kv('skill', esc(r.skill || '—'))}
      ${kv('dataDomain', esc(r.dataDomain + (r.dataDomainId ? ' · ' + r.dataDomainId : '')))}
      ${kv('createdAt', fmtTime(r.createdAt))}
      ${kv('status', badge(st, statusClass(st)))}
      ${r.replayed ? kv('replayed', t('replay.true')) : ''}
    </div>`;

    // 决策块
    let dec = '';
    const d = r.decision;
    if (r.intentId) rememberIntent(r.intentId, r.skill || '?', r.status || 'dispatched');
    if (d) {
      dec += `<div style="margin-bottom:8px">${badge(t('dec.rule') + (d.rule || '—'), 'info')} ${d.conclusion ? badge(t('dec.conclusion'), 'ok') : badge(t('dec.noConclusion'), 'warn')}</div>`;
      if (d.conclusion) dec += `<div style="font-size:13px;margin-bottom:6px">${esc(t('dec.conclusionLine'))}<strong>${esc(d.conclusion)}</strong></div>`;
      dec += `<div style="font-size:12px;color:var(--text-2);margin-bottom:4px">${esc(t('dec.reasonLine'))}${esc(d.reason || '—')}</div>`;
      if (d.margin) dec += `<div style="font-size:12px;color:var(--text-2)">${esc(t('dec.marginLine'))}${esc(d.margin.winner)} ${d.margin.winnerCount}/${d.margin.total}</div>`;
      const ps = d.positions || [];
      if (ps.length) {
        dec += '<table style="margin-top:8px"><colgroup><col style="width:22%"><col style="width:20%"><col style="width:16%"><col style="width:42%"></colgroup><tr><th>' + esc(t('col.subject')) + '</th><th>' + esc(t('col.stance')) + '</th><th>' + esc(t('col.weight')) + '</th><th>' + esc(t('col.reason')) + '</th></tr>';
        for (const p of ps) {
          dec += `<tr><td class="mono">${esc(p.executor)}</td><td>${esc(p.stance)}</td><td class="num">${p.weight != null ? p.weight : '—'}</td><td style="font-size:12px">${esc(p.rationale || '—')}</td></tr>`;
        }
        dec += '</table>';
      }
    } else {
      dec = emptyRow(t('dec.none'));
    }
    // 冲突与仲裁
    const cs = r.conflicts || [];
    if (cs.length) {
      dec += '<div style="margin-top:10px;font-size:12px;color:var(--warn)">' + esc(t('dec.conflicts', { n: cs.length })) + '</div>';
      for (const c of cs) {
        const parties = (c.stances || []).map(/** @param {any} [s] */ s => `${esc(s.stance)}(${esc((s.executors || []).join('+') || '?')})`).join(' vs ');
        dec += `<div style="font-size:12px;color:var(--text-2);margin-top:4px">${esc(c.kind || 'split')} · ${parties || '—'}${c.summary ? ' · ' + esc(c.summary) : ''}<div style="font-size:12px;color:var(--text-3)">${esc(c.reason || '')}</div></div>`;
      }
    }
    if (r.operatorResolution) {
      const dr = r.operatorResolution;
      dec += `<div style="margin-top:10px;font-size:12px">${badge(t('dec.operatorDecided'), 'ok')} ${esc(t('dec.stanceLine', { stance: dr.stance }))}${dr.note ? ' · ' + esc(dr.note) : ''} · ${fmtTime(dr.decidedAt)}${dr.escalationId ? ' · ' + esc(dr.escalationId) : ''}</div>`;
    }
    if (r.backendArbitration) {
      const ba = r.backendArbitration;
      dec += `<div style="margin-top:10px;font-size:12px">${badge(t('dec.backend'), ba.concluded ? 'ok' : 'warn')} ${esc(ba.conclusion || '')}${ba.confidence != null ? t('dec.confidence') + Math.round(ba.confidence * 100) + '%' : ''}${ba.model ? ' · ' + esc(ba.model) : ''}</div>`;
    }
    if (r.judgeReview) {
      const jr = r.judgeReview;
      dec += `<div style="margin-top:10px;font-size:12px">${badge(t('dec.judge'), jr.escalated ? 'warn' : (jr.agreesWithRule ? 'ok' : 'info'))} ${jr.recommended ? t('dec.judgeRecommend') + esc(jr.recommended) + '"' : (jr.judged ? t('dec.judgeReviewed') : t('dec.judgeBelow'))}${jr.agreesWithRule ? t('dec.judgeAgree') : ''}${jr.confidence != null ? t('dec.confidence') + Math.round(jr.confidence * 100) + '%' : ''}${jr.model ? ' · ' + esc(jr.model) : ''}${jr.error ? ' · ' + esc(jr.error.code || jr.error.message || t('dec.judgeError')) : ''}</div>`;
    }
    $('intentDecision').innerHTML = dec;

    // 分支块
    const bs = r.branches || [];
    if (!bs.length) {
      $('intentBranches').innerHTML = emptyRow(t('branch.none'));
    } else {
      let rows = '<table><colgroup><col style="width:16%"><col style="width:12%"><col style="width:10%"><col style="width:14%"><col style="width:16%"><col style="width:32%"></colgroup><tr><th>' + esc(t('col.subject')) + '</th><th>' + esc(t('col.status')) + '</th><th>' + esc(t('col.result')) + '</th><th>' + esc(t('col.taskId')) + '</th><th>' + esc(t('col.timeout')) + '</th><th>' + esc(t('col.reason')) + '</th></tr>';
      for (const b of bs) {
        // state is a TaskState string, not an object ({ state: ... }); normalize
        // so a §7-cancelled branch renders as 已取消 instead of 失败.
        const stateName = b.state || (b.ok ? 'completed' : 'failed');
        const rowCls = b.ok ? 'branch-ok' : (stateName === 'running' || stateName === 'queued' || stateName === 'dispatched') ? 'branch-pending' : 'branch-bad';
        rows += `<tr class="${rowCls}">
          <td class="mono">${esc(b.executor)}</td>
          <td>${esc(taskStateLabel(stateName))}</td>
          <td>${b.ok ? badge('ok', 'ok') : badge('✗', 'bad')}</td>
          <td class="mono" style="font-size:12px">${esc(b.taskId || '—')}</td>
          <td>${b.timedOut ? badge(t('task.timed_out'), 'warn') : '—'}</td>
          <td style="font-size:12px">${esc(b.reason || '—')}</td>
        </tr>`;
      }
      $('intentBranches').innerHTML = rows + '</table>';
    }
  }

  /**
   * @param {any} [id]
   */
async function loadIntent(id) {
    if (!id) return;
    try {
      const r = await api('GET', '/api/intents/' + encodeURIComponent(id));
      renderIntent(r);
      if (r) rememberIntent(r.intentId || id, r.skill, r.status);
      setConn(true);
      loadDag(id); // S3 DAG 视图（非阻塞；非 DAG 意图静默隐藏）
      loadReplay(id); // E1.6 决策回放（未装配/损坏记录静默隐藏）
      loadTrace(id); // S6 Trace 树（未知意图/留存出窗静默隐藏）
      if (r && r.status !== 'completed' && r.status !== 'failed' && r.status !== 'canceled') {
        startSse(id);
      } else {
        stopSse();
        // Terminal intent: render one settled note, idempotently (the 10s poll
        // re-runs loadIntent and must not stack duplicates).
        const evtEl = $('intentEvents');
        if (evtEl) {
          // Only render the settled note when the SSE stream never did (e.g. the
          // intent settled before this page opened); a live stream already shows
          // branch-ended / intent-finished rows.
          if (!evtEl.dataset.settledNote && !evtEl.querySelector('li')) {
            evtEl.dataset.settledNote = '1';
            const li = document.createElement('li');
            li.innerHTML = `<span class="evt-time">${fmtTime(new Date().toISOString())}</span><span class="evt-mark finished"></span><span class="evt-body">${esc(t('sse.settled', { status: r.status }))}</span>`;
            evtEl.appendChild(li);
          }
        }
      }
    } catch (/** @type {any} */ e) {
      if (e.status === 404) {
        // Not settled yet (settled results only): follow it live over SSE; the
        // stream ends with intent-finished, at which point we re-fetch the full
        // snapshot and render the settled intent. A DAG root intent is not a
        // fan-out record either — GET /api/intents/:id/dag resolves it (S3).
        setConn(true);
        loadDag(id); // S3 DAG 视图（非阻塞；非 DAG 意图静默隐藏）
        loadTrace(id); // S6 Trace 树：进度事件在途即有，未结算也能投影
        $('replayPanel').hidden = true;
        $('intentStatusBadge').textContent = t('task.running');
        $('intentStatusBadge').className = 'st warn';
        $('intentIdLabel').textContent = id;
        $('intentMeta').innerHTML = '<div class="empty">' + esc(t('intent.connecting')) + '</div>';
        $('intentDecision').innerHTML = '';
        $('intentBranches').innerHTML = '';
        $('btnCancelIntent').disabled = false;
        $('btnCancelIntent').textContent = t('intent.cancel');
        startSse(id);
        return;
      }
      setConn(false);
      renderIntent(null);
      toast(t('intent.loadFailed', { msg: e.message }), 'bad');
    }
  }

  // ===== SSE 实时事件（fetch + ReadableStream，携带 Bearer） =====
  // SSE-POLICY-BEGIN
  // Reconnect policy kept as pure functions so the backoff/auth-failure
  // contract is testable without a DOM (tests/web-supervisor-sse.test.ts).
  /**
   * @param {any} [retries]
   */
function sseBackoffMs(retries) {
    return Math.min(30000, 2000 * Math.pow(2, retries));
  }
  /**
   * @param {any} [status]
   */
function sseNonRetryableStatus(status) {
    return status === 401 || status === 403;
  }
  // SSE-POLICY-END
  function stopSse() {
    if (state.sseReconnect) { clearTimeout(state.sseReconnect); state.sseReconnect = null; }
    if (state.sseAbort) { state.sseAbort.abort(); state.sseAbort = null; }
  }

  /**
   * @param {any} [evt]
   * @param {any} [payload]
   */
function appendSseEvent(evt, payload) {
    const el = $('intentEvents');
    if (!el) return;
    const now = fmtTime(new Date().toISOString());
    let mark = 'finished', head = esc(evt), detail = '';
    if (evt === 'branch-started') { mark = 'started'; head = esc(t('sse.branchStart', { executor: payload.executor || '?', skill: payload.skill || '' })); detail = 'runId ' + esc(payload.runId || '—'); }
    else if (evt === 'branch-ended') { mark = 'ended'; head = esc(t('sse.branchEnd', { executor: payload.executor || '?', outcome: payload.outcome || '' })); detail = payload.state ? 'state ' + esc(payload.state) : ''; }
    else if (evt === 'branch-diverted') { mark = 'diverted'; head = esc(t('sse.branchReroute', { from: payload.from || '?', to: payload.to || '?', skill: payload.skill || '' })); }
    else if (evt === 'intent-finished') { mark = 'finished'; head = esc(t('sse.intentEnd', { status: payload.status || '' })); }
    const li = document.createElement('li');
    li.innerHTML = `<span class="evt-time">${now}</span><span class="evt-mark ${mark}"></span><span class="evt-body">${head}${detail ? `<div class="evt-detail">${detail}</div>` : ''}</span>`;
    el.appendChild(li);
    el.scrollTop = el.scrollHeight;
  }

  /**
   * S15 V3 (design-streaming §3.3): the thinking-state view, folded from the
   * progress events the SSE channel already carries - no new endpoint, no new
   * runtime state. Branches are keyed by their branch runId (the spine's own
   * identity) and shown in first-sight order, which is the fan-out selection
   * order. A delta only ever updates a preview: the settled rows come from
   * branch-ended, so a preview can never be read as a conclusion.
   */
  function emptyStreamState() {
    return { order: [], byRun: {}, settledCount: 0, totalCount: 0, finished: null, diversions: [] };
  }

  /**
   * @param {any} [st]
   * @param {any} [run]
   * @param {any} [patch]
   */
function touchBranch(st, run, patch) {
    let b = st.byRun[run];
    if (b === undefined) {
      b = { run, executor: '?', skill: '', state: 'waiting', deltas: 0, preview: '' };
      st.byRun[run] = b;
      st.order.push(run);
    }
    for (const k of Object.keys(patch)) b[k] = patch[k];
    return b;
  }

  // The agent's own task state and the dispatch category are different facts, and
  // the whole point of this row is to keep them apart on screen: an agent that
  // says "my task failed" is not a branch that never completed.
  /**
   * @param {any} [p]
   */
function endedStreamState(p) {
    if (p.state === 'input-required') return 'blocked';
    if (p.state === 'canceled' || p.outcome === 'canceled') return 'canceled';
    if (p.outcome === 'timeout') return 'timeout';
    if (p.state === 'failed') return 'failedAgent';
    if (p.outcome === 'failed') return 'failedDispatch';
    return 'settled';
  }

  /**
   * @param {any} [st]
   * @param {any} [evt]
   * @param {any} [p]
   */
function foldStreamEvent(st, evt, p) {
    if (evt === 'branch-started') {
      touchBranch(st, p.runId, { executor: p.executor || '?', skill: p.skill || '', state: 'thinking' });
    } else if (evt === 'branch-delta') {
      const b = touchBranch(st, p.runId, { executor: p.executor || '?' });
      b.state = 'thinking';
      b.deltas += 1;
      b.preview = p.preview == null ? '' : String(p.preview);
    } else if (evt === 'branch-ended') {
      const b = touchBranch(st, p.runId, { executor: p.executor || '?' });
      b.state = endedStreamState(p);
      // The preview is superseded by the settled outcome; keeping it on screen
      // next to a conclusion is how a preview starts being read as one.
      b.preview = '';
    } else if (evt === 'branch-diverted') {
      // Diversion carries no runId (the branch was re-pointed before dispatch),
      // so it is reported as its own line instead of inventing a branch row.
      st.diversions.push({ from: p.from || '?', to: p.to || '?', skill: p.skill || '' });
    } else if (evt === 'intent-partial') {
      st.settledCount = Number(p.settledCount) || 0;
      st.totalCount = Number(p.totalCount) || 0;
    } else if (evt === 'intent-finished') {
      st.finished = p.status || '';
    } else if (evt === 'intent') {
      // A late subscriber gets the stored snapshot instead of the live spine; the
      // endpoint sends it as `event: intent`, so fold it or the panel would read
      // "no branches" about an intent that already finished.
      const branches = Array.isArray(p.branches) ? p.branches : [];
      for (const b of branches) {
        touchBranch(st, b.runId, {
          executor: b.executor || '?',
          state: b.ok ? 'settled' : endedStreamState({ state: b.state, outcome: b.outcome }),
        });
      }
      st.settledCount = branches.length;
      st.totalCount = branches.length;
      st.finished = p.status || '';
    }
    return st;
  }

  /**
   * @param {any} [b]
   */
function streamStateLabel(b) {
    if (b.state === 'thinking') return t('stream.thinking', { n: b.deltas });
    if (b.state === 'blocked') return t('stream.blocked');
    if (b.state === 'canceled') return t('stream.canceled');
    if (b.state === 'timeout') return t('stream.timeout');
    if (b.state === 'failedAgent') return t('stream.failedAgent');
    if (b.state === 'failedDispatch') return t('stream.failedDispatch');
    if (b.state === 'settled') return t('stream.settled');
    return t('stream.waiting');
  }

  /**
   * @param {any} [s]
   */
function streamRowClass(s) {
    if (s === 'thinking') return 's-thinking';
    if (s === 'settled') return 's-settled';
    if (s === 'blocked') return 's-blocked';
    if (s === 'failedAgent' || s === 'failedDispatch' || s === 'canceled' || s === 'timeout') return 's-failed';
    return '';
  }

  function renderStream() {
    const el = $('intentStream');
    if (!el) return;
    const st = state.stream || emptyStreamState();
    const settled = st.order.filter(/** @param {any} [r] */ r => st.byRun[r].state === 'settled').length;
    const ready = st.totalCount > 0 ? st.settledCount : settled;
    const total = st.totalCount > 0 ? st.totalCount : st.order.length;
    let head = '<div class="stream-head"><span class="stream-count">' + esc(t('stream.ready', { n: ready, m: total })) + '</span>';
    if (st.finished) head += '<span class="stream-count">' + esc(t('stream.done', { status: st.finished })) + '</span>';
    for (const d of st.diversions) {
      head += '<span class="stream-state">' + esc(d.from) + ' ' + esc(t('stream.diverted', { to: d.to })) + '</span>';
    }
    head += '</div>';
    if (st.order.length === 0) {
      el.innerHTML = head + '<div class="empty">' + esc(t('stream.empty')) + '</div>';
      return;
    }
    const rows = st.order.map(/** @param {any} [run] */ run => {
      const b = st.byRun[run];
      const preview = b.preview
        ? '<div class="stream-preview"><span class="stream-tag">' + esc(t('stream.previewTag')) + '</span>' + esc(b.preview.slice(0, 200)) + '</div>'
        : '';
      return '<div class="stream-row ' + streamRowClass(b.state) + '"><span class="stream-dot"></span><div class="stream-body">' +
        '<div><span class="stream-executor">' + esc(b.executor) + '</span> <span class="stream-state">' + esc(streamStateLabel(b)) + '</span>' +
        (b.skill ? ' <span class="stream-state">' + esc(b.skill) + '</span>' : '') + '</div>' + preview + '</div></div>';
    }).join('');
    el.innerHTML = head + '<div class="stream-list">' + rows + '</div>';
  }

  /**
   * @param {any} [id]
   */
async function startSse(id) {
    stopSse();
    state.stream = emptyStreamState();
    renderStream();
    const ac = new AbortController();
    state.sseAbort = ac;
    const evtEl = $('intentEvents');
    if (evtEl) { delete evtEl.dataset.settledNote; evtEl.innerHTML = '<div class="empty">' + esc(t('sse.connecting')) + '</div>'; }
    try {
      const res = await openSse('/api/intents/' + encodeURIComponent(id) + '/events', ac.signal);
      if (!res.ok || !res.body) {
        // 401/403 是配置问题，指数退避重连只会刷出同样的拒绝，直接停机提示。
        if (sseNonRetryableStatus(res.status)) {
          if (evtEl) evtEl.innerHTML = emptyRow(t('sse.authDenied', { status: res.status }));
          stopSse();
          return;
        }
        throw new Error('SSE ' + res.status);
      }
      // 成功收到响应头才清零退避计数，使连续断线时退避能持续累积到上限。
      state.sseRetries = 0;
      if (evtEl) evtEl.innerHTML = '<ul class="evt-list" style="max-height:360px;overflow:auto"></ul>';
      const reader = res.body.getReader();
      const dec = new TextDecoder();
      let buf = '';
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        buf += dec.decode(value, { stream: true });
        let idx;
        while ((idx = buf.indexOf('\n\n')) >= 0) {
          const block = buf.slice(0, idx);
          buf = buf.slice(idx + 2);
          if (block.startsWith(':')) continue;
          let evt = 'message', data = '';
          for (const line of block.split('\n')) {
            if (line.startsWith('event:')) evt = line.slice(6).trim();
            else if (line.startsWith('data:')) data += line.slice(5).trim();
          }
          if (!data) continue;
          let payload = {};
          try { payload = JSON.parse(data); } catch { continue; }
          appendSseEvent(evt, payload);
          if (state.stream) { foldStreamEvent(state.stream, evt, payload); renderStream(); }
          if (evt === 'intent-finished') {
            try {
              const r = await api('GET', '/api/intents/' + encodeURIComponent(id));
              renderIntent(r);
              if (r) rememberIntent(r.intentId || id, r.skill, r.status);
            } catch { /* 快照刷新失败不阻塞 */ }
            stopSse();
            return;
          }
          if (evt === 'branch-ended' || evt === 'branch-diverted') {
            try {
              const r = await api('GET', '/api/intents/' + encodeURIComponent(id));
              renderIntent(r);
              if (r) rememberIntent(r.intentId || id, r.skill, r.status);
            } catch { /* 增量刷新失败不阻塞 */ }
          }
        }
      }
    } catch (/** @type {any} */ e) {
      if (e && e.name === 'AbortError') return;
      // 断线自动重连：仅当页面仍停留在该意图且尚未终态时；指数退避，上限 30s。
      // 定时器持有句柄，stopSse/切视图可取消；计数只在成功收到响应头后清零，
      // 连续断线时退避 2s→4s→8s→…→30s 累积，而不是每次恒为 2s。
      const reconnect = () => {
        if (state.view !== 'intent' || state.intentId !== id) return;
        const backoff = sseBackoffMs(state.sseRetries || 0);
        state.sseRetries = (state.sseRetries || 0) + 1;
        state.sseReconnect = setTimeout(() => {
          state.sseReconnect = null;
          if (state.view === 'intent' && state.intentId === id) startSse(id);
        }, backoff);
      };
      if (evtEl && !evtEl.querySelector('li')) evtEl.innerHTML = evtEl.innerHTML || emptyRow(t('sse.broken', { msg: e.message }));
      if (state.view === 'intent' && state.intentId === id) {
        try {
          const r = await api('GET', '/api/intents/' + encodeURIComponent(id));
          renderIntent(r);
          if (r) rememberIntent(r.intentId || id, r.skill, r.status);
          if (r && r.status !== 'completed' && r.status !== 'failed' && r.status !== 'canceled') reconnect();
          else stopSse();
        } catch (/** @type {any} */ probeErr) {
          // 探测请求本身被鉴权拒绝时同样不可重试，避免 401/403 无限重连。
          if (sseNonRetryableStatus(probeErr && probeErr.status)) { stopSse(); return; }
          reconnect();
        }
      }
    }
  }

  async function cancelIntent() {
    const id = state.intentId;
    if (!id) return;
    if (!(await confirmDialog({ body: t('intent.cancelConfirm', { id }), danger: true }))) return;
    try {
      const r = await api('POST', '/api/intents/' + encodeURIComponent(id) + '/cancel');
      const results = (r && r.results) || [];
      const canceled = results.filter(/** @param {any} [x] */ x => x && x.canceled).length;
      if (canceled > 0) {
        toast(t('intent.canceled', { n: canceled, ids: id }), 'ok');
      } else {
        // All branches were already terminal when the cancel arrived.
        toast(t('intent.noActiveBranches'), 'warn');
      }
      stopSse();
      await loadIntent(id);
    } catch (/** @type {any} */ e) {
      toast(t('intent.cancelFailed', { msg: e.message }), 'bad');
    }
  }

  // ===== 监控渲染 =====
  /**
   * @param {any} [s]
   */
function renderState(s) {
    const el = $('stateBody');
    if (!s) { el.innerHTML = emptyRow(); return; }
    const c = s.counts || {};
    const bits = [];
    bits.push(badge(s.persistence && s.persistence.enabled ? t('state.persistOn') : t('state.persistOff'), s.persistence && s.persistence.enabled ? 'ok' : 'warn'));
    bits.push(badge(s.audit && s.audit.degraded ? t('state.auditDegraded') : t('state.auditOk'), s.audit && s.audit.degraded ? 'bad' : 'ok'));
    bits.push(badge(t('state.signature') + (s.operatorGrants ? s.operatorGrants.authority : '?'), 'info'));
    bits.push(badge('Agent ' + (c.executors || 0), c.executors ? 'ok' : ''));
    bits.push(badge(t('state.intents') + (c.intents || 0)));
    bits.push(badge(t('state.escalations') + (c.escalations || 0), c.escalations ? 'warn' : ''));
    bits.push(badge(t('state.skills') + (c.skills || 0)));
    bits.push(badge(t('state.domains') + (c.dataDomains || 0)));
    el.innerHTML = `<div style="display:flex;flex-wrap:wrap;gap:8px">${bits.join('')}</div>
      <div style="margin-top:10px;font-size:12px;color:var(--text-2);font-family:var(--mono)">
        keyId=${esc(s.rosterKey ? s.rosterKey.keyId : '—')} · source=${esc(s.rosterKey ? s.rosterKey.source : '—')}
      </div>`;
  }

  // 决策后端状态徽章（GET /api/decision；未装配则不渲染）。追加在内核状态之后，
  // renderState 每次轮询会先重置 stateBody，故此处 append 不会累积。
  /**
   * @param {any} [d]
   */
function renderDecision(d) {
    const el = $('stateBody');
    if (!el || !d) return;
    const head = d.configured
      ? badge(t('state.backend') + (d.kind || '?') + (d.model ? ' · ' + d.model : ''), 'ok')
      : badge(t('state.backendRulesOnly'), 'warn');
    const arb = d.arbitration || {};
    const judge = d.judge || {};
    const bits = [t('state.arbitration') + (arb.enabled ? t('common.on') : t('common.off')),
      'LLM-judge ' + (judge.enabled ? t('common.on') + (judge.threshold != null ? t('state.threshold', { value: judge.threshold }) : '') : t('common.off'))];
    const div = document.createElement('div');
    div.style.cssText = 'margin-top:8px;display:flex;flex-wrap:wrap;gap:8px;align-items:center';
    div.innerHTML = head + '<span class="hint" style="font-family:var(--mono)">' + esc(bits.join(' · ')) + '</span>';
    el.appendChild(div);

    // Hub L3/L4 test entry (only when the hub backend is active).
    if (d.kind === 'hub') {
      const panel = document.createElement('div');
      panel.style.cssText = 'margin-top:8px';
      panel.innerHTML =
        '<button class="btn small" id="btnHubTest" type="button">' + esc(t('hub.test')) + '</button>' +
        '<span class="hint" id="hubTestResult" style="margin-left:8px"></span>';
      el.appendChild(panel);
    }
  }

  // Event delegation: stateBody is re-rendered each poll, so bind once here.
  const stateBodyEl = $('stateBody');
  if (stateBodyEl) {
    stateBodyEl.addEventListener('click', (/** @type {any} */ ev) => {
      const target = ev.target;
      if (target && target.id === 'btnHubTest') runHubTest();
    });
  }

  // L3 ping + L4 probes for the three decision aliases; report in one line.
  async function runHubTest() {
    const out = $('hubTestResult');
    if (!out) return;
    out.textContent = t('common.loading');
    try {
      const ping = await api('GET', '/api/decision/ping');
      const aliases = ['noul', 'choice', 'score'];
      const probes = [];
      for (const alias of aliases) {
        try {
          const r = await api('POST', '/api/decision/test', { alias });
          probes.push(alias + ':' + (r.ok ? 'ok' : 'fail'));
        } catch {
          probes.push(alias + ':fail');
        }
      }
      const pingBit = 'L3 ' + (ping.ok ? 'ok' : 'fail') +
        (ping.revision != null ? '@' + ping.revision : '');
      out.textContent = pingBit + ' · L4 ' + probes.join(' ');
    } catch (/** @type {any} */ e) {
      out.textContent = 'L3 fail (' + (e && e.message ? e.message : e) + ')';
    }
  }

  /**
   * @param {any} [m]
   */
function renderChatMetrics(m) {
    const el = $('chatMetricsBody');
    if (!el) return;
    if (!m) { el.innerHTML = emptyRow(); return; }
    if (m.__error) { el.innerHTML = emptyRow(t('chatMetrics.failed', { msg: (m.__error && m.__error.message) || String(m.__error) })); return; }
    const cell = /** @param {any} [label] @param {any} [value] @param {any} [cls] @param {any} [sub] */ (label, value, cls, sub) => `<div class="metric"><div class="label">${label}</div><div class="value ${cls || ''}">${value}</div>${sub ? `<div class="sub">${sub}</div>` : ''}</div>`;
    const pct = /** @param {any} [v] */ v => v == null ? '—' : Math.round(v * 1000) / 10 + '%';
    const ms = /** @param {any} [v] */ v => v == null ? '—' : Math.round(v * 10) / 10 + 'ms';
    const inbox = m.inbox || {};
    const queue = m.queue || {};
    const triggers = m.triggers || {};
    const turns = m.turns || {};
    const delivery = m.humanMessages && m.humanMessages.deliveryLatency;
    const search = m.search;
    const upgrades = m.upgrades || {};
    el.innerHTML = `<div class="grid metrics">
      ${cell(t('chatMetrics.unread'), inbox.unreadTotal ?? 0, inbox.unreadTotal ? 'warn' : 'ok', t('chatMetrics.principals') + ' ' + (inbox.principalsWithUnread ?? 0))}
      ${cell(t('chatMetrics.queueDepth'), queue.depth ?? 0, queue.depth ? 'warn' : 'ok', t('chatMetrics.running') + ' ' + (queue.running ?? 0))}
      ${cell(t('chatMetrics.triggers'), triggers.total ?? 0, '', t('chatMetrics.triggerBreakdown', { manual: triggers.manual ?? 0, mention: triggers.mention ?? 0, reply: triggers.reply ?? 0 }))}
      ${cell(t('chatMetrics.turnFailure'), pct(turns.failureRate), (turns.failureRate || 0) > 0 ? 'bad' : '', t('chatMetrics.turnBreakdown', { completed: turns.completed ?? 0, failed: turns.failed ?? 0, interrupted: turns.interrupted ?? 0 }))}
      ${cell(t('chatMetrics.delivery'), ms(delivery && delivery.p95Ms), '', delivery ? t('chatMetrics.deliverySub', { count: delivery.count, avg: delivery.avgMs }) : '—')}
      ${cell(t('chatMetrics.search'), ms(search && search.p95Ms), '', search ? t('chatMetrics.searchSub', { count: search.count, p50: search.p50Ms }) : '—')}
      ${cell(t('chatMetrics.upgrades'), pct(upgrades.successRate), (upgrades.failed || 0) > 0 ? 'bad' : '', t('chatMetrics.upgradeBreakdown', { completed: upgrades.completed ?? 0, failed: upgrades.failed ?? 0, requested: upgrades.requested ?? 0, cancelled: upgrades.cancelled ?? 0 }))}
    </div>`;
  }

  /**
   * @param {any} [m]
   */
function renderMetrics(m) {
    const el = $('metricsBody');
    if (!m) { el.innerHTML = emptyRow(); return; }
    const cell = /** @param {any} [label] @param {any} [value] @param {any} [cls] @param {any} [sub] */ (label, value, cls, sub) => `<div class="metric"><div class="label">${label}</div><div class="value ${cls || ''}">${value}</div>${sub ? `<div class="sub">${sub}</div>` : ''}</div>`;
    el.innerHTML = `<div class="grid metrics">
      ${cell(t('metrics.inflight'), m.inFlight, m.inFlight ? 'warn' : 'ok')}
      ${cell(t('metrics.peak'), m.maxInFlight)}
      ${cell(t('metrics.queued'), m.queueDepth, m.queueDepth ? 'warn' : '')}
      ${cell(t('metrics.done'), m.completed, 'ok')}
      ${cell(t('metrics.failed'), m.failed, m.failed ? 'bad' : '')}
      ${cell(t('metrics.timeout'), m.timedOut, m.timedOut ? 'warn' : '')}
      ${cell(t('metrics.canceled'), m.canceled)}
    </div>`;
    const pv = m.perExecutor || {};
    const names = Object.keys(pv);
    if (names.length) {
      let rows = '<table><colgroup><col style="width:18%"><col style="width:14%"><col style="width:14%"><col style="width:14%"><col style="width:14%"><col style="width:26%"></colgroup><tr><th>' + esc(t('col.subject')) + '</th><th>' + esc(t('col.calls')) + '</th><th>' + esc(t('col.done')) + '</th><th>' + esc(t('col.failed')) + '</th><th>' + esc(t('col.failRate')) + '</th><th>' + esc(t('col.latency')) + '</th></tr>';
      for (const n of names) {
        const p = pv[n] || {};
        rows += `<tr><td class="mono">${esc(n)}</td><td class="num">${p.calls ?? 0}</td><td class="num">${p.completed ?? 0}</td><td class="num">${p.failed ?? 0}</td><td class="num">${p.failureRate != null ? Math.round(p.failureRate * 100) + '%' : '—'}</td><td class="mono">${p.latency ? p.latency.p50Ms + ' / ' + p.latency.p95Ms + 'ms' : '—'}</td></tr>`;
      }
      el.innerHTML += rows + '</table>';
    }
  }

  /**
   * @param {any} [r]
   */
function renderRoster(r) {
    const el = $('rosterBody');
    if (!r) { el.innerHTML = emptyRow(); return; }
    const entries = (r.snapshot && r.snapshot.entries) || [];
    if (!entries.length) { el.innerHTML = emptyRow(t('roster.empty')); return; }
    let rows = '<table><colgroup><col style="width:14%"><col style="width:10%"><col style="width:17%"><col style="width:10%"><col style="width:12%"><col style="width:17%"><col style="width:20%"></colgroup><tr><th>' + esc(t('col.subject')) + '</th><th>' + esc(t('col.domain')) + '</th><th>' + esc(t('col.skill')) + '</th><th>' + esc(t('col.status')) + '</th><th>' + esc(t('col.health')) + '</th><th>' + esc(t('col.registered')) + '</th><th>' + esc(t('col.governance')) + '</th></tr>';
    for (const e of entries) {
      const revoked = e.status === 'revoked';
      const status = revoked ? badge(t('roster.revoked'), 'bad') : badge('active', 'ok');
      const health = (e.health && e.health.status) || 'unknown';
      const hb = health === 'healthy' ? badge('healthy', 'ok') : health === 'sick' ? badge('sick', 'bad') : badge(health, 'warn');
      const gov = revoked
        ? `<button class="btn small" data-act="reinstate-executor" data-name="${esc(e.name)}">${esc(t('roster.restore'))}</button>`
        : `<button class="btn small danger" data-act="revoke-executor" data-name="${esc(e.name)}">${esc(t('roster.revoke'))}</button>`;
      rows += `<tr><td class="mono">${esc(e.name)}</td><td>${esc(e.domain)}</td><td>${esc((e.skills || []).map(/** @param {any} [s] */ s => s.id).join(', ') || '—')}</td><td>${status}</td><td>${hb}</td><td class="mono">${fmtTime(e.registeredAt)}</td><td>${gov}</td></tr>`;
    }
    el.innerHTML = rows + '</table>';
  }

  /**
   * @param {any} [decision]
   */
function auditClass(decision) {
    const d = String(decision || '');
    if (/refused|fail|error|reject|revok/i.test(d)) return 'bad';
    if (/complet|settl|approv|grant|accepted/i.test(d)) return 'ok';
    if (/escalat|pending|defer/i.test(d)) return 'warn';
    return '';
  }

  /**
   * @param {any} [a]
   */
function renderAudit(a) {
    const el = $('auditBody');
    if (!a) { el.innerHTML = emptyRow(); return; }
    const entries = a.entries || [];
    const kw = (state.auditFilter.keyword || '').trim().toLowerCase();
    const shown = kw ? entries.filter(/** @param {any} [e] */ e => [e.decision, e.executor, e.skill, e.detail, e.runId, e.dataDomain].some(v => String(v || '').toLowerCase().includes(kw))) : entries;
    const countEl = $('afCount');
    if (countEl) countEl.textContent = kw ? t('audit.countShown', { shown: shown.length, total: entries.length }) : t('audit.count', { n: entries.length });
    if (!shown.length) { el.innerHTML = emptyRow(kw ? t('audit.noMatch') : t('audit.empty')); return; }
    let html = '<ul class="timeline">';
    for (const e of shown) {
      const cls = auditClass(e.decision);
      html += `<li>
        <span class="tl-time">${fmtTime(e.ts)}</span>
        <span class="tl-mark ${cls}"></span>
        <span class="tl-body">
          <div class="tl-head">${esc(e.decision || 'event')} · ${esc(e.executor || '?')} · ${esc(e.skill || '')}</div>
          ${e.detail ? `<div class="tl-detail">${esc(e.detail)}</div>` : ''}
          <div class="tl-detail">runId=${esc(e.runId || '—')} · dataDomain=${esc(e.dataDomain || '—')}</div>
        </span>
      </li>`;
    }
    el.innerHTML = html + '</ul>';
  }

  // ===== 审计过滤（服务端 decision/executor + 前端关键字） =====
  /**
   * @param {any} [entries]
   */
function fillDecisionOptions(entries) {
    /** @type {any} */
    const sel = $('afDecision');
    if (!sel) return;
    const cur = state.auditFilter.decision;
    const seen = new Set();
    for (const e of entries) if (e.decision) seen.add(e.decision);
    const vals = Array.from(seen).sort();
    sel.innerHTML = '<option value="">' + esc(t('audit.allDecisions')) + '</option>' + vals.map(v => `<option value="${esc(v)}">${esc(v)}</option>`).join('');
    if (vals.includes(cur)) sel.value = cur;
  }

  async function loadAudit() {
    const f = state.auditFilter;
    const q = new URLSearchParams();
    q.set('limit', '50');
    if (f.decision) q.set('decision', f.decision);
    if (f.executor) q.set('executor', f.executor);
    const a = await api('GET', '/api/audit?' + q.toString());
    state.auditLast = a;
    fillDecisionOptions(a && a.entries || []);
    renderAudit(a);
  }

  /**
   * @param {any} [e]
   */
function auditErrorMessage(e) {
    if (e && e.status === 404) return t('audit.notEnabled');
    return t('audit.loadFailed', { msg: e && e.message ? e.message : String(e) });
  }

  function applyAuditFilter() {
    state.auditFilter.decision = $('afDecision') ? $('afDecision').value : '';
    state.auditFilter.executor = ($('afExecutor') ? $('afExecutor').value : '').trim();
    const kw = ($('afKeyword') ? $('afKeyword').value : '').trim();
    state.auditFilter.keyword = kw;
    loadAudit().catch(e => { $('auditBody').innerHTML = emptyRow(auditErrorMessage(e)); });
  }

  // ===== 并发趋势采样（前端 3s 环形缓冲，零内核改动） =====
  function sampleMetrics() {
    if (!state.conn.base || state.view !== 'monitor' || document.hidden) return;
    api('GET', '/api/metrics').then(m => {
      if (!m) return;
      state.trend.push({ t: m.capturedAt || new Date().toISOString(), inFlight: m.inFlight ?? 0, queueDepth: m.queueDepth ?? 0, maxInFlight: m.maxInFlight ?? 0 });
      if (state.trend.length > 40) state.trend.shift();
      renderTrend();
    }).catch(() => { /* 采样失败静默：主面板已有连接提示 */ });
  }

  function renderTrend() {
    const el = $('trendBody');
    if (!el) return;
    /**
     * @type {any[]}
     */
const pts = state.trend;
    if (!pts.length) { el.innerHTML = '<div class="empty">' + esc(t('trend.waiting')) + '</div>'; return; }
    const maxV = Math.max(1, ...pts.map(p => Math.max(p.inFlight, p.queueDepth)));
    const W = 300, H = 84, PAD = 4;
    const x = /** @param {any} [i] */ i => PAD + (W - PAD * 2) * (pts.length === 1 ? 0.5 : i / (pts.length - 1));
    const y = /** @param {any} [v] */ v => H - PAD - (H - PAD * 2) * (v / maxV);
    const line = /** @param {string} key */ key => pts.map((p, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(p[key]).toFixed(1)}`).join('');
    const last = pts[pts.length - 1];
    const svg = `<svg class="trend-svg" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" role="img" aria-label="${esc(t('trend.title'))}">
      <line x1="${PAD}" y1="${y(maxV)}" x2="${W - PAD}" y2="${y(maxV)}" stroke="var(--line)" stroke-dasharray="3 3"/>
      <path d="${line('inFlight')}" fill="none" stroke="var(--accent)" stroke-width="1.8"/>
      <path d="${line('queueDepth')}" fill="none" stroke="var(--warn)" stroke-width="1.4" stroke-dasharray="4 3"/>
    </svg>`;
    const leg = `<div class="trend-legend">
      <span class="lg"><i style="background:var(--accent)"></i>${esc(t('trend.inflight'))}<b>${last.inFlight}</b></span>
      <span class="lg"><i style="background:var(--warn)"></i>${esc(t('trend.queued'))}<b>${last.queueDepth}</b></span>
      <span class="lg peak">${esc(t('trend.peakInflight'))}<b>${last.maxInFlight}</b></span>
      <span class="lg peak">${esc(t('trend.samples'))}<b>${pts.length}</b></span>
    </div>`;
    el.innerHTML = `<div class="trend-wrap">${svg}${leg}</div>`;
  }

  // ===== 持久指标史（内核侧：随状态保存采点，跨重启可读） =====
  /**
   * @param {any} [payload]
   */
function renderHistory(payload) {
    const el = $('histBody');
    if (!el) return;
    const error = payload && payload.__error;
    if (error) {
      // A 404 is not a failure to report as one: the endpoint is only mounted
      // when the process was given a history file, and saying so is the answer.
      const unconfigured = error.status === 404;
      const key = unconfigured ? 'hist.unconfigured' : 'hist.failed';
      el.innerHTML = '<div class="hist-note' + (unconfigured ? '' : ' warn') + '">'
        + esc(unconfigured ? t(key) : t(key, { msg: error.message || String(error) })) + '</div>';
      return;
    }
    const rows = Array.isArray(payload) ? payload : [];
    if (rows.length === 0) { el.innerHTML = '<div class="hist-note">' + esc(t('hist.empty')) + '</div>'; return; }
    const first = rows[0];
    const last = rows[rows.length - 1];
    const delta = (last.finished ?? 0) - (first.finished ?? 0);
    const dir = delta > 0 ? 'up' : delta < 0 ? 'down' : 'flat';
    const glyph = delta > 0 ? '▲' : delta < 0 ? '▼' : '·';
    const cols = ['hist.colTime', 'hist.colInFlight', 'hist.colPeak', 'hist.colQueue', 'hist.colFinished', 'hist.colFailed'];
    let html = '<div class="hist-meta">' + esc(t('hist.count', { n: rows.length }))
      + ' · ' + esc(t('hist.range', { from: fmtTime(first.capturedAt), to: fmtTime(last.capturedAt) }))
      + ' · ' + esc(t('hist.finishedDelta'))
      + ' <b class="hist-trend ' + dir + '">' + glyph + ' ' + Math.abs(delta) + '</b></div>';
    html += '<table><tr>' + cols.map(c => '<th>' + esc(t(c)) + '</th>').join('') + '</tr>';
    for (const row of rows.slice(-8).reverse()) {
      html += '<tr><td>' + esc(fmtTime(row.capturedAt)) + '</td><td>' + esc(String(row.inFlight ?? 0)) + '</td><td>'
        + esc(String(row.maxInFlight ?? 0)) + '</td><td>' + esc(String(row.queueDepth ?? 0)) + '</td><td>'
        + esc(String(row.finished ?? 0)) + '</td><td>' + esc(String(row.failed ?? 0)) + '</td></tr>';
    }
    el.innerHTML = html + '</table>';
  }

  // E6.5: the cost gate's account. Three facts must stay distinct on this face —
  // the endpoint is not mounted, the gate is not configured, and the gate is
  // configured but has charged nothing.
  /**
   * @param {any} [payload]
   */
function renderCost(payload) {
    const el = $('costBody');
    if (!el) return;
    if (!payload) { el.innerHTML = '<div class="hist-note">' + esc(t('cost.unavailable')) + '</div>'; return; }
    const error = payload.__error;
    if (error) {
      const unmounted = error.status === 404;
      el.innerHTML = '<div class="hist-note' + (unmounted ? '' : ' warn') + '">'
        + esc(unmounted ? t('cost.unmounted') : t('cost.failed', { msg: error.message || String(error) })) + '</div>';
      return;
    }
    if (!payload.configured) {
      el.innerHTML = '<div class="hist-note">' + esc(t('cost.unconfigured')) + '</div>';
      return;
    }
    const limits = payload.limits || {};
    const totals = payload.totals || {};
    let html = '<div class="hist-meta">' + esc(t('cost.summary', {
      spent: totals.spent ?? 0,
      inFlight: totals.inFlightEstimate ?? 0,
      intents: totals.intents ?? 0,
      refusals: payload.refusals ?? 0,
      cap: limits.maxWindowCost === undefined ? t('cost.capNone') : String(limits.maxWindowCost),
      rate: limits.maxRatePerWindow === undefined ? t('cost.capNone') : String(limits.maxRatePerWindow),
    })) + '</div>';
    if (payload.truncated) html += '<div class="hist-note">' + esc(t('cost.truncated')) + '</div>';
    const rows = Array.isArray(payload.windows) ? payload.windows : [];
    if (rows.length === 0) {
      html += '<div class="hist-note">' + esc(t('cost.noWindows')) + '</div>';
    } else {
      const cols = ['cost.colIntent', 'cost.colSpent', 'cost.colInFlight', 'cost.colWindowEnds'];
      html += '<table><tr>' + cols.map(c => '<th>' + esc(t(c)) + '</th>').join('') + '</tr>';
      for (const row of rows.slice(0, 8)) {
        html += '<tr><td>' + esc(String(row.intentId ?? '')) + '</td><td>' + esc(String(row.spent ?? 0)) + '</td><td>'
          + esc(String(row.inFlightEstimate ?? 0)) + '</td><td>' + esc(fmtTime(new Date(row.windowEndsAt ?? 0).toISOString())) + '</td></tr>';
      }
      html += '</table>';
    }
    el.innerHTML = html;
  }

  // ===== 裁决徽标全局刷新（不渲染列表，任何视图可见待决数） =====
  function refreshEscBadge() {
    if (!state.conn.base || state.view === 'oversight') return;
    api('GET', '/api/escalations').then(d => {
      const list = d && d.escalations || [];
      const pending = list.filter(/** @param {any} [e] */ e => e.status === 'pending').length;
      state.escPending = pending;
      const b = $('escBadge');
      if (b) b.textContent = pending ? String(pending) : '';
    }).catch(() => { /* 徽标失败静默 */ });
  }

  /**
   * @param {any} [d]
   */
function renderDomains(d) {
    const el = $('domainsBody');
    if (!d) { el.innerHTML = emptyRow(); return; }
    const dataDomains = d.dataDomains || [];
    const grants = d.grants || [];
    const apDataDomain = $('apDataDomain');
    if (apDataDomain) {
      const prev = apDataDomain.value;
      apDataDomain.innerHTML = dataDomains.length
        ? dataDomains.map(/** @param {any} [r] */ r => `<option value="${esc(r.dataDomainId)}">${esc(r.dataDomainId)} (${esc(r.type)})</option>`).join('')
        : `<option value="">${esc(t('access.noDataDomain'))}</option>`;
      if (prev && dataDomains.some(/** @param {any} [r] */ r => r.dataDomainId === prev)) apDataDomain.value = prev;
    }
    let html = '';
    if (dataDomains.length) {
      html += '<table><colgroup><col style="width:22%"><col style="width:12%"><col style="width:10%"><col style="width:10%"><col style="width:46%"></colgroup><tr><th>' + esc(t('col.domainId')) + '</th><th>' + esc(t('col.type')) + '</th><th>' + esc(t('col.readonly')) + '</th><th>' + esc(t('col.entries')) + '</th><th>' + esc(t('col.summary')) + '</th></tr>';
      for (const r of dataDomains) {
        html += `<tr><td class="mono">${esc(r.dataDomainId)}</td><td>${esc(r.type)}</td><td>${r.readOnly ? t('domains.yes') : t('domains.no')}</td><td class="num">${r.itemCount ?? 0}</td><td class="mono" style="font-size:12px">${esc(r.contentDigest || '—')}</td></tr>`;
      }
      html += '</table>';
    } else {
      html += emptyRow(t('domains.empty'));
    }
    if (grants.length) {
      html += '<div style="margin-top:10px;font-size:12px;color:var(--text-2)">' + esc(t('domains.grantsTitle', { n: grants.length })) + '</div>';
      html += '<table style="margin-top:4px"><colgroup><col style="width:18%"><col style="width:24%"><col style="width:10%"><col style="width:14%"><col style="width:34%"></colgroup><tr><th>' + esc(t('col.subject')) + '</th><th>' + esc(t('col.domain')) + '</th><th>' + esc(t('col.level')) + '</th><th>' + esc(t('col.grantedBy')) + '</th><th>' + esc(t('col.reason')) + '</th></tr>';
      for (const g of grants) {
        html += `<tr><td class="mono">${esc(g.subject)}</td><td class="mono" style="font-size:12px">${esc(g.dataDomainId)}</td><td>${esc(g.access)}</td><td class="mono">${esc(g.grantedBy)}</td><td>${esc(g.reason || '—')}</td></tr>`;
      }
      html += '</table>';
    }
    el.innerHTML = html;
  }

  // ===== 裁决 =====

  /**
   * @param {any} [list]
   */
function renderEscalations(list) {
    const el = $('escBody');
    state.escList = list || [];
    const kind = state.escKindFilter || '';
    const shown = kind ? state.escList.filter(/** @param {any} [e] */ e => e.kind === kind) : state.escList;
    const pending = state.escList.filter(/** @param {any} [e] */ e => e.status === 'pending');
    state.escPending = pending.length;
    $('escBadge').textContent = pending.length ? String(pending.length) : '';
    $('escCount').textContent = state.escList.length
      ? t('esc.count', { total: state.escList.length, pending: pending.length }) + (kind ? ' · ' + escKindLabel(kind) : '')
      : '';
    if (!shown.length) { el.innerHTML = emptyRow(t('esc.empty')); return; }
    let html = '<table><colgroup><col style="width:15%"><col style="width:10%"><col style="width:12%"><col style="width:12%"><col style="width:26%"><col style="width:10%"><col style="width:15%"></colgroup><tr><th>' + esc(t('col.escId')) + '</th><th>' + esc(t('col.kind')) + '</th><th>' + esc(t('col.subject')) + '</th><th>' + esc(t('col.skill')) + '</th><th>' + esc(t('col.reasonOptions')) + '</th><th>' + esc(t('col.status')) + '</th><th>' + esc(t('col.actions')) + '</th></tr>';
    for (const e of shown) {
      const st = badge(escStatusLabel(e.status), e.status === 'pending' ? 'warn' : e.status === 'approved' ? 'ok' : 'bad');
      html += `<tr>
        <td class="mono" style="font-size:12px">${esc(e.id)}</td>
        <td>${esc(escKindLabel(e.kind))}</td>
        <td class="mono">${esc(e.executor)}</td>
        <td>${esc(e.skill)}</td>
        <td>
          <div style="font-size:12px">${esc(e.reason || '—')}</div>
          ${(e.options && e.options.length) ? `<div style="font-size:12px;color:var(--text-3);margin-top:2px">${esc(t('esc.optionsLine'))}${esc(e.options.join(' / '))}</div>` : ''}
          ${(e.stances && e.stances.length) ? `<div style="font-size:12px;color:var(--text-3);margin-top:2px">${esc(t('esc.stancesLine'))}${esc(e.stances.map(/** @param {any} [s] */ s => s.executor + ':' + s.stance).join(' / '))}</div>` : ''}
        </td>
        <td>${st}</td>
        <td>${escActionButtons(e)}</td>
      </tr>`;
    }
    el.innerHTML = html + '</table>';
  }

  /**
   * @param {any} [e]
   */
function escActionButtons(e) {
    if (e.status !== 'pending') return '<span style="color:var(--text-3);font-size:12px">—</span>';
    const noteInput = `<input id="note-${esc(e.id)}" placeholder="${esc(t('esc.notePh'))}" style="width:100%;margin-bottom:4px">`;
    if (e.kind === 'intent-conflict') {
      const opts = (e.stances && e.stances.map(/** @param {any} [s] */ s => s.stance)) || (e.options || []);
      /** @type {any} */
      const sel = opts.length
        ? `<select id="stance-${esc(e.id)}" style="width:100%;margin-bottom:4px">${opts.map(/** @param {any} [o] */ o => `<option value="${esc(o)}">${esc(o)}</option>`).join('')}</select>`
        : '<span style="color:var(--text-3);font-size:12px">' + esc(t('esc.noStances')) + '</span>';
      return `<div style="display:flex;flex-direction:column;gap:4px">${noteInput}${sel}
        <button class="btn small" data-act="resolve" data-id="${esc(e.id)}">${esc(t('esc.resolveStance'))}</button></div>`;
    }
    if (e.kind === 'delegation-limit') {
      return `<div style="display:flex;flex-direction:column;gap:4px">${noteInput}
        <div style="display:flex;gap:4px">
          <button class="btn small primary" data-act="approve-contract" data-id="${esc(e.id)}">${esc(t('esc.approveContractBtn'))}</button>
          <button class="btn small danger" data-act="reject" data-id="${esc(e.id)}">${esc(t('esc.reject'))}</button>
        </div>
        <div style="font-size:12px;color:var(--text-3)">${esc(t('esc.approveContractHint'))}</div></div>`;
    }
    return `<div style="display:flex;flex-direction:column;gap:4px">${noteInput}
      <div style="display:flex;gap:4px">
        <button class="btn small primary" data-act="approve" data-id="${esc(e.id)}">${esc(t('esc.approve'))}</button>
        <button class="btn small danger" data-act="reject" data-id="${esc(e.id)}">${esc(t('esc.reject'))}</button>
      </div>
      ${e.kind === 'task-input' ? `<button class="btn small" data-act="approve-resume" data-id="${esc(e.id)}">${esc(t('esc.approveResume'))}</button>` : ''}
      </div>`;
  }

  // ===== 授权 =====
  /**
   * @param {any} [d]
   */
function renderGrantList(d) {
    const el = $('grantListBody');
    const grants = (d && d.grants) || [];
    $('grantCount').textContent = grants.length ? t('grant.count', { n: grants.length }) : '';
    if (!grants.length) { el.innerHTML = emptyRow(t('grant.empty')); return; }
    let html = '<table><colgroup><col style="width:20%"><col style="width:8%"><col style="width:26%"><col style="width:12%"><col style="width:18%"><col style="width:16%"></colgroup><tr><th>' + esc(t('col.grantId')) + '</th><th>' + esc(t('col.level')) + '</th><th>' + esc(t('col.domain')) + '</th><th>' + esc(t('col.subject')) + '</th><th>' + esc(t('col.granterTime')) + '</th><th>' + esc(t('col.actions')) + '</th></tr>';
    for (const g of grants) {
      html += `<tr>
        <td class="mono" style="font-size:12px">${esc(g.grantId)}</td>
        <td>${esc(g.access)}</td>
        <td class="mono" style="font-size:12px">${esc(g.dataDomainId)}</td>
        <td class="mono">${esc(g.subject)}</td>
        <td class="mono" style="font-size:12px">${esc(g.grantedBy)} · ${fmtTime(g.grantedAt)}</td>
        <td><button class="btn small danger" data-act="revoke" data-id="${esc(g.grantId)}" data-subject="${esc(g.subject)}">${esc(t('roster.revoke'))}</button></td>
      </tr>`;
    }
    el.innerHTML = html + '</table>';
  }

  // ===== 委托契约（自托管第 5 步操作者面） =====
  async function loadContracts() {
    try {
      const d = await api('GET', '/api/delegation-contracts');
      renderContractList(d);
    } catch (/** @type {any} */ e) {
      $('contractListBody').innerHTML = emptyRow(t('contract.unavailable', { msg: e.message }));
    }
  }

  /**
   * @param {any} [d]
   */
function renderContractList(d) {
    const el = $('contractListBody');
    const list = (d && d.contracts) || [];
    $('contractCount').textContent = list.length ? t('contract.count', { n: list.length }) : '';
    if (!list.length) { el.innerHTML = emptyRow(t('contract.empty')); return; }
    let html = '<table><colgroup><col style="width:15%"><col style="width:11%"><col style="width:22%"><col style="width:20%"><col style="width:12%"><col style="width:20%"></colgroup><tr><th>' + esc(t('col.contractId')) + '</th><th>' + esc(t('col.skill')) + '</th><th>' + esc(t('col.quota')) + '</th><th>' + esc(t('col.windowState')) + '</th><th>' + esc(t('col.caps')) + '</th><th>' + esc(t('col.actions')) + '</th></tr>';
    for (const c of list) {
      const revoked = !!c.revokedAt;
      const status = revoked
        ? '<span style="color:var(--text-3)">' + esc(t('contract.revoked')) + '</span>'
        : '<span style="color:var(--ok)">' + esc(t('common.active')) + '</span>';
      const action = revoked
        ? '<span style="color:var(--text-3);font-size:12px">—</span>'
        : '<button class="btn small danger" data-act="revoke-contract" data-id="' + esc(c.id) + '">' + esc(t('common.revoke')) + '</button>';
      html += '<tr>' +
        '<td class="mono" style="font-size:12px" title="' + esc(c.id) + '">' + esc((c.id || '').slice(0, 13)) + '…</td>' +
        '<td class="mono">' + esc(c.skill) + '</td>' +
        '<td class="mono">' + ((c.used && c.used.childTickets) || 0) + '/' + esc(c.limits && c.limits.maxChildTickets) + ' · ' + ((c.used && c.used.inFlight) || 0) + '/' + esc(c.limits && c.limits.maxConcurrent) + '</td>' +
        '<td class="mono" style="font-size:12px">' + esc((c.limits && c.limits.windowEndsAt || '').replace('T', ' ').slice(0, 16)) + ' · ' + status + '</td>' +
        '<td class="mono">' + esc((c.capabilities || []).join(',')) + '</td>' +
        '<td>' + action + '</td>' +
        '</tr>';
    }
    el.innerHTML = html + '</table>';
  }

  async function issueContract() {
    const skill = $('cSkill').value.trim();
    const tickets = parseInt($('cTickets').value, 10);
    const concurrent = parseInt($('cConcurrent').value, 10);
    const by = $('cBy').value.trim() || 'operator';
    if (!skill) { toast(t('contract.needSkill'), 'bad'); return; }
    if (!(tickets > 0) || !(concurrent > 0) || concurrent > tickets) { toast(t('contract.badLimits'), 'bad'); return; }
    if (!(await confirmDialog({ body: t('contract.confirm', { skill, tickets, concurrent }) }))) return;
    try {
      await api('POST', '/api/delegation-contracts', {
        grantedBy: by,
        skill: skill,
        capabilities: ['execute'],
        limits: { maxChildTickets: tickets, maxConcurrent: concurrent, windowEndsAt: new Date(Date.now() + 24 * 3600 * 1000).toISOString() },
      });
      toast(t('contract.issued'), 'ok');
      await loadContracts();
    } catch (/** @type {any} */ e) { toast(t('contract.failed', { msg: e.message }), 'bad'); }
  }

  $('btnContract').addEventListener('click', issueContract);

  async function loadWatches() {
    try {
      const d = await api('GET', '/api/watches');
      renderWatchList(d);
    } catch (/** @type {any} */ e) {
      $('watchListBody').innerHTML = emptyRow(t('watch.unavailable', { msg: e.message }));
    }
  }

  /**
   * @param {any} [d]
   */
function renderWatchList(d) {
    const el = $('watchListBody');
    const list = (d && d.watches) || [];
    $('watchCount').textContent = list.length ? t('watch.count', { n: list.length }) : '';
    if (!list.length) { el.innerHTML = emptyRow(t('watch.empty')); return; }
    let html = '<table><colgroup><col style="width:14%"><col style="width:9%"><col style="width:8%"><col style="width:18%"><col style="width:13%"><col style="width:18%"><col style="width:20%"></colgroup><tr><th>' + esc(t('col.watchId')) + '</th><th>' + esc(t('col.skill')) + '</th><th>' + esc(t('col.mode')) + '</th><th>' + esc(t('col.predicate')) + '</th><th>' + esc(t('col.firedBudget')) + '</th><th>' + esc(t('col.lastFiredState')) + '</th><th>' + esc(t('col.actions')) + '</th></tr>';
    for (const w of list) {
      const on = w.enabled !== false;
      const status = on
        ? '<span style="color:var(--ok)">' + esc(t('common.active')) + '</span>'
        : '<span style="color:var(--text-3)">' + esc(t('watch.disabled')) + '</span>';
      const last = w.lastFiredAt ? String(w.lastFiredAt).replace('T', ' ').slice(0, 16) : '—';
      const pred = esc((w.predicate && w.predicate.source || '') + '.' + (w.predicate && w.predicate.field || '')) +
        ' ' + esc(w.predicate && w.predicate.op || '') + ' ' + esc(w.predicate && w.predicate.value !== undefined ? String(w.predicate.value) : '');
      const action = on
        ? '<button class="btn small danger" data-act="revoke-watch" data-id="' + esc(w.id) + '">' + esc(t('common.revoke')) + '</button>'
        : '<span style="color:var(--text-3);font-size:12px">—</span>';
      html += '<tr>' +
        '<td class="mono" style="font-size:12px" title="' + esc(w.id) + '">' + esc((w.id || '').slice(0, 13)) + '…</td>' +
        '<td class="mono">' + esc(w.intent && w.intent.skill || '') + '</td>' +
        '<td class="mono">' + esc(w.intent && w.intent.mode || '') + '</td>' +
        '<td class="mono" style="font-size:12px">' + pred + '</td>' +
        '<td class="mono">' + ((w.used && w.used.fires) || 0) + '/' + esc(w.budget && w.budget.fires) + '</td>' +
        '<td class="mono" style="font-size:12px">' + esc(last) + ' · ' + status + '</td>' +
        '<td>' + action + '</td>' +
        '</tr>';
    }
    el.innerHTML = html + '</table>';
  }

  async function registerWatch() {
    const skill = $('wSkill').value.trim();
    const subject = $('wSubject').value.trim();
    const mode = $('wMode').value;
    const source = $('wSource').value;
    const field = $('wField').value.trim();
    const valueRaw = $('wValue').value.trim();
    const interval = parseInt($('wInterval').value, 10);
    const fires = parseInt($('wFires').value, 10);
    const delegation = $('wDelegation').value.trim();
    if (!skill || !subject || !field) { toast(t('watch.needFields'), 'bad'); return; }
    if (!(interval > 0) || !(fires > 0)) { toast(t('watch.badNumbers'), 'bad'); return; }
    if (mode === 'execute' && !delegation) { toast(t('watch.needContract'), 'bad'); return; }
    /** @type {Record<string, any>} */
    const body = {
      dataDomain: 'personal',
      predicate: { source, op: 'above', field, ...(valueRaw !== '' ? { value: Number(valueRaw) } : {}) },
      intent: { skill, subject, mode, maxFanOut: 1 },
      intervalSeconds: interval,
      budget: { fires, executes: mode === 'execute' ? fires : 0 },
      ...(delegation ? { delegationId: delegation } : {}),
    };
    if (!(await confirmDialog({ body: t('watch.confirm', { skill, mode, source, field }) }))) return;
    try {
      await api('POST', '/api/watches', body);
      toast(t('watch.registered'), 'ok');
      await loadWatches();
    } catch (/** @type {any} */ e) { toast(t('watch.failed', { msg: e.message }), 'bad'); }
  }

  async function runWatchTick() {
    try {
      const r = await api('POST', '/api/watch-tick', {});
      const rep = (r && r.report) || {};
      toast(t('watch.tickDone', { n: rep.evaluated || 0, fired: (rep.fired || []).length, unreadable: (rep.unavailable || []).length, paused: (rep.autoDisabled || []).length }), 'ok');
      await loadWatches();
    } catch (/** @type {any} */ e) { toast(t('watch.tickFailed', { msg: e.message }), 'bad'); }
  }

  $('btnWatch').addEventListener('click', registerWatch);
  $('btnWatchTick').addEventListener('click', runWatchTick);

  /**
   * @param {any} [d]
   */
function renderDataDomainSelect(d) {
    /** @type {any} */
    const sel = $('gDataDomain');
    const enterprises = ((d && d.dataDomains) || []).filter(/** @param {any} [r] */ r => r.type === 'enterprise');
    if (!enterprises.length) {
      sel.innerHTML = '<option value="">' + esc(t('connect.noDataDomain')) + '</option>';
      return;
    }
    sel.innerHTML = enterprises.map(/** @param {any} [r] */ r => `<option value="${esc(r.dataDomainId)}">${esc(r.dataDomainId)} · ${t('connect.items', { n: r.itemCount ?? 0 })}</option>`).join('');
  }

  // ===== 跨域授权的签发 =====
  // The form and its panel header have advertised POST /api/domains/grants since
  // the grants view existed, but no handler was ever attached to #btnGrant - the
  // page could revoke a grant and could not issue one.
  async function issueGrant() {
    const subject = $('gSubject').value.trim();
    const dataDomainId = $('gDataDomain').value;
    const access = $('gAccess').value;
    const by = $('gGrantedBy').value.trim() || 'operator';
    const reason = $('gReason').value.trim();
    if (!subject) { toast(t('grant.needSubject'), 'bad'); return; }
    if (!dataDomainId) { toast(t('grant.needDataDomain'), 'bad'); return; }
    if (!(await confirmDialog({ body: t('grant.confirm', { subject, dataDomain: dataDomainId, access }) }))) return;
    try {
      const grant = await api('POST', '/api/domains/grants', {
        subject,
        dataDomainId,
        access,
        grantedBy: by,
        ...(reason ? { reason } : {}),
      });
      toast(t('grant.issued', { id: grant.grantId || grant.id || '' }), 'ok');
      $('gSubject').value = ''; $('gReason').value = '';
      await loadDomains();
    } catch (/** @type {any} */ e) { toast(t('grant.failed', { msg: e.message }), 'bad'); }
  }

  $('btnGrant').addEventListener('click', issueGrant);

  // ===== 数据加载 =====
  async function refreshView() {
    const view = state.view;
    if (view !== 'oversight') refreshEscBadge();
    try {
      if (view === 'monitor') await loadMonitor();
      else if (view === 'oversight') await loadEscalations();
      else if (view === 'grants') {
        // The authorization faces degrade independently: a missing domains
        // face must not blank the contract/watch panel (and vice versa).
        await Promise.allSettled([loadDomains(), loadContracts(), loadWatches()]);
      }
      else if (view === 'audit') {
        try { await loadAudit(); } catch (/** @type {any} */ e2) { $('auditBody').innerHTML = emptyRow(auditErrorMessage(e2)); }
      }
      else if (view === 'org') {
        await loadOrg();
        // 执行器名册已并入组织页；它失败时只影响自己的分区，不覆盖组织编制。
        loadRoster().catch((rosterError) => {
          $('rosterBody').innerHTML = emptyRow(t('connect.failed', { msg: rosterError.message }));
        });
      }
      else if (view === 'runtimes') await loadRuntimes();
      else if (view === 'catalog') await loadCatalog();
      else if (view === 'meetings') await loadMeetings();
      else if (view === 'evals') await loadEvals();
      else if (view === 'memory') await loadMemory();
      else if (view === 'chat') await loadChat();
      else if (view === 'board') postToFrame($('boardFrame'), { type: 'zeus-refresh' });
      else if (view === 'scheduled') postToFrame($('scheduledFrame'), { type: 'zeus-refresh' });
      else if (view === 'intent') await loadIntent(state.intentId);
      setConn(true);
    } catch (/** @type {any} */ e) {
      setConn(false);
      if (view === 'monitor') {
        $('stateBody').innerHTML = emptyRow(t('connect.failed', { msg: e.message }));
        $('metricsBody').innerHTML = '';
        $('domainsBody').innerHTML = '';
      } else if (view === 'oversight') {
        $('escBody').innerHTML = emptyRow(t('connect.failed', { msg: e.message }));
      } else if (view === 'grants') {
        $('grantListBody').innerHTML = emptyRow(t('connect.failed', { msg: e.message }));
        $('contractListBody').innerHTML = emptyRow(t('connect.failed', { msg: e.message }));
        $('watchListBody').innerHTML = emptyRow(t('connect.failed', { msg: e.message }));
      } else if (view === 'org') {
        $('orgBody').innerHTML = emptyRow(t('connect.failed', { msg: e.message }));
      } else if (view === 'runtimes') {
        $('runtimesBody').innerHTML = emptyRow(t('connect.failed', { msg: e.message }));
      } else if (view === 'catalog') {
        $('catalogSkillsBody').innerHTML = emptyRow(t('connect.failed', { msg: e.message }));
        $('catalogConnectorsBody').innerHTML = emptyRow(t('connect.failed', { msg: e.message }));
      } else if (view === 'meetings') {
        $('meetingsBody').innerHTML = emptyRow(t('connect.failed', { msg: e.message }));
      } else if (view === 'evals') {
        $('evalsBody').innerHTML = emptyRow(t('connect.failed', { msg: e.message }));
      } else if (view === 'memory') {
        $('memSummary').innerHTML = emptyRow(t('connect.failed', { msg: e.message }));
      } else if (view === 'chat') {
        $('chatLog').innerHTML = emptyRow(t('connect.failed', { msg: e.message }));
      } else if (view === 'intent') {
        $('intentMeta').innerHTML = emptyRow(t('connect.failed', { msg: e.message }));
      }
      if (e.cors) $('corsNote').hidden = false;
      if (view !== 'connect') toast(t('connect.loadFailed', { msg: e.message }), 'bad');
    } finally {
      state.lastRefresh = Date.now();
    }
  }

  async function loadMonitor() {
    const [s, m, d] = await Promise.all([
      api('GET', '/api/state'), api('GET', '/api/metrics'),
      api('GET', '/api/domains'),
    ]);
    let decision = null;
    try { decision = await api('GET', '/api/decision'); } catch { decision = null; } // 未装配决策状态面时静默
    // The durable series is the one answer the 3s client sampler cannot give
    // (it dies with the tab). It is mounted only when the process was configured
    // with ZEUS_METRICS_HISTORY_FILE, so a 404 is a fact to print, not an error.
    const history = await api('GET', '/api/metrics/history').catch(e => ({ __error: e }));
    // E6.5: the cost account is bearer-mounted whenever an orchestrator is; a
    // read failure is printed, never silently dropped.
    const cost = await api('GET', '/api/cost').catch(e => ({ __error: e }));
    const chatMetrics = await api('GET', '/api/v1/chat/metrics').catch(e => ({ __error: e }));
    renderState(s); renderDecision(decision); renderMetrics(m); renderChatMetrics(chatMetrics); renderDomains(d);
    renderHistory(history);
    renderCost(cost);
    renderRecent();
  }
  async function loadRoster() {
    renderRoster(await api('GET', '/api/roster'));
  }
  async function loadEscalations() {
    const data = await api('GET', '/api/escalations');
    renderEscalations(data && data.escalations);
  }
  async function loadDomains() {
    const d = await api('GET', '/api/domains');
    renderGrantList(d); renderDataDomainSelect(d);
  }

  // ===== 访问判定探针（GET /api/domains/access 干跑；判定回答"放不放行"，不触域内容） =====
  async function probeAccess() {
    const body = $('accessProbeBody');
    const dataDomainId = $('apDataDomain').value;
    const subject = $('apSubject').value.trim();
    if (!dataDomainId) { body.innerHTML = emptyRow(t('access.needDataDomain')); return; }
    if (!subject) { body.innerHTML = emptyRow(t('access.needSubject')); return; }
    const kind = $('apKind').value;
    const access = $('apAccess').value;
    const tenant = $('apTenant').value.trim();
    let qs = '?dataDomainId=' + encodeURIComponent(dataDomainId) + '&subject=' + encodeURIComponent(subject) + '&kind=' + encodeURIComponent(kind) + '&access=' + encodeURIComponent(access);
    if (tenant) qs += '&tenant=' + encodeURIComponent(tenant);
    body.innerHTML = '<div class="empty">' + esc(t('common.loading')) + '</div>';
    try {
      const d = await api('GET', '/api/domains/access' + qs);
      if (d && d.ok) {
        body.innerHTML = '<div style="font-size:12.5px">' + badge(t('access.allowed', { via: d.via }), 'ok')
          + (d.grantId ? ' <span class="hint mono">' + esc(t('access.grant', { grantId: d.grantId })) + '</span>' : '') + '</div>';
      } else {
        body.innerHTML = '<div style="font-size:12.5px">' + badge(t('access.denied', { reason: (d && d.reason) || '—' }), 'bad')
          + ' <span class="hint">' + esc((d && d.detail) || '') + '</span></div>';
      }
    } catch (/** @type {any} */ e) {
      body.innerHTML = emptyRow(t('access.failed', { msg: e.message }));
    }
  }

  $('btnAccessProbe').addEventListener('click', probeAccess);

  // ===== 记忆（E8.5 操作者读数面：只读 + 检索；事实无公开写入口） =====
  // The memory face is dataDomain-scoped like the rest of the data domain, so the
  // selector is fed from the same /api/domains projection the monitor panel
  // renders. Long tables are capped with an honest row count: a silently
  // truncated table would read as "that is all there is".
  const MEM_MAX_ROWS = 50;

  /**
   * @param {any} [d]
   */
function populateMemoryDataDomain(d) {
    /** @type {any} */
    const sel = $('memDataDomain');
    if (!sel) return;
    const dataDomains = (d && d.dataDomains) || [];
    const prev = sel.value;
    if (!dataDomains.length) { sel.innerHTML = `<option value="">${esc(t('mem.noDataDomain'))}</option>`; return; }
    sel.innerHTML = dataDomains.map(/** @param {any} [r] */ r => `<option value="${esc(r.dataDomainId)}">${esc(r.dataDomainId)} (${esc(r.type)})</option>`).join('');
    if (prev && dataDomains.some(/** @param {any} [r] */ r => r.dataDomainId === prev)) sel.value = prev;
  }

  /**
   * @param {any} [shown]
   * @param {any} [total]
   */
function memRowNote(shown, total) {
    return total > shown ? `<div class="hint" style="margin-top:4px">${esc(t('mem.moreRows', { n: shown, total }))}</div>` : '';
  }

  /**
   * @param {any} [events]
   * @param {any} [facts]
   * @param {any} [retractions]
   * @param {any} [integrity]
   */
function renderMemorySummary(events, facts, retractions, integrity) {
    const el = $('memSummary');
    const evs = (events && events.events) || [];
    const fcs = (facts && facts.facts) || [];
    const rts = (retractions && retractions.retractions) || [];
    const active = fcs.filter(/** @param {any} [f] */ f => f.status === 'active').length;
    const disputed = fcs.filter(/** @param {any} [f] */ f => f.status === 'disputed').length;
    let html = '<div class="kv">';
    html += `<div><span>${esc(t('mem.eventsTitle'))}</span><strong class="mono">${evs.length}</strong></div>`;
    html += `<div><span>${esc(t('mem.factsTitle'))}</span><strong class="mono">${fcs.length}</strong></div>`;
    html += `<div><span>${esc(t('mem.summaryActive'))}</span><strong class="mono">${active}</strong></div>`;
    html += `<div><span>${esc(t('mem.disputed'))}</span><strong class="mono">${disputed}</strong></div>`;
    html += `<div><span>${esc(t('mem.retractionsTitle'))}</span><strong class="mono">${rts.length}</strong></div>`;
    const integ = integrity && typeof integrity.ok === 'boolean' ? integrity : null;
    html += `<div><span>${esc(t('mem.integrityTitle'))}</span><strong>${integ ? badge(integ.ok ? t('mem.integrityOk') : t('mem.integrityBad', { n: (integ.violations || []).length }), integ.ok ? 'ok' : 'bad') : '—'}</strong></div>`;
    html += '</div>';
    el.innerHTML = html;
  }

  /**
   * @param {any} [facts]
   */
function renderMemoryFacts(facts) {
    const el = $('memFactsBody');
    /**
     * @type {any[]}
     */
const all = (facts && facts.facts) || [];
    if (!all.length) { el.innerHTML = emptyRow(t('mem.noFacts')); return; }
    const shown = all.slice(0, MEM_MAX_ROWS);
    const stCls = /** @param {any} [s] */ s => s === 'active' ? 'ok' : s === 'disputed' ? 'warn' : s === 'superseded' ? '' : 'bad';
    let html = '<table><colgroup><col style="width:14%"><col style="width:12%"><col style="width:14%"><col style="width:9%"><col style="width:8%"><col style="width:6%"><col style="width:6%"><col style="width:13%"><col style="width:18%"></colgroup><tr><th>' + esc(t('col.subject')) + '</th><th>' + esc(t('col.predicate')) + '</th><th>' + esc(t('col.object')) + '</th><th>' + esc(t('col.status')) + '</th><th>' + esc(t('col.confidence')) + '</th><th>' + esc(t('col.version')) + '</th><th>' + esc(t('col.origin')) + '</th><th>' + esc(t('col.updatedAt')) + '</th><th>' + esc(t('mem.provenance')) + '</th></tr>';
    for (const f of shown) {
      html += `<tr>
        <td class="mono" style="font-size:12px">${esc(f.subject)}</td>
        <td class="mono" style="font-size:12px">${esc(f.predicate)}</td>
        <td class="mono" style="font-size:12px">${esc(typeof f.object === 'string' ? f.object : JSON.stringify(f.object))}</td>
        <td>${badge(f.status, stCls(f.status))}</td>
        <td class="num">${Math.round((f.confidence || 0) * 100)}%</td>
        <td class="mono">${esc(f.version)}</td>
        <td style="font-size:12px">${esc(f.origin ? tl('mem.origin.' + f.origin, f.origin) : '—')}</td>
        <td class="mono" style="font-size:12px">${fmtTime(f.updatedAt)}</td>
        <td class="mono" style="font-size:12px" title="${esc((f.provenance || []).join(', '))}">${(f.provenance || []).length} ${esc(t('mem.refsUnit'))}</td>
      </tr>`;
    }
    el.innerHTML = html + '</table>' + memRowNote(shown.length, all.length);
  }

  /**
   * @param {any} [events]
   */
function renderMemoryEvents(events) {
    const el = $('memEventsBody');
    /**
     * @type {any[]}
     */
const all = (events && events.events) || [];
    if (!all.length) { el.innerHTML = emptyRow(t('mem.noEvents')); return; }
    const shown = all.slice(0, MEM_MAX_ROWS);
    let html = '<table><colgroup><col style="width:15%"><col style="width:9%"><col style="width:13%"><col style="width:13%"><col style="width:30%"><col style="width:8%"><col style="width:12%"></colgroup><tr><th>' + esc(t('col.occurredAt')) + '</th><th>' + esc(t('col.kind')) + '</th><th>' + esc(t('col.agent')) + '</th><th>' + esc(t('mem.runId')) + '</th><th>' + esc(t('mem.content')) + '</th><th>' + esc(t('col.confidence')) + '</th><th>' + esc(t('mem.refs')) + '</th></tr>';
    for (const e of shown) {
      const content = e.kind === 'claim' && e.content && typeof e.content === 'object'
        ? `${esc(String(e.content.subject ?? ''))} ${esc(String(e.content.predicate ?? ''))} ${esc(String(e.content.object ?? ''))}`
        : esc(JSON.stringify(e.content));
      html += `<tr>
        <td class="mono" style="font-size:12px">${fmtTime(e.occurredAt)}</td>
        <td>${badge(e.kind, e.kind === 'claim' ? 'info' : '')}</td>
        <td class="mono" style="font-size:12px">${esc((e.source && e.source.agentId) || '—')}</td>
        <td class="mono" style="font-size:12px">${esc(e.runId)}</td>
        <td class="mono" style="font-size:12px">${content}</td>
        <td class="num">${Math.round((e.confidence || 0) * 100)}%</td>
        <td class="mono" style="font-size:12px" title="${esc((e.refs || []).join(', '))}">${(e.refs || []).length}</td>
      </tr>`;
    }
    el.innerHTML = html + '</table>' + memRowNote(shown.length, all.length);
  }

  /**
   * @param {any} [retractions]
   */
function renderMemoryRetractions(retractions) {
    const el = $('memRetractionsBody');
    const list = (retractions && retractions.retractions) || [];
    if (!list.length) { el.innerHTML = emptyRow(t('mem.noRetractions')); return; }
    let html = '<table><colgroup><col style="width:22%"><col style="width:16%"><col style="width:16%"><col style="width:16%"><col style="width:14%"><col style="width:16%"></colgroup><tr><th>' + esc(t('col.subject')) + '</th><th>' + esc(t('mem.factId')) + '</th><th>' + esc(t('col.reason')) + '</th><th>' + esc(t('mem.requestedBy')) + '</th><th>' + esc(t('col.time')) + '</th><th>' + esc(t('col.domain')) + '</th></tr>';
    for (const r of list) {
      html += `<tr>
        <td class="mono" style="font-size:12px">${esc(r.subject)}</td>
        <td class="mono" style="font-size:12px">${esc(r.factId)}</td>
        <td style="font-size:12px">${esc(r.reason || '—')}</td>
        <td class="mono" style="font-size:12px">${esc(r.requestedBy)}</td>
        <td class="mono" style="font-size:12px">${fmtTime(r.at)}</td>
        <td class="mono" style="font-size:12px">${esc(r.dataDomainId)}</td>
      </tr>`;
    }
    el.innerHTML = html + '</table>';
  }

  /**
   * @param {any} [integrity]
   */
function renderMemoryIntegrity(integrity) {
    const el = $('memIntegrityBody');
    if (!integrity || typeof integrity.ok !== 'boolean') { el.innerHTML = emptyRow(t('mem.integrityFailed')); return; }
    const violations = integrity.violations || [];
    let html = '<div style="margin-bottom:6px">' + badge(integrity.ok ? t('mem.integrityOk') : t('mem.integrityBad', { n: violations.length }), integrity.ok ? 'ok' : 'bad') + '</div>';
    if (!integrity.ok) {
      html += '<table><colgroup><col style="width:26%"><col style="width:22%"><col style="width:22%"><col style="width:30%"></colgroup><tr><th>' + esc(t('mem.violation')) + '</th><th>' + esc(t('mem.factId')) + '</th><th>' + esc(t('col.domain')) + '</th><th>' + esc(t('mem.detail')) + '</th></tr>';
      for (const v of violations) {
        html += `<tr><td class="mono" style="font-size:12px">${esc(v.code)}</td><td class="mono" style="font-size:12px">${esc(v.factId || '—')}</td><td class="mono" style="font-size:12px">${esc(v.dataDomainId || '—')}</td><td style="font-size:12px">${esc(v.detail)}</td></tr>`;
      }
      html += '</table>';
    }
    el.innerHTML = html;
  }

  async function loadMemory() {
    let domains = null;
    try { domains = await api('GET', '/api/domains'); } catch { domains = null; }
    populateMemoryDataDomain(domains);
    const dataDomainId = $('memDataDomain').value;
    $('memCount').textContent = dataDomainId || '';
    if (!dataDomainId) {
      $('memSummary').innerHTML = emptyRow(t('mem.needDataDomain'));
      $('memFactsBody').innerHTML = '';
      $('memEventsBody').innerHTML = '';
      $('memRetractionsBody').innerHTML = '';
      $('memIntegrityBody').innerHTML = '';
      return;
    }
    // The four faces degrade independently: a dataDomain whose events are readable
    // but whose integrity face is not must not blank the rest of the view.
    const [events, facts, retractions, integrity] = await Promise.allSettled([
      api('GET', '/api/memory/events?dataDomainId=' + encodeURIComponent(dataDomainId)),
      api('GET', '/api/memory/facts?dataDomainId=' + encodeURIComponent(dataDomainId)),
      api('GET', '/api/memory/retractions'),
      api('GET', '/api/memory/integrity'),
    ]);
    /** @type {(r: any) => any} */
    const val = (r) => (r.status === 'fulfilled' ? r.value : null);
    renderMemorySummary(val(events), val(facts), val(retractions), val(integrity));
    if (events.status === 'fulfilled') renderMemoryEvents(events.value);
    else $('memEventsBody').innerHTML = emptyRow(t('mem.loadFailed', { msg: events.reason.message }));
    if (facts.status === 'fulfilled') renderMemoryFacts(facts.value);
    else $('memFactsBody').innerHTML = emptyRow(t('mem.loadFailed', { msg: facts.reason.message }));
    if (retractions.status === 'fulfilled') renderMemoryRetractions(retractions.value);
    else $('memRetractionsBody').innerHTML = emptyRow(t('mem.loadFailed', { msg: retractions.reason.message }));
    if (integrity.status === 'fulfilled') renderMemoryIntegrity(integrity.value);
    else $('memIntegrityBody').innerHTML = emptyRow(t('mem.loadFailed', { msg: integrity.reason.message }));
  }

  $('btnMemoryRefresh').addEventListener('click', loadMemory);

  async function probeMemoryRecall() {
    const body = $('memRecallBody');
    const dataDomainId = $('memDataDomain').value;
    const q = $('memQ').value.trim();
    if (!dataDomainId) { body.innerHTML = emptyRow(t('mem.needDataDomain')); return; }
    if (!q) { body.innerHTML = emptyRow(t('mem.needQuery')); return; }
    const limit = Number($('memLimit').value);
    const alpha = Number($('memAlpha').value);
    let qs = '?dataDomainId=' + encodeURIComponent(dataDomainId) + '&q=' + encodeURIComponent(q);
    if (Number.isInteger(limit) && limit > 0) qs += '&limit=' + limit;
    if (Number.isFinite(alpha) && alpha >= 0 && alpha <= 1) qs += '&alpha=' + alpha;
    body.innerHTML = '<div class="empty">' + esc(t('common.loading')) + '</div>';
    try {
      const d = await api('GET', '/api/memory/recall' + qs);
      const hits = (d && d.hits) || [];
      if (!hits.length) { body.innerHTML = emptyRow(t('mem.recallEmpty')); return; }
      let html = '<div style="font-size:12px;color:var(--text-2);margin-bottom:4px">' + esc(t('mem.hits', { n: hits.length })) + '</div>';
      html += '<table><colgroup><col style="width:10%"><col style="width:8%"><col style="width:8%"><col style="width:8%"><col style="width:14%"><col style="width:12%"><col style="width:14%"><col style="width:9%"><col style="width:17%"></colgroup><tr><th>' + esc(t('mem.score')) + '</th><th>' + esc(t('mem.lexical')) + '</th><th>' + esc(t('mem.semantic')) + '</th><th>' + esc(t('col.status')) + '</th><th>' + esc(t('col.subject')) + '</th><th>' + esc(t('col.predicate')) + '</th><th>' + esc(t('col.object')) + '</th><th>' + esc(t('col.confidence')) + '</th><th>' + esc(t('col.updatedAt')) + '</th></tr>';
      for (const h of hits) {
        const f = h.fact || {};
        html += `<tr>
          <td class="num mono">${(h.score || 0).toFixed(3)}</td>
          <td class="num mono">${(h.lexical || 0).toFixed(3)}</td>
          <td class="num mono">${(h.semantic || 0).toFixed(3)}</td>
          <td>${badge(f.status || '—', f.status === 'active' ? 'ok' : 'warn')}</td>
          <td class="mono" style="font-size:12px">${esc(f.subject)}</td>
          <td class="mono" style="font-size:12px">${esc(f.predicate)}</td>
          <td class="mono" style="font-size:12px">${esc(typeof f.object === 'string' ? f.object : JSON.stringify(f.object))}</td>
          <td class="num">${Math.round((f.confidence || 0) * 100)}%</td>
          <td class="mono" style="font-size:12px">${fmtTime(f.updatedAt)}</td>
        </tr>`;
      }
      body.innerHTML = html + '</table>';
    } catch (/** @type {any} */ e) {
      body.innerHTML = emptyRow(t('mem.recallFailed', { msg: e.message }));
    }
  }

  $('btnMemoryRecall').addEventListener('click', probeMemoryRecall);

  async function probeMemoryReplay() {
    const body = $('memReplayBody');
    const dataDomainId = $('memDataDomain').value;
    const runId = $('memRunId').value.trim();
    if (!dataDomainId) { body.innerHTML = emptyRow(t('mem.needDataDomain')); return; }
    if (!runId) { body.innerHTML = emptyRow(t('mem.needRun')); return; }
    body.innerHTML = '<div class="empty">' + esc(t('common.loading')) + '</div>';
    try {
      const d = await api('GET', '/api/memory/replay?dataDomainId=' + encodeURIComponent(dataDomainId) + '&runId=' + encodeURIComponent(runId));
      const events = (d && d.events) || [];
      const facts = (d && d.facts) || [];
      let html = '<div style="font-size:12px;color:var(--text-2);margin-bottom:4px">' + esc(t('mem.replayEvents', { n: events.length })) + ' · ' + esc(t('mem.replayFacts', { n: facts.length })) + '</div>';
      if (facts.length) {
        html += '<table><colgroup><col style="width:16%"><col style="width:14%"><col style="width:18%"><col style="width:10%"><col style="width:8%"><col style="width:34%"></colgroup><tr><th>' + esc(t('col.subject')) + '</th><th>' + esc(t('col.predicate')) + '</th><th>' + esc(t('col.object')) + '</th><th>' + esc(t('col.status')) + '</th><th>' + esc(t('col.confidence')) + '</th><th>' + esc(t('mem.provenance')) + '</th></tr>';
        for (const f of facts) {
          html += `<tr>
            <td class="mono" style="font-size:12px">${esc(f.subject)}</td>
            <td class="mono" style="font-size:12px">${esc(f.predicate)}</td>
            <td class="mono" style="font-size:12px">${esc(typeof f.object === 'string' ? f.object : JSON.stringify(f.object))}</td>
            <td>${badge(f.status, f.status === 'active' ? 'ok' : 'warn')}</td>
            <td class="num">${Math.round((f.confidence || 0) * 100)}%</td>
            <td class="mono" style="font-size:12px" title="${esc((f.provenance || []).join(', '))}">${(f.provenance || []).length} ${esc(t('mem.refsUnit'))}</td>
          </tr>`;
        }
        html += '</table>';
      } else {
        html += emptyRow(t('mem.replayEmpty'));
      }
      body.innerHTML = html;
    } catch (/** @type {any} */ e) {
      body.innerHTML = emptyRow(t('mem.replayFailed', { msg: e.message }));
    }
  }

  $('btnMemoryReplay').addEventListener('click', probeMemoryReplay);

  /**
   * @param {any} [ok]
   */
function setConn(ok) {
    const badgeEl = $('connBadge');
    badgeEl.classList.toggle('ok', ok);
    badgeEl.classList.toggle('bad', !ok);
    $('connText').textContent = ok ? t('connect.ok') : t('connect.fail');
  }

  // 6.21：记忆擦除（撤回事实 / 按主体遗忘）——两步确认，确认才 POST，成功后刷新本页记忆读数。
  /** @type {any} */
  let pendingMemoryErase = null;

  function syncMemoryEraseFields() {
    const forget = $('memEraseOp').value === 'forget';
    $('memEraseFactIdsLabel').hidden = forget;
    $('memEraseFactIds').hidden = forget;
    $('memEraseSubjectLabel').hidden = !forget;
    $('memEraseSubject').hidden = !forget;
    $('memEraseConfirm').hidden = true;
    $('memEraseResult').textContent = '';
    pendingMemoryErase = null;
    $('btnMemoryErase').disabled = false;
  }

  $('memEraseOp').addEventListener('change', syncMemoryEraseFields);

  $('btnMemoryErase').addEventListener('click', function () {
    const op = $('memEraseOp').value === 'forget' ? 'forget' : 'retract';
    const dataDomainId = $('memEraseDomain').value.trim() || $('memDataDomain').value;
    const reason = $('memEraseReason').value.trim();
    const requestedBy = $('memEraseBy').value.trim();
    const factIds = $('memEraseFactIds').value.split(/[,\n]/).map(/** @param {string} [x] */ x => (x || '').trim()).filter(Boolean);
    const subject = $('memEraseSubject').value.trim();
    if (!dataDomainId) { toast(t('mem.eraseNeedDomain'), 'bad'); return; }
    if (op === 'retract' && !factIds.length) { toast(t('mem.eraseNeedFacts'), 'bad'); return; }
    if (op === 'forget' && !subject) { toast(t('mem.eraseNeedSubject'), 'bad'); return; }
    if (!reason || !requestedBy) { toast(t('mem.eraseNeedContext'), 'bad'); return; }
    pendingMemoryErase = op === 'retract'
      ? { op, path: '/api/memory/retract', body: { dataDomainId, factIds, reason, requestedBy } }
      : { op, path: '/api/memory/forget-subject', body: { dataDomainId, subject, reason, requestedBy } };
    $('memEraseSummary').textContent = op === 'retract'
      ? t('mem.eraseConfirmRetract', { domain: dataDomainId, n: factIds.length })
      : t('mem.eraseConfirmForget', { domain: dataDomainId, subject });
    $('memEraseResult').textContent = '';
    $('memEraseConfirm').hidden = false;
    $('btnMemoryErase').disabled = true;
  });

  $('btnMemoryEraseCancel').addEventListener('click', function () {
    pendingMemoryErase = null;
    $('memEraseConfirm').hidden = true;
    $('btnMemoryErase').disabled = false;
  });

  $('btnMemoryEraseConfirm').addEventListener('click', async function () {
    if (!pendingMemoryErase) return;
    const pending = pendingMemoryErase;
    const btn = $('btnMemoryEraseConfirm');
    btn.disabled = true;
    try {
      const r = await api('POST', pending.path, pending.body);
      const n = (r && Array.isArray(r.retractions)) ? r.retractions.length : 0;
      toast(t('mem.eraseDone', { n }), 'ok');
      $('memEraseResult').textContent = t('mem.eraseResult', { n });
      $('memEraseFactIds').value = '';
      $('memEraseSubject').value = '';
      pendingMemoryErase = null;
      $('memEraseConfirm').hidden = true;
      $('btnMemoryErase').disabled = false;
      await loadMemory();
    } catch (/** @type {any} */ e) {
      toast(t('mem.eraseFailed', { msg: e.message }), 'bad');
      pendingMemoryErase = null;
      $('memEraseConfirm').hidden = true;
      $('btnMemoryErase').disabled = false;
    } finally {
      btn.disabled = false;
    }
  });

  // 6.22 会议视图：新建会议、列表 → 详情（发言 / 主张 / 证据 / 裁决）→ 纪要 .md 下载；
  // 写动作（新建、发言、推进轮次、形成决策）复用现有 meeting bearer API。
  let currentMeetingId = '';

  async function loadMeetings() {
    try {
      const data = await api('GET', '/api/v1/meetings');
      const rows = (data && Array.isArray(data.meetings)) ? data.meetings : [];
      $('meetCount').textContent = t('meet.count', { n: rows.length });
      renderMeetingsList(rows);
      if (currentMeetingId && !rows.some(/** @param {any} [m] */ m => m.id === currentMeetingId)) {
        currentMeetingId = '';
        $('meetingDetailPanel').hidden = true;
        $('meetingDetailBody').innerHTML = '';
      }
    } catch (/** @type {any} */ e) {
      $('meetCount').textContent = '';
      $('meetingsBody').innerHTML = emptyRow(t('meet.loadFailed', { msg: e && e.message ? e.message : e }));
    }
  }

  /** @param {any} [status] */
  function meetingStatusClass(status) {
    if (status === 'decided' || status === 'archived') return 'ok';
    if (status === 'abandoned') return 'bad';
    if (status === 'open') return 'warn';
    return 'info';
  }

  /** @param {any} [stance] */
  function meetingStanceClass(stance) {
    if (stance === 'support') return 'ok';
    if (stance === 'challenge') return 'bad';
    if (stance === 'propose') return 'info';
    return '';
  }

  /** @param {any[]} rows */
  function renderMeetingsList(rows) {
    const el = $('meetingsBody');
    if (!rows.length) { el.innerHTML = emptyRow(t('meet.empty')); return; }
    let html = '<table><colgroup><col style="width:30%"><col style="width:10%"><col style="width:9%"><col style="width:9%"><col style="width:9%"><col style="width:14%"><col style="width:9%"></colgroup><tr><th>'
      + esc(t('meet.colTopic')) + '</th><th>' + esc(t('meet.colStatus')) + '</th><th>' + esc(t('meet.colRound')) + '</th><th>'
      + esc(t('meet.colUtterances')) + '</th><th>' + esc(t('meet.colDecisions')) + '</th><th>' + esc(t('meet.colCreated')) + '</th><th>'
      + esc(t('meet.colActions')) + '</th></tr>';
    for (const m of rows) {
      html += `<tr>
        <td><strong>${esc(m.topic)}</strong><div class="mono" style="font-size:12px;color:var(--text-2)">${esc(m.id)}</div></td>
        <td>${badge(m.status, meetingStatusClass(m.status))}</td>
        <td class="num">${esc(String(m.round))}/${esc(String(m.maxRounds))}</td>
        <td class="num">${Number(m.utterances) || 0}</td>
        <td class="num">${Number(m.decisions) || 0}</td>
        <td class="mono" style="font-size:12px">${fmtTime(m.createdAt)}</td>
        <td><button class="btn small" data-meeting-open="${esc(m.id)}">${esc(t('meet.open'))}</button></td>
      </tr>`;
    }
    el.innerHTML = html + '</table>';
  }

  $('meetingsBody').addEventListener('click', function (/** @type {any} */ ev) {
    const node = ev.target instanceof Element ? ev.target.closest('[data-meeting-open]') : null;
    if (!node) return;
    const id = node.getAttribute('data-meeting-open') || '';
    if (id) loadMeetingDetail(id);
  });

  $('btnMeetingsRefresh').addEventListener('click', loadMeetings);

  /** @param {any} [e] */
  function meetingErrorText(e) {
    const code = e && e.code ? String(e.code) : '';
    /** @type {Record<string,string>} */
    const keys = {
      'invalid-state': 'meet.err.invalidState',
      'invalid-round': 'meet.err.invalidRound',
      'claim-required': 'meet.err.claimRequired',
      'evidence-required': 'meet.err.evidenceRequired',
      'rebuttal-required': 'meet.err.rebuttalRequired',
      'unknown-claim': 'meet.err.unknownClaim',
      'duplicate-id': 'meet.err.duplicateId',
      'human-decision-required': 'meet.err.humanDecisionRequired',
      'empty-decision': 'meet.err.emptyDecision',
      'MEETING_NOT_FOUND': 'meet.err.notFound',
    };
    if (code && keys[code]) return t(keys[code]);
    return e && e.message ? String(e.message) : String(e);
  }

  /** @param {any} [m] */
  function meetingClaims(m) {
    const utterances = m && Array.isArray(m.utterances) ? m.utterances : [];
    /** @type {Array<{ id: string, text: string, speakerId: string }>} */
    const out = [];
    /** @type {Set<string>} */
    const seen = new Set();
    for (const u of utterances) {
      const claims = u && Array.isArray(u.claims) ? u.claims : [];
      for (const c of claims) {
        if (!c || !c.id || seen.has(c.id)) continue;
        seen.add(String(c.id));
        out.push({ id: String(c.id), text: String(c.text || ''), speakerId: String(u.speakerId || '') });
      }
    }
    return out;
  }

  /** @param {any} [m] */
  function renderMeetingActionPanel(m) {
    const status = m && m.status ? String(m.status) : '';
    const utterances = m && Array.isArray(m.utterances) ? m.utterances : [];
    const round = Number(m && m.round) || 1;
    const openForSpeech = status === 'open' || status === 'proposing' || status === 'challenging';
    let html = '';
    if (openForSpeech) {
      const stances = round >= 2 ? ['propose', 'support', 'challenge', 'note'] : ['propose', 'support', 'note'];
      const hasRoundUtterance = utterances.some(/** @param {any} [u] */ u => Number(u.round) === round);
      const canAdvance = (status === 'proposing' || status === 'challenging') && hasRoundUtterance;
      html += '<div class="meeting-action-card" data-meeting-action="speak">'
        + `<h3>${esc(t('meet.actSpeak'))}</h3>`
        + '<div class="meeting-grid-3">'
        + `<label class="meeting-field"><span>${esc(t('meet.actSpeaker'))}</span><input type="text" data-meeting-field="speakerId" placeholder="${esc(t('meet.actSpeakerPh'))}" aria-label="${esc(t('meet.actSpeaker'))}"></label>`
        + `<label class="meeting-field"><span>${esc(t('meet.actKind'))}</span><select data-meeting-field="kind" aria-label="${esc(t('meet.actKind'))}">`
        + `<option value="human">${esc(t('meet.kindHuman'))}</option><option value="agent">${esc(t('meet.kindAgent'))}</option></select></label>`
        + `<label class="meeting-field"><span>${esc(t('meet.actStance'))}</span><select data-meeting-field="stance" aria-label="${esc(t('meet.actStance'))}">`
        + stances.map(/** @param {string} [stance] */ stance => `<option value="${esc(stance)}">${esc(t('meet.stance.' + stance))}</option>`).join('')
        + '</select></label></div>'
        + `<label class="meeting-field" style="margin-top:8px"><span>${esc(t('meet.claimText'))}</span><input type="text" data-meeting-field="claim" placeholder="${esc(t('meet.claimPh'))}" aria-label="${esc(t('meet.claimText'))}"></label>`
        + '<div class="meeting-grid-3" style="margin-top:8px">'
        + `<label class="meeting-field"><span>${esc(t('meet.evidenceKind'))}</span><select data-meeting-field="evidenceKind" aria-label="${esc(t('meet.evidenceKind'))}">`
        + ['fact', 'observation', 'reference', 'counterexample'].map(/** @param {string} [kind] */ kind => `<option value="${esc(kind)}">${esc(t('meet.evidence.' + kind))}</option>`).join('')
        + '</select></label>'
        + `<label class="meeting-field"><span>${esc(t('meet.evidenceRef'))}</span><input type="text" data-meeting-field="evidenceRef" placeholder="${esc(t('meet.evidenceRefPh'))}" aria-label="${esc(t('meet.evidenceRef'))}"></label>`
        + `<label class="meeting-field"><span>${esc(t('meet.evidenceNote'))}</span><input type="text" data-meeting-field="evidenceNote" aria-label="${esc(t('meet.evidenceNote'))}"></label>`
        + '</div>'
        + (round >= 2
          ? `<label class="meeting-field" style="margin-top:8px"><span>${esc(t('meet.rebutsLabel'))}</span><input type="text" data-meeting-field="rebuts" placeholder="${esc(t('meet.rebutsPh'))}" aria-label="${esc(t('meet.rebutsLabel'))}"></label>`
          : '')
        + `<div class="meeting-form-actions" style="margin-top:10px"><button type="button" class="btn primary" data-meeting-submit="utterance">${esc(t('meet.submitUtterance'))}</button></div>`
        + '</div>';
      html += '<div class="meeting-action-card" data-meeting-action="advance">'
        + `<div class="meeting-form-actions"><button type="button" class="btn" data-meeting-advance${canAdvance ? '' : ' disabled'}>${esc(t('meet.advance'))}</button>`
        + (!hasRoundUtterance ? `<span class="meeting-field">${esc(t('meet.advanceDisabled'))}</span>` : '')
        + '</div></div>';
    } else if (status === 'converging') {
      const claims = meetingClaims(m);
      html += `<div class="meeting-action-card" data-meeting-action="decide"><h3>${esc(t('meet.commitDecision'))}</h3>`;
      if (!claims.length) {
        html += `<div class="meeting-field">${esc(t('meet.noUtterances'))}</div>`;
      } else {
        html += `<div class="meeting-field">${esc(t('meet.decisionClaimHint'))}</div><div class="meeting-claims">`
          + claims.map(/** @param {any} [c] */ c => `<div class="meeting-claim-row"><span class="mono">${esc(c.id)}</span>`
            + `<span>${esc(c.text)}${c.speakerId ? ` <span class="hint">(${esc(c.speakerId)})</span>` : ''}</span>`
            + `<select data-meeting-decision-claim="${esc(c.id)}" aria-label="${esc(t('meet.decisionClaims') + ' ' + c.id)}">`
            + `<option value="">${esc(t('meet.decisionNone'))}</option>`
            + `<option value="chosen">${esc(t('meet.decisionChosen'))}</option>`
            + `<option value="rejected">${esc(t('meet.decisionRejected'))}</option></select></div>`).join('')
          + '</div>'
          + '<div class="meeting-grid-2">'
          + `<label class="meeting-field"><span>${esc(t('meet.by'))}</span><input type="text" data-meeting-decision-field="by" placeholder="${esc(t('meet.byPh'))}" aria-label="${esc(t('meet.by'))}"></label>`
          + `<label class="meeting-field"><span>${esc(t('meet.rationale'))}</span><input type="text" data-meeting-decision-field="rationale" placeholder="${esc(t('meet.rationalePh'))}" aria-label="${esc(t('meet.rationale'))}"></label>`
          + '</div>'
          + `<div class="meeting-form-actions" style="margin-top:10px"><button type="button" class="btn primary" data-meeting-submit="decision">${esc(t('meet.commitDecision'))}</button></div>`;
      }
      html += '</div>';
    } else if (status === 'decided' || status === 'archived' || status === 'abandoned') {
      html += `<div class="meeting-closed-hint">${esc(t('meet.closedHint'))}</div>`;
    }
    html += '<div class="meeting-error" data-meeting-error role="alert"></div>';
    return html;
  }

  async function createMeetingFromForm() {
    const topicEl = /** @type {any} */ ($('meetingCreateTopic'));
    const maxEl = /** @type {any} */ ($('meetingCreateMaxRounds'));
    const btn = /** @type {any} */ ($('btnMeetingCreate'));
    const errEl = $('meetingCreateError');
    const topic = topicEl ? String(topicEl.value || '').trim() : '';
    const maxRounds = Number(maxEl && String(maxEl.value || '').trim() !== '' ? String(maxEl.value).trim() : '2');
    if (errEl) errEl.textContent = '';
    if (!topic) {
      const msg = t('meet.topicRequired');
      if (errEl) errEl.textContent = msg;
      toast(msg, 'bad');
      return;
    }
    if (!Number.isInteger(maxRounds) || maxRounds < 1 || maxRounds > 5) {
      const msg = t('meet.maxRoundsInvalid');
      if (errEl) errEl.textContent = msg;
      toast(msg, 'bad');
      return;
    }
    if (btn) btn.disabled = true;
    try {
      const created = await api('POST', '/api/v1/meetings', { topic, maxRounds });
      if (topicEl) topicEl.value = '';
      if (maxEl) maxEl.value = '2';
      toast(t('meet.createDone'), 'ok');
      await loadMeetings();
      if (created && created.id) await loadMeetingDetail(created.id);
    } catch (/** @type {any} */ e) {
      const msg = meetingErrorText(e);
      if (errEl) errEl.textContent = msg;
      toast(msg, 'bad');
    } finally {
      if (btn) btn.disabled = false;
    }
  }

  $('btnMeetingCreate').addEventListener('click', createMeetingFromForm);

  $('meetingDetailBody').addEventListener('click', async function (/** @type {any} */ ev) {
    const target = ev.target instanceof Element ? ev.target : null;
    if (!target) return;
    const body = $('meetingDetailBody');
    const errEl = body ? body.querySelector('[data-meeting-error]') : null;
    /** @param {string} msg */
    const showError = (msg) => { if (errEl) errEl.textContent = msg; toast(msg, 'bad'); };
    const advanceBtn = /** @type {any} */ (target.closest('[data-meeting-advance]'));
    if (advanceBtn) {
      if (!currentMeetingId || advanceBtn.disabled) return;
      advanceBtn.disabled = true;
      try {
        const next = await api('POST', '/api/v1/meetings/' + encodeURIComponent(currentMeetingId) + '/advance');
        renderMeetingDetail(next);
        await loadMeetings();
        toast(t('meet.advanceDone'), 'ok');
      } catch (/** @type {any} */ e) {
        showError(meetingErrorText(e));
        if (advanceBtn.isConnected) advanceBtn.disabled = false;
      }
      return;
    }
    const utteranceBtn = /** @type {any} */ (target.closest('[data-meeting-submit="utterance"]'));
    if (utteranceBtn) {
      if (!currentMeetingId || utteranceBtn.disabled) return;
      const card = /** @type {any} */ (utteranceBtn.closest('[data-meeting-action="speak"]'));
      /** @param {string} name */
      const field = (name) => {
        const el = card ? /** @type {any} */ (card.querySelector('[data-meeting-field="' + name + '"]')) : null;
        return el ? String(el.value || '').trim() : '';
      };
      const speakerId = field('speakerId');
      const kind = field('kind') || 'human';
      const stance = field('stance') || 'propose';
      const claimText = field('claim');
      const evidenceKind = field('evidenceKind') || 'reference';
      const evidenceRef = field('evidenceRef');
      const evidenceNote = field('evidenceNote');
      const rebutsRaw = field('rebuts');
      if (!speakerId) { showError(t('meet.needSpeaker')); return; }
      if ((stance === 'propose' || stance === 'challenge') && !claimText) { showError(t('meet.needClaim')); return; }
      const rebuts = stance === 'challenge' ? rebutsRaw.split(/[,\s]+/).map(/** @param {string} [v] */ v => String(v || '').trim()).filter(Boolean) : [];
      if (stance === 'challenge' && (!claimText || !rebuts.length || !evidenceRef)) { showError(t('meet.needChallengeFields')); return; }
      const evidence = evidenceRef ? [{ kind: evidenceKind, ref: evidenceRef, note: evidenceNote }] : [];
      const claims = claimText ? [{ text: claimText, evidence }] : [];
      /** @type {Record<string, any>} */
      const payload = { speakerId, kind, stance, claims };
      if (stance === 'challenge') payload.rebuts = rebuts;
      utteranceBtn.disabled = true;
      try {
        const next = await api('POST', '/api/v1/meetings/' + encodeURIComponent(currentMeetingId) + '/utterances', payload);
        renderMeetingDetail(next);
        await loadMeetings();
        toast(t('meet.speakDone'), 'ok');
      } catch (/** @type {any} */ e) {
        showError(meetingErrorText(e));
        if (utteranceBtn.isConnected) utteranceBtn.disabled = false;
      }
      return;
    }
    const decisionBtn = /** @type {any} */ (target.closest('[data-meeting-submit="decision"]'));
    if (decisionBtn) {
      if (!currentMeetingId || decisionBtn.disabled) return;
      const card = /** @type {any} */ (decisionBtn.closest('[data-meeting-action="decide"]'));
      if (!card) return;
      const byEl = /** @type {any} */ (card.querySelector('[data-meeting-decision-field="by"]'));
      const rationaleEl = /** @type {any} */ (card.querySelector('[data-meeting-decision-field="rationale"]'));
      const by = byEl ? String(byEl.value || '').trim() : '';
      const rationale = rationaleEl ? String(rationaleEl.value || '').trim() : '';
      /** @type {string[]} */
      const chosen = [];
      /** @type {string[]} */
      const rejected = [];
      card.querySelectorAll('[data-meeting-decision-claim]').forEach(/** @param {any} [sel] */ sel => {
        const id = sel.getAttribute('data-meeting-decision-claim');
        if (!id) return;
        if (sel.value === 'chosen') chosen.push(id);
        else if (sel.value === 'rejected') rejected.push(id);
      });
      if (!by || !rationale) { showError(t('meet.needDecisionBy')); return; }
      if (!chosen.length && !rejected.length) { showError(t('meet.needDecisionClaims')); return; }
      decisionBtn.disabled = true;
      try {
        const next = await api('POST', '/api/v1/meetings/' + encodeURIComponent(currentMeetingId) + '/decision', { by, rationale, chosenClaimIds: chosen, rejectedClaimIds: rejected });
        renderMeetingDetail(next);
        await loadMeetings();
        toast(t('meet.decisionDone'), 'ok');
      } catch (/** @type {any} */ e) {
        showError(meetingErrorText(e));
        if (decisionBtn.isConnected) decisionBtn.disabled = false;
      }
      return;
    }
  });

  /** @param {string} id */
  async function loadMeetingDetail(id) {
    currentMeetingId = id;
    $('meetingDetailPanel').hidden = false;
    $('meetingDetailHint').textContent = id;
    const body = $('meetingDetailBody');
    body.innerHTML = emptyRow(t('common.loading'));
    try {
      const m = await api('GET', '/api/v1/meetings/' + encodeURIComponent(id));
      renderMeetingDetail(m);
    } catch (/** @type {any} */ e) {
      body.innerHTML = emptyRow(t('meet.detailFailed', { msg: e && e.message ? e.message : e }));
    }
  }

  /** @param {any} [m] */
  function renderMeetingDetail(m) {
    const body = $('meetingDetailBody');
    const utterances = Array.isArray(m.utterances) ? m.utterances : [];
    const decisions = Array.isArray(m.decisions) ? m.decisions : [];
    let html = `<div class="audit-filter" style="margin-bottom:10px">
      <strong>${esc(m.topic)}</strong> ${badge(m.status, meetingStatusClass(m.status))}
      <span class="af-count">${esc(m.id)} · ${esc(t('meet.roundValue', { round: m.round, max: m.maxRounds }))}</span>
      <button class="btn small" id="btnMeetingExport">${esc(t('meet.export'))}</button>
    </div>`;
    html += renderMeetingActionPanel(m);
    html += `<h3>${esc(t('meet.utterancesTitle'))} (${utterances.length})</h3>`;
    if (!utterances.length) {
      html += emptyRow(t('meet.noUtterances'));
    } else {
      html += '<table><colgroup><col style="width:14%"><col style="width:7%"><col style="width:11%"><col style="width:56%"><col style="width:12%"></colgroup><tr><th>'
        + esc(t('meet.speaker')) + '</th><th>' + esc(t('meet.round')) + '</th><th>' + esc(t('meet.stance')) + '</th><th>'
        + esc(t('meet.content')) + '</th><th>' + esc(t('meet.colCreated')) + '</th></tr>';
      for (const u of utterances) {
        const claims = Array.isArray(u.claims) ? u.claims : [];
        const claimHtml = claims.map(/** @param {any} [c] */ c => {
          const ev = (Array.isArray(c.evidence) ? c.evidence : []).map(/** @param {any} [x] */ x => `${esc(x.kind)}:${esc(x.ref)}${x.note ? ' (' + esc(x.note) + ')' : ''}`).join('; ');
          return `<div><span class="mono">${esc(c.id)}</span> ${esc(c.text)}${ev ? ` <span class="hint">${ev}</span>` : ''}</div>`;
        }).join('');
        const rebuts = Array.isArray(u.rebuts) ? u.rebuts : [];
        const rebutHtml = rebuts.length ? `<div class="hint">${esc(t('meet.rebuts'))}: ${esc(rebuts.join(', '))}</div>` : '';
        html += `<tr>
          <td class="mono" style="font-size:12px">${esc(u.speakerId)}</td>
          <td class="num">R${esc(String(u.round))}</td>
          <td>${badge(u.stance, meetingStanceClass(u.stance))}</td>
          <td>${claimHtml || '—'}${rebutHtml}</td>
          <td class="mono" style="font-size:12px">${fmtTime(u.at)}</td>
        </tr>`;
      }
      html += '</table>';
    }
    html += `<h3>${esc(t('meet.decisionsTitle'))} (${decisions.length})</h3>`;
    if (!decisions.length) {
      html += emptyRow(t('meet.noDecisions'));
    } else {
      html += '<table><colgroup><col style="width:9%"><col style="width:12%"><col style="width:14%"><col style="width:14%"><col style="width:39%"><col style="width:12%"></colgroup><tr><th>'
        + 'ID</th><th>' + esc(t('meet.by')) + '</th><th>' + esc(t('meet.chosen')) + '</th><th>' + esc(t('meet.rejected')) + '</th><th>'
        + esc(t('meet.rationale')) + '</th><th>' + esc(t('meet.colCreated')) + '</th></tr>';
      for (const d of decisions) {
        html += `<tr>
          <td class="mono" style="font-size:12px">${esc(d.id)}</td>
          <td class="mono" style="font-size:12px">${esc(d.by)}</td>
          <td class="mono" style="font-size:12px">${esc((d.chosenClaimIds || []).join(', ') || '—')}</td>
          <td class="mono" style="font-size:12px">${esc((d.rejectedClaimIds || []).join(', ') || '—')}</td>
          <td>${esc(d.rationale || '—')}</td>
          <td class="mono" style="font-size:12px">${fmtTime(d.at)}</td>
        </tr>`;
      }
      html += '</table>';
    }
    body.innerHTML = html;
    const exportBtn = $('btnMeetingExport');
    if (exportBtn) exportBtn.addEventListener('click', function () { downloadMeetingMinutes(m.id); });
  }

  /** @param {string} id */
  async function downloadMeetingMinutes(id) {
    if (!id) return;
    try {
      const result = /** @type {{ text: string, headers: Headers }} */ (await apiText(
        'GET',
        '/api/v1/meetings/' + encodeURIComponent(id) + '/markdown',
        { withHeaders: true },
      ));
      let name = id + '.md';
      const disposition = result.headers.get('content-disposition') || '';
      const star = /filename\*=UTF-8''([^;]+)/i.exec(disposition);
      const plain = /filename="([^"]+)"/i.exec(disposition);
      if (star) {
        try { name = decodeURIComponent(star[1] || ''); } catch (/** @type {any} */ e) { /* keep fallback */ }
      } else if (plain && plain[1]) {
        name = plain[1];
      }
      const blob = new Blob([result.text], { type: 'text/markdown;charset=utf-8' });
      const blobUrl = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = blobUrl;
      link.download = name;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      setTimeout(function () { URL.revokeObjectURL(blobUrl); }, 4000);
      toast(t('meet.exportDone', { name }), 'ok');
    } catch (/** @type {any} */ e) {
      toast(t('meet.exportFail', { msg: e && e.message ? e.message : e }), 'bad');
    }
  }

  // 6.23 评测运行只读视图：读离线 runner 写入的 eval-runs 存储（GET /api/v1/eval-runs），
  // 列表 → 详情（分类统计 / 失败检查）；无筛选、无写动作，全部字段 esc()。
  /** @type {Record<string, any>} */
  let evalRunsById = {};
  let currentEvalId = '';

  async function loadEvals() {
    try {
      const data = await api('GET', '/api/v1/eval-runs');
      const rows = (data && Array.isArray(data.runs)) ? data.runs : [];
      evalRunsById = {};
      for (const r of rows) evalRunsById[String(r.runId)] = r;
      $('evalCount').textContent = t('eval.count', { n: rows.length });
      renderEvalsList(rows);
      if (currentEvalId && !evalRunsById[currentEvalId]) {
        currentEvalId = '';
        $('evalDetailPanel').hidden = true;
        $('evalDetailBody').innerHTML = '';
      } else if (currentEvalId) {
        renderEvalDetail(evalRunsById[currentEvalId]);
      }
    } catch (/** @type {any} */ e) {
      $('evalCount').textContent = '';
      $('evalsBody').innerHTML = emptyRow(e && e.status === 404 ? t('eval.unconfigured') : t('eval.loadFailed', { msg: e && e.message ? e.message : e }));
    }
  }

  /** @param {any[]} rows */
  function renderEvalsList(rows) {
    const el = $('evalsBody');
    if (!rows.length) { el.innerHTML = emptyRow(t('eval.empty')); return; }
    let html = '<table><colgroup><col style="width:15%"><col style="width:11%"><col style="width:15%"><col style="width:11%"><col style="width:7%"><col style="width:7%"><col style="width:7%"><col style="width:7%"><col style="width:7%"><col style="width:13%"></colgroup><tr><th>'
      + esc(t('eval.colRanAt')) + '</th><th>' + esc(t('eval.colSuite')) + '</th><th>' + esc(t('eval.colModel')) + '</th><th>'
      + esc(t('eval.colJudge')) + '</th><th>' + esc(t('eval.colCases')) + '</th><th>' + esc(t('eval.colPassed')) + '</th><th>'
      + esc(t('eval.colFailed')) + '</th><th>' + esc(t('eval.colBlocked')) + '</th><th>' + esc(t('eval.colWarned')) + '</th><th>'
      + esc(t('eval.colActions')) + '</th></tr>';
    for (const r of rows) {
      const report = (r && r.report && typeof r.report === 'object') ? r.report : {};
      const runId = String(r.runId || '');
      html += `<tr>
        <td class="mono" style="font-size:12px">${fmtTime(r.ranAt)}</td>
        <td><strong>${esc(r.suite)}</strong><div class="mono" style="font-size:12px;color:var(--text-2)">${esc(runId)}</div></td>
        <td class="mono" style="font-size:12px">${esc(r.model)}</td>
        <td class="mono" style="font-size:12px">${esc(r.judgeModel || '—')}</td>
        <td class="num">${esc(String(Number(report.caseCount) || 0))}</td>
        <td class="num">${esc(String(Number(report.passed) || 0))}</td>
        <td class="num">${esc(String(Number(report.failed) || 0))}</td>
        <td class="num">${esc(String(Number(report.blocked) || 0))}</td>
        <td class="num">${esc(String(Number(report.warned) || 0))}</td>
        <td><button class="btn small" data-eval-open="${esc(runId)}">${esc(t('eval.open'))}</button></td>
      </tr>`;
    }
    el.innerHTML = html + '</table>';
  }

  $('evalsBody').addEventListener('click', function (/** @type {any} */ ev) {
    const node = ev.target instanceof Element ? ev.target.closest('[data-eval-open]') : null;
    if (!node) return;
    const id = node.getAttribute('data-eval-open') || '';
    if (id && evalRunsById[id]) showEvalDetail(id);
  });

  $('btnEvalsRefresh').addEventListener('click', loadEvals);

  /** @param {string} id */
  function showEvalDetail(id) {
    currentEvalId = id;
    $('evalDetailPanel').hidden = false;
    $('evalDetailHint').textContent = id;
    renderEvalDetail(evalRunsById[id]);
  }

  /** @param {any} [r] */
  function renderEvalDetail(r) {
    const body = $('evalDetailBody');
    if (!r) { body.innerHTML = emptyRow(t('eval.empty')); return; }
    const report = (r.report && typeof r.report === 'object') ? r.report : {};
    const byFamily = (report.byFamily && typeof report.byFamily === 'object') ? report.byFamily : {};
    const families = Object.keys(byFamily);
    const cases = Array.isArray(r.cases) ? r.cases : [];
    const failures = [];
    for (const c of cases) {
      const checks = (c && Array.isArray(c.checks)) ? c.checks : [];
      for (const k of checks) {
        if (k && k.passed === false) failures.push({ caseId: c.caseId || '', check: k });
      }
    }
    let html = `<div class="audit-filter" style="margin-bottom:10px">
      <span class="af-count">${esc(t('eval.colSuite'))}: <strong>${esc(r.suite || '—')}</strong></span>
      <span class="af-count">${esc(t('eval.colModel'))}: ${esc(r.model || '—')}</span>
      <span class="af-count">${esc(t('eval.colJudge'))}: ${esc(r.judgeModel || '—')}</span>
      <span class="af-count">${esc(t('eval.colRevision'))}: ${esc(r.revision || '—')}</span>
      <span class="af-count">${esc(t('eval.colRanAt'))}: ${fmtTime(r.ranAt)}</span>
    </div>`;
    html += `<div class="audit-filter" style="margin-bottom:10px">
      <span class="af-count">${esc(t('eval.colCases'))}: <strong>${esc(String(Number(report.caseCount) || 0))}</strong></span>
      <span class="af-count">${esc(t('eval.colPassed'))}: ${esc(String(Number(report.passed) || 0))}</span>
      <span class="af-count">${esc(t('eval.colFailed'))}: ${esc(String(Number(report.failed) || 0))}</span>
      <span class="af-count">${esc(t('eval.colBlocked'))}: ${esc(String(Number(report.blocked) || 0))}</span>
      <span class="af-count">${esc(t('eval.colWarned'))}: ${esc(String(Number(report.warned) || 0))}</span>
    </div>`;
    html += `<h3>${esc(t('eval.familyTitle'))} (${families.length})</h3>`;
    if (!families.length) {
      html += emptyRow(t('eval.noFamilies'));
    } else {
      html += '<table><colgroup><col style="width:40%"><col style="width:20%"><col style="width:20%"><col style="width:20%"></colgroup><tr><th>'
        + esc(t('eval.colFamily')) + '</th><th>' + esc(t('eval.colTotal')) + '</th><th>' + esc(t('eval.colPassed')) + '</th><th>'
        + esc(t('eval.colBlocked')) + '</th></tr>';
      for (const f of families) {
        const row = byFamily[f] || {};
        html += `<tr>
          <td class="mono" style="font-size:12px">${esc(f)}</td>
          <td class="num">${esc(String(Number(row.total) || 0))}</td>
          <td class="num">${esc(String(Number(row.passed) || 0))}</td>
          <td class="num">${esc(String(Number(row.blocked) || 0))}</td>
        </tr>`;
      }
      html += '</table>';
    }
    html += `<h3>${esc(t('eval.failuresTitle'))} (${failures.length})</h3>`;
    if (!failures.length) {
      html += emptyRow(t('eval.noFailures'));
    } else {
      html += '<table><colgroup><col style="width:20%"><col style="width:22%"><col style="width:12%"><col style="width:10%"><col style="width:36%"></colgroup><tr><th>'
        + esc(t('eval.colCase')) + '</th><th>' + esc(t('eval.colCheck')) + '</th><th>' + esc(t('eval.colFamily')) + '</th><th>'
        + esc(t('eval.colSeverity')) + '</th><th>' + esc(t('eval.colDetail')) + '</th></tr>';
      for (const f of failures) {
        const k = f.check || {};
        html += `<tr>
          <td class="mono" style="font-size:12px">${esc(f.caseId)}</td>
          <td>${esc(k.name)}</td>
          <td class="mono" style="font-size:12px">${esc(k.family)}</td>
          <td>${badge(k.severity, k.severity === 'block' ? 'bad' : 'warn')}</td>
          <td>${esc(k.detail || '—')}</td>
        </tr>`;
      }
      html += '</table>';
    }
    body.innerHTML = html;
  }

  // ===== 写操作 =====
  /**
   * @param {any} [act]
   * @param {any} [id]
   * @param {any} [extra]
   */
async function doAction(act, id, extra) {
    const path = /** @type {Record<string, any>} */ ({ approve: '/api/escalations/' + id + '/approve', reject: '/api/escalations/' + id + '/reject', resolve: '/api/escalations/' + id + '/resolve' })[act];
    try {
      const body = extra || {};
      await api('POST', path, body);
      toast(t('action.executed', { msg: act + ' ' + id }), 'ok');
      await loadEscalations();
    } catch (/** @type {any} */ e) {
      toast(t('action.failed', { msg: e.message }), 'bad');
    }
  }

  // ===== 只读展开（版本史 / 首日简报）：与 data-act 写链分离，无确认门、零写路径 =====
  /**
   * @param {any} [btn]
   */
async function toggleSkillVersions(btn) {
    const id = btn.getAttribute('data-id');
    const row = btn.closest('tr');
    if (!row || !id) return;
    const open = row.nextElementSibling && row.nextElementSibling.classList.contains('ver-row');
    if (open) { row.nextElementSibling.remove(); return; }
    row.parentNode.querySelectorAll('.ver-row').forEach(/** @param {any} [el] */ el => el.remove());
    const detail = document.createElement('tr');
    detail.className = 'ver-row';
    detail.innerHTML = '<td colspan="7"><div class="empty">' + esc(t('skill.versionsLoading')) + '</div></td>';
    row.parentNode.insertBefore(detail, row.nextSibling);
    try {
      const d = await api('GET', '/api/skills/' + encodeURIComponent(id) + '/versions');
      const versions = (d && d.versions) || [];
      if (!versions.length) { detail.innerHTML = '<td colspan="7">' + emptyRow(t('skill.versionsEmpty')) + '</td>'; return; }
      const vrow = /** @param {any} [v] */ v => `<tr>
        <td class="mono">${esc(v.version)}</td>
        <td>${badge(v.status || '—', v.status === 'active' ? 'ok' : v.status === 'deprecated' ? 'warn' : '')}</td>
        <td>${esc(v.domain || '—')}</td>
        <td class="mono" style="font-size:12px">${esc((v.providedBy || []).join(', ') || '—')}</td>
        <td style="font-size:12px">${esc((v.permissions || []).join(', ') || '—')}</td>
        <td class="mono" style="font-size:12px">${v.registeredAt ? fmtTime(v.registeredAt) : '—'}</td>
      </tr>`;
      detail.innerHTML = '<td colspan="7"><div style="font-size:12px;color:var(--text-2);margin-bottom:4px">' + esc(t('skill.versionsTitle', { id })) + '</div>'
        + '<table><colgroup><col style="width:10%"><col style="width:12%"><col style="width:12%"><col style="width:24%"><col style="width:22%"><col style="width:20%"></colgroup><tr><th>' + esc(t('col.version')) + '</th><th>' + esc(t('col.status')) + '</th><th>' + esc(t('col.domain')) + '</th><th>' + esc(t('col.provider')) + '</th><th>' + esc(t('col.perms')) + '</th><th>' + esc(t('col.registered')) + '</th></tr>' + versions.map(vrow).join('') + '</table></td>';
    } catch (/** @type {any} */ e) {
      detail.innerHTML = '<td colspan="7">' + emptyRow(t('skill.versionsFailed', { msg: e.message })) + '</td>';
    }
  }

  /**
   * @param {any} [row]
   * @param {any} [id]
   */
function employeeProfileDetail(row, id) {
    const emp = (state.orgEmployees || []).find(/** @param {any} [e] */ e => e.id === id);
    const detail = document.createElement('tr');
    detail.className = 'emp-row';
    const e = emp || {};
    const p = e.profile || {};
    const team = (state.orgTeams || []).find(/** @param {any} [tm] */ tm => tm.id === e.teamId);
    const report = (state.orgEmployees || []).find(/** @param {any} [x] */ x => x.id === e.reportTo);
    const auth = e.authority || {};
    /**
     * @type {Array<{ label: string, value: string, mono?: boolean, wide?: boolean }>}
     */
const items = [
      { label: t('org.empName'), value: e.name || '—' },
      { label: t('col.staff'), value: e.staffId || '—', mono: true },
      { label: t('org.empType'), value: e.type ? tl('org.type.' + e.type, e.type) : '—' },
      { label: t('org.empStatus'), value: tl('org.status.' + (e.status || ''), e.status || '—') },
      { label: t('org.empTeam'), value: team ? team.name : t('org.noTeam') },
      { label: t('org.empReportTo'), value: report ? orgEmployeeLabel(report) : t('org.empReportNone') },
      { label: t('org.empOrgAuthority'), value: auth.org ? tl('org.role.' + auth.org, auth.org) : t('org.empAuthNone') },
      { label: t('org.empTeamAuthority'), value: auth.team ? tl('org.role.' + auth.team, auth.team) : t('org.empAuthNone') },
    ];
    if (p.role) items.push({ label: t('org.empRole'), value: p.role });
    if (p.runtimeId) items.push({ label: t('org.empRuntime'), value: p.runtimeId, mono: true });
    if (p.concurrency != null) items.push({ label: t('org.empConcurrency'), value: String(p.concurrency) });
    if (Array.isArray(p.skills) && p.skills.length) items.push({ label: t('org.empSkills'), value: p.skills.join(', '), mono: true, wide: true });
    if (p.contact && p.contact.email) items.push({ label: t('org.empEmail'), value: p.contact.email });
    if (p.bio) items.push({ label: t('org.empBio'), value: p.bio, wide: true });
    detail.innerHTML = '<td colspan="6"><div class="emp-profile">'
      + items.map(item => `<div class="emp-profile-item${item.wide ? ' is-wide' : ''}"><span class="emp-profile-label">${esc(item.label)}</span><span class="emp-profile-value${item.mono ? ' mono' : ''}">${esc(item.value)}</span></div>`).join('')
      + '</div></td>';
    row.parentNode.insertBefore(detail, row.nextSibling);
  }

  /**
   * @param {any} [btn]
   */
function toggleEmployeeProfile(btn) {
    const id = btn.getAttribute('data-id') || '';
    const row = btn.closest('tr');
    if (!row || !id) return;
    row.parentNode.querySelectorAll('.emp-row').forEach(/** @param {any} [el] */ el => el.remove());
    if (state.expandedEmployee === id) { state.expandedEmployee = null; return; }
    state.expandedEmployee = id;
    employeeProfileDetail(row, id);
  }

  // The view re-renders on every poll; a detail the operator opened must not
  // collapse under them just because the clock ticked.
  function restoreEmployeeProfile() {
    if (!state.expandedEmployee) return;
    const btn = document.querySelector('[data-read="employee-profile"][data-id="' + state.expandedEmployee + '"]');
    const row = btn && btn.closest('tr');
    if (row) employeeProfileDetail(row, state.expandedEmployee);
  }

  document.addEventListener('click', function (/** @type {any} */ ev) {
    const btn = ev.target.closest('[data-read]');
    if (!btn) return;
    const read = btn.getAttribute('data-read');
    if (read === 'skill-versions') toggleSkillVersions(btn);
    if (read === 'employee-profile') toggleEmployeeProfile(btn);
  });

  document.addEventListener('click', async function (/** @type {any} */ ev) {
    const btn = ev.target.closest('[data-act]');
    if (!btn) return;
    const act = btn.getAttribute('data-act');
    const id = btn.getAttribute('data-id');
    if (act === 'approve' || act === 'reject') {
      const note = $('note-' + id) ? $('note-' + id).value.trim() : '';
      if (!(await confirmDialog({ body: t('esc.confirmAction', { action: act === 'approve' ? t('esc.approve') : t('esc.reject'), id }), danger: act === 'reject' }))) return;
      doAction(act, id, note ? { note } : {});
    } else if (act === 'resolve') {
      const stanceEl = $('stance-' + id);
      const note = $('note-' + id) ? $('note-' + id).value.trim() : '';
      if (!stanceEl || !stanceEl.value) { toast(t('esc.needStance'), 'bad'); return; }
      if (!(await confirmDialog({ body: t('esc.confirmStance', { stance: stanceEl.value, id }) }))) return;
      doAction('resolve', id, { stance: stanceEl.value, ...(note ? { note } : {}) });
    } else if (act === 'approve-resume') {
      const input = await promptDialog({
        title: t('esc.resumeTitle'),
        body: t('esc.resumeBody', { id }),
        placeholder: '{"key": "value"}',
        confirmLabel: t('esc.approveResume'),
      });
      if (input === null) return;
      let params;
      try {
        params = JSON.parse(input);
        if (!params || typeof params !== 'object' || Array.isArray(params)) throw new Error('not an object');
      } catch { toast(t('esc.resumeBadJson'), 'bad'); return; }
      const note = $('note-' + id) ? $('note-' + id).value.trim() : '';
      (async () => {
        try {
          await api('POST', '/api/escalations/' + id + '/approve-resume', { params, ...(note ? { note } : {}) });
          toast(t('esc.resumed', { id }), 'ok');
          await loadEscalations();
        } catch (/** @type {any} */ e) { toast(t('action.failed', { msg: e.message }), 'bad'); }
      })();
    } else if (act === 'revoke') {
      const subject = btn.getAttribute('data-subject') || '';
      if (!(await confirmDialog({ body: t('grant.confirmRevoke', { subject, id }), danger: true }))) return;
      (async () => {
        try {
          await api('DELETE', '/api/domains/grants/' + id);
          toast(t('grant.revoked', { id }), 'ok');
          await loadDomains();
        } catch (/** @type {any} */ e) { toast(t('grant.revokeFailed', { msg: e.message }), 'bad'); }
      })();
    } else if (act === 'rt-select') {
      selectRuntime(id);
    } else if (act === 'revoke-contract') {
    } else if (act === 'revoke-contract') {
      if (!(await confirmDialog({ body: t('contract.confirmRevoke', { id }), danger: true }))) return;
      (async () => {
        try {
          await api('DELETE', '/api/delegation-contracts/' + id);
          toast(t('contract.revokedOk', { id }), 'ok');
          await loadContracts();
        } catch (/** @type {any} */ e) { toast(t('common.revokeFailed', { msg: e.message }), 'bad'); }
      })();
    } else if (act === 'revoke-watch') {
      if (!(await confirmDialog({ body: t('watch.confirmRevoke', { id }), danger: true }))) return;
      (async () => {
        try {
          await api('DELETE', '/api/watches/' + id);
          toast(t('watch.revokedOk', { id }), 'ok');
          await loadWatches();
        } catch (/** @type {any} */ e) { toast(t('common.revokeFailed', { msg: e.message }), 'bad'); }
      })();
    } else if (act === 'approve-contract') {
      const note = $('note-' + id) ? $('note-' + id).value.trim() : '';
      if (!(await confirmDialog({ body: t('watch.confirmApprove', { id }) }))) return;
      (async () => {
        try {
          // The endpoint requires grantedBy + limits; the deck states the narrow
          // shape it approves (execute-only is pinned server-side).
          const r = await api('POST', '/api/escalations/' + id + '/approve-contract', {
            grantedBy: 'operator',
            limits: { maxChildTickets: 4, maxConcurrent: 1, windowEndsAt: new Date(Date.now() + 24 * 3600 * 1000).toISOString() },
            ...(note ? { reason: note } : {}),
          });
          toast(t('watch.approved', { contract: (r && r.contract && r.contract.id) || '' }), 'ok');
          await loadEscalations();
        } catch (/** @type {any} */ e) { toast(t('watch.approveFailed', { msg: e.message }), 'bad'); }
      })();
    } else if (act === 'skill-install' || act === 'skill-uninstall' || act === 'skill-deprecate') {
      const version = btn.getAttribute('data-version') || '';
      const kind = act === 'skill-install' ? 'install' : act === 'skill-uninstall' ? 'uninstall' : 'deprecate';
      const confirmKey = { install: 'skill.confirmInstall', uninstall: 'skill.confirmUninstall', deprecate: 'skill.confirmDeprecate' }[kind];
      if (!(await confirmDialog({ body: t(confirmKey, { id, version }), danger: kind !== 'install' }))) return;
      (async () => {
        try {
          await api('POST', '/api/skills/' + encodeURIComponent(id) + '/' + kind, { version });
          const doneKey = { install: 'skill.installed', uninstall: 'skill.uninstalled', deprecate: 'skill.deprecatedDone' }[kind];
          toast(t(doneKey, { id }), 'ok');
          await loadCatalog();
        } catch (/** @type {any} */ e) { toast(t('skill.actionFailed', { action: t('skill.action.' + kind), msg: e.message }), 'bad'); }
      })();
    } else if (act === 'skill-harden') {
      const version = btn.getAttribute('data-version') || '';
      const input = await promptDialog({
        title: t('skill.hardenTitle'),
        body: t('skill.hardenBody', { id, version }),
        placeholder: 'dataDomain:read\nfs:write',
        confirmLabel: t('skill.action.harden'),
      });
      if (input === null) return;
      const permissions = input.split('\n').map(/** @param {any} [l] */ l => l.trim()).filter(Boolean);
      (async () => {
        try {
          await api('POST', '/api/skills/' + encodeURIComponent(id) + '/harden', { version, permissions });
          toast(t('skill.hardened', { id }), 'ok');
          await loadCatalog();
        } catch (/** @type {any} */ e) { toast(t('skill.actionFailed', { action: t('skill.action.harden'), msg: e.message }), 'bad'); }
      })();
    } else if (act === 'mt-lesson' || act === 'mt-assess' || act === 'mt-dismiss') {
      const record = (state.mtList || []).find(/** @param {any} [m] */ m => m.id === id);
      if (!record) { toast(t('mt.loadFailed', { msg: id }), 'bad'); return; }
      if (record.status !== 'teaching') { toast(t('mt.notTeaching', { id }), 'bad'); return; }
      const fail = /** @param {any} [action] */ action => /** @param {any} [e] */ e => toast(t('mt.actionFailed', { action, msg: e.message }), 'bad');
      if (act === 'mt-dismiss') {
        const reason = await promptDialog({ title: t('mt.dismissTitle', { id }), body: t('mt.dismissBody') });
        if (reason === null) return;
        if (!reason.trim()) { toast(t('mt.dismissNeedReason'), 'bad'); return; }
        try {
          await api('POST', '/api/mentorships/' + encodeURIComponent(id) + '/dismiss', { reason: reason.trim() });
          toast(t('mt.dismissDone', { id }), 'ok');
          await loadMentorships();
        } catch (/** @type {any} */ e) { fail(t('mt.dismiss'))(e); }
        return;
      }
      if (act === 'mt-lesson') {
        const raw = await promptDialog({ title: t('mt.lessonTitle', { id }), body: t('mt.lessonBody') });
        if (raw === null) return;
        const lessons = parseMentorLessons(raw);
        if (!lessons.length) { toast(t('mt.lessonNothing'), 'bad'); return; }
        try {
          const updated = await api('POST', '/api/mentorships/' + encodeURIComponent(id) + '/lessons', { lessons });
          toast(t('mt.lessonDone', { id, n: (updated.lessons || []).length }), 'ok');
          await loadMentorships();
        } catch (/** @type {any} */ e) { fail(t('mt.lesson'))(e); }
        return;
      }
      const raw = await promptDialog({ title: t('mt.assessTitle', { id }), body: t('mt.assessBody') });
      if (raw === null) return;
      const parsed = parseMentorChecks(raw);
      if (parsed.bad !== null) { toast(t('mt.checkBad', { line: parsed.bad }), 'bad'); return; }
      if (!parsed.checks.length) { toast(t('mt.assessNothing'), 'bad'); return; }
      try {
        const updated = await api('POST', '/api/mentorships/' + encodeURIComponent(id) + '/assess', { checks: parsed.checks });
        // A failed assessment is an outcome, not a transport error: the toast
        // colour follows what the ledger decided.
        toast(t('mt.assessDone', { status: updated.status, score: Number(updated.score || 0).toFixed(2) }),
          updated.status === 'certified' ? 'ok' : 'bad');
        await loadMentorships();
      } catch (/** @type {any} */ e) { fail(t('mt.assess'))(e); }
    } else if (act === 'revoke-executor' || act === 'reinstate-executor') {
      const name = btn.getAttribute('data-name') || '';
      const revoking = act === 'revoke-executor';
      const verb = revoking ? t('roster.revoke') : t('roster.restore');
      const warn = revoking ? '\n' + t('roster.stickyNote') : '';
      if (!(await confirmDialog({ body: t('roster.confirmAction', { action: verb, name, warn }), danger: revoking }))) return;
      (async () => {
        try {
          if (revoking) await api('DELETE', '/api/executors/' + encodeURIComponent(name));
          else await api('POST', '/api/executors/' + encodeURIComponent(name) + '/reinstate');
          toast(t('roster.actionDone', { action: verb, name }), 'ok');
          const r = await api('GET', '/api/roster');
          renderRoster(r);
        } catch (/** @type {any} */ e) { toast(t('roster.actionFailed', { action: verb, msg: e.message }), 'bad'); }
      })();
    } else if (act === 'connector-connect') {
      const c = (state.connectorsCache || []).find(/** @param {any} [x] */ x => x.id === id);
      if (!c) { toast(t('connector.failed', { message: id }), 'bad'); return; }
      if (c.status !== 'declared') { toast(t('connector.needsDeclared', { name: c.id, status: c.status }), 'bad'); return; }
      if (!(await confirmDialog({ body: t('connector.confirmConnect', { name: c.name, id }), danger: false }))) return;
      (async () => {
        try {
          const r = await api('POST', '/api/connectors/' + encodeURIComponent(id) + '/connect');
          toast(t('connector.connected', { name: id, tools: ((r && r.capabilities && r.capabilities.tools) || []).length }), 'ok');
          await loadCatalog();
        } catch (/** @type {any} */ e) { toast(t('connector.failed', { message: e.message }), 'bad'); }
      })();
    } else if (act === 'connector-revoke') {
      if (!(await confirmDialog({ body: t('connector.confirmRevoke', { id }), danger: true }))) return;
      (async () => {
        try {
          await api('DELETE', '/api/connectors/' + encodeURIComponent(id));
          toast(t('connector.revoked', { id }), 'ok');
          await loadCatalog();
        } catch (/** @type {any} */ e) { toast(t('connector.failed', { message: e.message }), 'bad'); }
      })();
    } else if (act === 'connector-call') {
      const c = (state.connectorsCache || []).find(/** @param {any} [x] */ x => x.id === id);
      if (!c) { toast(t('connector.failed', { message: id }), 'bad'); return; }
      if (c.status !== 'connected') { toast(t('connector.needsConnected', { name: c.id, status: c.status }), 'bad'); return; }
      const tools = (c.capabilities && c.capabilities.tools) || [];
      if (!tools.length) { toast(t('connector.noTools', { name: c.id }), 'bad'); return; }
      const raw = await promptDialog({ title: t('connector.callTitle', { id }), body: t('connector.callBody', { tools: tools.join(', ') }), placeholder: 'toolName {"key":"value"}' });
      if (raw === null) return;
      const m = raw.trim().match(/^(\S+)(?:\s+([\s\S]*))?$/);
      if (!m) { toast(t('connector.badTool', { json: '{}' }), 'bad'); return; }
      const tool = m[1];
      const json = m[2] ? m[2].trim() : '{}';
      if (!tools.includes(tool)) { toast(t('connector.unknownTool', { tool }), 'bad'); return; }
      let args = {};
      try { args = json ? JSON.parse(json) : {}; } catch { toast(t('connector.badJson'), 'bad'); return; }
      if (!(await confirmDialog({ body: t('connector.confirmCall', { id, tool, params: JSON.stringify(args) }), danger: false }))) return;
      (async () => {
        try {
          const r = await api('POST', '/api/connectors/' + encodeURIComponent(id) + '/tools/' + encodeURIComponent(tool) + '/call', { arguments: args });
          toast(t('connector.called', { tool, result: JSON.stringify(r && r.result !== undefined ? r.result : null) }), 'ok');
        } catch (/** @type {any} */ e) { toast(t('connector.failed', { message: e.message }), 'bad'); }
      })();
    } else if (act === 'org-new-org') {
      await openOrgCreateDialog();
    } else if (act === 'org-new-team') {
      await openOrgTeamDialog(btn.getAttribute('data-org') || '', null);
    } else if (act === 'org-edit-team') {
      const team = (state.orgTeams || []).find(/** @param {any} [x] */ x => x.id === id);
      if (team) await openOrgTeamDialog(team.organizationId, team);
    } else if (act === 'org-new-employee') {
      let orgId = btn.getAttribute('data-org') || '';
      if (!orgId) {
        /**
         * @type {any[]}
         */
const orgs = state.orgOrgs || [];
        if (!orgs.length) { toast(t('org.newEmployeeNoOrg'), 'bad'); return; }
        orgId = orgs[0].id;
      }
      await openOrgEmployeeDialog(orgId, null);
    } else if (act === 'org-edit-employee') {
      const emp = (state.orgEmployees || []).find(/** @param {any} [x] */ x => x.id === id);
      if (emp) await openOrgEmployeeDialog(emp.organizationId, emp);
    }
  });

  // ===== 派发与意图详情操作 =====
  $('btnDispatch').addEventListener('click', dispatchIntent);
  $('btnRecognize').addEventListener('click', recognizeIntent);

  $('btnRtCreate').addEventListener('click', createRuntimeProfile);
  $('rtOrg').addEventListener('change', renderRtTeamOptions);

  $('btnExecutorRegister').addEventListener('click', async function () {
    const cardUrl = $('vrCardUrl').value.trim();
    const taskUrl = $('vrTaskUrl').value.trim();
    const token = $('vrToken').value;
    if (!cardUrl) { toast(t('roster.regNeedUrl'), 'bad'); return; }
    if (!(await confirmDialog({ body: t('roster.regConfirm', { url: cardUrl }) }))) return;
    try {
      /** @type {Record<string, any>} */
      const body = { cardUrl };
      if (taskUrl) body.taskUrl = taskUrl;
      if (token.trim()) body.token = token;
      const entry = await api('POST', '/api/executors', body);
      toast(t('roster.regDone', { name: (entry && entry.card && entry.card.name) || cardUrl }), 'ok');
      $('vrCardUrl').value = ''; $('vrTaskUrl').value = ''; $('vrToken').value = '';
      await loadRoster();
    } catch (/** @type {any} */ e) { toast(t('roster.regFailed', { msg: e.message }), 'bad'); }
  });
  $('btnCancelIntent').addEventListener('click', cancelIntent);
  $('btnBackIntent').addEventListener('click', function () { location.hash = '#/monitor'; });

  // ===== 连接配置 =====
  $('btnSaveConn').addEventListener('click', async function () {
    state.conn.base = $('cBase').value.trim() || 'http://127.0.0.1:8787';
    state.conn.token = $('cToken').value.trim();
    saveConn();
    $('corsNote').hidden = true;
    toast(t('conn.savedTesting'));
    try {
      await api('GET', '/api/state');
      setConn(true);
      // The skill list is fetched once at page init, before any connection exists -
      // without this the 派发 form's skill select stays "load failed" until the
      // operator reloads the page, so a first visit cannot dispatch anything at all.
      loadSkills();
      toast(t('conn.testOk', { msg: state.conn.base }), 'ok');
      location.hash = '#/monitor';
    } catch (/** @type {any} */ e) {
      setConn(false);
      toast(t('connect.failed', { msg: e.message }), 'bad');
      if (e.cors) $('corsNote').hidden = false;
    }
  });
  $('btnClearConn').addEventListener('click', function () {
    try { localStorage.removeItem(LS_KEY); } catch { /* noop */ }
    state.conn = { base: 'http://127.0.0.1:8787', token: '' };
    $('cBase').value = state.conn.base;
    $('cToken').value = '';
    setConn(false);
    toast(t('conn.cleared'));
  });

  // ===== 连接器声明（catalog 连接器面，与 HTTP 面同一份 POST /api/connectors） =====
  // 6.19：显式规格注册技能（POST /api/skills）。id/name/version/description 必填，
  // 其余字段为空时不提交，inputs/outputs 需为 JSON 对象，校验失败由服务端 400 报出。
  async function registerSkillFromForm() {
    const id = $('skId').value.trim();
    const name = $('skName').value.trim();
    const version = $('skVersion').value.trim();
    const description = $('skDesc').value.trim();
    if (!id || !name || !version || !description) { toast(t('skill.registerRequired'), 'bad'); return; }
    /** @type {Record<string, any>} */
    const body = { id, name, version, description };
    const domain = $('skDomain').value.trim();
    if (domain) body.domain = domain;
    /** @param {string} raw */
    const split = raw => raw.split(/[,\n]/).map(s => s.trim()).filter(Boolean);
    const tags = split($('skTags').value);
    if (tags.length) body.tags = tags;
    const aliases = split($('skAliases').value);
    if (aliases.length) body.aliases = aliases;
    const permissions = split($('skPerms').value);
    if (permissions.length) body.permissions = permissions;
    const dependencies = split($('skDeps').value);
    if (dependencies.length) body.dependencies = dependencies;
    /** @param {string} field @param {string} elId @returns {boolean} */
    const parseSchemaField = (field, elId) => {
      const raw = $(elId).value.trim();
      if (!raw) return true;
      let parsed;
      try { parsed = JSON.parse(raw); } catch { toast(t('skill.registerBadJson', { field }), 'bad'); return false; }
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) { toast(t('skill.registerBadJson', { field }), 'bad'); return false; }
      body[field] = parsed;
      return true;
    };
    if (!parseSchemaField('inputs', 'skInputs')) return;
    if (!parseSchemaField('outputs', 'skOutputs')) return;
    const btn = $('btnRegisterSkill');
    btn.disabled = true;
    try {
      await api('POST', '/api/skills', body);
      toast(t('skill.registered', { id, version }), 'ok');
      for (const elId of ['skId', 'skName', 'skVersion', 'skDomain', 'skDesc', 'skTags', 'skAliases', 'skPerms', 'skDeps', 'skInputs', 'skOutputs']) $(elId).value = '';
      await loadCatalog();
    } catch (/** @type {any} */ e) {
      toast(t('skill.registerFailed', { msg: e.message }), 'bad');
    } finally {
      btn.disabled = false;
    }
  }
  $('btnRegisterSkill').addEventListener('click', registerSkillFromForm);

  // 6.20：技能组队解析（POST /api/skills/team）。歧义与缺失都显式呈现，不静默选边。
  /** @param {any} r */
  function renderTeamResult(r) {
    const el = $('teamResult');
    const slots = (r && Array.isArray(r.slots)) ? r.slots : [];
    const missing = (r && Array.isArray(r.missingSkills)) ? r.missingSkills : [];
    const ambiguous = (r && Array.isArray(r.ambiguousSkills)) ? r.ambiguousSkills : [];
    const summary = r && r.complete
      ? t('team.summaryComplete', { n: slots.length })
      : t('team.summaryIncomplete', { missing: missing.join(', ') || t('team.none'), ambiguous: ambiguous.join(', ') || t('team.none') });
    let rows = summary ? `<p class="team-summary">${esc(summary)}</p>` : '';
    rows += '<table><tr><th>' + esc(t('team.col.skill')) + '</th><th>' + esc(t('team.col.providers')) + '</th><th>' + esc(t('team.col.status')) + '</th></tr>';
    for (const slot of slots) {
      const providers = (slot.providers || []).join(', ') || t('team.none');
      const statusText = slot.missing ? t('team.slotMissing') : slot.ambiguous ? t('team.slotAmbiguous', { n: (slot.providers || []).length }) : t('team.slotOk');
      const statusCls = slot.missing ? 'bad' : slot.ambiguous ? 'warn' : 'ok';
      rows += `<tr><td class="mono">${esc(slot.skillId)}</td><td class="mono" style="font-size:12px">${esc(providers)}</td><td>${badge(statusText, statusCls)}</td></tr>`;
    }
    rows += '</table>';
    el.innerHTML = rows;
    el.hidden = false;
  }
  async function resolveSkillTeamFromForm() {
    const skills = $('teamSkills').value.split(/[,\n]/).map(/** @param {string} [s] */ s => (s || '').trim()).filter(Boolean);
    if (!skills.length) { toast(t('team.needSkills'), 'bad'); return; }
    const btn = $('btnResolveTeam');
    btn.disabled = true;
    try {
      const r = await api('POST', '/api/skills/team', { skills });
      renderTeamResult(r);
    } catch (/** @type {any} */ e) {
      toast(t('team.failed', { msg: e.message }), 'bad');
    } finally {
      btn.disabled = false;
    }
  }
  $('btnResolveTeam').addEventListener('click', resolveSkillTeamFromForm);

  $('btnDeclareConnector').addEventListener('click', async function () {
    const id = $('cnId').value.trim();
    const name = $('cnName').value.trim() || id;
    const endpoint = $('cnEndpoint').value.trim();
    const command = $('cnCommand').value.trim();
    const token = $('cnToken').value.trim();
    const perms = $('cnPerms').value.split('\n').map(/** @param {any} [s] */ s => s.trim()).filter(Boolean);
    const args = $('cnArgs').value.split('\n').map(/** @param {any} [s] */ s => s.trim()).filter(Boolean);
    if (!id) { toast(t('connector.needId'), 'bad'); return; }
    if (!endpoint && !command) { toast(t('connector.needTransport'), 'bad'); return; }
    try {
      await api('POST', '/api/connectors', {
        id,
        name,
        ...(endpoint ? { endpoint } : {}),
        ...(command ? { command, ...(args.length ? { args } : {}) } : {}),
        permissions: perms,
        ...(token ? { token } : {}),
      });
      toast(t('connector.declared', { id }), 'ok');
      $('cnId').value = '';
      $('cnName').value = '';
      $('cnEndpoint').value = '';
      $('cnCommand').value = '';
      $('cnArgs').value = '';
      $('cnPerms').value = '';
      $('cnToken').value = '';
      await loadCatalog();
    } catch (/** @type {any} */ e) { toast(t('connector.failed', { message: e.message }), 'bad'); }
  });

  // ===== 刷新与轮询 =====
  function triggerRefresh() {
    closeTopbarMenu();
    if (state.view === 'connect') return;
    refreshView();
  }
  function togglePoll() {
    state.poll = !state.poll;
    document.querySelectorAll('[data-poll-toggle]').forEach(btn => { btn.textContent = t('top.poll', { state: state.poll ? t('common.on') : t('common.off') }); });
    if (state.poll) startPoll(); else stopPoll();
  }
  $('btnRefresh').addEventListener('click', triggerRefresh);
  $('btnPoll').addEventListener('click', togglePoll);
  if ($('mRefresh')) $('mRefresh').addEventListener('click', triggerRefresh);
  if ($('mPoll')) $('mPoll').addEventListener('click', function () { closeTopbarMenu(); togglePoll(); });

  // ===== 审计过滤控件 =====
  $('afApply').addEventListener('click', applyAuditFilter);
  $('afDecision').addEventListener('change', applyAuditFilter);
  $('afExecutor').addEventListener('keydown', function (/** @type {any} */ ev) { if (ev.key === 'Enter') applyAuditFilter(); });
  $('afKeyword').addEventListener('input', /** @this {any} */ function () {
    state.auditFilter.keyword = this.value.trim();
    if (state.auditLast) renderAudit(state.auditLast);
  });

  // ===== 目录：技能状态前端过滤 =====
  $('catSkillStatus').addEventListener('change', function () {
    if (state.skillsCache) renderSkills(state.skillsCache);
  });

  // ===== 裁决：升级类型前端过滤 =====
  $('escKindFilter').addEventListener('change', /** @this {any} */ function () {
    state.escKindFilter = this.value;
    if (state.escList) renderEscalations(state.escList);
  });

  // ===== 带教台账：状态过滤 + 开设 =====
  $('mtStatus').addEventListener('change', loadMentorships);
  $('btnMtOpen').addEventListener('click', async function () {
    const skillId = $('mtSkill').value.trim();
    const mentorId = $('mtMentor').value.trim();
    const learnerId = $('mtLearner').value.trim();
    const version = $('mtVersion').value.trim();
    if (!skillId || !mentorId || !learnerId) { toast(t('mt.needFields'), 'bad'); return; }
    if (!(await confirmDialog({ body: t('mt.confirmOpen', { skill: skillId, version: version || '-', mentor: mentorId, learner: learnerId }) }))) return;
    try {
      const created = await api('POST', '/api/mentorships', { skillId, mentorId, learnerId, ...(version ? { version } : {}) });
      toast(t('mt.opened', { id: created.id }), 'ok');
      $('mtSkill').value = ''; $('mtVersion').value = ''; $('mtMentor').value = ''; $('mtLearner').value = '';
      await loadMentorships();
    } catch (/** @type {any} */ e) { toast(t('mt.actionFailed', { action: t('mt.openRun'), msg: e.message }), 'bad'); }
  });

  // ===== Office chat (T0-M9b / T0-M9c) =====
  // CHAT-POLICY-BEGIN
  /**
   * @param {any} [conversation]
   * @param {any} [employee]
   */
function chatEffectiveRuntime(conversation, employee) {
    return (conversation && conversation.runtimeId)
      || (employee && employee.runtimeId)
      || '';
  }

  /** @param {any} conversation */
  function chatIsHumanConversation(conversation) {
    return !!(conversation && conversation.kind === 'human_dm');
  }

  /** CHAT-TG-06: task-group conversation. @param {any} [conversation] */
  function chatIsTaskGroup(conversation) {
    return !!(conversation && conversation.kind === 'task_group');
  }

  /** CHAT-TG-06: conversations authenticated by the local principal session. @param {any} [conversation] */
  function chatIsPrincipalConversation(conversation) {
    return !!(conversation && (conversation.kind === 'human_dm' || conversation.kind === 'task_group'));
  }

  /**
   * @param {string} method
   * @param {string} path
   * @param {any} [body]
   * @param {any} [conversation]
   */
  function chatConversationApi(method, path, body, conversation) {
    const principalConversation = !!(conversation && (conversation.kind === 'human_dm' || conversation.kind === 'task_group'));
    return principalConversation ? principalApi(method, path, body) : api(method, path, body);
  }

  /**
   * Conversation list summaries do not carry task-group detail collections such as
   * upgrades/links. Keep those from the already-loaded detail when a summary refresh
   * (loadChat, concurrent polling) replaces state.chatConversation.
   * @param {any} summary
   * @param {any} detail
   */
  function chatConversationWithDetail(summary, detail) {
    const next = { ...(summary || {}) };
    if (!next.id || !detail || detail.id !== next.id) return next;
    if (!Array.isArray(next.upgrades) && Array.isArray(detail.upgrades)) next.upgrades = detail.upgrades;
    if (!Array.isArray(next.links) && Array.isArray(detail.links)) next.links = detail.links;
    if (!Array.isArray(next.members) && Array.isArray(detail.members)) next.members = detail.members;
    if (!next.anchor && detail.anchor) next.anchor = detail.anchor;
    return next;
  }

  /**
   * Fetch the detail payload for a task-group conversation and merge upgrades/links
   * into state without touching messages or the message-load sequence guard. Used by
   * group-info/upgrade dialogs so they never render from a list summary that lacks
   * upgrade records while a thread refresh is still in flight.
   * @param {any} conversationId
   */
  async function fetchChatConversationDetail(conversationId) {
    if (!conversationId) return null;
    const conversation = (state.chatConversations || []).find(/** @param {any} [item] */ item => item.id === conversationId)
      || (state.chatConversation && state.chatConversation.id === conversationId ? state.chatConversation : null);
    const data = await chatConversationApi('GET', `/api/v1/chat/conversations/${encodeURIComponent(conversationId)}?limit=50`, undefined, conversation);
    if (!data || state.chatConversationId !== conversationId || !state.chatConversation || state.chatConversation.id !== conversationId) return null;
    const merged = {
      ...state.chatConversation,
      ...((data && data.conversation) || {}),
      ...(data && Array.isArray(data.upgrades) ? { upgrades: data.upgrades } : {}),
    };
    state.chatConversation = merged;
    const idx = (state.chatConversations || []).findIndex(/** @param {any} [c] */ c => c.id === conversationId);
    if (idx >= 0) state.chatConversations[idx] = { ...state.chatConversations[idx], ...merged };
    return data;
  }

  /** @param {any} [employeeId] */
  function chatEmployeeById(employeeId) {
    return (state.chatEmployees || []).find(/** @param {any} [employee] */ employee => employee.id === employeeId);
  }

  /** @param {any} [conversation] */
  function chatTaskGroupMembers(conversation) {
    return conversation && Array.isArray(conversation.members) ? conversation.members : [];
  }

  /** @param {any} [member] */
  function chatMemberInfo(member) {
    const employee = chatEmployeeById(member && member.employeeId);
    const id = member && member.employeeId ? String(member.employeeId) : '';
    return {
      id,
      name: employee && employee.name ? String(employee.name) : (id || t('chat.unknownMember')),
      staffId: employee && employee.staffId ? String(employee.staffId) : id,
      type: employee && employee.type ? employee.type : (member && member.role === 'agent' ? 'agent' : 'human'),
      role: member && member.role ? String(member.role) : 'participant',
      policy: member && member.policy ? String(member.policy) : '',
      state: member && member.state ? String(member.state) : 'active',
      principalId: member && member.principalId ? String(member.principalId) : '',
    };
  }

  /** @param {any} [policy] */
  function chatPolicyLabel(policy) {
    const key = 'chat.policy.' + String(policy || 'manual');
    return t(key);
  }

  /** @param {any} [conversation] */
  function chatTaskGroupOwner(conversation) {
    const principalId = state.chatPrincipal && state.chatPrincipal.principal ? state.chatPrincipal.principal.id : '';
    if (!principalId) return false;
    return chatTaskGroupMembers(conversation).some(/** @param {any} [member] */ member =>
      member && member.state === 'active' && member.role === 'owner' && member.principalId === principalId);
  }

  /** @param {any} [conversationId] */
  function chatTaskGroupTurns(conversationId) {
    if (!conversationId) return [];
    const map = state.chatTaskGroupStatus || {};
    const list = Array.isArray(map[conversationId]) ? map[conversationId] : [];
    return list.map(/** @param {any} [turn] */ turn => {
      const employee = chatEmployeeById(turn.employeeId);
      return {
        ...turn,
        name: employee && employee.name ? employee.name : (turn.employeeId || t('chat.unknownMember')),
      };
    });
  }

  /** @param {any} [conversationId] */
  function chatTaskGroupAgentStatusText(conversationId) {
    const active = chatTaskGroupTurns(conversationId)
      .filter(/** @param {any} [turn] */ turn => turn.status === 'running' || turn.status === 'queued');
    const parts = active.map(/** @param {any} [turn] */ turn =>
      t('chat.agentStatus', {
        name: turn.name,
        status: t(turn.status === 'queued' ? 'chat.agentQueued' : 'chat.agentRunning'),
      }));
    if (state.chatConversation && state.chatConversation.id === conversationId
        && chatIsTaskGroup(state.chatConversation) && state.chatOrgTaskDetails) {
      const links = Array.isArray(state.chatConversation.links) ? state.chatConversation.links : [];
      for (const link of links) {
        if (!link || link.kind !== 'org_task' || !link.objectId) continue;
        const task = state.chatOrgTaskDetails[String(link.objectId)];
        if (task && task.status === 'running') {
          parts.push(t('chat.agentStatus', {
            name: String(task.title || link.objectId).slice(0, 40),
            status: t('chat.orgTask.status.running'),
          }));
        }
      }
    }
    return parts.join(' · ');
  }

  /** @param {any} [conversationId] @param {any} [turns] */
  function setChatTaskGroupTurns(conversationId, turns) {
    if (!conversationId) return;
    const clean = (Array.isArray(turns) ? turns : []).map(/** @param {any} [turn] */ turn => ({
      id: turn && turn.id ? String(turn.id) : '',
      employeeId: turn && turn.employeeId ? String(turn.employeeId) : '',
      status: turn && turn.status ? String(turn.status) : 'running',
      ...(turn && turn.triggerPolicy ? { triggerPolicy: String(turn.triggerPolicy) } : {}),
    }));
    const next = { ...(state.chatTaskGroupStatus || {}) };
    if (clean.length) next[conversationId] = clean;
    else delete next[conversationId];
    state.chatTaskGroupStatus = next;
  }

  function scheduleChatTaskGroupPoll() {
    if (state.chatGroupPollTimer) {
      clearTimeout(state.chatGroupPollTimer);
      state.chatGroupPollTimer = null;
    }
    const id = state.chatConversationId;
    if (!id || !chatIsTaskGroup(state.chatConversation) || state.view !== 'chat') return;
    const active = chatTaskGroupTurns(id).some(/** @param {any} [turn] */ turn => turn.status === 'running' || turn.status === 'queued');
    if (!active) return;
    state.chatGroupPollTimer = setTimeout(async function () {
      state.chatGroupPollTimer = null;
      if (state.view !== 'chat' || state.chatConversationId !== id || document.hidden) return;
      try { await loadChatThread(); } catch { /* next refresh retries */ }
    }, 3000);
  }

  /**
   * @param {any} [primaryRuntime]
   * @param {any} [configuredFallback]
   */
function chatFallbackFor(primaryRuntime, configuredFallback) {
    const fallback = String(configuredFallback || '').trim();
    return fallback && fallback !== primaryRuntime ? fallback : '';
  }

  /**
   * @param {any} [pendingByConversation]
   * @param {any} [conversationId]
   */
function chatConversationSending(pendingByConversation, conversationId) {
    return !!conversationId
      && Object.prototype.hasOwnProperty.call(pendingByConversation || {}, conversationId);
  }

  /**
   * @param {any} [currentState]
   * @param {any} [employeeId]
   * @param {any} [conversationId]
   */
function chatTurnIsCurrent(currentState, employeeId, conversationId) {
    return currentState.chatEmployeeId === employeeId
      && currentState.chatConversationId === conversationId;
  }

  /**
   * @param {any} [stream]
   * @param {number} [nowMs]
   */
function chatStreamStatusText(stream, nowMs) {
    if (!stream) return '';
    const now = typeof nowMs === 'number' ? nowMs : Date.now();
    const elapsed = Math.max(0, Math.round((now - (stream.startedAt || now)) / 1000));
    return stream.status === 'running'
      ? t('chat.streaming', { runtime: stream.runtime || '', s: elapsed })
      : String(stream.status || '');
  }
  // CHAT-POLICY-END

  function chatRuntimeOptions() {
    /** @type {any} */
    const sel = $('chatRuntimeSel');
    if (!sel) return;
    const emp = (state.chatEmployees || []).find(/** @param {any} [e] */ e => e.id === state.chatEmployeeId);
    const human = chatIsHumanConversation(state.chatConversation) || (emp && emp.type === 'human');
    const taskGroup = chatIsTaskGroup(state.chatConversation);
    const current = chatEffectiveRuntime(state.chatConversation, emp);
    const activeSending = chatConversationSending(state.chatSendingByConversation, state.chatConversationId);
    sel.innerHTML = (state.chatRuntimes || []).map(/** @param {any} [id] */ id =>
      `<option value="${esc(id)}"${id === current ? ' selected' : ''}>${esc(id)}</option>`
    ).join('');
    sel.disabled = !state.chatConversation || activeSending;
    sel.hidden = !!human || taskGroup;
  }

  /**
   * @param {any} [name]
   */
function chatEmployeeInitial(name) {
    return String(name || '?').trim().slice(0, 1).toUpperCase() || '?';
  }

  /**
   * @param {any} [employeeId]
   */
function chatEmployeeRunning(employeeId) {
    if (state.chatStream && state.chatStream.employeeId === employeeId && state.chatStream.status === 'running') return true;
    return Object.values(state.chatSendingByConversation || {}).includes(employeeId);
  }

  /**
   * @param {any} [conversation]
   */
  function chatConversationEmployee(conversation) {
    if (conversation && conversation.employee) return conversation.employee;
    return (state.chatEmployees || []).find(/** @param {any} [employee] */ employee => employee.id === conversation?.employeeId);
  }

  /**
   * @param {any} conversation
   * @param {any} [employee]
   */
  function chatConversationSummary(conversation, employee) {
    const owner = employee || chatConversationEmployee(conversation);
    return {
      ...conversation,
      ...(owner ? { employee: owner } : {}),
      lastMessage: conversation && conversation.lastMessage ? conversation.lastMessage : null,
      activeTurn: !!(conversation && conversation.activeTurn),
    };
  }

  /**
   * @param {any} [conversation]
   */
  function chatConversationState(conversation) {
    const employee = chatConversationEmployee(conversation);
    if (chatIsTaskGroup(conversation)) {
      const turns = chatTaskGroupTurns(conversation && conversation.id);
      const running = !!(conversation && conversation.activeTurn)
        || turns.some(/** @param {any} [turn] */ turn => turn.status === 'running')
        || !!(state.chatStream && conversation && state.chatStream.conversationId === conversation.id);
      const queued = turns.some(/** @param {any} [turn] */ turn => turn.status === 'queued');
      return { employee: null, running, queued, disabled: false, taskGroup: true };
    }
    const running = !!(conversation && conversation.activeTurn) || (employee ? chatEmployeeRunning(employee.id) : false);
    const human = chatIsHumanConversation(conversation) || (employee && employee.type === 'human');
    const disabled = !employee || employee.chatEnabled === false || (!human && !employee.runtimeAvailable);
    return { employee, running, disabled, taskGroup: false };
  }

  /**
   * @param {any} container
   * @param {any} [query]
   */
  function renderChatEmployeeOptions(container, query) {
    if (!container) return;
    const employees = state.chatEmployees || [];
    const needle = String(query || '').trim().toLowerCase();
    const visible = employees.filter(/** @param {any} employee */ employee => !needle || [
      employee.name,
      employee.role,
      employee.teamName,
      employee.teamId,
      employee.runtimeId,
      ...(Array.isArray(employee.skills) ? employee.skills : []),
    ].some(value => String(value || '').toLowerCase().includes(needle)));
    if (!visible.length) {
      container.innerHTML = `<div class="chat-sidebar-empty">${esc(t('chat.noEmployees'))}</div>`;
      return;
    }
    container.innerHTML = visible.map(/** @param {any} employee */ employee => {
      const disabled = employee.chatEnabled === false || (employee.type !== 'human' && !employee.runtimeAvailable);
      const reason = employee.chatDisabledReason || (employee.runtimeAvailable ? '' : t('chat.runtimeUnavailable'));
      const role = employee.role || t('chat.noRole');
      const team = employee.teamName || employee.teamId || t('chat.noTeam');
      const typeBadge = `<span class="chat-runtime-badge">${esc(t(employee.type === 'human' ? 'chat.human' : 'chat.agent'))}</span>`;
      const runtimeBadge = employee.type !== 'human' && employee.runtimeId && employee.runtimeId !== employee.name
        ? `<span class="chat-runtime-badge" title="${esc(t('chat.runtime'))}: ${esc(employee.runtimeId)}">${esc(employee.runtimeId)}</span>`
        : '';
      const status = disabled
        ? `<span class="chat-person-reason">${esc(reason || t('chat.employeeUnavailable'))}</span>`
        : `<span class="chat-person-meta">${esc(t('chat.online'))}</span>`;
      return `<button type="button" class="chat-person" data-pick-employee="${esc(employee.id)}"${disabled ? ' disabled' : ''}>`
        + `<span class="chat-person-avatar" aria-hidden="true">${esc(chatEmployeeInitial(employee.name))}</span>`
        + `<span class="chat-person-main"><span class="chat-person-name">${esc(employee.name)}</span><span class="chat-person-meta">${esc(role)} · ${esc(team)}</span>${status}</span>`
        + `<span class="chat-person-side">${typeBadge}${runtimeBadge}</span></button>`;
    }).join('');
  }

  function openChatEmployeePicker() {
    closeChatOverlays();
    const mask = document.createElement('div');
    mask.className = 'dlg-mask';
    mask.innerHTML = '<div class="dlg chat-employee-dlg" role="dialog" aria-modal="true" aria-labelledby="chatEmployeePickerTitle">'
      + '<div class="dlg-title" id="chatEmployeePickerTitle"></div>'
      + '<div class="dlg-body"><div class="chat-empty-role"></div>'
      + '<input class="chat-employee-search" type="search" autocomplete="off" data-i18n-ph="chat.employeeSearch" data-i18n-aria="chat.employeeSearch">'
      + '<div class="chat-employee-list"></div></div>'
      + '<div class="dlg-actions"><button class="btn" type="button" data-employee-picker-close></button></div></div>';
    mask.querySelector('.dlg-title').textContent = t('chat.pickEmployeeTitle');
    mask.querySelector('.chat-empty-role').textContent = t('chat.pickEmployeeHint');
    mask.querySelector('[data-employee-picker-close]').textContent = t('dlg.cancel');
    const input = mask.querySelector('.chat-employee-search');
    const list = mask.querySelector('.chat-employee-list');
    input.placeholder = t('chat.employeeSearch');
    input.setAttribute('aria-label', t('chat.employeeSearch'));
    const close = () => {
      window.removeEventListener('keydown', onKey, true);
      mask.remove();
    };
    const onKey = /** @param {any} [event] */ event => {
      if (event.key === 'Escape') { event.stopPropagation(); close(); return; }
      if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
      const buttons = Array.from(list.querySelectorAll('.chat-person:not([disabled])'));
      if (!buttons.length) return;
      event.preventDefault();
      const active = document.activeElement;
      const current = active ? buttons.indexOf(active) : -1;
      const next = event.key === 'ArrowDown'
        ? Math.min(buttons.length - 1, current + 1)
        : Math.max(0, current - 1);
      const button = buttons[next];
      if (button && button.focus) button.focus();
    };
    renderChatEmployeeOptions(list, '');
    input.addEventListener('input', () => renderChatEmployeeOptions(list, input.value));
    list.addEventListener('click', event => {
      const button = event.target && event.target.closest ? event.target.closest('[data-pick-employee]') : null;
      if (!button || button.disabled) return;
      const employeeId = button.getAttribute('data-pick-employee');
      close();
      openChatEmployee(employeeId);
    });
    mask.addEventListener('click', event => {
      if (event.target === mask || (event.target && event.target.closest && event.target.closest('[data-employee-picker-close]'))) close();
    });
    window.addEventListener('keydown', onKey, true);
    $('dlgRoot').appendChild(mask);
    input.focus();
  }

  /**
   * @param {any} [conv]
   */
function chatConversationTitle(conv) {
    const title = conv && (conv.title || conv.firstMessagePreview);
    return title && String(title).trim() ? String(title).trim() : t('chat.untitled');
  }

  // 轻量 Markdown：先整体转义，再只放行代码块/行内代码/粗体，避免把 agent 输出当 HTML。
  /**
   * @param {any} [text]
   */
function formatChatInline(text) {
    return text.split(/(`[^`\n]+`)/g).map(/** @param {any} [part] */ function (part) {
      if (/^`[^`\n]+`$/.test(part)) return `<code>${part.slice(1, -1)}</code>`;
      return part
        .replace(/\*\*([^*\n]+)\*\*/g, '<strong>$1</strong>')
        .replace(/__([^_\n]+)__/g, '<strong>$1</strong>')
        .replace(/\n/g, '<br>');
    }).join('');
  }

  // 代码块统一包一层 .chat-code，右上角挂一键复制按钮（点击走 #chatLog 委托）。
  /**
   * @param {any} [code]
   */
function chatCodeBlock(code) {
    return `<div class="chat-code"><button type="button" class="chat-copy-btn" data-copy-code data-i18n="chat.copy">${esc(t('chat.copy'))}</button><pre><code>${code}</code></pre></div>`;
  }

  /**
   * @param {any} [content]
   */
function formatChatBody(content) {
    /**
     * @type {any[]}
     */
const blocks = [];
    let safe = esc(content);
    safe = safe.replace(/(?:^|\n)```[^\n]*\n?([\s\S]*?)```(?:\n|$)/g, function (_m, code) {
      blocks.push(code.replace(/\n$/, ''));
      return `\u0000BLOCK${blocks.length - 1}\u0000`;
    });
    return safe.split(/(\u0000BLOCK\d+\u0000)/g).map(function (segment) {
      const block = segment.match(/^\u0000BLOCK(\d+)\u0000$/);
      if (block) return chatCodeBlock(blocks[Number(block[1])]);
      return formatChatInline(segment);
    }).join('');
  }

  function renderChatConversations() {
    const el = $('chatConvs');
    if (!el) return;
    const query = String(($('chatSearch') && $('chatSearch').value) || '').trim().toLowerCase();
    const all = state.chatConversations || [];
    const countEl = $('chatConversationCount');
    if (countEl) countEl.textContent = t('chat.conversationCount', { n: all.length });
    const accountBadge = $('accountChatBadge');
    if (accountBadge) {
      const unread = all.reduce((/** @type {number} */ sum, /** @type {any} */ conversation) => sum + (Number(conversation.unreadCount) || 0), 0);
      accountBadge.hidden = unread <= 0;
      accountBadge.textContent = unread > 99 ? '99+' : String(unread);
      accountBadge.setAttribute('aria-label', t('chat.unread', { n: unread }));
    }
    const list = all.filter(/** @param {any} [conversation] */ conversation => {
      if (!query) return true;
      const employee = chatConversationEmployee(conversation);
      const anchor = chatIsTaskGroup(conversation) && conversation.anchor ? conversation.anchor : null;
      return [
        chatConversationTitle(conversation),
        anchor && anchor.title,
        anchor && anchor.objectId,
        ...chatTaskGroupMembers(conversation).map(/** @param {any} [member] */ member => chatMemberInfo(member).name),
        employee && employee.name,
        employee && employee.role,
        employee && employee.teamName,
        conversation.lastMessage && conversation.lastMessage.preview,
      ].some(value => String(value || '').toLowerCase().includes(query));
    });
    if (!list.length) {
      el.innerHTML = `<div class="chat-sidebar-empty">${esc(t(query ? 'chat.searchEmpty' : 'chat.noConversations'))}`
        + `<button type="button" class="btn small" data-chat-new>${esc(t('chat.startConversation'))}</button></div>`;
      return;
    }
    el.innerHTML = list.map(/** @param {any} [conversation] */ conversation => {
      const active = conversation.id === state.chatConversationId ? ' active' : '';
      const when = conversation.updatedAt ? fmtTime(conversation.updatedAt) : '';
      const title = chatConversationTitle(conversation);
      const status = chatConversationState(conversation);
      const taskGroup = chatIsTaskGroup(conversation);
      const anchor = taskGroup && conversation.anchor ? conversation.anchor : null;
      const employeeName = taskGroup
        ? (anchor && anchor.title ? anchor.title : t('chat.taskGroup'))
        : (status.employee ? status.employee.name : conversation.employeeId);
      const avatarName = taskGroup ? (title || employeeName) : employeeName;
      const preview = conversation.lastMessage && conversation.lastMessage.preview
        ? conversation.lastMessage.preview
        : t('chat.noMessage');
      const statusHtml = status.running
        ? `<span class="chat-conv-status running"><span class="chat-presence running"></span>${esc(t('chat.running'))}</span>`
        : (status.queued
          ? `<span class="chat-conv-status running"><span class="chat-presence running"></span>${esc(t('chat.agentQueued'))}</span>`
          : (status.disabled ? `<span class="chat-conv-status offline"><span class="chat-presence offline"></span>${esc(t('chat.employeeUnavailable'))}</span>` : ''));
      const human = chatIsHumanConversation(conversation);
      const kindHtml = taskGroup
        ? `<span class="chat-conv-kind">${esc(t('chat.taskGroup'))}</span>`
        : (human ? `<span class="chat-conv-kind">${esc(t('chat.human'))}</span>` : '');
      const unreadHtml = conversation.unreadCount > 0
        ? `<span class="chat-conv-unread" aria-label="${esc(t('chat.unread', { n: conversation.unreadCount }))}">${esc(conversation.unreadCount)}</span>`
        : '';
      return `<div class="chat-conv${active}" data-conv-row="${esc(conversation.id)}">`
        + `<button type="button" class="chat-conv-main" data-conv-id="${esc(conversation.id)}" title="${esc([employeeName, title, preview].join(' · '))}">`
        + `<span class="chat-conv-avatar" aria-hidden="true">${esc(chatEmployeeInitial(avatarName))}</span>`
        + `<span class="chat-conv-content"><span class="chat-conv-top"><span class="chat-conv-employee">${esc(employeeName)}</span>${kindHtml}${unreadHtml}<span class="chat-conv-time">${esc(when)}</span></span>`
        + `<span class="chat-conv-title">${esc(title)}</span><span class="chat-conv-preview">${esc(preview)}</span>${statusHtml}</span></button>`
        + `<span class="chat-conv-actions">`
        + `<button type="button" class="chat-conv-act" data-conv-rename="${esc(conversation.id)}" title="${esc(t('chat.rename'))}" aria-label="${esc(t('chat.rename'))}">${esc(t('chat.renameShort'))}</button>`
        + (human ? '' : `<button type="button" class="chat-conv-act danger"${taskGroup ? ' hidden' : ''} data-conv-delete="${esc(conversation.id)}" title="${esc(t('chat.delete'))}" aria-label="${esc(t('chat.delete'))}">${esc(t('chat.deleteShort'))}</button>`)
        + `</span></div>`;
    }).join('');
  }

  // ===== T0-M10a a5: conversation rename / delete =====
  /**
   * @param {any} [currentTitle]
   */
function chatConversationRenameDialog(currentTitle) {
    return new Promise(resolve => {
      const mask = document.createElement('div');
      mask.className = 'dlg-mask';
      mask.innerHTML = '<div class="dlg" role="dialog" aria-modal="true">'
        + '<div class="dlg-title"></div>'
        + '<div class="dlg-body"></div>'
        + '<input class="dlg-input" type="text" maxlength="120" autocomplete="off">'
        + '<div class="dlg-actions"><button class="btn" type="button" data-act="no"></button>'
        + '<button class="btn primary" type="button" data-act="yes"></button></div></div>';
      mask.querySelector('.dlg-title').textContent = t('chat.renameTitle');
      mask.querySelector('.dlg-body').textContent = t('chat.renameHint');
      const input = mask.querySelector('.dlg-input');
      input.value = currentTitle || '';
      mask.querySelector('[data-act="no"]').textContent = t('dlg.cancel');
      mask.querySelector('[data-act="yes"]').textContent = t('dlg.ok');
      const done = /** @param {any} [v] */ v => { window.removeEventListener('keydown', onKey, true); mask.remove(); resolve(v); };
      const submit = () => {
        const value = String(input.value || '').trim().replace(/\s+/g, ' ');
        if (!value) { input.focus(); return; }
        done(value);
      };
      const onKey = /** @param {any} [ev] */ ev => {
        if (ev.key === 'Escape') { ev.stopPropagation(); done(null); }
        if (ev.key === 'Enter') { ev.preventDefault(); submit(); }
      };
      window.addEventListener('keydown', onKey, true);
      mask.addEventListener('click', ev => {
        if (ev.target === mask) { done(null); return; }
        const act = ev.target && ev.target.dataset ? ev.target.dataset.act : '';
        if (act === 'yes') submit();
        if (act === 'no') done(null);
      });
      $('dlgRoot').appendChild(mask);
      input.focus();
      input.select();
    });
  }

  /**
   * @param {any} [conversationId]
   */
async function renameChatConversation(conversationId) {
    const conv = (state.chatConversations || []).find(/** @param {any} [c] */ c => c.id === conversationId);
    if (!conv) return;
    const next = await chatConversationRenameDialog(chatConversationTitle(conv));
    if (!next) return;
    try {
      const res = await chatConversationApi('PATCH', `/api/v1/chat/conversations/${encodeURIComponent(conversationId)}`, { title: next }, conv);
      const updated = res && res.conversation;
      const idx = state.chatConversations.findIndex(/** @param {any} [c] */ c => c.id === conversationId);
      if (idx >= 0) state.chatConversations[idx] = { ...state.chatConversations[idx], ...(updated || { title: next }) };
      if (state.chatConversation && state.chatConversation.id === conversationId) {
        state.chatConversation = { ...state.chatConversation, ...(updated || { title: next }) };
      }
      renderChatConversations();
      toast(t('chat.renameDone'), 'ok');
    } catch (/** @type {any} */ e) {
      toast(t('chat.renameFail', { msg: e.message }), 'bad');
    }
  }

  /**
   * @param {any} [conversationId]
   */
async function deleteChatConversation(conversationId) {
    const conv = (state.chatConversations || []).find(/** @param {any} [c] */ c => c.id === conversationId);
    if (!conv) return;
    if (chatConversationSending(state.chatSendingByConversation, conversationId)) {
      toast(t('chat.deleteRunning'), 'bad');
      return;
    }
    const ok = await confirmDialog({
      title: t('chat.deleteTitle'),
      body: t('chat.deleteConfirm', { title: chatConversationTitle(conv) }),
      confirmLabel: t('chat.delete'),
      danger: true,
    });
    if (!ok) return;
    try {
      await api('DELETE', `/api/v1/chat/conversations/${encodeURIComponent(conversationId)}`);
    } catch (/** @type {any} */ e) {
      const running = e && e.code === 'CHAT_CONVERSATION_RUNNING';
      toast(t(running ? 'chat.deleteRunning' : 'chat.deleteFail', { msg: e.message }), 'bad');
      return;
    }
    const wasCurrent = state.chatConversationId === conversationId;
    state.chatConversations = (state.chatConversations || []).filter(/** @param {any} [c] */ c => c.id !== conversationId);
    if (!wasCurrent) {
      renderChatConversations();
      toast(t('chat.deleteDone'), 'ok');
      return;
    }
    stopChatStream();
    state.chatConversationId = null;
    state.chatConversation = null;
    state.chatWorkspaceInfo = null;
    state.chatMessages = [];
    resetChatSearch();
    renderChatConversations();
    toast(t('chat.deleteDone'), 'ok');
    const next = state.chatConversations[0];
    if (next) await selectChatConversation(next.id);
    else await newChatConversation();
  }

  function renderChatWho() {
    const conversation = state.chatConversation;
    if (chatIsTaskGroup(conversation)) {
      const anchor = conversation && conversation.anchor ? conversation.anchor : null;
      const title = chatConversationTitle(conversation);
      const turns = chatTaskGroupTurns(conversation && conversation.id);
      const running = turns.some(/** @param {any} [turn] */ turn => turn.status === 'running')
        || !!(state.chatStream && state.chatStream.conversationId === conversation.id);
      const queued = turns.some(/** @param {any} [turn] */ turn => turn.status === 'queued');
      $('chatWho').textContent = title;
      $('chatAvatar').textContent = chatEmployeeInitial(title || t('chat.taskGroup'));
      $('chatEmployeeRole').textContent = t('chat.taskGroup');
      $('chatEmployeeTeam').textContent = anchor
        ? `${t('chat.anchor.' + anchor.kind)} · ${anchor.title}`
        : t('chat.noAnchor');
      const stateText = $('chatEmployeeStateText');
      if (stateText) {
        stateText.textContent = running ? t('chat.running') : (queued ? t('chat.agentQueued') : '');
        stateText.className = 'chat-state-text' + (running || queued ? ' running' : '');
      }
      const actions = document.querySelector('.chat-head-actions');
      if (actions) actions.hidden = true;
      const optionsToggle = $('chatOptionsToggle');
      if (optionsToggle) optionsToggle.hidden = true;
      const head = document.querySelector('.chat-head');
      if (head) head.hidden = !conversation;
      $('chatRuntime').textContent = '';
      $('chatFallback').textContent = '';
      const presence = $('chatEmployeeState');
      if (presence) {
        presence.className = 'chat-presence' + (running ? ' running' : (queued ? ' running' : ' online'));
        presence.title = running ? t('chat.running') : (queued ? t('chat.agentQueued') : t('chat.taskGroup'));
        presence.setAttribute('aria-label', presence.title);
      }
      renderChatGroupBanner();
      chatRuntimeOptions();
      const groupExportBtn = $('chatExport');
      if (groupExportBtn) groupExportBtn.disabled = !state.chatConversationId;
      return;
    }
    renderChatGroupBanner();
    const emp = (state.chatEmployees || []).find(/** @param {any} [e] */ e => e.id === state.chatEmployeeId);
    const human = chatIsHumanConversation(state.chatConversation) || (emp && emp.type === 'human');
    const runtimeId = chatEffectiveRuntime(state.chatConversation, emp);
    const fallback = chatFallbackFor(runtimeId, state.chatFallbackRuntime);
    const running = emp ? chatEmployeeRunning(emp.id) : false;
    const disabled = emp ? (emp.chatEnabled === false || (!human && !emp.runtimeAvailable)) : false;
    const disabledReason = emp ? (emp.chatDisabledReason || (!human && !emp.runtimeAvailable ? t('chat.runtimeUnavailable') : '')) : '';
    $('chatWho').textContent = emp ? emp.name : '—';
    $('chatAvatar').textContent = emp ? chatEmployeeInitial(emp.name) : '—';
    $('chatEmployeeRole').textContent = emp ? (emp.role || t('chat.noRole')) : '';
    $('chatEmployeeTeam').textContent = emp ? (emp.teamName || emp.teamId || t('chat.noTeam')) : '';
    const stateText = $('chatEmployeeStateText');
    if (stateText) {
      stateText.textContent = human
        ? (disabled ? (disabledReason || t('chat.employeeUnavailable')) : t('chat.human'))
        : (running ? t('chat.running') : (emp ? (disabled ? (disabledReason || t('chat.offline')) : t('chat.online')) : ''));
      stateText.className = 'chat-state-text' + (running ? ' running' : '');
    }
    const actions = document.querySelector('.chat-head-actions');
    if (actions) actions.hidden = !emp || !!human;
    const optionsToggle = $('chatOptionsToggle');
    if (optionsToggle) optionsToggle.hidden = false;
    const head = document.querySelector('.chat-head');
    if (head) head.hidden = !emp;
    $('chatRuntime').textContent = !human && emp && runtimeId ? t('chat.runtimeValue', { id: runtimeId }) : '';
    $('chatFallback').textContent = !human && emp && fallback ? t('chat.fallbackValue', { id: fallback }) : '';
    const presence = $('chatEmployeeState');
    presence.className = 'chat-presence' + (emp ? (running ? ' running' : (disabled ? ' offline' : ' online')) : '');
    presence.title = human ? t('chat.human') : (running ? t('chat.running') : (emp ? (disabled ? (disabledReason || t('chat.offline')) : t('chat.online')) : t('chat.offline')));
    presence.setAttribute('aria-label', presence.title);
    chatRuntimeOptions();
    const exportBtn = $('chatExport');
    if (exportBtn) exportBtn.disabled = !state.chatConversationId;
  }

  /** CHAT-TG-06: task-group header banner (anchor, participants, per-agent status). */
  function renderChatGroupBanner() {
    const banner = $('chatGroupBanner');
    if (!banner) return;
    const conv = state.chatConversation;
    if (!chatIsTaskGroup(conv)) {
      banner.hidden = true;
      stopChatOrgTaskStripPoll();
      renderChatOrgTaskStrip();
      return;
    }
    banner.hidden = false;
    const anchor = conv.anchor;
    const kindEl = $('chatGroupAnchorKind');
    const titleEl = $('chatGroupAnchorTitle');
    const statusEl = $('chatGroupAnchorStatus');
    if (anchor) {
      if (kindEl) {
        kindEl.textContent = t('chat.anchor.' + anchor.kind);
        kindEl.hidden = false;
      }
      if (titleEl) titleEl.textContent = anchor.title || anchor.objectId || '';
      if (statusEl) {
        statusEl.textContent = anchor.status || '';
        statusEl.hidden = !anchor.status;
      }
    } else {
      if (kindEl) kindEl.hidden = true;
      if (titleEl) titleEl.textContent = t('chat.noAnchor');
      if (statusEl) statusEl.hidden = true;
    }
    const members = chatTaskGroupMembers(conv)
      .filter(/** @param {any} [member] */ member => member && member.state === 'active')
      .map(chatMemberInfo);
    const names = members.slice(0, 3).map(/** @param {any} [member] */ member =>
      member.type === 'agent' ? `${member.name} (${member.staffId})` : member.name).join(t('chat.memberSeparator'));
    const summary = $('chatGroupParticipantsSummary');
    if (summary) summary.textContent = t('chat.groupParticipantsSummary', { n: members.length, names: names || '—' });
    const agentStatus = $('chatGroupAgentStatus');
    if (agentStatus) {
      const text = chatTaskGroupAgentStatusText(conv.id);
      agentStatus.textContent = text;
      agentStatus.hidden = !text;
    }
    const infoBtn = $('chatGroupInfoToggle');
    if (infoBtn) infoBtn.textContent = t('chat.groupInfo');
    scheduleChatTaskGroupPoll();
    renderChatOrgTaskStrip();
    if (chatOrgTaskStripItems(conv, state.chatOrgTaskDetails || {}).some(item => !item.task)) {
      void refreshChatOrgTaskStrip(true);
    } else {
      void ensureChatOrgTaskPreflights(conv.id);
      scheduleChatOrgTaskStripPoll();
    }
  }

  // 6.18: 会话导出（Markdown）。走 apiText 同一条鉴权 fetch，文件名从 content-disposition 取。
  async function downloadChatExport() {
    const id = state.chatConversationId;
    if (!id) return;
    try {
      const result = /** @type {{ text: string, headers: Headers }} */ (await apiText(
        'GET',
        `/api/v1/chat/conversations/${encodeURIComponent(id)}/export?format=markdown`,
        { withHeaders: true, principal: chatIsPrincipalConversation(state.chatConversation) },
      ));
      let name = 'chat-export.md';
      const disposition = result.headers.get('content-disposition') || '';
      const star = /filename\*=UTF-8''([^;]+)/i.exec(disposition);
      if (star) {
        try { name = decodeURIComponent(star[1] || ''); } catch (/** @type {any} */ e) { /* keep fallback */ }
      }
      const blob = new Blob([result.text], { type: 'text/markdown;charset=utf-8' });
      const blobUrl = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = blobUrl;
      link.download = name;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      setTimeout(function () { URL.revokeObjectURL(blobUrl); }, 4000);
      toast(t('chat.exportDone', { name }), 'ok');
    } catch (/** @type {any} */ e) {
      toast(t('chat.exportFail', { msg: e && e.message ? e.message : e }), 'bad');
    }
  }

  // 流式正文渲染：闭合代码块同 formatChatBody；未闭合的尾部代码块也用 pre 包裹，
  // 让代码块从「未闭合」到「闭合」全程保持 <pre><code> 样式，不闪烁。
  /**
   * @param {any} [content]
   */
function formatChatStreamBody(content) {
    /**
     * @type {any[]}
     */
const blocks = [];
    let safe = esc(content);
    safe = safe.replace(/(?:^|\n)```[^\n]*\n?([\s\S]*?)```(?:\n|$)/g, function (_m, code) {
      blocks.push(code.replace(/\n$/, ''));
      return `\u0000BLOCK${blocks.length - 1}\u0000`;
    });
    const renderSegments = /** @param {any} [text] */ function (text) {
      return text.split(/(\u0000BLOCK\d+\u0000)/g).map(/** @param {any} [segment] */ function (segment) {
        const block = segment.match(/^\u0000BLOCK(\d+)\u0000$/);
        if (block) return chatCodeBlock(blocks[Number(block[1])]);
        return formatChatInline(segment);
      }).join('');
    };
    const open = /(?:^|\n)```[^\n]*\n?([\s\S]*)$/.exec(safe);
    if (open) {
      return renderSegments(safe.slice(0, open.index)) + chatCodeBlock(open[1]);
    }
    return renderSegments(safe);
  }

  // b4: 失败/取消的可读归因。按 turn 取最后一条 agent 行的终态：仍 streaming 说明
  // 新 attempt 在跑，不出卡片；failed/cancelled 才把该 turn 的 system 原因行升级成
  // 人话卡片 + 重试按钮 + 原始错误折叠。
  const CHAT_FAILURE_KINDS = ['rate_limit', 'auth', 'timeout', 'runtime_missing', 'empty_output', 'exit_error', 'unknown', 'cancelled'];

  /**
   * @param {any} [msgs]
   */
function chatFailureIndex(msgs) {
    const lastAgent = new Map();
    for (const m of msgs) {
      if (m.turnId && m.role === 'agent') lastAgent.set(m.turnId, m);
    }
    const index = new Map();
    for (const [turnId, agent] of lastAgent) {
      if (agent.status === 'failed' || agent.status === 'cancelled') index.set(turnId, agent);
    }
    return index;
  }

  /**
   * @param {any} [m]
   * @param {any} [agent]
   */
function renderChatFailureCard(m, agent) {
    const rawKind = agent.status === 'cancelled' ? 'cancelled' : (agent.failureKind || m.failureKind || 'unknown');
    const kind = CHAT_FAILURE_KINDS.includes(rawKind) ? rawKind : 'unknown';
    const detail = (m.content || '').trim();
    const jump = (typeof state !== 'undefined' && state.chatSearchHighlightId && state.chatSearchHighlightId === m.id) ? ' jump-target' : '';
    return `<div class="chat-msg system chat-fail${jump}" data-chat-msg-id="${esc(m.id)}" data-fail-turn="${esc(m.turnId || '')}">`
      + `<div class="chat-fail-text">${esc(t('chat.fail.' + kind))}</div>`
      + (detail ? `<details class="chat-fail-detail"><summary>${esc(t('chat.failDetail'))}</summary><div>${esc(detail)}</div></details>` : '')
      + `<div class="chat-fail-actions"><button type="button" class="btn small" data-retry-turn="${esc(m.turnId || '')}">${esc(t('chat.retry'))}</button></div>`
      + `</div>`;
  }

  /**
   * @param {any} [m]
   * @param {any} [failedAgent]
   */
function renderChatMessage(m, failedAgent) {
    if (m.role === 'system' && failedAgent) return renderChatFailureCard(m, failedAgent);
    const humanConversation = chatIsHumanConversation(state.chatConversation);
    const taskGroup = !!(state.chatConversation && state.chatConversation.kind === 'task_group');
    const senderNameOf = /** @param {any} msg */ function (msg) {
      const emp = (state.chatEmployees || []).find(/** @param {any} [item] */ item => item.id === (msg && msg.senderEmployeeId));
      return emp && emp.name ? emp.name : ((msg && msg.senderEmployeeId) || t('chat.unknownMember'));
    };
    const replyQuoteHtml = function () {
      if (!taskGroup || !m.replyToMessageId) return '';
      const target = (state.chatMessages || []).find(/** @param {any} [item] */ item => item.id === m.replyToMessageId);
      const quote = target
        ? t('chat.replyQuote', { name: senderNameOf(target), preview: String(target.content || '').replace(/\s+/g, ' ').trim().slice(0, 96) })
        : t('chat.replyTargetUnknown');
      return `<div class="chat-reply-quote">${esc(quote)}</div>`;
    };
    if (taskGroup && m.role === 'user') {
      const name = senderNameOf(m);
      const initial = String(name || 'H').trim().slice(0, 1).toUpperCase() || 'H';
      const jump = state.chatSearchHighlightId === m.id ? ' jump-target' : '';
      return `<div class="chat-msg human${jump}" data-chat-msg-id="${esc(m.id)}">`
        + `<span class="chat-agent-avatar" aria-hidden="true">${esc(initial)}</span>`
        + `<div class="chat-agent-content"><div class="chat-agent-name"><span>${esc(name)}</span>`
        + `<button type="button" class="chat-reply-link" data-chat-reply="${esc(m.id)}">${esc(t('chat.reply'))}</button></div>`
        + replyQuoteHtml()
        + `<div class="chat-agent-body">${formatChatBody(m.content)}</div></div></div>`;
    }
    const ownPrincipalId = state.chatPrincipal && state.chatPrincipal.principal ? state.chatPrincipal.principal.id : null;
    if (humanConversation && m.role === 'user' && (!m.senderPrincipalId || m.senderPrincipalId !== ownPrincipalId)) {
      const employee = (state.chatEmployees || []).find(/** @param {any} [item] */ item => item.id === state.chatEmployeeId);
      const name = employee ? employee.name : t('chat.human');
      const initial = String(name || 'H').trim().slice(0, 1).toUpperCase() || 'H';
      const jump = state.chatSearchHighlightId === m.id ? ' jump-target' : '';
      return `<div class="chat-msg human${jump}" data-chat-msg-id="${esc(m.id)}">`
        + `<span class="chat-agent-avatar" aria-hidden="true">${esc(initial)}</span>`
        + `<div class="chat-agent-content"><div class="chat-agent-name">${esc(name)}</div>`
        + `<div class="chat-agent-body">${formatChatBody(m.content)}</div></div></div>`;
    }
    const cls = m.role === 'user' ? 'user' : m.role === 'agent' ? 'agent' : 'system';
    let meta = '';
    if (m.role === 'agent') {
      const fallbackUsed = m.requestedRuntime && m.runtime && m.requestedRuntime !== m.runtime;
      const runtimeLabel = fallbackUsed
        ? t('chat.runtimeFallback', { actual: m.runtime, requested: m.requestedRuntime })
        : (m.runtime || '');
      const parts = [runtimeLabel];
      if (typeof m.durationMs === 'number' && m.durationMs > 0) parts.push(Math.round(m.durationMs / 1000) + 's');
      meta = `<span class="meta">${esc(parts.filter(Boolean).join(' · '))}</span>`;
    } else if (m.role === 'system' && m.failureKind) {
      meta = `<span class="meta">${esc(m.failureKind)}</span>`;
    }
    const jump = (typeof state !== 'undefined' && state.chatSearchHighlightId && state.chatSearchHighlightId === m.id) ? ' jump-target' : '';
    const renderedBody = cls === 'system' ? esc(m.content) : formatChatBody(m.content);
    if (cls !== 'agent') return `<div class="chat-msg ${cls}${jump}" data-chat-msg-id="${esc(m.id)}">${renderedBody}${meta}</div>`;
    const expanded = (typeof state !== 'undefined' && !!state.chatExpandedMessages[m.id]) || !!jump;
    const bodyId = `chat-msg-body-${esc(m.id)}`;
    const employee = (state.chatEmployees || []).find(/** @param {any} [item] */ item => item.id === (taskGroup && m.senderEmployeeId ? m.senderEmployeeId : state.chatEmployeeId));
    const agentName = taskGroup ? senderNameOf(m) : (employee ? employee.name : t('chat.noRole'));
    const agentInitial = String(agentName || 'A').trim().slice(0, 1).toUpperCase() || 'A';
    return `<div class="chat-msg ${cls}${jump}" data-chat-msg-id="${esc(m.id)}">`
      + `<span class="chat-agent-avatar" aria-hidden="true">${esc(agentInitial)}</span>`
      + `<div class="chat-agent-content"><div class="chat-agent-name">`
      + (taskGroup ? `<span>${esc(agentName)}</span><button type="button" class="chat-reply-link" data-chat-reply="${esc(m.id)}">${esc(t('chat.reply'))}</button>` : esc(agentName))
      + `</div>${replyQuoteHtml()}`
      + `<div class="chat-agent-body${expanded ? '' : ' collapsed'}" id="${bodyId}">${renderedBody}</div>${meta}`
      + `<div class="chat-msg-actions" hidden><button type="button" class="btn small chat-fold-btn" data-chat-fold="${esc(m.id)}" aria-controls="${bodyId}" aria-expanded="${expanded ? 'true' : 'false'}">${esc(t(expanded ? 'chat.collapse' : 'chat.expand'))}</button></div></div>`
      + `</div>`;
  }

  /**
   * @param {any} [stream]
   */
function renderChatStream(stream) {
    const parts = [];
    if (stream.thoughts && stream.thoughts.length) {
      const thoughts = stream.thoughts.map(/** @param {any} [th] */ th => `<div class="chat-thought-line">${esc(th)}</div>`).join('');
      parts.push(`<details class="chat-thoughts"><summary>${esc(t('chat.thoughts', { n: stream.thoughts.length }))}</summary><div>${thoughts}</div></details>`);
    }
    if (stream.tools && stream.tools.length) {
      const tools = stream.tools.map(/** @param {any} [tool] */ tool => {
        const label = tool.title || tool.toolCallId || '';
        const status = tool.status || '';
        return `<div class="chat-tool"><span class="chat-tool-label">${esc(label)}</span>${status ? `<span class="chat-tool-status">${esc(status)}</span>` : ''}</div>`;
      }).join('');
      parts.push(`<details class="chat-tools"><summary>${esc(t('chat.tools', { n: stream.tools.length }))}</summary><div>${tools}</div></details>`);
    }
    if (stream.permissions && stream.permissions.length) {
      parts.push(stream.permissions.map(/** @param {any} [p] */ p => {
        if (p.answered || (p.status && p.status !== 'pending')) {
          const label = p.status === 'expired' ? t('chat.permExpired') : t('chat.permAnswered');
          return `<div class="chat-perm resolved">${esc(label)}</div>`;
        }
        const detail = p.detail || {};
        const tool = detail.title || detail.toolName || p.toolCallId || '';
        const lines = [];
        if (detail.command) lines.push(t('chat.permCommand', { cmd: detail.command }));
        if (detail.path) lines.push(t('chat.permPath', { path: detail.path }));
        return `<div class="chat-perm" data-perm-id="${esc(p.permissionId)}">`
          + `<div class="chat-perm-label">${esc(t('chat.permLabel', { tool }))}</div>`
          + (lines.length ? `<div class="chat-perm-detail">${esc(lines.join('\n'))}</div>` : '')
          + `<div class="chat-perm-actions">`
          + `<button type="button" class="btn small primary" data-perm-scope="once">${esc(t('chat.permAllowOnce'))}</button>`
          + `<button type="button" class="btn small" data-perm-scope="session">${esc(t('chat.permAllowSession'))}</button>`
          + `<button type="button" class="btn small danger" data-perm-reject>${esc(t('chat.permReject'))}</button>`
          + `</div></div>`;
      }).join(''));
    }
    const statusText = chatStreamStatusText(stream);
    const body = stream.text
      ? formatChatStreamBody(stream.text)
      : `<span class="chat-stream-waiting" data-chat-elapsed>${esc(statusText)}</span>`;
    // 有正文时在底部展示运行时/耗时 meta；无正文时 waiting 已承载同一状态，不再重复。
    const meta = stream.text ? `<span class="meta" data-chat-elapsed>${esc(statusText)}</span>` : '';
    const streamEmployee = (state.chatEmployees || []).find(/** @param {any} [item] */ item => item.id === (stream.employeeId || state.chatEmployeeId));
    const agentName = streamEmployee ? streamEmployee.name : (stream.employeeId || t('chat.noRole'));
    const agentInitial = String(agentName || 'A').trim().slice(0, 1).toUpperCase() || 'A';
    return `<div class="chat-msg agent streaming"><span class="chat-agent-avatar" aria-hidden="true">${esc(agentInitial)}</span>`
      + `<div class="chat-agent-content"><div class="chat-agent-name">${esc(agentName)}</div>${parts.join('')}<div class="chat-stream-body">${body}</div>${meta}</div></div>`;
  }

  // ===== T0-M10a a5: chat empty state (profile role / skills / suggested openers) =====
  /**
   * @param {any} [idx]
   */
function chatSuggestionText(idx) {
    if (idx === 0) return t('chat.suggest1');
    if (idx === 1) return t('chat.suggest2');
    if (idx === 2) return t('chat.suggest3');
    return '';
  }

  function renderChatEmptyState() {
    if (chatIsTaskGroup(state.chatConversation)) {
      const conv = state.chatConversation;
      const anchor = conv && conv.anchor ? conv.anchor : null;
      const title = chatConversationTitle(conv);
      const meta = anchor ? `${t('chat.anchor.' + anchor.kind)} · ${anchor.title}` : t('chat.noAnchor');
      return `<div class="empty chat-empty-state">`
        + `<div class="chat-empty-head"><span class="chat-empty-avatar" aria-hidden="true">${esc(chatEmployeeInitial(title || t('chat.taskGroup')))}</span>`
        + `<div><div class="chat-empty-name">${esc(title)}</div><div class="chat-empty-role">${esc(meta)}</div></div></div>`
        + `<div class="chat-empty-role">${esc(t('chat.groupEmptyHint'))}</div></div>`;
    }
    const emp = (state.chatEmployees || []).find(/** @param {any} [e] */ e => e.id === state.chatEmployeeId);
    if (!emp) {
      return `<div class="empty chat-empty-state chat-empty-pick">`
        + `<div class="chat-empty-name">${esc(t('chat.welcomeTitle'))}</div>`
        + `<div class="chat-empty-role">${esc(t('chat.welcomeHint'))}</div>`
        + `<button type="button" class="btn primary" data-chat-new>${esc(t('chat.startConversation'))}</button>`
        + `</div>`;
    }
    if (chatIsHumanConversation(state.chatConversation) || emp.type === 'human') {
      const roleLine = [emp.role || t('chat.human'), emp.teamName || emp.teamId || t('chat.noTeam')].filter(Boolean).join(' · ');
      return `<div class="empty chat-empty-state">`
        + `<div class="chat-empty-head"><span class="chat-empty-avatar" aria-hidden="true">${esc(chatEmployeeInitial(emp.name))}</span>`
        + `<div><div class="chat-empty-name">${esc(emp.name)}</div><div class="chat-empty-role">${esc(roleLine)}</div></div></div>`
        + `<div class="chat-empty-role">${esc(t('chat.humanHint'))}</div></div>`;
    }
    const skills = Array.isArray(emp.skills)
      ? emp.skills.filter(/** @param {any} [id] */ id => typeof id === 'string' && id.trim() !== '')
      : [];
    const role = emp.role || t('chat.noRole');
    const team = emp.teamName || emp.teamId || '';
    const roleLine = [role, team].filter(Boolean).join(' · ');
    const skillsHtml = skills.length
      ? `<span>${esc(t('chat.skillsLabel'))}</span>` + skills.map(/** @param {any} [id] */ id => `<span class="chat-empty-skill">/${esc(id)}</span>`).join('')
      : `<span class="chat-empty-noskill">${esc(t('chat.noSkills'))}</span>`;
    const suggestHtml = [0, 1, 2].map(i =>
      `<button type="button" class="chat-suggest" data-chat-suggest="${i}">${esc(chatSuggestionText(i))}</button>`
    ).join('');
    const privateHint = chatWorkspaceKind(state.chatConversation) === 'private'
      ? `<div class="chat-empty-workspace"><span>${esc(t('chat.workspaceHint'))}</span>`
        + `<button type="button" class="btn small" data-open-workspace>${esc(t('chat.workspacePick'))}</button></div>`
      : '';
    return `<div class="empty chat-empty-state">`
      + `<div class="chat-empty-head"><span class="chat-empty-avatar" aria-hidden="true">${esc(chatEmployeeInitial(emp.name))}</span>`
      + `<div><div class="chat-empty-name">${esc(emp.name)}</div><div class="chat-empty-role">${esc(roleLine)}</div></div></div>`
      + `<div class="chat-empty-skills">${skillsHtml}</div>`
      + `<div class="chat-empty-suggests">${suggestHtml}</div>`
      + privateHint
      + `</div>`;
  }

  /**
   * @param {any} [idx]
   */
function applyChatSuggestion(idx) {
    const el = $('chatInput');
    if (!el) return;
    const text = chatSuggestionText(idx);
    if (!text) return;
    el.value = text;
    autosizeChatInput();
    el.focus();
  }

  function renderChatThread() {
    const log = $('chatLog');
    if (!log) return;
    if (!state.chatConversationId) { log.innerHTML = renderChatEmptyState(); renderChatWorkspace(); renderChatUserRail(); return; }
    /**
     * @type {any[]}
     */
const msgs = state.chatMessages || [];
    const stream = state.chatStream && state.chatStream.conversationId === state.chatConversationId ? state.chatStream : null;
    if (!msgs.length && !stream) {
      log.innerHTML = renderChatEmptyState();
      renderChatWorkspace();
      renderChatUserRail();
      return;
    }
    const failures = chatFailureIndex(msgs);
    const older = state.chatMessageHasMore && state.chatConversationId
      ? `<div class="chat-earlier"><button type="button" class="btn small" data-chat-earlier${state.chatMessageLoadingOlder ? ' disabled' : ''}>${esc(t('chat.loadEarlier'))}</button></div>`
      : '';
    log.innerHTML = older + msgs.map(m => renderChatMessage(m, failures.get(m.turnId || ''))).join('') + (stream ? renderChatStream(stream) : '');
    log.scrollTop = log.scrollHeight;
    renderChatWorkspace();
    renderChatUserRail();
    requestAnimationFrame(function () { syncChatFoldButtons(); updateChatUserActive(); });
  }

  /**
   * @param {any} [message]
   */
  function chatUserMessagePreview(message) {
    return String(message && message.content ? message.content : '').replace(/\s+/g, ' ').trim().slice(0, 180);
  }

  function renderChatUserRail() {
    const rail = $('chatUserRail');
    const toggle = $('chatUserNavToggle');
    const scrim = $('chatUserNavScrim');
    const ownPrincipalId = state.chatPrincipal && state.chatPrincipal.principal ? state.chatPrincipal.principal.id : null;
    const groupChat = chatIsTaskGroup(state.chatConversation);
    const messages = state.chatConversationId
      ? (state.chatMessages || []).filter(/** @param {any} [m] */ m => m.role === 'user'
        && (groupChat || !chatIsHumanConversation(state.chatConversation) || !m.senderPrincipalId || m.senderPrincipalId === ownPrincipalId))
      : [];
    if (!rail || !toggle) return;
    if (!messages.length) {
      rail.hidden = true;
      rail.innerHTML = '';
      toggle.hidden = true;
      if (scrim) scrim.hidden = true;
      document.body.classList.remove('chat-user-nav-open');
      toggle.setAttribute('aria-expanded', 'false');
      return;
    }
    rail.hidden = false;
    toggle.hidden = false;
    rail.innerHTML = messages.map(/**
     * @param {any} m
     * @param {number} index
     */ (m, index) => {
      const active = state.chatUserMessageActiveId === m.id;
      const label = t('chat.userMessageN', { n: index + 1 });
      return `<button type="button" class="chat-user-jump${active ? ' active' : ''}" data-chat-user-jump="${esc(m.id)}" aria-label="${esc(label)}"${active ? ' aria-current="true"' : ''}>`
        + `<span class="chat-user-dot" aria-hidden="true"></span>`
        + `<span class="chat-user-preview"><strong>${esc(label)}</strong><span>${esc(chatUserMessagePreview(m))}</span></span>`
        + `</button>`;
    }).join('');
  }

  function syncChatFoldButtons() {
    const log = $('chatLog');
    if (!log) return;
    const nodes = Array.from(log.querySelectorAll('.chat-msg.agent'));
    for (const node of nodes) {
      const body = node.querySelector('.chat-agent-body');
      const actions = node.querySelector('.chat-msg-actions');
      const button = node.querySelector('[data-chat-fold]');
      if (!body || !actions || !button) continue;
      const style = window.getComputedStyle(body);
      const lineHeight = Number.parseFloat(style.lineHeight) || Number.parseFloat(style.fontSize) * 1.6 || 20;
      actions.hidden = body.scrollHeight <= lineHeight * 4 + 2;
    }
  }

  /**
   * @param {any} [messageId]
   */
  function toggleChatFold(messageId) {
    const log = $('chatLog');
    if (!log || !messageId) return;
    const node = Array.from(log.querySelectorAll('[data-chat-msg-id]')).find(el => el.getAttribute('data-chat-msg-id') === messageId);
    const body = node ? node.querySelector('.chat-agent-body') : null;
    const button = node ? node.querySelector('[data-chat-fold]') : null;
    if (!node || !body || !button) return;
    const expanded = !body.classList.contains('collapsed');
    state.chatExpandedMessages[messageId] = !expanded;
    body.classList.toggle('collapsed', expanded);
    button.setAttribute('aria-expanded', expanded ? 'false' : 'true');
    button.textContent = t(expanded ? 'chat.expand' : 'chat.collapse');
  }

  function updateChatUserActive() {
    const log = $('chatLog');
    const rail = $('chatUserRail');
    if (!log || !rail || rail.hidden) return;
    const logRect = log.getBoundingClientRect();
    const threshold = logRect.top + log.clientHeight * 0.35;
    const nodes = Array.from(log.querySelectorAll('[data-chat-msg-id]')).filter(el => {
      const message = (state.chatMessages || []).find(/** @param {any} [m] */ m => m.id === el.getAttribute('data-chat-msg-id'));
      return message && message.role === 'user';
    });
    let activeId = null;
    for (const node of nodes) {
      if (node.getBoundingClientRect().top <= threshold) activeId = node.getAttribute('data-chat-msg-id');
      else break;
    }
    if (!activeId && nodes.length) activeId = nodes[0]?.getAttribute('data-chat-msg-id') || null;
    state.chatUserMessageActiveId = activeId;
    const buttons = Array.from(rail.querySelectorAll('[data-chat-user-jump]'));
    for (const button of buttons) {
      const active = button.getAttribute('data-chat-user-jump') === activeId;
      button.classList.toggle('active', active);
      if (active) button.setAttribute('aria-current', 'true');
      else button.removeAttribute('aria-current');
    }
  }

  function closeChatUserNav() {
    document.body.classList.remove('chat-user-nav-open');
    const toggle = $('chatUserNavToggle');
    const scrim = $('chatUserNavScrim');
    if (toggle) toggle.setAttribute('aria-expanded', 'false');
    if (scrim) scrim.hidden = true;
  }

  function renderChatChips() {
    const el = $('chatSkillChips');
    if (!el) return;
    el.innerHTML = (state.chatPendingSkills || []).map(/** @param {any} [s] */ s =>
      `<span class="chat-chip">/${esc(s.id)}<button type="button" data-chip-id="${esc(s.id)}" aria-label="${esc(t('chat.chipRemove'))}">×</button></span>`
    ).join('');
  }

  // ===== T0-M10c: workspace chip / switch dialog =====
  /**
   * @param {any} [conv]
   */
function chatWorkspaceKind(conv) {
    return (conv && conv.workspaceKind) || 'private';
  }

  /**
   * @param {any} [conv]
   */
function chatWorkspaceLabel(conv) {
    if (!conv) return '';
    if (conv.workspaceLabel) return conv.workspaceLabel;
    if (chatWorkspaceKind(conv) === 'repo' && conv.workspaceDir) {
      const parts = String(conv.workspaceDir).split('/').filter(Boolean);
      return parts[parts.length - 1] || conv.workspaceDir;
    }
    return t('chat.workspacePrivate');
  }

  function renderChatWorkspace() {
    const chip = $('chatWorkspaceChip');
    if (!chip) return;
    const conv = state.chatConversation;
    const label = $('chatWorkspaceLabel');
    const meta = $('chatWorkspaceMeta');
    if (!conv) {
      if (label) label.textContent = t('chat.workspace');
      chip.title = '';
      chip.disabled = true;
      chip.classList.remove('disabled');
      if (meta) { meta.textContent = ''; meta.classList.remove('warn'); }
      return;
    }
    const kind = chatWorkspaceKind(conv);
    if (label) label.textContent = t('chat.workspace') + '：' + chatWorkspaceLabel(conv);
    const activeSending = chatConversationSending(state.chatSendingByConversation, state.chatConversationId);
    chip.disabled = false;
    chip.classList.toggle('disabled', activeSending);
    chip.title = activeSending
      ? t('chat.workspaceDisabled')
      : [conv.workspaceDir || '', t('chat.workspaceClickHint')].filter(Boolean).join(' · ');
    if (meta) {
      const info = state.chatWorkspaceInfo;
      if (kind === 'repo' && info && info.repo) {
        const r = info.repo;
        const dirty = r.dirty === true ? t('chat.workspaceDirty') : (r.dirty === false ? t('chat.workspaceClean') : '');
        const parts = [r.branch ? t('chat.workspaceRepoMeta', { branch: r.branch, dirty }) : (r.detail || '')];
        if (r.activeRuns > 0) parts.push(t('chat.workspaceActiveRuns', { n: r.activeRuns }));
        meta.textContent = parts.filter(Boolean).join(' · ');
        meta.classList.toggle('warn', r.dirty === true || r.activeRuns > 0);
      } else {
        meta.textContent = '';
        meta.classList.remove('warn');
      }
    }
  }

  async function openChatWorkspaceDialog() {
    const conv = state.chatConversation;
    if (!conv) return;
    if (chatConversationSending(state.chatSendingByConversation, state.chatConversationId)) {
      toast(t('chat.workspaceDisabled'), 'bad');
      return;
    }
    let repos = [];
    try {
      const data = await api('GET', '/api/v1/apollo/repos');
      repos = (data && data.repos) || [];
    } catch (/** @type {any} */ e) {
      toast(t('chat.workspaceFail', { msg: e.message }), 'bad');
      return;
    }
    const currentKind = chatWorkspaceKind(conv);
    const currentLabel = chatWorkspaceLabel(conv);
    /**
     * @type {Record<string, any> | null | undefined}
     */
let selected = null;
    const mask = document.createElement('div');
    mask.className = 'dlg-mask';
    mask.innerHTML = '<div class="dlg chat-ws-dlg" role="dialog" aria-modal="true">'
      + '<div class="dlg-title"></div><div class="dlg-body"><div class="chat-ws-current"></div>'
      + '<div class="chat-ws-list"></div><div class="chat-ws-confirm" hidden></div></div>'
      + '<div class="dlg-actions"><button type="button" class="btn" data-ws-cancel></button>'
      + '<button type="button" class="btn" data-ws-new disabled></button>'
      + '<button type="button" class="btn primary" data-ws-switch disabled></button></div></div>';
    mask.querySelector('.dlg-title').textContent = t('chat.workspaceTitle');
    mask.querySelector('.chat-ws-current').textContent = t('chat.workspaceCurrent', { label: currentLabel });
    mask.querySelector('[data-ws-cancel]').textContent = t('dlg.cancel');
    mask.querySelector('[data-ws-new]').textContent = t('chat.workspaceNewConv');
    mask.querySelector('[data-ws-switch]').textContent = t('chat.workspaceSwitch');
    const list = mask.querySelector('.chat-ws-list');
    const option = /** @param {any} [kind] @param {any} [repoPath] @param {any} [title] @param {any} [sub] @param {any} [disabled] */ (kind, repoPath, title, sub, disabled) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'chat-ws-option';
      btn.dataset.wsKind = kind;
      if (repoPath) btn.dataset.wsRepo = repoPath;
      btn.disabled = !!disabled;
      btn.innerHTML = '<span>' + esc(title) + '</span>' + (sub ? '<small>' + esc(sub) + '</small>' : '');
      return btn;
    };
    list.appendChild(option('private', '', t('chat.workspacePrivate'), conv.workspaceDir && currentKind === 'private' ? conv.workspaceDir : '', false));
    repos.forEach(/** @param {any} [r] */ r => {
      list.appendChild(option('repo', r.path, r.name || r.path, r.detail || r.path, r.exists === false));
    });
    const confirm = mask.querySelector('.chat-ws-confirm');
    const renderConfirm = () => {
      if (!selected) { confirm.hidden = true; return; }
      const targetLabel = selected.kind === 'private'
        ? t('chat.workspacePrivate')
        : ((repos.find(/** @param {any} [r] */ r => r.path === /** @type {any} */ (selected).repoPath) || {}).name || /** @type {any} */ (selected).repoPath);
      confirm.hidden = false;
      confirm.innerHTML = '<div><strong>' + esc(t('chat.workspaceConfirm', { from: currentLabel, to: targetLabel })) + '</strong></div>'
        + '<div>' + esc(t('chat.workspaceImpact')) + '</div>';
      mask.querySelector('[data-ws-switch]').disabled = false;
      mask.querySelector('[data-ws-new]').disabled = false;
    };
    const close = () => { window.removeEventListener('keydown', onKey, true); mask.remove(); };
    const onKey = /** @param {any} [ev] */ ev => { if (ev.key === 'Escape') { ev.stopPropagation(); close(); } };
    window.addEventListener('keydown', onKey, true);
    mask.addEventListener('click', async ev => {
      if (ev.target === mask) { close(); return; }
      /** @type {any} */
      const tgt = ev.target;
      if (tgt.closest('[data-ws-cancel]')) { close(); return; }
      const opt = tgt.closest('.chat-ws-option');
      if (opt && !opt.disabled) {
        list.querySelectorAll('.chat-ws-option').forEach(el => el.classList.remove('sel'));
        opt.classList.add('sel');
        selected = opt.dataset.wsKind === 'repo'
          ? { kind: 'repo', repoPath: opt.dataset.wsRepo || '' }
          : { kind: 'private' };
        renderConfirm();
        return;
      }
      if (tgt.closest('[data-ws-switch]') && selected) {
        await applyChatWorkspace(selected, close);
        return;
      }
      if (tgt.closest('[data-ws-new]') && selected) {
        await newConversationInWorkspace(selected, close);
      }
    });
    $('dlgRoot').appendChild(mask);
  }

  /**
   * @param {any} [target]
   * @param {any} [close]
   */
async function applyChatWorkspace(target, close) {
    const id = state.chatConversationId;
    if (!id) return;
    try {
      const res = await chatConversationApi('POST', '/api/v1/chat/conversations/' + encodeURIComponent(id) + '/workspace',
        target.kind === 'repo' ? { kind: 'repo', repoPath: target.repoPath } : { kind: 'private' });
      if (res && res.conversation) state.chatConversation = res.conversation;
      if (res && res.workspace) state.chatWorkspaceInfo = res.workspace;
      close();
      toast(t('chat.workspaceSwitched'), 'ok');
      renderChatWho();
      await loadChatThread();
    } catch (/** @type {any} */ e) {
      toast(t('chat.workspaceFail', { msg: e.message }), 'bad');
    }
  }

  /**
   * @param {any} [target]
   * @param {any} [close]
   */
async function newConversationInWorkspace(target, close) {
    const employeeId = state.chatEmployeeId;
    if (!employeeId) { toast(t('chat.pickEmployee'), 'bad'); return; }
    try {
      const body = target.kind === 'repo'
        ? { employeeId, workspaceKind: 'repo', repoPath: target.repoPath }
        : { employeeId, workspaceKind: 'private' };
      const created = await api('POST', '/api/v1/chat/conversations', body);
      const employee = (state.chatEmployees || []).find(/** @param {any} [item] */ item => item.id === employeeId);
      const conv = chatConversationSummary(created && created.conversation, employee);
      if (!conv) return;
      close();
      state.chatConversationId = conv.id;
      state.chatConversation = conv;
      state.chatWorkspaceInfo = null;
      state.chatMessages = [];
      state.chatMessageNextBefore = null;
      state.chatMessageHasMore = false;
      resetChatSearch();
      state.chatPendingSkills = [];
      state.chatConversations = [conv, ...(state.chatConversations || []).filter(/** @param {any} [c] */ c => c.id !== conv.id)];
      renderChatChips();
      renderChatConversations();
      renderChatThread();
      renderChatWho();
      renderChatCompose();
      await loadChatThread();
    } catch (/** @type {any} */ e) {
      toast(t('chat.workspaceFail', { msg: e.message }), 'bad');
    }
  }

  function renderChatCompose() {
    const activeSending = chatConversationSending(state.chatSendingByConversation, state.chatConversationId);
    const human = chatIsHumanConversation(state.chatConversation);
    const taskGroup = !!(state.chatConversation && state.chatConversation.kind === 'task_group');
    const canStop = !human && !taskGroup && activeSending;
    const showSending = (human || taskGroup) && activeSending;
    const input = $('chatInput');
    const send = $('chatSend');
    if (input) input.disabled = activeSending || !state.chatConversationId;
    // b1: while a turn runs the same button becomes "stop" - it stays enabled and
    // routes to the cancel endpoint instead of the send path.
    if (send) {
      send.disabled = !state.chatConversationId || ((human || taskGroup) && activeSending);
      send.textContent = t(showSending ? 'chat.sending' : (canStop ? 'chat.stop' : 'chat.send'));
      send.setAttribute('data-i18n', showSending ? 'chat.sending' : (canStop ? 'chat.stop' : 'chat.send'));
      send.classList.toggle('primary', !activeSending);
      send.classList.toggle('danger', canStop);
      send.setAttribute('data-mode', canStop ? 'stop' : 'send');
    }
    const emp = (state.chatEmployees || []).find(/** @param {any} [e] */ e => e.id === state.chatEmployeeId);
    const status = $('chatStatus');
    if (status) {
      if (activeSending && emp && human) {
        status.textContent = t('chat.sending');
      } else if (activeSending && emp) {
        const runtime = chatEffectiveRuntime(state.chatConversation, emp);
        const fallback = chatFallbackFor(runtime, state.chatFallbackRuntime);
        status.textContent = fallback
          ? t('chat.thinkingFallback', { name: emp.name, runtime, fallback })
          : t('chat.thinking', { name: emp.name, runtime });
      } else {
        // 未选员工/会话的引导已显示在消息区，状态栏不再重复同一句话。
        status.textContent = '';
      }
    }
    const skills = $('chatSkills');
    if (skills) skills.hidden = !!human || taskGroup;
    const toolbar = $('chatComposeToolbar');
    if (toolbar) toolbar.hidden = !taskGroup;
    const mentionToggle = $('chatMentionToggle');
    if (mentionToggle) {
      mentionToggle.hidden = !taskGroup;
      mentionToggle.setAttribute('aria-expanded', taskGroup && state.chatMentionItems && state.chatMentionItems.length > 0 ? 'true' : 'false');
    }
    if (typeof renderChatReplyBar === 'function') renderChatReplyBar();
    if (typeof renderChatMentionMenu === 'function') renderChatMentionMenu();
    chatRuntimeOptions();
    autosizeChatInput();
    if (typeof renderChatWorkspace === 'function') renderChatWorkspace();
  }

  async function loadChat() {
    await refreshChatPrincipal();
    const employeeRequest = state.chatPrincipal
      ? principalApi('GET', '/api/v1/chat/employees')
      : api('GET', '/api/v1/chat/employees');
    const conversationRequests = state.chatPrincipal
      ? [api('GET', '/api/v1/chat/conversations'), principalApi('GET', '/api/v1/chat/conversations')]
      : [api('GET', '/api/v1/chat/conversations')];
    const [employeeData, ...conversationResults] = await Promise.all([employeeRequest, ...conversationRequests]);
    state.chatEmployees = (employeeData && employeeData.employees) || [];
    state.chatRuntimes = (employeeData && employeeData.runtimes) || [];
    state.chatDefaultRuntime = (employeeData && employeeData.defaultRuntime) || '';
    state.chatFallbackRuntime = (employeeData && employeeData.fallbackRuntime) || '';
    const conversationMap = new Map();
    for (const data of conversationResults) {
      for (const conversation of ((data && data.conversations) || [])) conversationMap.set(conversation.id, conversation);
    }
    state.chatConversations = Array.from(conversationMap.values())
      .sort((a, b) => String(b.updatedAt || '').localeCompare(String(a.updatedAt || '')));
    pruneChatPendingSkills();
    renderChatWho();
    renderChatConversations();
    renderChatCompose();
    if (!state.chatConversationId) {
      let lastConversationId = '';
      try { lastConversationId = localStorage.getItem('zeus_chat_last_conversation') || ''; } catch { /* private mode */ }
      const selected = state.chatConversations.find(/** @param {any} [conversation] */ conversation => conversation.id === lastConversationId)
        || state.chatConversations[0];
      if (selected) {
        state.chatEmployeeId = selected.employeeId || '';
        state.chatConversationId = selected.id;
        state.chatConversation = selected;
        await loadChatThread();
      } else {
        state.chatEmployeeId = null;
        state.chatConversation = null;
        renderChatThread();
      }
    } else {
      const current = state.chatConversations.find(/** @param {any} [conversation] */ conversation => conversation.id === state.chatConversationId);
      if (current) {
        state.chatEmployeeId = current.employeeId || '';
        state.chatConversation = chatConversationWithDetail(current, state.chatConversation);
        if (chatIsPrincipalConversation(current)) await loadChatThread();
      }
      renderChatWho();
      renderChatConversations();
    }
  }

  /**
   * @param {any} [selectId]
   */
async function refreshChatConversations(selectId) {
    const requests = state.chatPrincipal
      ? [api('GET', '/api/v1/chat/conversations'), principalApi('GET', '/api/v1/chat/conversations')]
      : [api('GET', '/api/v1/chat/conversations')];
    const results = await Promise.all(requests);
    const conversationMap = new Map();
    for (const data of results) {
      for (const conversation of ((data && data.conversations) || [])) conversationMap.set(conversation.id, conversation);
    }
    state.chatConversations = Array.from(conversationMap.values())
      .sort((a, b) => String(b.updatedAt || '').localeCompare(String(a.updatedAt || '')));
    if (selectId) {
      const selected = state.chatConversations.find(/** @param {any} [conversation] */ conversation => conversation.id === selectId);
      state.chatConversationId = selectId;
      if (selected) state.chatEmployeeId = selected.employeeId || '';
    }
    renderChatConversations();
  }

  function closeChatOverlays() {
    const searchWasOpen = document.body.classList.contains('chat-search-open');
    document.body.classList.remove('chat-search-open', 'chat-options-open', 'chat-user-nav-open');
    const toggle = $('chatUserNavToggle');
    const scrim = $('chatUserNavScrim');
    if (toggle) toggle.setAttribute('aria-expanded', 'false');
    if (scrim) scrim.hidden = true;
    const searchToggle = $('chatSearchToggle');
    const optionsToggle = $('chatOptionsToggle');
    if (searchToggle) searchToggle.setAttribute('aria-expanded', 'false');
    if (optionsToggle) optionsToggle.setAttribute('aria-expanded', 'false');
    closeChatMentionMenu();
    if (searchWasOpen) resetChatSearch();
  }

  /**
   * @param {any} [open]
   */
function setChatThreadOpen(open) {
    const next = !!open;
    document.body.classList.toggle('chat-thread-open', next);
    if (!next) closeChatOverlays();
    else document.body.classList.remove('chat-options-open');
  }

  /**
   * @param {any} [conversationId]
   */
async function selectChatConversation(conversationId) {
    if (!conversationId) return;
    if (conversationId === state.chatConversationId) {
      setChatThreadOpen(true);
      await loadChatThread();
      return;
    }
    stopChatStream();
    if (state.chatGroupPollTimer) { clearTimeout(state.chatGroupPollTimer); state.chatGroupPollTimer = null; }
    stopChatOrgTaskStripPoll();
    state.chatOrgTaskStripExpandDone = false;
    state.chatOrgTaskStripReviewId = '';
    state.chatOrgTaskPrecheckOpenId = '';
    state.chatOrgTaskPrecheckCache = {};
    state.chatOrgTaskPrecheckMeta = {};
    state.chatOrgTaskPrecheckFailed = {};
    state.chatOrgTaskPrecheckInflight = {};
    state.chatUpgradePrechecks = {};
    state.chatReplyTo = null;
    state.chatMentionOpen = false;
    const selected = (state.chatConversations || []).find(/** @param {any} [conversation] */ conversation => conversation.id === conversationId);
    if (selected) state.chatEmployeeId = selected.employeeId || '';
    state.chatConversation = selected || null;
    state.chatWorkspaceInfo = null;
    try { localStorage.setItem('zeus_chat_last_conversation', conversationId); } catch { /* private mode */ }
    state.chatConversationId = conversationId;
    resetChatSearch();
    state.chatPendingSkills = [];
    renderChatChips();
    renderChatConversations();
    setChatThreadOpen(true);
    await loadChatThread();
  }

  /**
   * @param {any} [employeeId]
   */
async function openChatEmployee(employeeId) {
    if (!employeeId) return;
    const emp = (state.chatEmployees || []).find(/** @param {any} [e] */ e => e.id === employeeId);
    if (!emp) return;
    try {
      localStorage.setItem('zeus_chat_last_employee', employeeId);
    } catch { /* private mode */ }
    stopChatStream();
    setChatThreadOpen(true);
    state.chatEmployeeId = employeeId;
    pruneChatPendingSkills();
    closeChatSkillMenu();
    try {
      const created = emp.type === 'human'
        ? await principalApi('POST', '/api/v1/chat/conversations', { employeeId })
        : await api('POST', '/api/v1/chat/conversations', { employeeId });
      const conv = chatConversationSummary(created && created.conversation, emp);
      if (!conv || !conv.id) return;
      state.chatConversationId = conv.id;
      state.chatConversation = conv;
      state.chatWorkspaceInfo = null;
      state.chatMessages = [];
      state.chatMessageNextBefore = null;
      state.chatMessageHasMore = false;
      resetChatSearch();
      state.chatConversations = [conv, ...(state.chatConversations || []).filter(/** @param {any} [conversation] */ conversation => conversation.id !== conv.id)];
      try { localStorage.setItem('zeus_chat_last_conversation', conv.id); } catch { /* private mode */ }
      renderChatConversations();
      await loadChatThread();
    } catch (/** @type {any} */ e) {
      toast(t('chat.loadFail', { msg: e.message }), 'bad');
    }
  }

  async function loadChatThread() {
    const id = state.chatConversationId;
    if (!id) {
      state.chatMessages = [];
      renderChatThread();
      renderChatWho();
      renderChatCompose();
      return;
    }
    const seq = ++state.chatMessageLoadSeq;
    const conversation = (state.chatConversations || []).find(/** @param {any} [item] */ item => item.id === id)
      || (state.chatConversation && state.chatConversation.id === id ? state.chatConversation : null);
    const data = await chatConversationApi('GET', `/api/v1/chat/conversations/${encodeURIComponent(id)}?limit=50`, undefined, conversation);
    if (seq !== state.chatMessageLoadSeq || state.chatConversationId !== id) return;
    state.chatConversation = {
      ...(state.chatConversation || {}),
      ...((data && data.conversation) || {}),
      ...(data && Array.isArray(data.upgrades) ? { upgrades: data.upgrades } : {}),
    };
    if (chatIsTaskGroup(state.chatConversation)) {
      setChatTaskGroupTurns(id, Array.isArray(data && data.activeTurns) ? data.activeTurns : []);
    }
    state.chatWorkspaceInfo = (data && data.workspace) || null;
    state.chatMessages = (data && data.messages) || [];
    state.chatMessageLoadingOlder = false;
    state.chatMessageNextBefore = (data && data.nextBefore) || null;
    state.chatMessageHasMore = !!(data && data.hasMore);
    if (state.chatConversation) {
      const idx = state.chatConversations.findIndex(/** @param {any} [c] */ c => c.id === state.chatConversation.id);
      if (idx >= 0) state.chatConversations[idx] = { ...state.chatConversations[idx], ...state.chatConversation };
    }
    renderChatConversations();
    renderChatThread();
    renderChatWho();
    renderChatCompose();
    const threadVisible = document.body.classList.contains('chat-thread-open') || window.matchMedia('(min-width: 761px)').matches;
    if (threadVisible && chatIsPrincipalConversation(state.chatConversation) && state.chatConversation.unreadCount > 0 && state.chatPrincipal) {
      try {
        await principalApi('POST', `/api/v1/chat/conversations/${encodeURIComponent(id)}/read`, {});
        state.chatConversation.unreadCount = 0;
        const summary = (state.chatConversations || []).find(/** @param {any} [item] */ item => item.id === id);
        if (summary) summary.unreadCount = 0;
        renderChatConversations();
      } catch { /* read state is retried on the next refresh */ }
    }
    if (chatIsTaskGroup(state.chatConversation) && !state.chatStream && state.chatConversationId === id) {
      const running = chatTaskGroupTurns(id).filter(/** @param {any} [turn] */ turn => turn.status === 'running');
      if (running.length && running[0].id) subscribeChatTurn(running[0].id, id, state.chatEmployeeId, running[0]);
      else scheduleChatTaskGroupPoll();
    }
  }

  async function loadEarlierChatMessages() {
    const id = state.chatConversationId;
    const before = state.chatMessageNextBefore;
    if (!id || !before || state.chatMessageLoadingOlder) return;
    const seq = ++state.chatMessageLoadSeq;
    const log = $('chatLog');
    const previousHeight = log ? log.scrollHeight : 0;
    const previousTop = log ? log.scrollTop : 0;
    state.chatMessageLoadingOlder = true;
    renderChatThread();
    if (log) log.scrollTop = previousTop;
    try {
      const data = await chatConversationApi('GET', `/api/v1/chat/conversations/${encodeURIComponent(id)}/messages?limit=50&before=${encodeURIComponent(before)}`, undefined, state.chatConversation);
      if (seq !== state.chatMessageLoadSeq || state.chatConversationId !== id || state.chatMessageNextBefore !== before) return;
      const older = /** @type {any[]} */ ((data && data.messages) || []);
      // Older rows go into the map first so stable sorting keeps tied timestamps in server order.
      const merged = new Map(older.map(m => [m.id, m]));
      for (const message of (/** @type {any[]} */ (state.chatMessages || []))) {
        if (!merged.has(message.id)) merged.set(message.id, message);
      }
      state.chatMessages = Array.from(merged.values()).sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt)));
      state.chatMessageNextBefore = (data && data.nextBefore) || null;
      state.chatMessageHasMore = !!(data && data.hasMore);
    } catch (/** @type {any} */ e) {
      toast(t('chat.loadEarlierFail', { msg: e.message }), 'bad');
    } finally {
      if (seq === state.chatMessageLoadSeq && state.chatConversationId === id) {
        state.chatMessageLoadingOlder = false;
        renderChatThread();
        if (log) log.scrollTop = log.scrollHeight - previousHeight + previousTop;
      }
    }
  }

  // ===== 6.17: in-conversation message search =====
  /**
   * ASCII-only lowercase, matching the server's folding (SQLite's built-in lower()).
   * @param {any} text
   */
  function asciiLowerChat(text) {
    return String(text ?? '').replace(/[A-Z]/g, c => String.fromCharCode(c.charCodeAt(0) + 32));
  }

  /**
   * Escapes every part first, then wraps matches in <mark> — no raw query ever reaches innerHTML.
   * @param {any} text
   * @param {any} needle
   */
  function highlightChatSnippet(text, needle) {
    const source = String(text ?? '');
    const q = String(needle ?? '');
    if (!q) return esc(source);
    const hay = asciiLowerChat(source);
    const lower = asciiLowerChat(q);
    let out = '';
    let at = 0;
    for (;;) {
      const hit = hay.indexOf(lower, at);
      if (hit === -1) { out += esc(source.slice(at)); break; }
      out += esc(source.slice(at, hit)) + '<mark>' + esc(source.slice(hit, hit + q.length)) + '</mark>';
      at = hit + q.length;
    }
    return out;
  }

  function resetChatSearch() {
    state.chatSearchSeq += 1;
    state.chatSearchQuery = '';
    state.chatSearchResults = null;
    state.chatSearchHasMore = false;
    state.chatSearchLoading = false;
    state.chatSearchHighlightId = null;
    state.chatSearchScope = 'current';
    state.chatSearchRole = '';
    state.chatSearchFrom = '';
    state.chatSearchTo = '';
    state.chatSearchActiveIndex = -1;
    const input = $('chatSearchInput');
    if (input) input.value = '';
    const scope = $('chatSearchScope');
    const role = $('chatSearchRole');
    const from = $('chatSearchFrom');
    const to = $('chatSearchTo');
    if (scope) scope.value = 'current';
    if (role) role.value = '';
    if (from) from.value = '';
    if (to) to.value = '';
    const clear = $('chatSearchClear');
    if (clear) clear.hidden = true;
    renderChatSearch();
  }

  function renderChatSearch() {
    const panel = $('chatSearchResults');
    if (!panel) return;
    const results = state.chatSearchResults;
    if (!state.chatSearchQuery) { panel.hidden = true; panel.innerHTML = ''; return; }
    if (state.chatSearchLoading && !results) {
      panel.innerHTML = `<div class="chat-search-head"><span>${esc(t('chat.searching'))}</span></div>`;
      panel.hidden = false;
      return;
    }
    const hits = results || [];
    const head = hits.length
      ? (state.chatSearchHasMore ? t('chat.searchMore', { n: hits.length }) : t('chat.searchCount', { n: hits.length }))
      : t('chat.searchEmpty');
    const controls = hits.length
      ? `<span class="chat-search-nav"><button type="button" class="btn small" data-chat-search-step="-1" data-i18n-aria="chat.searchPrev" aria-label="${esc(t('chat.searchPrev'))}"${state.chatSearchActiveIndex <= 0 ? ' disabled' : ''}>‹</button><span>${state.chatSearchActiveIndex < 0 ? 0 : state.chatSearchActiveIndex + 1}/${hits.length}</span><button type="button" class="btn small" data-chat-search-step="1" data-i18n-aria="chat.searchNext" aria-label="${esc(t('chat.searchNext'))}"${state.chatSearchActiveIndex >= hits.length - 1 ? ' disabled' : ''}>›</button></span>`
      : '';
    const rows = hits.map(/**
     * @param {any} hit
     * @param {number} index
     */ (hit, index) => {
      const active = index === state.chatSearchActiveIndex ? ' active' : '';
      const conversation = state.chatSearchScope === 'all' && hit.conversationTitle
        ? `${hit.conversationTitle} · `
        : '';
      return `<button type="button" class="chat-search-hit${active}" data-chat-search-hit="${esc(hit.id)}" data-chat-search-conversation="${esc(hit.conversationId || state.chatConversationId || '')}">${highlightChatSnippet(hit.snippet, state.chatSearchQuery)}`
        + `<span class="meta">${esc(conversation)}${esc(hit.role)} · ${esc(fmtTime(hit.createdAt))}${hit.matchCount > 1 ? ' · ×' + esc(hit.matchCount) : ''}</span></button>`;
    }).join('');
    panel.innerHTML = `<div class="chat-search-head"><span>${esc(head)}</span>${controls}</div>` + rows;
    panel.hidden = false;
  }

  async function runChatSearch() {
    const id = state.chatConversationId;
    const scope = $('chatSearchScope') ? String($('chatSearchScope').value || 'current') : 'current';
    if (scope === 'current' && !id) return;
    const input = $('chatSearchInput');
    const query = input ? String(input.value || '').trim() : '';
    if (!query) { resetChatSearch(); return; }
    const seq = ++state.chatSearchSeq;
    state.chatSearchQuery = query;
    state.chatSearchScope = scope === 'all' ? 'all' : 'current';
    state.chatSearchRole = $('chatSearchRole') ? String($('chatSearchRole').value || '') : '';
    state.chatSearchFrom = $('chatSearchFrom') ? String($('chatSearchFrom').value || '') : '';
    state.chatSearchTo = $('chatSearchTo') ? String($('chatSearchTo').value || '') : '';
    state.chatSearchResults = null;
    state.chatSearchHasMore = false;
    state.chatSearchLoading = true;
    state.chatSearchHighlightId = null;
    state.chatSearchActiveIndex = -1;
    const clear = $('chatSearchClear');
    if (clear) clear.hidden = false;
    renderChatSearch();
    try {
      const params = new URLSearchParams({ q: query, limit: '20' });
      if (state.chatSearchScope === 'all') {
        if (state.chatSearchRole) params.set('role', state.chatSearchRole);
        if (state.chatSearchFrom) params.set('from', state.chatSearchFrom);
        if (state.chatSearchTo) params.set('to', state.chatSearchTo);
      } else if (id) {
        params.set('conversationId', id);
        if (state.chatSearchRole) params.set('role', state.chatSearchRole);
        if (state.chatSearchFrom) params.set('from', state.chatSearchFrom);
        if (state.chatSearchTo) params.set('to', state.chatSearchTo);
      }
      const currentConversation = state.chatConversation
        || (state.chatConversations || []).find(/** @param {any} [item] */ item => item.id === id);
      let data;
      if (state.chatSearchScope === 'current' && !state.chatSearchRole && !state.chatSearchFrom && !state.chatSearchTo) {
        data = await chatConversationApi('GET', `/api/v1/chat/conversations/${encodeURIComponent(id)}/messages/search?q=${encodeURIComponent(query)}&limit=20`, undefined, currentConversation);
      } else if (state.chatSearchScope === 'all' && state.chatPrincipal) {
        const results = await Promise.all([
          api('GET', `/api/v1/chat/messages/search?${params.toString()}`),
          principalApi('GET', `/api/v1/chat/messages/search?${params.toString()}`),
        ]);
        const hits = new Map();
        for (const result of results) for (const hit of ((result && result.results) || [])) hits.set(hit.id, hit);
        data = {
          results: Array.from(hits.values()).sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || ''))).slice(0, 20),
          hasMore: results.some(result => !!(result && result.hasMore)),
        };
      } else {
        data = await api('GET', `/api/v1/chat/messages/search?${params.toString()}`);
      }
      if (seq !== state.chatSearchSeq) return;
      if (state.chatSearchScope === 'current' && state.chatConversationId !== id) return;
      state.chatSearchResults = (data && data.results) || [];
      state.chatSearchHasMore = !!(data && data.hasMore);
    } catch (/** @type {any} */ e) {
      if (seq !== state.chatSearchSeq) return;
      state.chatSearchQuery = '';
      state.chatSearchResults = null;
      toast(t('chat.searchFail', { msg: e.message }), 'bad');
    } finally {
      if (seq === state.chatSearchSeq) {
        state.chatSearchLoading = false;
        renderChatSearch();
      }
    }
  }

  /**
   * Pages back through the cursor until the hit is loaded (bounded), then scrolls it into view.
   * @param {any} messageId
   */
  async function jumpToChatMessage(messageId) {
    const id = state.chatConversationId;
    if (!id || !messageId) return;
    const seq = ++state.chatMessageLoadSeq;
    const log = $('chatLog');
    let pages = 0;
    while (!state.chatMessages.some(/** @param {any} [m] */ m => m.id === messageId) && state.chatMessageNextBefore && pages < 20) {
      pages += 1;
      const before = state.chatMessageNextBefore;
      const data = await chatConversationApi('GET', `/api/v1/chat/conversations/${encodeURIComponent(id)}/messages?limit=50&before=${encodeURIComponent(before)}`, undefined, state.chatConversation);
      if (seq !== state.chatMessageLoadSeq || state.chatConversationId !== id) return;
      const older = /** @type {any[]} */ ((data && data.messages) || []);
      const merged = new Map(older.map(/** @param {any} [m] */ m => [m.id, m]));
      for (const message of (/** @type {any[]} */ (state.chatMessages || []))) {
        if (!merged.has(message.id)) merged.set(message.id, message);
      }
      state.chatMessages = Array.from(merged.values()).sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt)));
      state.chatMessageNextBefore = (data && data.nextBefore) || null;
      state.chatMessageHasMore = !!(data && data.hasMore);
    }
    const found = state.chatMessages.some(/** @param {any} [m] */ m => m.id === messageId);
    state.chatSearchHighlightId = found ? messageId : null;
    renderChatThread();
    if (!found) { toast(t('chat.searchJumpFail'), 'bad'); return; }
    const nodes = log ? Array.from(log.querySelectorAll('[data-chat-msg-id]')) : [];
    for (const node of nodes) {
      if (node.getAttribute('data-chat-msg-id') === messageId && node.scrollIntoView) { node.scrollIntoView({ block: 'center' }); break; }
    }
  }

  /**
   * Opens the conversation that owns a search hit when needed, then jumps to the message.
   * @param {any} hit
   * @param {number} [index]
   */
  async function openChatSearchHit(hit, index) {
    if (!hit || !hit.id) return;
    const conversationId = hit.conversationId || state.chatConversationId;
    if (!conversationId) return;
    if (conversationId !== state.chatConversationId) {
      stopChatStream();
      state.chatMessageLoadSeq += 1;
      const existing = (state.chatConversations || []).find(/** @param {any} [item] */ item => item.id === conversationId);
      const data = await chatConversationApi('GET', `/api/v1/chat/conversations/${encodeURIComponent(conversationId)}?limit=50`, undefined, existing);
      const conversation = data && data.conversation;
      if (!conversation) return;
      const summary = chatConversationSummary(conversation, existing && existing.employee);
      if (data && Array.isArray(data.upgrades)) summary.upgrades = data.upgrades;
      state.chatEmployeeId = conversation.employeeId;
      state.chatConversationId = conversation.id;
      state.chatConversation = summary;
      state.chatWorkspaceInfo = (data && data.workspace) || null;
      state.chatMessages = (data && data.messages) || [];
      state.chatMessageNextBefore = (data && data.nextBefore) || null;
      state.chatMessageHasMore = !!(data && data.hasMore);
      state.chatConversations = [summary, ...(state.chatConversations || []).filter(/** @param {any} [c] */ c => c.id !== conversation.id)];
      try { localStorage.setItem('zeus_chat_last_conversation', conversation.id); } catch { /* private mode */ }
      renderChatConversations();
      renderChatWho();
      renderChatCompose();
      setChatThreadOpen(true);
    }
    state.chatSearchActiveIndex = typeof index === 'number' ? index : -1;
    renderChatSearch();
    await jumpToChatMessage(hit.id);
  }

  async function newChatConversation() {
    openChatEmployeePicker();
  }

  async function changeChatRuntime() {
    const id = state.chatConversationId;
    if (!id) return;
    const runtimeId = $('chatRuntimeSel').value;
    try {
      const updated = await api('PATCH', `/api/v1/chat/conversations/${encodeURIComponent(id)}`, { runtimeId });
      if (updated && updated.conversation) state.chatConversation = updated.conversation;
      renderChatWho();
      renderChatCompose();
    } catch (/** @type {any} */ e) {
      toast(t('chat.loadFail', { msg: e.message }), 'bad');
      chatRuntimeOptions();
    }
  }

  function updateChatStreamElapsed() {
    const stream = state.chatStream;
    const log = $('chatLog');
    if (!stream || !log || stream.status !== 'running') return;
    const text = chatStreamStatusText(stream);
    for (const el of log.querySelectorAll('[data-chat-elapsed]')) {
      el.textContent = text;
    }
  }

  function stopChatStream() {
    if (state.chatStreamTimer) {
      clearInterval(state.chatStreamTimer);
      state.chatStreamTimer = null;
    }
    // 终止旧流时同步释放该会话的发送态，避免切换走又切回后被残留锁卡住输入。
    if (state.chatStream && state.chatStream.conversationId) {
      clearChatSending(state.chatStream.conversationId);
    }
    if (state.chatStreamAbort) {
      try { state.chatStreamAbort.abort(); } catch { /* noop */ }
      state.chatStreamAbort = null;
    }
    state.chatStream = null;
  }

  /**
   * @param {any} [conversationId]
   */
function clearChatSending(conversationId) {
    if (!conversationId || !Object.prototype.hasOwnProperty.call(state.chatSendingByConversation, conversationId)) return;
    const pending = { ...state.chatSendingByConversation };
    delete pending[conversationId];
    state.chatSendingByConversation = pending;
  }

  /**
   * @param {any} [evt]
   * @param {any} [payload]
   * @param {any} [stream]
   */
function handleChatStreamEvent(evt, payload, stream) {
    if (evt === 'status') {
      if (payload.status) stream.status = payload.status;
      if (payload.runtime) stream.runtime = payload.runtime;
      if (payload.requestedRuntime) stream.requestedRuntime = payload.requestedRuntime;
      // status 首帧带权威累计快照（重连 = 快照 + 增量），直接覆盖本地累积。
      if (typeof payload.snapshot === 'string') stream.text = payload.snapshot;
      return;
    }
    if (evt === 'delta') { stream.text += payload.text || ''; return; }
    if (evt === 'thought') { stream.thoughts.push(payload.text || ''); return; }
    if (evt === 'tool_call') {
      stream.tools.push({ toolCallId: payload.toolCallId, title: payload.title, status: payload.status });
      return;
    }
    if (evt === 'tool_update') {
      const tool = stream.tools.find(/** @param {any} [t] */ t => t.toolCallId === payload.toolCallId);
      if (tool && payload.status) tool.status = payload.status;
      return;
    }
    if (evt === 'permission') {
      const existing = stream.permissions.find(/** @param {any} [p] */ p => p.permissionId === payload.permissionId);
      const resolved = !!(payload.status && payload.status !== 'pending');
      if (existing) {
        if (payload.status) existing.status = payload.status;
        if (payload.detail) existing.detail = payload.detail;
        if (resolved) existing.answered = true;
      } else {
        stream.permissions.push({
          permissionId: payload.permissionId,
          toolCallId: payload.toolCallId,
          options: payload.options || [],
          detail: payload.detail || null,
          status: payload.status || 'pending',
          answered: resolved,
        });
      }
      return;
    }
    // done / error 由外层处理（关连接 + 收口）。
  }

  // fetch + ReadableStream 手工分帧订阅一轮 SSE；断线指数退避重连（401/403 不重试）。
  /**
   * @param {any} [turnId]
   * @param {any} [conversationId]
   * @param {any} [employeeId]
   * @param {any} [turn]
   */
async function subscribeChatTurn(turnId, conversationId, employeeId, turn) {
    stopChatStream();
    const stream = {
      turnId, conversationId, employeeId,
      text: '', thoughts: [], tools: [], permissions: [],
      status: 'running',
      runtime: (turn && turn.runtime) || '',
      requestedRuntime: (turn && turn.requestedRuntime) || '',
      startedAt: Date.now(),
    };
    state.chatStream = stream;
    state.chatStreamTimer = setInterval(updateChatStreamElapsed, 1000);
    const ac = new AbortController();
    state.chatStreamAbort = ac;
    const path = '/api/v1/chat/turns/' + encodeURIComponent(turnId) + '/events';
    // Capture the transport at subscribe time so switching conversations later
    // never downgrades an in-flight principal stream to the operator token.
    const principalSse = !!(state.chatConversation
      && (state.chatConversation.kind === 'task_group' || state.chatConversation.kind === 'human_dm'));

    const isCurrent = () => chatTurnIsCurrent(state, employeeId, conversationId) && state.chatStream === stream;
    const render = () => { if (isCurrent()) renderChatThread(); };
    const finish = /** @param {any} [reload] */ async (reload) => {
      const wasCurrent = isCurrent();
      stopChatStream();
      clearChatSending(conversationId);
      if (wasCurrent) {
        renderChatCompose();
        if (reload) { try { await loadChatThread(); } catch { /* 收口刷新失败不阻塞 */ } }
        else renderChatThread();
      }
    };

    render();
    let retries = 0;
    const reconnect = async () => {
      if (!isCurrent()) return;
      const backoff = sseBackoffMs(retries);
      retries += 1;
      await new Promise(r => setTimeout(r, backoff));
      if (state.chatStreamAbort !== ac) return;
      await connect();
    };
    const connect = async () => {
      let res;
      try {
        res = await openSse(path, ac.signal, principalSse);
      } catch (/** @type {any} */ e) {
        if (e && e.name === 'AbortError') return;
        await reconnect();
        return;
      }
      if (!res.ok || !res.body) {
        if (res.status === 401 || res.status === 403) {
          toast(t('chat.streamDenied', { status: res.status }), 'bad');
          await finish(false);
          return;
        }
        await reconnect();
        return;
      }
      retries = 0;
      const reader = res.body.getReader();
      const dec = new TextDecoder();
      let buf = '';
      for (;;) {
        let done, value;
        try {
          const r = await reader.read();
          done = r.done; value = r.value;
        } catch (/** @type {any} */ e) {
          if (e && e.name === 'AbortError') return;
          break;
        }
        if (done) break;
        buf += dec.decode(value, { stream: true });
        let idx;
        while ((idx = buf.indexOf('\n\n')) >= 0) {
          const block = buf.slice(0, idx);
          buf = buf.slice(idx + 2);
          if (block.startsWith(':')) continue; // : ping keepalive
          let evt = 'message', data = '';
          for (const line of block.split('\n')) {
            if (line.startsWith('event:')) evt = line.slice(6).trim();
            else if (line.startsWith('data:')) data += line.slice(5).trim();
          }
          if (!data) continue;
          let payload = {};
          try { payload = JSON.parse(data); } catch { continue; }
          handleChatStreamEvent(evt, payload, stream);
          if (evt === 'done' || evt === 'error' || evt === 'cancelled') {
            render();
            await finish(true);
            return;
          }
        }
        render();
      }
      // 流结束但没有终态：断线重连（快照 + 增量续传）。
      await reconnect();
    };
    await connect();
  }

  /**
   * @param {any} [turnId]
   * @param {any} [permissionId]
   * @param {any} [outcome]
   * @param {any} [scope]
   */
async function answerChatPermission(turnId, permissionId, outcome, scope) {
    try {
      const body = outcome === 'selected'
        ? { outcome, ...(scope ? { scope } : {}) }
        : { outcome };
      await chatConversationApi('POST', `/api/v1/chat/turns/${encodeURIComponent(turnId)}/permissions/${encodeURIComponent(permissionId)}/answer`, body);
      const stream = state.chatStream;
      if (stream && stream.turnId === turnId) {
        const p = stream.permissions.find(/** @param {any} [x] */ x => x.permissionId === permissionId);
        if (p) {
          p.answered = true;
          p.status = outcome === 'selected' ? 'answered' : 'cancelled';
        }
        renderChatThread();
      }
    } catch (/** @type {any} */ e) {
      // First-answer-wins: another tab answered first — reflect the winning state.
      if (e && e.status === 409 && (e.code || (e.body && e.body.code)) === 'PERMISSION_ALREADY_RESOLVED') {
        const stream = state.chatStream;
        if (stream && stream.turnId === turnId) {
          const p = stream.permissions.find(/** @param {any} [x] */ x => x.permissionId === permissionId);
          if (p) { p.answered = true; p.status = (e.body && e.body.status) || 'answered'; }
          renderChatThread();
        }
        return;
      }
      toast(t('chat.permAnswerFail', { msg: e.message }), 'bad');
    }
  }

  // b3: 幂等键。同一份草稿在失败后重发时复用同一个键，内容变了就换新的；服务端
  // 命中同一个键会直接返回已创建的 turn，双击或重试不会跑两轮。
  /**
   * @param {any} [content]
   */
function chatClientRequestId(content) {
    const draft = state.chatDraftRequest;
    if (draft && draft.content === content) return draft.id;
    const id = (window.crypto && typeof window.crypto.randomUUID === 'function')
      ? window.crypto.randomUUID()
      : 'req-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10);
    state.chatDraftRequest = { content, id };
    return id;
  }

  // b5 follow-up: turn a 409 CHAT_CONCURRENCY_LIMIT into a readable toast
  // instead of dumping the raw JSON response text.
  /**
   * @param {any} [e]
   */
function chatConcurrencyLimitMessage(e) {
    if (!e || e.status !== 409) return null;
    const body = e.body && typeof e.body === 'object' ? e.body : {};
    if ((e.code || body.code) !== 'CHAT_CONCURRENCY_LIMIT') return null;
    const rawLimit = body.limit !== undefined ? body.limit : e.limit;
    const rawRunning = body.running !== undefined ? body.running : e.running;
    const limit = Number(rawLimit);
    const running = Number(rawRunning);
    const params = {
      limit: Number.isFinite(limit) ? limit : '?',
      running: Number.isFinite(running) ? running : '?',
    };
    const scope = body.scope !== undefined ? body.scope : e.scope;
    if (scope === 'employee') return t('chat.concurrencyLimitEmployee', params);
    return t('chat.concurrencyLimit', params);
  }

  async function sendChat() {
    const conversationId = state.chatConversationId;
    if (!conversationId) { toast(t('chat.pickEmployee'), 'bad'); return; }
    if (chatConversationSending(state.chatSendingByConversation, conversationId)) return;
    const el = $('chatInput');
    const raw = el.value.trim();
    if (!raw) return;
    const employeeId = state.chatEmployeeId;
    const taskGroup = !!(state.chatConversation && state.chatConversation.kind === 'task_group');
    if (taskGroup && !state.chatPrincipal) { toast(t('chat.groupLoginRequired'), 'bad'); return; }
    const skills = (state.chatPendingSkills || []).map(/** @param {any} [s] */ s => s.id);
    // T0-M10d: no `/skillId` stripping — skills are sent structured as skillIds.
    const content = raw;
    if (!content) { toast(t('chat.emptyInput'), 'bad'); return; }

    // 发送态按会话隔离：POST 期间 + turn 运行期间一直保持，SSE 终态才释放。
    state.chatSendingByConversation = { ...state.chatSendingByConversation, [conversationId]: employeeId };
    closeChatSkillMenu();
    renderChatCompose();
    let res;
    try {
      if (taskGroup) {
        const replyToMessageId = state.chatReplyTo && state.chatReplyTo.id ? String(state.chatReplyTo.id) : '';
        const clientMessageId = chatClientRequestId(replyToMessageId ? `${content}\n[reply:${replyToMessageId}]` : content);
        /** @type {Record<string, any>} */
        const body = { content, clientMessageId };
        if (replyToMessageId) body.replyToMessageId = replyToMessageId;
        res = await principalApi('POST', `/api/v1/chat/conversations/${encodeURIComponent(conversationId)}/messages`, body);
      } else if (chatIsHumanConversation(state.chatConversation)) {
        res = await principalApi('POST', `/api/v1/chat/conversations/${encodeURIComponent(conversationId)}/messages`, {
          content,
          clientMessageId: chatClientRequestId(content),
        });
      } else {
        res = await api('POST', `/api/v1/chat/conversations/${encodeURIComponent(conversationId)}/messages`, { content, skillIds: skills, clientRequestId: chatClientRequestId(content) });
      }
    } catch (/** @type {any} */ e) {
      clearChatSending(conversationId);
      if (chatTurnIsCurrent(state, employeeId, conversationId)) renderChatCompose();
      toast(chatConcurrencyLimitMessage(e) || t('chat.sendFail', { msg: e.message }), 'bad');
      return;
    }
    if (taskGroup && chatTurnIsCurrent(state, employeeId, conversationId)) {
      // 任务群消息：POST 返回即清发送锁，Agent 运行期间仍可继续发消息/排队。
      state.chatDraftRequest = null;
      el.value = '';
      autosizeChatInput();
      state.chatPendingSkills = [];
      renderChatChips();
      const message = res && res.message;
      const messages = Array.isArray(state.chatMessages) ? state.chatMessages : [];
      if (message && message.id && !messages.some(/** @param {any} [m] */ m => m.id === message.id)) {
        state.chatMessages = [...messages, message];
      }
      state.chatReplyTo = null;
      const triggeredTurns = Array.isArray(res && res.triggeredTurns) ? res.triggeredTurns : [];
      const triggerErrors = Array.isArray(res && res.triggerErrors) ? res.triggerErrors : [];
      if (triggeredTurns.length) {
        const mapStatus = state.chatTaskGroupStatus || {};
        const existing = Array.isArray(mapStatus[conversationId]) ? mapStatus[conversationId] : [];
        const merged = existing.slice();
        for (const next of triggeredTurns) {
          if (!next || !next.id) continue;
          const idx = merged.findIndex(/** @param {any} [turn] */ turn => turn.id === next.id);
          if (idx >= 0) merged[idx] = next; else merged.push(next);
        }
        setChatTaskGroupTurns(conversationId, merged);
      }
      clearChatSending(conversationId);
      for (const err of triggerErrors) {
        const failedEmployee = chatEmployeeById(err && err.employeeId);
        const names = failedEmployee && failedEmployee.name ? failedEmployee.name : (err && err.employeeId ? String(err.employeeId) : '');
        if (err && err.code === 'AGENT_QUEUE_FULL') toast(names ? t('chat.queueFullFor', { names }) : t('chat.queueFull'), 'bad');
        else toast(names ? t('chat.triggerFailedFor', { names }) : t('chat.triggerFailed'), 'bad');
      }
      const queuedNames = triggeredTurns
        .filter(/** @param {any} [turn] */ turn => turn && turn.status === 'queued')
        .map(/** @param {any} [turn] */ turn => {
          const employee = chatEmployeeById(turn.employeeId);
          return employee && employee.name ? employee.name : String(turn.employeeId || '');
        }).filter(Boolean);
      if (queuedNames.length) toast(t('chat.agentQueuedToast', { name: queuedNames.join(t('chat.memberSeparator')) }), 'ok');
      renderChatWho();
      renderChatThread();
      renderChatCompose();
      renderChatConversations();
      const streamTurn = triggeredTurns.find(/** @param {any} [turn] */ turn => turn && turn.id && turn.status === 'running');
      if (streamTurn) subscribeChatTurn(streamTurn.id, conversationId, employeeId, streamTurn);
      else scheduleChatTaskGroupPoll();
      await refreshChatConversations(conversationId);
      return;
    }
    if (taskGroup) {
      clearChatSending(conversationId);
      await refreshChatConversations(conversationId);
      return;
    }
    if (chatIsHumanConversation(state.chatConversation)) {
      state.chatDraftRequest = null;
      if (chatTurnIsCurrent(state, employeeId, conversationId)) {
        el.value = '';
        autosizeChatInput();
        state.chatPendingSkills = [];
        renderChatChips();
        const message = res && res.message;
        if (message && message.id) {
          const messages = Array.isArray(state.chatMessages) ? state.chatMessages : [];
          if (!messages.some(/** @param {any} [m] */ m => m.id === message.id)) state.chatMessages = [...messages, message];
        }
        clearChatSending(conversationId);
        renderChatThread();
        renderChatCompose();
      }
      await refreshChatConversations(chatTurnIsCurrent(state, employeeId, conversationId) ? conversationId : undefined);
      return;
    }
    const turn = res && res.turn;
    if (!turn) {
      clearChatSending(conversationId);
      if (chatTurnIsCurrent(state, employeeId, conversationId)) renderChatCompose();
      toast(t('chat.sendFail', { msg: 'no turn returned' }), 'bad');
      return;
    }
    // 已被服务端接受：这份草稿的幂等键用掉了，下一条消息要换新的。
    state.chatDraftRequest = null;
    if (chatTurnIsCurrent(state, employeeId, conversationId)) {
      el.value = '';
      autosizeChatInput();
      state.chatPendingSkills = [];
      renderChatChips();
      // 202 已经落库用户消息：先合入当前线程，别等 SSE 终态重载才显示。
      const userMessage = res && res.userMessage;
      if (userMessage && userMessage.id) {
        const messages = Array.isArray(state.chatMessages) ? state.chatMessages : [];
        if (!messages.some(/** @param {any} [m] */ m => m.id === userMessage.id)) {
          state.chatMessages = [...messages, userMessage];
        }
      }
      subscribeChatTurn(turn.id, conversationId, employeeId, turn);
    }
    if (state.chatEmployeeId === employeeId) {
      await refreshChatConversations(chatTurnIsCurrent(state, employeeId, conversationId) ? conversationId : undefined);
    }
  }

  // ===== Slash skill menu (T0-M9c) =====
  function chatSlashMatch() {
    const el = $('chatInput');
    if (!el) return null;
    const pos = typeof el.selectionStart === 'number' ? el.selectionStart : el.value.length;
    const before = el.value.slice(0, pos);
    const m = /(?:^|\s)\/([^\s/]*)$/.exec(before);
    if (!m) return null;
    const query = m[1] || '';
    return { query, start: pos - query.length - 1, end: pos };
  }

  // 当前员工的技能白名单：profile.skills 即白名单，空列表 = 无技能（fail-closed）。
  // 与后端 /api/v1/chat/skills?employeeId= 及 POST /messages 的过滤保持同一口径。
  function chatEmployeeSkillAllowlist() {
    const emp = (state.chatEmployees || []).find(/** @param {any} [e] */ e => e.id === state.chatEmployeeId);
    if (!emp) return null;
    const declared = (Array.isArray(emp.skills) ? emp.skills : [])
      .filter(/** @param {any} [id] */ id => typeof id === 'string' && id.trim() !== '');
    return new Set(declared);
  }

  // 目录里当前员工可用的技能（未声明技能 = 无可用技能，空态）。
  function chatAllowedSkills() {
    const allow = chatEmployeeSkillAllowlist();
    /**
     * @type {any[]}
     */
const all = state.chatSkills || [];
    return allow ? all.filter(s => allow.has(s.id)) : all;
  }

  // 换员工/刷新员工后，把已选 chip 里不在白名单内的技能摘掉。
  function pruneChatPendingSkills() {
    const allow = chatEmployeeSkillAllowlist();
    if (!allow) return;
    const before = (state.chatPendingSkills || []).length;
    state.chatPendingSkills = (state.chatPendingSkills || []).filter(/** @param {any} [s] */ s => allow.has(s.id));
    if (state.chatPendingSkills.length !== before) renderChatChips();
  }

  function closeChatSkillMenu() {
    const menu = $('chatSkillMenu');
    if (!menu) return;
    menu.hidden = true;
    menu.innerHTML = '';
    state.chatSkillItems = [];
    state.chatSkillIndex = 0;
    state.chatSkillEmptyKey = '';
  }

  function renderChatSkillMenu() {
    const menu = $('chatSkillMenu');
    if (!menu) return;
    /**
     * @type {any[]}
     */
const items = state.chatSkillItems || [];
    if (!items.length) {
      if (!state.chatSkillEmptyKey) { closeChatSkillMenu(); return; }
      // 空态只是提示行：items 为空时键盘不会走选择分支，Enter 仍然是发送。
      menu.hidden = false;
      menu.innerHTML = `<div class="chat-skill-empty">${esc(t(state.chatSkillEmptyKey))}</div>`;
      return;
    }
    menu.hidden = false;
    menu.innerHTML = items.map((s, i) => {
      /** @type {any} */
      const sel = i === state.chatSkillIndex ? ' sel' : '';
      return `<button type="button" class="chat-skill-item${sel}" data-idx="${i}"><span>${esc(s.id)}</span><small>${esc(s.description || '')}</small></button>`;
    }).join('');
  }

  async function updateChatSlashMenu() {
    const m = chatSlashMatch();
    if (!m) { closeChatSkillMenu(); return; }
    if (!state.chatSkills.length) {
      try {
        const data = await api('GET', '/api/v1/chat/skills');
        state.chatSkills = ((data && data.skills) || []).filter(/** @param {any} [s] */ s => !s.status || s.status === 'active');
      } catch (/** @type {any} */ e) {
        closeChatSkillMenu();
        return;
      }
    }
    const allowed = chatAllowedSkills();
    if (!allowed.length) {
      state.chatSkillItems = [];
      state.chatSkillIndex = 0;
      state.chatSkillEmptyKey = 'chat.skillsNone';
      renderChatSkillMenu();
      return;
    }
    const q = m.query.toLowerCase();
    state.chatSkillItems = allowed.filter(s => {
      const id = String(s.id || '').toLowerCase();
      const name = String(s.name || '').toLowerCase();
      const desc = String(s.description || '').toLowerCase();
      return !q || id.includes(q) || name.includes(q) || desc.includes(q);
    }).slice(0, 20);
    state.chatSkillIndex = 0;
    state.chatSkillEmptyKey = state.chatSkillItems.length ? '' : 'chat.skillsNoMatch';
    renderChatSkillMenu();
  }

  /**
   * @param {any} [idx]
   */
function selectChatSkill(idx) {
    const item = state.chatSkillItems[idx];
    const m = chatSlashMatch();
    const el = $('chatInput');
    if (!item) { closeChatSkillMenu(); return; }
    // T0-M10d: the skill travels structured via `skillIds`, never as `/id` text
    // in the message body. Selecting from the `/` menu removes the trigger.
    if (m) el.value = el.value.slice(0, m.start) + el.value.slice(m.end);
    if (!state.chatPendingSkills.some(/** @param {any} [s] */ s => s.id === item.id)) state.chatPendingSkills.push({ id: item.id });
    renderChatChips();
    closeChatSkillMenu();
    el.focus();
  }

  // 输入区多行自适应：先塌回 auto 再按 scrollHeight 撑高，CSS 的 max-height
  // 兜住上限（约 8 行），超出后由 textarea 自己滚动。
  function autosizeChatInput() {
    const el = $('chatInput');
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = Math.min(el.scrollHeight, 180) + 'px';
  }

  // 代码块一键复制：clipboard → execCommand → 选中代码块三层兜底。
  /**
   * @param {any} [btn]
   */
async function copyChatCode(btn) {
    const wrap = btn.closest ? btn.closest('.chat-code') : null;
    const pre = wrap && wrap.querySelector ? wrap.querySelector('pre') : null;
    const text = pre ? pre.textContent : '';
    if (!text) return;
    let ok = false;
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(text);
        ok = true;
      }
    } catch (/** @type {any} */ e) { ok = false; }
    if (!ok) {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.setAttribute('readonly', '');
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      try { ok = document.execCommand('copy'); } catch (/** @type {any} */ e) { ok = false; }
      document.body.removeChild(ta);
    }
    if (ok) {
      btn.textContent = t('chat.copied');
      setTimeout(function () { btn.textContent = t('chat.copy'); }, 1200);
      return;
    }
    if (pre && document.createRange && window.getSelection) {
      const range = document.createRange();
      range.selectNodeContents(pre);
      /** @type {any} */
      const sel = window.getSelection();
      sel.removeAllRanges();
      sel.addRange(range);
    }
    toast(t('chat.copyFail'), 'bad');
  }

  /**
   * @param {any} [ev]
   */
function chatInputKeydown(ev) {
    if (ev.isComposing) return;
    if (state.chatMentionOpen) {
      const mentionItems = state.chatMentionItems || [];
      if (ev.key === 'ArrowDown') {
        ev.preventDefault();
        moveChatMentionSelection(1);
        return;
      }
      if (ev.key === 'ArrowUp') {
        ev.preventDefault();
        moveChatMentionSelection(-1);
        return;
      }
      if ((ev.key === 'Enter' || ev.key === 'Tab') && mentionItems.length) {
        ev.preventDefault();
        const item = mentionItems[state.chatMentionIndex];
        if (item) insertChatMention(item.staffId);
        return;
      }
      if (ev.key === 'Escape') {
        ev.preventDefault();
        closeChatMentionMenu();
        return;
      }
      if (ev.key === 'Enter') closeChatMentionMenu();
    }
    const menu = $('chatSkillMenu');
    const open = menu && !menu.hidden && (state.chatSkillItems || []).length > 0;
    if (open) {
      if (ev.key === 'ArrowDown') {
        ev.preventDefault();
        state.chatSkillIndex = (state.chatSkillIndex + 1) % state.chatSkillItems.length;
        renderChatSkillMenu();
      } else if (ev.key === 'ArrowUp') {
        ev.preventDefault();
        state.chatSkillIndex = (state.chatSkillIndex - 1 + state.chatSkillItems.length) % state.chatSkillItems.length;
        renderChatSkillMenu();
      } else if (ev.key === 'Enter' || ev.key === 'Tab') {
        ev.preventDefault();
        selectChatSkill(state.chatSkillIndex);
      } else if (ev.key === 'Escape') {
        ev.preventDefault();
        closeChatSkillMenu();
      }
      return;
    }
    if (ev.key === 'Enter' && !ev.shiftKey) {
      ev.preventDefault();
      sendChat();
    }
  }

  // b1: 停止当前运行中的轮次。后端落 cancel_requested、应答挂起权限卡并发
  // session/cancel；SSE 收到 cancelled 终态后自己收口，这里只负责发请求。
  async function stopChatTurn() {
    const stream = state.chatStream;
    const turnId = stream ? stream.turnId : null;
    if (!turnId) return;
    try {
      await chatConversationApi('POST', `/api/v1/chat/turns/${encodeURIComponent(turnId)}/cancel`, {});
    } catch (/** @type {any} */ e) {
      toast(t('chat.stopFail', { msg: e.message }), 'bad');
    }
  }

  // b2: 重试一条已结算的轮次（失败/取消/中断）。后端不新建 user 消息，在同一 turn
  // 下 attempt+1 再跑；这里只负责发请求并重新订阅该 turn 的事件流。
  /**
   * @param {any} [turnId]
   */
async function retryChatTurn(turnId) {
    const conversationId = state.chatConversationId;
    const employeeId = state.chatEmployeeId;
    if (!turnId || !conversationId) return;
    if (chatConversationSending(state.chatSendingByConversation, conversationId)) return;
    state.chatSendingByConversation = { ...state.chatSendingByConversation, [conversationId]: employeeId };
    renderChatCompose();
    let res;
    try {
      res = await chatConversationApi('POST', `/api/v1/chat/turns/${encodeURIComponent(turnId)}/retry`, {});
    } catch (/** @type {any} */ e) {
      clearChatSending(conversationId);
      if (chatTurnIsCurrent(state, employeeId, conversationId)) renderChatCompose();
      toast(chatConcurrencyLimitMessage(e) || t('chat.retryFail', { msg: e.message }), 'bad');
      return;
    }
    const turn = res && res.turn;
    if (!turn) {
      clearChatSending(conversationId);
      if (chatTurnIsCurrent(state, employeeId, conversationId)) renderChatCompose();
      toast(t('chat.retryFail', { msg: 'no turn returned' }), 'bad');
      return;
    }
    if (chatTurnIsCurrent(state, employeeId, conversationId)) {
      subscribeChatTurn(turn.id, conversationId, employeeId, turn);
    }
  }

  // ===== CHAT-TG-06: reply bar / mention picker / task-group dialogs =====
  /** @param {any} [message] */
  function chatMessageSenderName(message) {
    if (!message) return t('chat.unknownMember');
    const emp = chatEmployeeById(message.senderEmployeeId);
    return emp && emp.name ? emp.name : (message.senderEmployeeId || t('chat.unknownMember'));
  }

  function renderChatReplyBar() {
    const bar = $('chatReplyBar');
    if (!bar) return;
    const reply = state.chatReplyTo;
    if (!chatIsTaskGroup(state.chatConversation) || !reply || !reply.id) {
      bar.hidden = true;
      bar.innerHTML = '';
      return;
    }
    const preview = String(reply.content || '').replace(/\s+/g, ' ').trim().slice(0, 80);
    bar.hidden = false;
    bar.innerHTML = `<span class="chat-reply-bar-text">${esc(t('chat.replyBar', {
      name: reply.senderName || chatMessageSenderName({ senderEmployeeId: reply.senderEmployeeId }),
      preview,
    }))}</span>`
      + `<button type="button" data-chat-reply-cancel aria-label="${esc(t('chat.replyCancel'))}">${esc(t('chat.replyCancel'))}</button>`;
  }

  /** @param {string} [messageId] */
  function setChatReplyTarget(messageId) {
    if (!messageId) return;
    const message = (state.chatMessages || []).find(/** @param {any} [m] */ m => m.id === messageId);
    if (!message) return;
    state.chatReplyTo = {
      id: message.id,
      senderEmployeeId: message.senderEmployeeId || '',
      senderName: chatMessageSenderName(message),
      content: String(message.content || ''),
    };
    renderChatReplyBar();
    const input = $('chatInput');
    if (input) {
      try { input.focus(); } catch { /* noop */ }
    }
  }

  function clearChatReplyTarget() {
    state.chatReplyTo = null;
    renderChatReplyBar();
  }

  function chatMentionCandidates() {
    const conv = state.chatConversation;
    if (!chatIsTaskGroup(conv)) return [];
    return chatTaskGroupMembers(conv)
      .filter(/** @param {any} [member] */ member => member && member.state === 'active')
      .map(chatMemberInfo);
  }

  function renderChatMentionMenu() {
    const menu = $('chatMentionMenu');
    if (!menu) return;
    const toggle = $('chatMentionToggle');
    if (!chatIsTaskGroup(state.chatConversation) || !state.chatMentionOpen) {
      menu.hidden = true;
      menu.innerHTML = '';
      state.chatMentionItems = [];
      state.chatMentionIndex = 0;
      if (toggle) toggle.setAttribute('aria-expanded', 'false');
      return;
    }
    const items = chatMentionCandidates();
    state.chatMentionItems = items;
    if (state.chatMentionIndex >= items.length) state.chatMentionIndex = Math.max(0, items.length - 1);
    if (state.chatMentionIndex < 0) state.chatMentionIndex = 0;
    menu.hidden = false;
    if (toggle) toggle.setAttribute('aria-expanded', 'true');
    if (!items.length) {
      menu.innerHTML = `<div class="chat-mention-empty">${esc(t('chat.mentionEmpty'))}</div>`;
      return;
    }
    menu.innerHTML = items.map(/** @param {any} member @param {number} index */ (member, index) => {
      const selected = index === state.chatMentionIndex;
      const meta = [
        '@' + member.staffId,
        member.type === 'agent' ? t('chat.agent') : t('chat.human'),
        member.type === 'agent' ? chatPolicyLabel(member.policy || 'mention') : (member.role === 'owner' ? t('chat.groupOwner') : t('chat.groupMember')),
      ].filter(Boolean).join(' · ');
      return `<button type="button" role="option" id="chatMentionOpt-${index}" aria-selected="${selected ? 'true' : 'false'}" class="chat-mention-item${selected ? ' sel' : ''}" data-chat-mention="${esc(member.staffId)}">`
        + `<span class="chat-agent-avatar" aria-hidden="true">${esc(chatEmployeeInitial(member.name))}</span>`
        + `<span class="chat-mention-main"><span class="chat-mention-name">${esc(member.name)}</span><span class="chat-mention-meta">${esc(meta)}</span></span>`
        + `<span class="chat-mention-staff">${esc(member.staffId)}</span></button>`;
    }).join('');
  }

  function openChatMentionMenu() {
    if (!chatIsTaskGroup(state.chatConversation)) return;
    state.chatMentionOpen = true;
    state.chatMentionIndex = 0;
    renderChatMentionMenu();
    const menu = $('chatMentionMenu');
    const selected = menu ? menu.querySelector('.chat-mention-item.sel') : null;
    if (selected && selected.focus) selected.focus();
  }

  function closeChatMentionMenu() {
    if (!state.chatMentionOpen) return;
    state.chatMentionOpen = false;
    renderChatMentionMenu();
  }

  function toggleChatMentionMenu() {
    if (state.chatMentionOpen) closeChatMentionMenu();
    else openChatMentionMenu();
  }

  /** @param {number} [delta] */
  function moveChatMentionSelection(delta) {
    const items = state.chatMentionItems || [];
    if (!items.length) return;
    const step = delta || 0;
    state.chatMentionIndex = (state.chatMentionIndex + step + items.length) % items.length;
    renderChatMentionMenu();
    const menu = $('chatMentionMenu');
    const selected = menu ? menu.querySelector('.chat-mention-item.sel') : null;
    if (selected && selected.focus) selected.focus();
  }

  /** @param {string} [staffId] */
  function insertChatMention(staffId) {
    if (!staffId) return;
    const item = (state.chatMentionItems || []).find(/** @param {any} [candidate] */ candidate => candidate.staffId === staffId || candidate.id === staffId);
    const token = '@' + (item ? item.staffId : staffId) + ' ';
    const input = $('chatInput');
    if (!input) return;
    const value = String(input.value || '');
    const start = typeof input.selectionStart === 'number' ? input.selectionStart : value.length;
    const end = typeof input.selectionEnd === 'number' ? input.selectionEnd : start;
    const before = value.slice(0, start);
    const after = value.slice(end);
    const gap = before && !/\s$/.test(before) ? ' ' : '';
    input.value = before + gap + token + after;
    const pos = (before + gap + token).length;
    try { input.setSelectionRange(pos, pos); } catch { /* noop */ }
    state.chatMentionOpen = false;
    renderChatMentionMenu();
    autosizeChatInput();
    try { input.focus(); } catch { /* noop */ }
  }

  function closeChatGroupDialogs() {
    document.querySelectorAll('.chat-group-mask').forEach(/** @param {any} el */ el => {
      if (el && el.parentNode) el.parentNode.removeChild(el);
    });
  }

  function chatPrincipalId() {
    return state.chatPrincipal && state.chatPrincipal.principal ? state.chatPrincipal.principal.id : '';
  }

  /** @param {any} [conversationId] @param {any} [members] @param {any} [anchor] */
  function applyChatGroupMembers(conversationId, members, anchor) {
    const conv = state.chatConversation;
    if (!conv || conv.id !== conversationId) return;
    if (Array.isArray(members)) conv.members = members;
    if (anchor) conv.anchor = anchor;
    const idx = (state.chatConversations || []).findIndex(/** @param {any} [c] */ c => c.id === conversationId);
    if (idx >= 0) state.chatConversations[idx] = { ...state.chatConversations[idx], ...conv };
    renderChatWho();
    renderChatConversations();
    renderChatThread();
  }

  /** CHAT-UP-05: render structured upgrade create form, records and result backlinks. @param {any} conv @param {any} opts */
  function renderChatUpgradeSection(conv, opts) {
    const options = opts || {};
    const isOwner = !!options.isOwner;
    const allMessages = Array.isArray(options.messages) ? options.messages : [];
    const messages = allMessages
      .filter(/** @param {any} [m] */ m => m && m.id && m.role !== 'system' && m.senderKind !== 'system')
      .slice(-20);
    const members = Array.isArray(options.members) ? options.members : [];
    const memberInfos = members.map(chatMemberInfo)
      .filter(/** @param {any} [info] */ info => info && info.id && info.state === 'active');
    const upgrades = Array.isArray(conv && conv.upgrades) ? conv.upgrades : [];
    const links = Array.isArray(conv && conv.links) ? conv.links : [];
    const seqById = new Map();
    for (const m of allMessages) {
      if (m && m.id) seqById.set(String(m.id), m.seq);
    }
    /** @param {any} m */
    const senderOf = (m) => {
      if (typeof chatMessageSenderName === 'function') return chatMessageSenderName(m);
      return m.senderDisplayName || m.senderEmployeeId || m.senderPrincipalId || '';
    };
    /** @param {string} selected */
    const assigneeSelect = (selected) => {
      const selectedId = String(selected || '');
      const optionsHtml = [`<option value="">${esc(t('chat.upgrade.assigneePick'))}</option>`].concat(
        memberInfos.map(/** @param {any} [info] */ info =>
          `<option value="${esc(info.id)}"${info.id === selectedId ? ' selected' : ''}>${esc(info.name)}${info.staffId && info.staffId !== info.id ? ' (' + esc(info.staffId) + ')' : ''}</option>`),
      );
      if (selectedId && !memberInfos.some(/** @param {any} [info] */ info => info.id === selectedId)) {
        optionsHtml.push(`<option value="${esc(selectedId)}" selected>${esc(selectedId)}</option>`);
      }
      return '<select data-upgrade-field="assigneeEmployeeId" aria-label="' + esc(t('chat.upgrade.assignee')) + '">'
        + optionsHtml.join('') + '</select>';
    };
    /** @param {any} ids */
    const sourceButtons = (ids) => (Array.isArray(ids) ? ids : []).map(/** @param {any} [id] @param {number} [index] */ (id, index) => {
      const seq = seqById.get(String(id));
      const label = seq !== undefined ? '#' + String(seq) : '#' + String((index || 0) + 1);
      return `<button type="button" class="btn small chat-upgrade-source-jump" data-upgrade-source-id="${esc(id)}" title="${esc(t('chat.upgrade.jumpSource'))}" aria-label="${esc(t('chat.upgrade.jumpSource'))}">${esc(label)}</button>`;
    }).join('');
    let html = '<section class="chat-group-section chat-upgrade-section" data-group-section="upgrades">'
      + `<h4>${esc(t('chat.upgradeTitle'))}</h4>`;
    if (!isOwner) {
      html += `<div class="chat-upgrade-readonly">${esc(t('chat.upgrade.ownerOnly'))}</div>`;
    } else {
      html += '<div class="chat-upgrade-create" data-upgrade-create>'
        + `<div class="chat-upgrade-field"><b>${esc(t('chat.upgradeSources'))}</b></div>`;
      if (messages.length) {
        html += '<div class="chat-upgrade-sources">' + messages.map(/** @param {any} [m] */ m => {
          const content = String(m.content || '').replace(/\s+/g, ' ').trim().slice(0, 96);
          const sender = senderOf(m);
          return `<label class="chat-upgrade-source-option"><input type="checkbox" data-upgrade-source value="${esc(m.id)}">`
            + `<span><b>#${esc(m.seq || '')} ${esc(sender)}</b> ${esc(content)}</span></label>`;
        }).join('') + '</div>';
      } else {
        html += `<div class="chat-group-field">${esc(t('chat.upgradeNoMessages'))}</div>`;
      }
      html += `<label class="chat-upgrade-field"><b>${esc(t('chat.upgradeKind'))}</b><select data-upgrade-kind>`
        + ['meeting', 'decision', 'execution'].map(/** @param {string} [kind] */ kind =>
          `<option value="${kind}">${esc(t('chat.upgrade.kind.' + kind))}</option>`).join('')
        + '</select></label>'
        + `<label class="chat-upgrade-field"><b>${esc(t('chat.upgrade.rationale'))}</b><textarea data-upgrade-rationale rows="2" placeholder="${esc(t('chat.upgrade.rationalePh'))}" aria-label="${esc(t('chat.upgrade.rationale'))}"></textarea></label>`
        + '<div class="chat-upgrade-panel" data-upgrade-panel="decision" hidden>'
        + `<label class="chat-upgrade-field"><b>${esc(t('chat.upgrade.chosen'))}</b><textarea data-upgrade-field="chosen" rows="2" aria-label="${esc(t('chat.upgrade.chosen'))}"></textarea></label>`
        + `<label class="chat-upgrade-field"><b>${esc(t('chat.upgrade.rejected'))}</b><textarea data-upgrade-field="rejected" rows="2" aria-label="${esc(t('chat.upgrade.rejected'))}"></textarea></label>`
        + '</div>'
        + '<div class="chat-upgrade-panel" data-upgrade-panel="execution" hidden>'
        + `<label class="chat-upgrade-field"><b>${esc(t('chat.upgrade.goal'))}</b><input type="text" data-upgrade-field="goal" aria-label="${esc(t('chat.upgrade.goal'))}"></label>`
        + `<label class="chat-upgrade-field"><b>${esc(t('chat.upgrade.constraints'))}</b><input type="text" data-upgrade-field="constraints" aria-label="${esc(t('chat.upgrade.constraints'))}"></label>`
        + `<label class="chat-upgrade-field"><b>${esc(t('chat.upgrade.acceptance'))}</b><input type="text" data-upgrade-field="acceptance" aria-label="${esc(t('chat.upgrade.acceptance'))}"></label>`
        + `<label class="chat-upgrade-field"><b>${esc(t('chat.upgrade.assignee'))}</b>${assigneeSelect('')}</label>`
        + `<label class="chat-upgrade-field"><b>${esc(t('chat.upgrade.title'))}</b><input type="text" data-upgrade-field="title" aria-label="${esc(t('chat.upgrade.title'))}"></label>`
        + `<label class="chat-upgrade-field"><b>${esc(t('chat.upgrade.workspaceRepo'))}</b><select data-upgrade-field="workspaceRepo" aria-label="${esc(t('chat.upgrade.workspaceRepo'))}">${renderChatUpgradeWorkspaceOptions('')}</select></label>`
        + `<label class="chat-upgrade-field"><b>${esc(t('chat.upgrade.deadline'))}</b><select data-upgrade-field="deadlineMinutes" aria-label="${esc(t('chat.upgrade.deadline'))}">${renderDeadlineMinutesOptions(undefined)}</select></label>`
        + `<div class="chat-org-task-hint">${esc(t('chat.upgrade.workspaceHint'))}</div>`
        + `<div class="chat-upgrade-precheck" data-upgrade-precheck-box="create">${renderChatUpgradePrecheckHtml('create', null)}</div>`
        + `<div class="chat-group-field">${esc(t('chat.upgrade.confirmHint'))}</div>`
        + '</div>'
        + `<button type="button" class="btn primary" data-upgrade-submit>${esc(t('chat.upgrade.submit'))}</button>`
        + '</div>';
    }
    html += '<div class="chat-upgrade-list">';
    if (!upgrades.length) html += `<div class="chat-group-field">${esc(t('chat.upgrade.empty'))}</div>`;
    for (const up of upgrades) {
      const kind = String(up.kind || 'meeting');
      const status = String(up.status || 'requested');
      const sourceIds = Array.isArray(up.messageIds) ? up.messageIds : [];
      const target = up.targetObjectId || '';
      const execution = up.execution && typeof up.execution === 'object' ? up.execution : {};
      html += `<div class="chat-upgrade-card" data-upgrade-card="${esc(up.id)}" data-upgrade-kind="${esc(kind)}" data-upgrade-status="${esc(status)}">`
        + '<div class="chat-upgrade-card-head">'
        + `<span class="chat-upgrade-badge">${esc(tl('chat.upgrade.kind.' + kind, kind))}</span>`
        + `<span class="chat-upgrade-badge status-${esc(status)}">${esc(tl('chat.upgrade.status.' + status, status))}</span>`
        + (up.errorCode ? `<span class="chat-upgrade-badge bad">${esc(t('chat.upgrade.error', { code: up.errorCode }))}</span>` : '')
        + '</div>'
        + `<div class="chat-group-field">${esc(up.rationale || '')}</div>`
        + (target ? `<div class="chat-upgrade-meta">${esc(t('chat.upgrade.target'))}: <code>${esc(target)}</code></div>` : '')
        + `<div class="chat-upgrade-meta">${esc(t('chat.upgrade.sourceCount', { n: sourceIds.length }))}</div>`
        + (sourceIds.length ? `<div class="chat-upgrade-sources-jump">${sourceButtons(sourceIds)}</div>` : '');
      if (isOwner && kind === 'execution' && (status === 'requested' || status === 'failed')) {
        html += '<div class="chat-upgrade-confirm-form" data-upgrade-confirm-form>'
          + `<label class="chat-upgrade-field"><b>${esc(t('chat.upgrade.goal'))}</b><input type="text" data-upgrade-field="goal" value="${esc(execution.goal || '')}" aria-label="${esc(t('chat.upgrade.goal'))}"></label>`
          + `<label class="chat-upgrade-field"><b>${esc(t('chat.upgrade.constraints'))}</b><input type="text" data-upgrade-field="constraints" value="${esc(execution.constraints || '')}" aria-label="${esc(t('chat.upgrade.constraints'))}"></label>`
          + `<label class="chat-upgrade-field"><b>${esc(t('chat.upgrade.acceptance'))}</b><input type="text" data-upgrade-field="acceptance" value="${esc(execution.acceptance || '')}" aria-label="${esc(t('chat.upgrade.acceptance'))}"></label>`
          + `<label class="chat-upgrade-field"><b>${esc(t('chat.upgrade.assignee'))}</b>${assigneeSelect(execution.assigneeEmployeeId || '')}</label>`
          + `<label class="chat-upgrade-field"><b>${esc(t('chat.upgrade.title'))}</b><input type="text" data-upgrade-field="title" value="${esc(execution.title || '')}" aria-label="${esc(t('chat.upgrade.title'))}"></label>`
          + `<label class="chat-upgrade-field"><b>${esc(t('chat.upgrade.workspaceRepo'))}</b><select data-upgrade-field="workspaceRepo" aria-label="${esc(t('chat.upgrade.workspaceRepo'))}">${renderChatUpgradeWorkspaceOptions(execution.workspaceRepo)}</select></label>`
          + `<label class="chat-upgrade-field"><b>${esc(t('chat.upgrade.deadline'))}</b><select data-upgrade-field="deadlineMinutes" aria-label="${esc(t('chat.upgrade.deadline'))}">${renderDeadlineMinutesOptions(execution.deadlineMs)}</select></label>`
          + `<div class="chat-upgrade-precheck" data-upgrade-precheck-box="${esc(up.id)}">${renderChatUpgradePrecheckHtml(up.id, chatUpgradeExecutionFormFromFields(execution))}</div>`
          + '<div class="chat-upgrade-actions">'
          + `<button type="button" class="btn" data-upgrade-preflight="${esc(up.id)}">${esc(t('chat.upgrade.precheck'))}</button>`
          + `<button type="button" class="btn primary" data-upgrade-confirm="${esc(up.id)}">${esc(status === 'failed' ? t('chat.upgrade.retry') : t('chat.upgrade.confirm'))}</button>`
          + (status === 'requested' ? `<button type="button" class="btn" data-upgrade-cancel="${esc(up.id)}">${esc(t('chat.upgrade.cancel'))}</button>` : '')
          + '</div>'
          + `<div class="chat-group-field">${esc(t('chat.upgrade.confirmHint'))}</div></div>`;
      }
      html += '</div>';
    }
    html += '</div>';
    if (links.length) {
      const orgTaskDetails = opts && opts.orgTasks && typeof opts.orgTasks === 'object' ? opts.orgTasks : {};
      html += `<div class="chat-upgrade-links"><h4>${esc(t('chat.upgrade.results'))}</h4>`
        + links.map(/** @param {any} [link] */ link => {
          const linkKind = String(link && link.kind || '');
          const objectId = String(link && link.objectId || '');
          const isOrgTask = linkKind === 'org_task';
          const task = isOrgTask ? orgTaskDetails[objectId] : null;
          return `<div class="chat-upgrade-link${isOrgTask ? ' chat-upgrade-link-task' : ''}" data-upgrade-link-kind="${esc(linkKind)}" data-upgrade-link-id="${esc(objectId)}" data-upgrade-link-role="${esc(link && link.role || '')}">`
            + `<div class="chat-upgrade-link-head"><span class="chat-upgrade-badge">${esc(tl('chat.upgrade.link.' + linkKind, linkKind))}</span>`
            + `<code>${esc(objectId)}</code>`
            + `<span class="chat-group-field">${esc(link && link.role || '')}</span></div>`
            + (isOrgTask ? `<div class="chat-org-task-detail-host" data-org-task-host="${esc(objectId)}">${renderChatOrgTaskDetail(task, objectId)}</div>` : '')
            + '</div>';
        }).join('')
        + '</div>';
    }
    html += '</section>';
    return html;
  }

  /**
   * Normalize an execution form object for upgrade preflight. Returns null until
   * the four required fields are present, matching the confirm form gate.
   * @param {any} raw
   */
  function chatUpgradeExecutionFormFromFields(raw) {
    if (!raw || typeof raw !== 'object') return null;
    const goal = String(raw.goal || '').trim();
    const constraints = String(raw.constraints || '').trim();
    const acceptance = String(raw.acceptance || '').trim();
    const assigneeEmployeeId = String(raw.assigneeEmployeeId || '').trim();
    if (!goal || !constraints || !acceptance || !assigneeEmployeeId) return null;
    /** @type {Record<string, any>} */
    const form = { goal, constraints, acceptance, assigneeEmployeeId };
    const title = String(raw.title || '').trim();
    if (title) form.title = title;
    const workspaceRepo = String(raw.workspaceRepo || '').trim();
    if (workspaceRepo) form.workspaceRepo = workspaceRepo;
    if (typeof raw.deadlineMs === 'number' && raw.deadlineMs > 0) form.deadlineMs = raw.deadlineMs;
    return form;
  }

  /**
   * Read the execution confirmation fields from a rendered create panel or upgrade card.
   * @param {any} root
   */
  function chatUpgradeExecutionFormFrom(root) {
    if (!root || !root.querySelector) return null;
    const read = (/** @type {string} */ name) => {
      const el = root.querySelector('[data-upgrade-field="' + name + '"]');
      return el ? String(el.value || '').trim() : '';
    };
    const deadlineMinutes = read('deadlineMinutes');
    return chatUpgradeExecutionFormFromFields({
      goal: read('goal'),
      constraints: read('constraints'),
      acceptance: read('acceptance'),
      assigneeEmployeeId: read('assigneeEmployeeId'),
      title: read('title'),
      workspaceRepo: read('workspaceRepo'),
      ...(deadlineMinutes ? { deadlineMs: Number(deadlineMinutes) * 60000 } : {}),
    });
  }

  /** @param {any} form */
  function chatUpgradePrecheckKey(form) {
    if (!form || typeof form !== 'object') return '';
    return JSON.stringify([
      String(form.goal || ''),
      String(form.constraints || ''),
      String(form.acceptance || ''),
      String(form.assigneeEmployeeId || ''),
      String(form.title || ''),
      String(form.workspaceRepo || ''),
      Number(form.deadlineMs || 0),
    ]);
  }

  /**
   * Cache entry whose key still matches the current form; stale edits fall back
   * to the hint/checking state until the new preflight responds.
   * @param {string} upgradeId @param {any} form
   */
  function chatUpgradePrecheckEntry(upgradeId, form) {
    if (!form) return null;
    const entries = (typeof state !== 'undefined' && state && state.chatUpgradePrechecks && typeof state.chatUpgradePrechecks === 'object')
      ? state.chatUpgradePrechecks
      : {};
    const entry = entries[String(upgradeId || '')];
    if (!entry || entry.key !== chatUpgradePrecheckKey(form)) return null;
    return entry;
  }

  /**
   * Render the inline Execution form preflight state: hint when incomplete,
   * checking while a request is in flight, structured blockers/warnings when
   * the server replied, and an error line when the preview request itself failed.
   * @param {string} upgradeId @param {any} form
   */
  function renderChatUpgradePrecheckHtml(upgradeId, form) {
    if (!form) {
      return `<div class="chat-org-task-hint" data-upgrade-precheck-hint="1">${esc(t('chat.upgrade.precheckHint'))}</div>`;
    }
    const entry = chatUpgradePrecheckEntry(upgradeId, form);
    if (!entry || entry.status === 'loading') {
      return `<div class="chat-org-task-hint" data-upgrade-precheck-loading="1">${esc(t('chat.orgTask.precheckChecking'))}</div>`;
    }
    if (entry.status === 'error') {
      return `<div class="chat-org-task-error" role="alert" data-upgrade-precheck-error="1">${esc(t('chat.upgrade.precheckFailed', { msg: entry.message || '' }))}</div>`;
    }
    const preflight = entry.preflight;
    const ready = !!(preflight && preflight.ready === true);
    const result = typeof renderChatOrgTaskPrecheckResultHtml === 'function'
      ? renderChatOrgTaskPrecheckResultHtml(preflight)
      : `<div class="chat-org-task-hint">${esc(String(entry.message || ''))}</div>`;
    return `<div class="chat-upgrade-precheck-result" data-upgrade-precheck-verdict="${ready ? 'ready' : 'blocked'}">${result}`
      + `<div class="chat-org-task-hint">${esc(t(ready ? 'chat.upgrade.precheckReady' : 'chat.upgrade.precheckBlocked'))}</div></div>`;
  }

  /** @param {string} status */
  function chatOrgTaskStatusLabel(status) {
    return tl('chat.orgTask.status.' + String(status || ''), String(status || '—'));
  }

  /** @param {string} status */
  function chatOrgTaskStatusClass(status) {
    if (status === 'done') return 'ok';
    if (status === 'failed' || status === 'cancelled') return 'bad';
    if (status === 'pending' || status === 'review' || status === 'awaiting_decision') return 'warn';
    return 'info';
  }

  /** @param {any} [e] @param {string} [prefixKey] */
  function chatOrgTaskErrorText(e, prefixKey) {
    const code = e && e.code ? String(e.code) : '';
    if (code === 'ORG_EXECUTOR_UNCONFIGURED') return t('chat.orgTask.executorUnconfigured');
    const bodyMsg = e && e.body && typeof e.body === 'object' && e.body.message ? String(e.body.message) : '';
    const raw = bodyMsg || (e && e.message ? String(e.message) : String(e));
    return t(prefixKey || 'chat.orgTask.failed', { msg: raw });
  }

  /** Render a unified diff with escaped per-line classes (XSS-safe). @param {string} patch */
  function renderWorkspaceDiffPatch(patch) {
    const lines = String(patch || '').split('\n');
    let html = '';
    for (const line of lines) {
      let cls = '';
      if (line.startsWith('+++') || line.startsWith('---')) cls = 'diff-meta';
      else if (line.startsWith('+')) cls = 'diff-add';
      else if (line.startsWith('-')) cls = 'diff-del';
      else if (line.startsWith('@@')) cls = 'diff-hunk';
      else if (line.startsWith('diff --git') || line.startsWith('index ') || line.startsWith('new file') || line.startsWith('... [diff')) cls = 'diff-meta';
      html += `<span class="diff-line${cls ? ' ' + cls : ''}">${esc(line || ' ')}\n</span>`;
    }
    return `<pre class="chat-org-task-result chat-workspace-diff-pre">${html}</pre>`;
  }

  /** @param {any} task @param {string} id @param {string} [errorMessage] */
  function renderChatOrgTaskDetail(task, id, errorMessage) {
    const taskId = task && task.id ? String(task.id) : String(id || '');
    if (!task) {
      let emptyHtml = `<div class="chat-org-task-detail" data-org-task-detail="${esc(taskId)}">`;
      if (errorMessage) emptyHtml += `<div class="chat-org-task-error" role="alert">${esc(errorMessage)}</div>`;
      else emptyHtml += `<div class="chat-org-task-hint">${esc(t('chat.orgTask.loading'))}</div>`;
      emptyHtml += `<div class="chat-org-task-row"><button type="button" class="btn small" data-org-task-refresh="${esc(taskId)}">${esc(t('chat.orgTask.refresh'))}</button></div></div>`;
      return emptyHtml;
    }
    const status = task.status ? String(task.status) : 'pending';
    const cls = chatOrgTaskStatusClass(status);
    const progress = Array.isArray(task.progress) && task.progress.length ? task.progress[task.progress.length - 1] : null;
    let resultText = '';
    if (task.result !== undefined && task.result !== null) {
      try { resultText = typeof task.result === 'string' ? task.result : JSON.stringify(task.result, null, 2); }
      catch { resultText = String(task.result); }
    }
    const cancellable = status === 'pending' || status === 'dispatched' || status === 'running'
      || status === 'review' || status === 'awaiting_decision';
    let html = `<div class="chat-org-task-detail" data-org-task-detail="${esc(taskId)}" data-org-task-status="${esc(status)}">`
      + '<div class="chat-org-task-row">'
      + `<span class="st ${esc(cls)}">${esc(chatOrgTaskStatusLabel(status))}</span>`
      + (task.employeeId ? `<span class="chat-org-task-meta">${esc(t('chat.orgTask.assignee'))}: <code>${esc(task.employeeId)}</code></span>` : '')
      + (task.updatedAt ? `<span class="chat-org-task-meta">${esc(t('chat.orgTask.updated'))}: ${esc(String(task.updatedAt))}</span>` : '')
      + (status === 'pending' ? `<button type="button" class="btn small primary" data-org-task-dispatch="${esc(taskId)}">${esc(t('chat.orgTask.dispatch'))}</button><button type="button" class="btn small" data-org-task-precheck="${esc(taskId)}">${esc(t('chat.orgTask.stripPrecheckConfig'))}</button>` : '')
      + (status === 'failed' ? `<button type="button" class="btn small primary" data-org-task-retry="${esc(taskId)}">${esc(t('chat.orgTask.retry'))}</button><button type="button" class="btn small" data-org-task-retry-edit="${esc(taskId)}">${esc(t('chat.orgTask.retryEdit'))}</button>` : '')
      + (status === 'review' ? `<button type="button" class="btn small primary" data-org-task-review-accept="${esc(taskId)}">${esc(t('chat.orgTask.reviewAccept'))}</button><button type="button" class="btn small" data-org-task-review-reject="${esc(taskId)}">${esc(t('chat.orgTask.reviewReject'))}</button>` : '')
      + (cancellable ? `<button type="button" class="btn small danger" data-org-task-cancel="${esc(taskId)}">${esc(t('chat.orgTask.cancel'))}</button>` : '')
      + `<button type="button" class="btn small" data-org-task-refresh="${esc(taskId)}">${esc(t('chat.orgTask.refresh'))}</button>`
      + '</div>';
    if ((status === 'running' || status === 'dispatched') && progress && progress.stage) {
      html += `<div class="chat-org-task-hint">${esc(t('chat.orgTask.progress'))}: ${esc(String(progress.stage))}${progress.percent !== undefined && progress.percent !== null ? ' (' + esc(String(progress.percent)) + '%)' : ''}</div>`;
    } else if (status === 'running' || status === 'dispatched') {
      html += `<div class="chat-org-task-hint">${esc(t('chat.orgTask.runningHint'))}</div>`;
    }
    const taskPayloadObj = task.payload && typeof task.payload === 'object' && !Array.isArray(task.payload) ? task.payload : null;
    if (taskPayloadObj && ((typeof taskPayloadObj.goal === 'string' && taskPayloadObj.goal.trim()) || (typeof taskPayloadObj.acceptance === 'string' && taskPayloadObj.acceptance.trim()))) {
      const srcIds = Array.isArray(taskPayloadObj.sourceMessageIds)
        ? taskPayloadObj.sourceMessageIds.filter(/** @param {any} id */ (id) => typeof id === 'string' && id.trim().length > 0).slice(0, 20)
        : [];
      const specConvId = typeof taskPayloadObj.conversationId === 'string' ? taskPayloadObj.conversationId : '';
      html += `<details class="chat-workspace-summary chat-org-task-spec" data-org-task-spec="${esc(taskId)}" open>`
        + `<summary>${esc(t('chat.orgTask.specSummary'))}</summary>`
        + '<div class="chat-org-task-spec-body">'
        + (typeof taskPayloadObj.goal === 'string' && taskPayloadObj.goal.trim() ? `<div class="chat-org-task-spec-row"><b>${esc(t('chat.upgrade.goal'))}</b><span>${esc(taskPayloadObj.goal)}</span></div>` : '')
        + (typeof taskPayloadObj.constraints === 'string' && taskPayloadObj.constraints.trim() ? `<div class="chat-org-task-spec-row"><b>${esc(t('chat.upgrade.constraints'))}</b><span>${esc(taskPayloadObj.constraints)}</span></div>` : '')
        + (typeof taskPayloadObj.acceptance === 'string' && taskPayloadObj.acceptance.trim() ? `<div class="chat-org-task-spec-row"><b>${esc(t('chat.upgrade.acceptance'))}</b><span>${esc(taskPayloadObj.acceptance)}</span></div>` : '')
        + (srcIds.length ? `<div class="chat-org-task-row"><button type="button" class="btn small" data-org-task-source-msg="${esc(srcIds[0])}" data-org-task-source-conv="${esc(specConvId)}">${esc(t('chat.orgTask.viewSourceMessages'))}${srcIds.length > 1 ? ` (${srcIds.length})` : ''}</button></div>` : '')
        + '</div></details>';
    }
    if (taskPayloadObj && typeof taskPayloadObj.deadlineMs === 'number' && taskPayloadObj.deadlineMs > 0) {
      html += `<div class="chat-org-task-meta">${esc(t('chat.orgTask.deadlineLabel'))}: ${esc(t('chat.orgTask.deadlineMinutes', { m: String(Math.round(taskPayloadObj.deadlineMs / 60000)) }))}</div>`;
    }
    const rerunCtx = taskPayloadObj && taskPayloadObj.rerunContext && typeof taskPayloadObj.rerunContext === 'object' && !Array.isArray(taskPayloadObj.rerunContext) ? taskPayloadObj.rerunContext : null;
    if (rerunCtx && typeof rerunCtx.feedback === 'string' && rerunCtx.feedback.trim()) {
      html += `<div class="chat-org-task-hint" data-org-task-rerun-feedback="${esc(taskId)}">${esc(t('chat.orgTask.lastRunFeedback'))}: ${esc(rerunCtx.feedback)}</div>`;
    }
    if (task.error) html += `<div class="chat-org-task-error" role="alert">${esc(t('chat.orgTask.error'))}: ${esc(String(task.error))}</div>`;
    const resultObj = task.result && typeof task.result === 'object' && !Array.isArray(task.result) ? task.result : null;
    const wsChanges = resultObj && resultObj.workspaceChanges && typeof resultObj.workspaceChanges === 'object' ? resultObj.workspaceChanges : null;
    const baseRepoText = task.workspaceBaseRepo ? String(task.workspaceBaseRepo) : (wsChanges && wsChanges.baseRepo ? String(wsChanges.baseRepo) : '');
    if (baseRepoText) {
      html += `<div class="chat-org-task-meta">${esc(t('chat.orgTask.workspace'))}: <code class="chat-org-task-code">${esc(baseRepoText)}</code></div>`;
    }
    if (wsChanges) {
      const files = Array.isArray(wsChanges.files) ? wsChanges.files.map(/** @param {any} f */ (f) => String(f)) : [];
      html += `<div class="chat-workspace-summary" data-org-task-workspace-changes="${esc(taskId)}">`;
      html += `<div class="chat-org-task-hint"><b>${esc(t('chat.orgTask.workspaceChanges'))}</b></div>`;
      html += `<div class="chat-org-task-meta">${esc(t('chat.orgTask.workspaceCommits'))}: ${esc(String(Number(wsChanges.aheadCount) || 0))} · ${esc(t('chat.orgTask.workspaceFiles'))}: ${esc(String(files.length))}</div>`;
      if (wsChanges.error) html += `<div class="chat-org-task-error">${esc(String(wsChanges.error))}</div>`;
      if (wsChanges.uncommitted) html += `<div class="chat-org-task-error">${esc(t('chat.orgTask.workspaceUncommitted'))}</div>`;
      if (wsChanges.untracked) html += `<div class="chat-org-task-hint">${esc(t('chat.orgTask.workspaceUntracked'))}</div>`;
      if (files.length) {
        html += `<ul class="chat-workspace-files">${files.slice(0, 30).map(/** @param {string} f */ (f) => `<li><code class="chat-org-task-code">${esc(f)}</code></li>`).join('')}</ul>`;
        if (files.length > 30) html += `<div class="chat-org-task-meta">+${esc(String(files.length - 30))}</div>`;
      }
      if (wsChanges.diffStat) html += `<details class="chat-org-task-result-wrap"><summary>${esc(t('chat.orgTask.workspaceDiffStat'))}</summary><pre class="chat-org-task-result">${esc(String(wsChanges.diffStat))}</pre></details>`;
      if (wsChanges.diffPatch && String(wsChanges.diffPatch).trim()) html += `<details class="chat-org-task-result-wrap chat-workspace-diff"${status === 'review' ? ' open' : ''} data-org-task-diff-patch="${esc(taskId)}"><summary>${esc(t('chat.orgTask.workspaceDiffPatch'))}</summary>${renderWorkspaceDiffPatch(String(wsChanges.diffPatch))}</details>`;
      html += '</div>';
    }
    if (resultText) html += `<details class="chat-org-task-result-wrap"${wsChanges ? '' : ' open'}><summary>${esc(t('chat.orgTask.result'))}</summary><pre class="chat-org-task-result">${esc(resultText)}</pre></details>`;
    if (errorMessage) html += `<div class="chat-org-task-error" role="alert">${esc(errorMessage)}</div>`;
    html += '</div>';
    return html;
  }

  /** @type {{ repo: string, name: string }[] | null} */
  let chatUpgradeReposCache = null;
  /** @type {Promise<{ repo: string, name: string }[]> | null} */
  let chatUpgradeReposPromise = null;

  async function loadChatUpgradeRepos() {
    if (chatUpgradeReposCache) return chatUpgradeReposCache;
    if (chatUpgradeReposPromise) return chatUpgradeReposPromise;
    chatUpgradeReposPromise = api('GET', '/api/v1/apollo/repos').then((data) => {
      const repos = data && Array.isArray(data.repos) ? data.repos : [];
      chatUpgradeReposCache = repos
        .filter((/** @type {any} */ r) => r && r.exists && r.branch && (typeof r.repo === 'string' || typeof r.path === 'string'))
        .map((/** @type {any} */ r) => {
          const repoPath = typeof r.repo === 'string' && r.repo ? String(r.repo) : String(r.path);
          return {
            repo: repoPath,
            name: String(r.name || repoPath.split('/').filter(Boolean).pop() || repoPath),
          };
        });
      return chatUpgradeReposCache || [];
    }).catch(() => chatUpgradeReposCache || []).finally(() => {
      chatUpgradeReposPromise = null;
    });
    return chatUpgradeReposPromise;
  }

  /** @param {unknown} [selectedMs] */
  function renderDeadlineMinutesOptions(selectedMs) {
    const raw = typeof selectedMs === 'number' && Number.isFinite(selectedMs) && selectedMs > 0 ? Math.round(selectedMs / 60000) : 0;
    const preset = [5, 10, 15, 20, 30, 60, 120, 240];
    const mins = raw && preset.indexOf(raw) < 0 ? [...preset, raw].sort((a, b) => a - b) : preset;
    let out = `<option value="">${esc(t('chat.upgrade.deadlineDefault'))}</option>`;
    for (const m of mins) {
      out += `<option value="${m}"${m === raw ? ' selected' : ''}>${esc(t('chat.upgrade.deadlineMinutes', { m }))}</option>`;
    }
    return out;
  }

  /** @param {string} [selected] */
  function renderChatUpgradeWorkspaceOptions(selected) {
    const repos = chatUpgradeReposCache || [];
    const value = String(selected || '');
    let seenSelected = false;
    const opts = [`<option value="">${esc(t('chat.upgrade.workspaceRepoNone'))}</option>`];
    for (const item of repos) {
      if (item.repo === value) seenSelected = true;
      opts.push(`<option value="${esc(item.repo)}"${item.repo === value ? ' selected' : ''} title="${esc(item.repo)}">${esc(item.name)}</option>`);
    }
    if (value && !seenSelected) {
      opts.push(`<option value="${esc(value)}" selected>${esc(value)}</option>`);
    }
    return opts.join('');
  }

  function populateChatUpgradeWorkspaceSelects() {
    const selects = document.querySelectorAll('select[data-upgrade-field="workspaceRepo"]');
    for (const el of selects) {
      const select = /** @type {HTMLSelectElement} */ (el);
      const current = select.value || '';
      select.innerHTML = renderChatUpgradeWorkspaceOptions(current);
      select.value = current;
    }
  }

  /** @param {string} [status] */
  function chatOrgTaskStripRank(status) {
    if (status === 'running' || status === 'dispatched' || status === 'claimed') return 0;
    if (status === 'review' || status === 'awaiting_decision') return 1;
    if (status === 'done') return 4;
    if (status === 'failed') return 3;
    if (status === 'cancelled') return 5;
    return 2;
  }

  /**
   * Build ordered strip items for org tasks linked to a task-group conversation.
   * @param {any} conversation @param {Record<string, any>} tasksById
   */
  function chatOrgTaskStripItems(conversation, tasksById) {
    const links = conversation && Array.isArray(conversation.links) ? conversation.links : [];
    /** @type {string[]} */
    const ids = [];
    for (const link of links) {
      if (!link || link.kind !== 'org_task' || !link.objectId) continue;
      const id = String(link.objectId);
      if (!ids.includes(id)) ids.push(id);
    }
    const map = tasksById || {};
    return ids.map((id, index) => {
      const task = map[id] || null;
      const status = task && task.status ? String(task.status) : '';
      return { id, task, status, rank: chatOrgTaskStripRank(status), index, updatedAt: task && task.updatedAt ? String(task.updatedAt) : '' };
    }).sort((a, b) => {
      if (a.rank !== b.rank) return a.rank - b.rank;
      if (a.updatedAt !== b.updatedAt) return a.updatedAt < b.updatedAt ? 1 : -1;
      return a.index - b.index;
    });
  }

  /**
   * Whether an org task is linked to the given (current) task-group conversation.
   * @param {any} conversation @param {string} taskId
   */
  function chatOrgTaskLinkedInConversation(conversation, taskId) {
    const id = String(taskId || '');
    if (!id || !conversation || !Array.isArray(conversation.links)) return false;
    return conversation.links.some(/** @param {any} link */ link => link && link.kind === 'org_task' && String(link.objectId || '') === id);
  }

  /**
   * One-line, credential-redacted failure summary for failed task strip pills.
   * @param {any} task @param {number} [maxLen]
   */
  function chatOrgTaskFailureSummary(task, maxLen) {
    let raw = '';
    const pick = (/** @type {any} */ value) => {
      if (typeof value === 'string' && value.trim()) return value;
      if (value && typeof value === 'object' && typeof value.message === 'string' && value.message.trim()) return value.message;
      return '';
    };
    if (task && typeof task === 'object') {
      raw = pick(task.error) || pick(task.result && task.result.error) || pick(task.result && task.result.message);
      if (!raw && typeof task.failedKind === 'string' && task.failedKind.trim()) raw = task.failedKind;
    }
    const text = String(raw || '')
      .replace(/[\u0000-\u001f\u007f]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .replace(/\b(Bearer)\s+[A-Za-z0-9._~+/=-]+/gi, '$1 [redacted]')
      .replace(/((?:^|[\s?&])(?:token|access_token|api_key|apikey|password|secret)=)[^&\s]+/gi, '$1[redacted]')
      .replace(/\b(?:sk|ghp|gho|github_pat|xox[baprs])[-_][A-Za-z0-9_-]{8,}\b/g, '[redacted]')
      .replace(/(?:\/Users\/|\/home\/)[^/\s]+/g, '~')
      .replace(/\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g, '[email]');
    if (!text) return t('chat.orgTask.stripFailSummaryUnknown');
    const limit = typeof maxLen === 'number' && maxLen > 0 ? Math.floor(maxLen) : 160;
    const chars = Array.from(text);
    return chars.length > limit ? chars.slice(0, limit - 1).join('') + '…' : text;
  }

  /**
   * Re-dispatch a failed task from the strip (same endpoint/confirm flow as the detail card).
   * @param {string} taskId @param {any} [button]
   */
  async function retryChatOrgTaskFromStrip(taskId, button) {
    if (!taskId) return false;
    if (!chatTaskGroupOwner(state.chatConversation)) {
      toast(t('chat.orgTask.ownerOnly'), 'bad');
      return false;
    }
    if (button) button.disabled = true;
    try {
      const result = await api('POST', '/api/v1/org/tasks/' + encodeURIComponent(taskId) + '/dispatch', { retry: true });
      const task = result && result.task && result.task.id ? result.task : (result && result.id ? result : null);
      if (task) {
        applyChatOrgTaskSnapshot(task);
        if (state.chatConversationId) {
          if (!state.chatOrgTaskStripSeen) state.chatOrgTaskStripSeen = {};
          state.chatOrgTaskStripSeen[String(state.chatConversationId) + ':' + String(task.id || taskId)] = String(task.status || 'running');
        }
      } else {
        await loadChatOrgTaskSnapshot(taskId, false);
      }
      toast(t('chat.orgTask.retried'), 'ok');
      renderChatOrgTaskStrip();
      stopChatOrgTaskStripPoll();
      scheduleChatOrgTaskStripPoll();
      if (state.chatConversationId && typeof fetchChatConversationDetail === 'function') {
        void fetchChatConversationDetail(state.chatConversationId).then(() => renderChatGroupBanner()).catch(() => {});
      }
      return true;
    } catch (/** @type {any} */ e) {
      const blocked = e && e.body && e.body.details && e.body.details.preflight && typeof e.body.details.preflight.ready === 'boolean' ? e.body.details.preflight : null;
      if (blocked) {
        if (!state.chatOrgTaskPrecheckCache) state.chatOrgTaskPrecheckCache = {};
        state.chatOrgTaskPrecheckCache[String(taskId)] = blocked;
        toast(t('chat.orgTask.precheckBlockedToast'), 'bad');
        if (blocked.status === 'failed') await openChatOrgTaskRetryDialog(taskId, 'failed');
      } else {
        toast(chatOrgTaskErrorText(e), 'bad');
      }
      return false;
    } finally {
      if (button) button.disabled = false;
    }
  }

  /**
   * Open the existing edit-and-retry dialog for a failed task from the strip.
   * @param {string} taskId @param {any} [button]
   */
  async function openChatOrgTaskRetryEditFromStrip(taskId, button) {
    if (!taskId) return false;
    if (!chatTaskGroupOwner(state.chatConversation)) {
      toast(t('chat.orgTask.ownerOnly'), 'bad');
      return false;
    }
    if (button) button.disabled = true;
    try {
      await openChatOrgTaskRetryDialog(taskId, 'failed');
      return true;
    } finally {
      if (button) button.disabled = false;
    }
  }

  /**
   * Render inner HTML of the persistent org-task status strip (sandbox-safe, escapes all text).
   * @param {any} conversation @param {Record<string, any>} tasksById @param {boolean} [expandDone] @param {string} [reviewOpenId] @param {Record<string, any>} [precheckById] @param {string} [precheckOpenId] @param {Record<string, any>} [precheckFailedById] @param {boolean} [viewerIsOwner]
   */
  function renderChatOrgTaskStripHtml(conversation, tasksById, expandDone, reviewOpenId, precheckById, precheckOpenId, precheckFailedById, viewerIsOwner) {
    if (!conversation || conversation.kind !== 'task_group') return '';
    const items = chatOrgTaskStripItems(conversation, tasksById || {});
    if (!items.length) return '';
    const doneItems = items.filter(item => item.status === 'done' || item.status === 'cancelled');
    const activeItems = items.filter(item => item.status !== 'done' && item.status !== 'cancelled');
    const visible = expandDone ? activeItems.concat(doneItems) : activeItems;
    let html = `<span class="chat-org-task-strip-label">${esc(t('chat.orgTask.stripTitle'))} (${items.length})</span>`;
    if (!visible.length) {
      html += `<span class="chat-org-task-strip-done-summary">${esc(t('chat.orgTask.status.done'))} ${doneItems.length}</span>`;
    }
    for (const item of visible) {
      const id = item.id;
      const task = item.task;
      const status = item.status;
      const badge = status
        ? `<span class="st ${esc(chatOrgTaskStatusClass(status))}">${esc(chatOrgTaskStatusLabel(status))}</span>`
        : `<span class="st info">${esc(t('chat.orgTask.loading'))}</span>`;
      const rawTitle = task && task.title ? String(task.title)
        : (task && task.payload && typeof task.payload.goal === 'string' && task.payload.goal.trim() ? task.payload.goal.trim() : id);
      const title = rawTitle.length > 60 ? rawTitle.slice(0, 60) + '…' : rawTitle;
      const pillOpen = reviewOpenId === id || precheckOpenId === id;
      html += `<div class="chat-org-task-strip-pill" data-org-task-strip-pill="${esc(id)}" data-status="${esc(status || 'loading')}"${pillOpen ? ' data-inline-open="true"' : ''}>`
        + badge
        + `<button type="button" class="chat-org-task-strip-title" data-org-task-strip-open="${esc(id)}" title="${esc(title)}" aria-label="${esc(title)}">${esc(title)}</button>`;
      if (status === 'pending') {
        const preflightKey = chatOrgTaskPrecheckKey(task);
        const failedRaw = precheckFailedById && precheckFailedById[id] ? precheckFailedById[id] : null;
        const failedEntry = failedRaw && ((typeof failedRaw === 'object' && String(failedRaw.key || '') === preflightKey) || failedRaw === preflightKey)
          ? failedRaw : null;
        if (failedEntry) {
          const failMsg = typeof failedEntry === 'object' && failedEntry.message
            ? String(failedEntry.message) : t('chat.orgTask.stripPrecheckFailedUnknown');
          const failLabel = t('chat.orgTask.stripPrecheckChipFailed', { msg: failMsg });
          html += `<span class="chat-org-task-precheck-chip bad chat-org-task-precheck-chip-fail" role="status" title="${esc(failLabel)}">${esc(failLabel)}</span>`
            + `<button type="button" class="btn small" data-org-task-strip-precheck-retry="${esc(id)}">${esc(t('chat.orgTask.stripPrecheckRetry'))}</button>`;
        } else {
          const preflight = precheckById && precheckById[id] ? precheckById[id] : null;
          if (preflight && typeof preflight.ready === 'boolean') {
            if (preflight.ready) {
              html += `<span class="chat-org-task-precheck-chip ok">${esc(t('chat.orgTask.stripPrecheckChipOk'))}</span>`;
            } else if (Array.isArray(preflight.blockers) && preflight.blockers.length) {
              html += `<span class="chat-org-task-precheck-chip bad">${esc(t('chat.orgTask.stripPrecheckChipBlock', { n: preflight.blockers.length }))}</span>`;
            } else if (Array.isArray(preflight.warnings) && preflight.warnings.length) {
              html += `<span class="chat-org-task-precheck-chip warn">${esc(t('chat.orgTask.stripPrecheckChipWarn'))}</span>`;
            }
          }
        }
        const precheckOpen = precheckOpenId === id;
        html += `<button type="button" class="btn small" data-org-task-strip-precheck="${esc(id)}" aria-expanded="${precheckOpen ? 'true' : 'false'}">${esc(t('chat.orgTask.stripPrecheckConfig'))}</button>`
          + `<button type="button" class="btn small" data-org-task-strip-dispatch="${esc(id)}">${esc(t('chat.orgTask.dispatch'))}</button>`;
      } else if (status === 'failed') {
        const failFull = chatOrgTaskFailureSummary(task, 300);
        const failShort = chatOrgTaskFailureSummary(task, 160);
        const failFullLabel = t('chat.orgTask.stripFailSummary', { msg: failFull });
        const failShortLabel = t('chat.orgTask.stripFailSummary', { msg: failShort });
        html += `<span class="chat-org-task-precheck-chip bad chat-org-task-fail-summary" role="status" data-org-task-strip-fail-summary="${esc(id)}" title="${esc(failFullLabel)}" aria-label="${esc(failFullLabel)}">${esc(failShortLabel)}</span>`;
        if (viewerIsOwner !== false) {
          html += `<button type="button" class="btn small" data-org-task-strip-retry-edit="${esc(id)}">${esc(t('chat.orgTask.retryEdit'))}</button>`
            + `<button type="button" class="btn small primary" data-org-task-strip-retry="${esc(id)}">${esc(t('chat.orgTask.retry'))}</button>`;
        }
      } else if (status === 'review') {
        const inlineOpen = reviewOpenId === id;
        html += `<button type="button" class="btn small primary" data-org-task-strip-review-diff="${esc(id)}" aria-expanded="${inlineOpen ? 'true' : 'false'}">${esc(t(inlineOpen ? 'chat.orgTask.stripHideDiff' : 'chat.orgTask.stripViewDiff'))}</button>`
          + `<button type="button" class="btn small" data-org-task-strip-open="${esc(id)}">${esc(t('chat.orgTask.stripGoReview'))}</button>`;
      } else if (status === 'awaiting_decision') {
        html += `<button type="button" class="btn small primary" data-org-task-strip-open="${esc(id)}">${esc(t('chat.orgTask.stripGoReview'))}</button>`;
      }
      html += '</div>';
    }
    if (doneItems.length) {
      const toggleLabel = expandDone ? t('chat.orgTask.stripHideDone') : t('chat.orgTask.stripShowDone', { n: doneItems.length });
      html += `<button type="button" class="chat-org-task-strip-toggle" data-org-task-strip-toggle="1">${esc(toggleLabel)}</button>`;
    }
    return html;
  }

  /**
   * Render inline review panel HTML for a review org task without opening the group dialog (sandbox-safe, escapes all text).
   * @param {any} task @param {string} [id]
   */
  function renderChatOrgTaskInlineReviewHtml(task, id) {
    if (!task || typeof task !== 'object') return '';
    const taskId = String(task.id || id || '');
    if (!taskId) return '';
    const status = task.status ? String(task.status) : 'review';
    const rawTitle = task.title ? String(task.title) : taskId;
    const payloadObj = task.payload && typeof task.payload === 'object' && !Array.isArray(task.payload) ? task.payload : null;
    const hasChatGoal = !!(payloadObj && typeof payloadObj.goal === 'string');
    const resultObj = task.result && typeof task.result === 'object' && !Array.isArray(task.result) ? task.result : null;
    const wsChanges = resultObj && resultObj.workspaceChanges && typeof resultObj.workspaceChanges === 'object' ? resultObj.workspaceChanges : null;
    const files = wsChanges && Array.isArray(wsChanges.files) ? wsChanges.files.map(/** @param {any} f */ (f) => String(f)) : [];
    const aheadCount = wsChanges ? Number(wsChanges.aheadCount) || 0 : 0;

    let html = `<div class="chat-org-task-inline-card" data-org-task-inline-review="${esc(taskId)}">`;
    html += `<div class="chat-org-task-inline-head">`
      + `<span class="st ${esc(chatOrgTaskStatusClass(status))}">${esc(chatOrgTaskStatusLabel(status))}</span>`
      + `<strong class="chat-org-task-inline-title" title="${esc(rawTitle)}">${esc(rawTitle)}</strong>`
      + `<button type="button" class="chat-org-task-inline-close" data-org-task-strip-review-close="${esc(taskId)}" aria-label="${esc(t('chat.orgTask.stripInlineClose'))}" title="${esc(t('chat.orgTask.stripInlineClose'))}">×</button>`
      + '</div>';

    if (wsChanges) {
      const baseRepoText = task.workspaceBaseRepo ? String(task.workspaceBaseRepo) : (wsChanges.baseRepo ? String(wsChanges.baseRepo) : '');
      html += `<div class="chat-org-task-meta">${esc(t('chat.orgTask.stripInlineFiles', { n: files.length }))} · ${esc(t('chat.orgTask.stripInlineCommits', { n: aheadCount }))}`
        + (baseRepoText ? ` · <code class="chat-org-task-code">${esc(baseRepoText)}</code>` : '') + '</div>';
      if (wsChanges.error) html += `<div class="chat-org-task-error">${esc(String(wsChanges.error))}</div>`;
      if (wsChanges.uncommitted) html += `<div class="chat-org-task-error">${esc(t('chat.orgTask.workspaceUncommitted'))}</div>`;
      if (wsChanges.untracked) html += `<div class="chat-org-task-hint">${esc(t('chat.orgTask.workspaceUntracked'))}</div>`;
    }

    if (status === 'review') {
      html += `<div class="chat-org-task-inline-actions">`
        + `<button type="button" class="btn small primary" data-inline-action-btn="1" data-org-task-strip-accept="${esc(taskId)}">${esc(t('chat.orgTask.reviewAccept'))}</button>`
        + `<button type="button" class="btn small" data-inline-action-btn="1" data-org-task-strip-reject-toggle="${esc(taskId)}" aria-expanded="false" aria-controls="chatOrgTaskInlineRejectBox">${esc(t('chat.orgTask.reviewReject'))}</button>`
        + `<button type="button" class="btn small" data-org-task-strip-open="${esc(taskId)}">${esc(t('chat.orgTask.stripOpenDetail'))}</button>`
        + '</div>';

      html += `<div class="chat-org-task-inline-reject" id="chatOrgTaskInlineRejectBox" data-strip-reject-box hidden>`
        + `<div class="chat-org-task-meta">${esc(t('chat.orgTask.rejectEditHint'))}</div>`
        + `<label class="chat-org-task-inline-field"><b>${esc(t('chat.orgTask.retryFeedback'))}</b><textarea data-strip-reject-field="feedback" rows="2" maxlength="2000"></textarea></label>`;
      const deadlineMs = payloadObj && typeof payloadObj.deadlineMs === 'number' && payloadObj.deadlineMs > 0 ? payloadObj.deadlineMs : undefined;
      html += `<details class="chat-org-task-inline-spec" data-strip-reject-more>`
        + `<summary>${esc(t('chat.orgTask.stripRejectEditSummary'))}</summary>`
        + `<label class="chat-org-task-inline-field"><b>${esc(t('chat.orgTask.titleField'))}</b><input type="text" data-strip-reject-field="title" maxlength="200" value="${esc(task.title ? String(task.title) : taskId)}"></label>`;
      if (hasChatGoal && payloadObj) {
        html += `<label class="chat-org-task-inline-field"><b>${esc(t('chat.upgrade.goal'))}</b><textarea data-strip-reject-field="goal" rows="2">${esc(payloadObj.goal)}</textarea></label>`
          + `<label class="chat-org-task-inline-field"><b>${esc(t('chat.upgrade.constraints'))}</b><textarea data-strip-reject-field="constraints" rows="2">${esc(typeof payloadObj.constraints === 'string' ? payloadObj.constraints : '')}</textarea></label>`
          + `<label class="chat-org-task-inline-field"><b>${esc(t('chat.upgrade.acceptance'))}</b><textarea data-strip-reject-field="acceptance" rows="2">${esc(typeof payloadObj.acceptance === 'string' ? payloadObj.acceptance : '')}</textarea></label>`;
      }
      html += `<label class="chat-org-task-inline-field"><b>${esc(t('chat.upgrade.deadline'))}</b><select data-strip-reject-field="deadlineMinutes">${renderDeadlineMinutesOptions(deadlineMs)}</select></label>`
        + '</details>'
        + `<div class="chat-org-task-error" role="alert" data-strip-reject-error></div>`
        + `<div class="chat-org-task-inline-actions">`
        + `<button type="button" class="btn small primary" data-inline-action-btn="1" data-org-task-strip-reject-submit="${esc(taskId)}">${esc(t('chat.orgTask.rejectSubmit'))}</button>`
        + `<button type="button" class="btn small" data-inline-action-btn="1" data-org-task-strip-reject-original="${esc(taskId)}">${esc(t('chat.orgTask.rejectOriginal'))}</button>`
        + '</div></div>';
    } else {
      html += `<div class="chat-org-task-inline-actions"><button type="button" class="btn small" data-org-task-strip-open="${esc(taskId)}">${esc(t('chat.orgTask.stripOpenDetail'))}</button></div>`;
    }

    if (payloadObj && (hasChatGoal || (typeof payloadObj.acceptance === 'string' && payloadObj.acceptance.trim()))) {
      html += `<details class="chat-org-task-inline-spec"><summary>${esc(t('chat.orgTask.specSummary'))}</summary><div class="chat-org-task-spec-body">`
        + (hasChatGoal && payloadObj.goal.trim() ? `<div class="chat-org-task-spec-row"><b>${esc(t('chat.upgrade.goal'))}</b><span>${esc(payloadObj.goal)}</span></div>` : '')
        + (typeof payloadObj.constraints === 'string' && payloadObj.constraints.trim() ? `<div class="chat-org-task-spec-row"><b>${esc(t('chat.upgrade.constraints'))}</b><span>${esc(payloadObj.constraints)}</span></div>` : '')
        + (typeof payloadObj.acceptance === 'string' && payloadObj.acceptance.trim() ? `<div class="chat-org-task-spec-row"><b>${esc(t('chat.upgrade.acceptance'))}</b><span>${esc(payloadObj.acceptance)}</span></div>` : '')
        + '</div></details>';
    }

    if (files.length) {
      html += `<div class="chat-org-task-inline-files">`
        + files.slice(0, 12).map(/** @param {string} f */ (f) => `<code class="chat-org-task-inline-file" title="${esc(f)}">${esc(f)}</code>`).join('')
        + (files.length > 12 ? `<span class="chat-org-task-meta">+${esc(String(files.length - 12))}</span>` : '')
        + '</div>';
    }

    if (wsChanges && wsChanges.diffPatch && String(wsChanges.diffPatch).trim()) {
      html += `<div class="chat-org-task-inline-diff" data-org-task-strip-inline-diff="${esc(taskId)}">${renderWorkspaceDiffPatch(String(wsChanges.diffPatch))}</div>`;
    } else {
      html += `<div class="chat-org-task-hint" data-org-task-strip-inline-nodiff="${esc(taskId)}">${esc(t('chat.orgTask.stripInlineNoDiff'))}</div>`;
      let resultText = '';
      if (task.result !== undefined && task.result !== null) {
        try { resultText = typeof task.result === 'string' ? task.result : JSON.stringify(task.result, null, 2); }
        catch { resultText = String(task.result); }
      }
      if (resultText.trim()) {
        html += `<details class="chat-org-task-inline-spec"><summary>${esc(t('chat.orgTask.result'))}</summary><pre class="chat-org-task-result">${esc(resultText)}</pre></details>`;
      }
    }
    html += '</div>';
    return html;
  }

  /**
   * Human-readable text for a preflight check: prefer the localized message keyed by check code,
   * fall back to the server message when the page has no translation for it.
   * @param {any} check
   */
  function chatOrgTaskPrecheckCheckText(check) {
    if (!check || typeof check !== 'object') return '';
    const code = check.code ? String(check.code) : '';
    if (code) {
      const key = 'chat.orgTask.precheck.msg.' + code;
      const text = t(key, check.params && typeof check.params === 'object' ? check.params : {});
      if (text && text !== key) return text;
    }
    return check.message ? String(check.message) : '';
  }

  /**
   * Actionable entries for high-value preflight blockers (TASK_BLOCKED / SKILL_UNRESOLVED).
   * Text and attributes are always escaped; entries degrade to plain fallback text when the
   * dependency or employee cannot be resolved safely.
   * @param {any} check
   */
  function chatOrgTaskPrecheckCheckFixHtml(check) {
    if (!check || check.severity !== 'error') return '';
    const code = check.code ? String(check.code) : '';
    const details = check.details && typeof check.details === 'object' ? check.details : {};
    const currentState = typeof state === 'object' && state ? state : {};
    if (code === 'TASK_BLOCKED') {
      /** @type {string[]} */
      let blockedBy = Array.isArray(details.blockedBy)
        ? details.blockedBy.map(/** @param {any} id */ id => String(id || '')).filter(Boolean)
        : [];
      if (!blockedBy.length && check.params && check.params.ids) {
        blockedBy = String(check.params.ids).split(',').map(/** @param {string} id */ id => id.trim()).filter(Boolean);
      }
      if (!blockedBy.length) return '';
      /** @type {Map<string, any>} */
      const known = new Map();
      if (Array.isArray(details.blockedTasks)) {
        for (const item of details.blockedTasks) {
          if (item && item.id) known.set(String(item.id), item);
        }
      }
      const cached = currentState.chatOrgTaskDetails && typeof currentState.chatOrgTaskDetails === 'object' ? currentState.chatOrgTaskDetails : {};
      const conversation = currentState.chatConversation || null;
      let html = '<span class="chat-org-task-precheck-fix" data-precheck-fix-list="TASK_BLOCKED">';
      for (const id of blockedBy) {
        const source = known.get(id) || (cached[id] && typeof cached[id] === 'object' ? cached[id] : null);
        if (!source || (!source.title && !source.status)) {
          html += `<span class="chat-org-task-precheck-fix-missing" data-precheck-fix-missing-task="${esc(id)}">${esc(t('chat.orgTask.precheck.fixDependencyMissing', { id }))}</span>`;
          continue;
        }
        const title = String(source.title || id);
        const statusRaw = source.status ? String(source.status) : '';
        const statusLabel = statusRaw ? chatOrgTaskStatusLabel(statusRaw) : t('chat.orgTask.precheck.fixDependencyStatusMissing');
        const label = t('chat.orgTask.precheck.fixDependency', { title, status: statusLabel });
        html += `<span class="chat-org-task-precheck-fix-item" data-precheck-fix-dep="${esc(id)}">`
          + `<span class="chat-org-task-precheck-fix-text" title="${esc(label)}">${esc(label)}</span>`;
        if (chatOrgTaskLinkedInConversation(conversation, id)) {
          const aria = t('chat.orgTask.precheck.fixTaskAria', { title });
          html += `<button type="button" class="btn small" data-precheck-fix-task="${esc(id)}" aria-label="${esc(aria)}" title="${esc(aria)}">${esc(t('chat.orgTask.precheck.fixTaskLabel'))}</button>`;
        }
        html += '</span>';
      }
      html += '</span>';
      return html;
    }
    if (code === 'SKILL_UNRESOLVED') {
      const employeeId = details.employeeId ? String(details.employeeId) : '';
      const orgId = details.organizationId ? String(details.organizationId) : '';
      const employeeName = details.employeeName ? String(details.employeeName) : (check.params && check.params.name ? String(check.params.name) : '');
      if (!employeeId) {
        return `<span class="chat-org-task-precheck-fix" data-precheck-fix-list="SKILL_UNRESOLVED"><span class="chat-org-task-precheck-fix-missing" data-precheck-fix-missing-employee="1">${esc(t('chat.orgTask.precheck.fixEmployeeUnavailable'))}</span></span>`;
      }
      const hint = t('chat.orgTask.precheck.fixEmployeeHint', { name: employeeName || employeeId });
      let html = '<span class="chat-org-task-precheck-fix" data-precheck-fix-list="SKILL_UNRESOLVED">'
        + `<button type="button" class="btn small" data-precheck-fix-employee="${esc(employeeId)}" data-precheck-fix-employee-org="${esc(orgId)}" title="${esc(hint)}" aria-label="${esc(hint)}">${esc(t('chat.orgTask.precheck.fixEmployee'))}</button>`;
      /** @type {any[]} */
      const pool = [];
      for (const list of [currentState.chatEmployees, currentState.orgEmployees]) {
        if (Array.isArray(list)) for (const item of list) pool.push(item);
      }
      const seen = new Set([employeeId]);
      /** @type {string[]} */
      const names = [];
      for (const emp of pool) {
        if (!emp || !emp.id || seen.has(String(emp.id))) continue;
        if (emp.type !== 'agent' || (emp.status && emp.status !== 'active')) continue;
        if (orgId && emp.organizationId && String(emp.organizationId) !== orgId) continue;
        seen.add(String(emp.id));
        names.push(String(emp.name || emp.id));
        if (names.length >= 3) break;
      }
      if (names.length) {
        html += `<span class="chat-org-task-precheck-fix-hint" data-precheck-agent-suggestions="1">${esc(t('chat.orgTask.precheck.availableAgents', { names: names.join(', ') }))}</span>`;
      }
      html += '</span>';
      return html;
    }
    return '';
  }

  /**
   * Open the linked dependency task inside the current task group.
   * @param {string} taskId
   */
  async function openChatOrgTaskPrecheckFixTask(taskId) {
    const id = String(taskId || '').trim();
    if (!id || !chatOrgTaskLinkedInConversation(state.chatConversation, id)) {
      toast(t('chat.orgTask.precheck.fixOpenTaskUnavailable'), 'bad');
      return false;
    }
    try {
      await openChatGroupDialog({ taskId: id });
      return true;
    } catch {
      toast(t('chat.orgTask.precheck.fixOpenTaskUnavailable'), 'bad');
      return false;
    }
  }

  /**
   * Navigate to the Org page and open an employee's edit dialog after the org data loads.
   * Missing employees or missing read permission degrade to a localized toast.
   * @param {string} employeeId @param {string} [organizationId]
   */
  async function openChatOrgTaskPrecheckFixEmployee(employeeId, organizationId) {
    const id = String(employeeId || '').trim();
    if (!id) {
      toast(t('chat.orgTask.precheck.fixEmployeeUnavailable'), 'bad');
      return false;
    }
    state.orgEmployeeFixTarget = { id, orgId: String(organizationId || '').trim() };
    if (state.view !== 'org') {
      if (typeof location === 'undefined' || location.hash === '#/org') {
        return loadOrg();
      }
      location.hash = '#/org';
      return true;
    }
    return loadOrg();
  }

  /**
   * Consume state.orgEmployeeFixTarget after loadOrg refreshed organizations/employees.
   * Opens the employee dialog only when the employee exists in a loaded organization.
   */
  async function consumeOrgEmployeeFixTarget() {
    const target = state.orgEmployeeFixTarget;
    if (!target || typeof target !== 'object') return false;
    state.orgEmployeeFixTarget = null;
    const id = String(target.id || '');
    const orgId = String(target.orgId || '');
    const emp = (state.orgEmployees || []).find(/** @param {any} e */ e => e && String(e.id) === id && (!orgId || !e.organizationId || String(e.organizationId) === orgId));
    const org = emp ? (state.orgOrgs || []).find(/** @param {any} o */ o => o && String(o.id) === String(emp.organizationId)) : null;
    if (!emp || !org) {
      toast(t('chat.orgTask.precheck.fixEmployeeUnavailable'), 'bad');
      return false;
    }
    try {
      // The dialog resolves only after the operator closes it; do not block org loading on it.
      Promise.resolve(openOrgEmployeeDialog(emp.organizationId, emp)).catch(() => {
        toast(t('chat.orgTask.precheck.fixEmployeeUnavailable'), 'bad');
      });
      return true;
    } catch {
      toast(t('chat.orgTask.precheck.fixEmployeeUnavailable'), 'bad');
      return false;
    }
  }

  /**
   * Render the verdict badge, mode chip and check list of a preflight result (sandbox-safe).
   * @param {any} preflight
   */
  function renderChatOrgTaskPrecheckResultHtml(preflight) {
    if (!preflight || typeof preflight !== 'object') {
      return `<div class="chat-org-task-hint" data-precheck-checking="1">${esc(t('chat.orgTask.precheckChecking'))}</div>`;
    }
    const ready = preflight.ready === true;
    let html = '<div class="chat-org-task-precheck-summary">'
      + `<span class="st ${ready ? 'ok' : 'bad'}" data-precheck-verdict="${ready ? 'ready' : 'blocked'}">${esc(t(ready ? 'chat.orgTask.precheckReadyBadge' : 'chat.orgTask.precheckBlockedBadge'))}</span>`
      + `<span class="chat-org-task-precheck-chip ${preflight.mode === 'workspace' ? 'ok' : 'warn'}">${esc(t(preflight.mode === 'workspace' ? 'chat.orgTask.precheckModeWorkspace' : 'chat.orgTask.precheckModeChat'))}</span>`
      + '</div>';
    const checks = Array.isArray(preflight.checks) ? preflight.checks : [];
    html += '<ul class="chat-org-task-precheck-checks">';
    for (const check of checks) {
      if (!check || typeof check !== 'object') continue;
      const severity = check.severity === 'error' ? 'error' : (check.severity === 'warning' ? 'warning' : 'ok');
      const mark = severity === 'error' ? '✕' : (severity === 'warning' ? '!' : '✓');
      html += `<li class="chat-org-task-precheck-check" data-check-id="${esc(String(check.id || ''))}" data-check-severity="${severity}" data-check-code="${esc(String(check.code || ''))}">`
        + `<span class="chat-org-task-precheck-mark" aria-hidden="true">${mark}</span>`
        + `<span class="chat-org-task-precheck-text">${esc(chatOrgTaskPrecheckCheckText(check))}${chatOrgTaskPrecheckCheckFixHtml(check)}</span></li>`;
    }
    html += '</ul>';
    return html;
  }

  /** @param {any[]} employees @param {string} orgId @param {string} empId */
  function renderChatOrgTaskEmployeeOptions(employees, orgId, empId) {
    const ordered = (Array.isArray(employees) ? employees : []).filter(/** @param {any} e */ e => e && e.id).slice().sort((/** @param {any} a @param {any} b */ a, b) => {
      const rank = /** @param {any} e */ (e) => (e.type === 'agent' && (!e.status || e.status === 'active') ? 0 : 1);
      return rank(a) - rank(b);
    });
    let empSeen = false;
    let empOpts = `<option value="">${esc(t('chat.orgTask.precheckNoEmployee'))}</option>`;
    for (const employee of ordered) {
      if (orgId && employee.organizationId && employee.organizationId !== orgId) continue;
      const val = String(employee.id);
      if (val === empId) empSeen = true;
      const typeLabel = employee.type === 'agent' ? t('chat.agent') : t('chat.human');
      const statusSuffix = employee.status && employee.status !== 'active' ? ' · ' + String(employee.status) : '';
      const label = String(employee.name || val) + (employee.staffId ? ' (' + String(employee.staffId) + ')' : '') + ' · ' + typeLabel + statusSuffix;
      empOpts += `<option value="${esc(val)}"${val === empId ? ' selected' : ''}>${esc(label)}</option>`;
    }
    if (empId && !empSeen) empOpts += `<option value="${esc(empId)}" selected>${esc(empId)}</option>`;
    return empOpts;
  }

  /** @param {any[]} repos @param {string} repoVal */
  function renderChatOrgTaskWorkspaceOptions(repos, repoVal) {
    let repoSeen = false;
    let repoOpts = `<option value="">${esc(t('chat.upgrade.workspaceRepoNone'))}</option>`;
    for (const item of (Array.isArray(repos) ? repos : [])) {
      if (!item || !item.repo) continue;
      const val = String(item.repo);
      if (val === repoVal) repoSeen = true;
      repoOpts += `<option value="${esc(val)}"${val === repoVal ? ' selected' : ''} title="${esc(val)}">${esc(item.name || val)}</option>`;
    }
    if (repoVal && !repoSeen) repoOpts += `<option value="${esc(repoVal)}" selected>${esc(repoVal)}</option>`;
    return repoOpts;
  }

  /**
   * Render the inline pre-dispatch preflight + config editor for a pending org task (sandbox-safe, escapes all text).
   * @param {any} task @param {string} [id] @param {any} [preflight] @param {any[]} [employees] @param {any[]} [repos]
   */
  function renderChatOrgTaskPrecheckHtml(task, id, preflight, employees, repos) {
    if (!task || typeof task !== 'object') return '';
    const taskId = String(task.id || id || '');
    if (!taskId) return '';
    const status = task.status ? String(task.status) : 'pending';
    const rawTitle = task.title ? String(task.title) : taskId;
    const payloadObj = task.payload && typeof task.payload === 'object' && !Array.isArray(task.payload) ? task.payload : {};
    const hasChatGoal = typeof payloadObj.goal === 'string' || typeof payloadObj.constraints === 'string' || typeof payloadObj.acceptance === 'string';
    const empId = task.employeeId ? String(task.employeeId) : '';
    const orgId = task.organizationId ? String(task.organizationId) : '';
    const empOpts = renderChatOrgTaskEmployeeOptions(employees || [], orgId, empId);
    const repoVal = task.workspaceBaseRepo ? String(task.workspaceBaseRepo) : '';
    const repoOpts = renderChatOrgTaskWorkspaceOptions(repos || [], repoVal);
    const deadlineMs = typeof payloadObj.deadlineMs === 'number' && payloadObj.deadlineMs > 0 ? payloadObj.deadlineMs : undefined;

    let html = `<div class="chat-org-task-inline-card chat-org-task-precheck-card" data-org-task-precheck-card="${esc(taskId)}">`;
    html += `<div class="chat-org-task-inline-head">`
      + `<span class="st ${esc(chatOrgTaskStatusClass(status))}">${esc(chatOrgTaskStatusLabel(status))}</span>`
      + `<strong class="chat-org-task-inline-title" title="${esc(rawTitle)}">${esc(rawTitle)}</strong>`
      + `<button type="button" class="chat-org-task-inline-close" data-org-task-precheck-close="${esc(taskId)}" aria-label="${esc(t('chat.orgTask.stripInlineClose'))}" title="${esc(t('chat.orgTask.stripInlineClose'))}">×</button>`
      + '</div>';
    html += `<div class="chat-org-task-precheck-result" data-precheck-result>${renderChatOrgTaskPrecheckResultHtml(preflight)}</div>`;
    html += '<div class="chat-org-task-precheck-form" role="group">'
      + `<div class="chat-org-task-precheck-hint chat-org-task-hint">${esc(t('chat.orgTask.precheckEditHint'))}</div>`
      + `<label class="chat-org-task-inline-field chat-org-task-precheck-wide"><b>${esc(t('chat.orgTask.titleField'))}</b><input type="text" data-precheck-field="title" maxlength="200" value="${esc(task.title ? String(task.title) : taskId)}"></label>`
      + `<label class="chat-org-task-inline-field"><b>${esc(t('chat.orgTask.precheckSummaryEmployee'))}</b><select data-precheck-field="employeeId">${empOpts}</select></label>`
      + `<label class="chat-org-task-inline-field"><b>${esc(t('chat.orgTask.precheckSummaryWorkspace'))}</b><select data-precheck-field="workspaceRepo">${repoOpts}</select></label>`
      + `<label class="chat-org-task-inline-field"><b>${esc(t('chat.upgrade.deadline'))}</b><select data-precheck-field="deadlineMinutes">${renderDeadlineMinutesOptions(deadlineMs)}</select></label>`;
    if (hasChatGoal) {
      html += `<label class="chat-org-task-inline-field chat-org-task-precheck-wide"><b>${esc(t('chat.upgrade.goal'))}</b><textarea data-precheck-field="goal" rows="2" maxlength="2000">${esc(typeof payloadObj.goal === 'string' ? payloadObj.goal : '')}</textarea></label>`
        + `<label class="chat-org-task-inline-field chat-org-task-precheck-wide"><b>${esc(t('chat.upgrade.constraints'))}</b><textarea data-precheck-field="constraints" rows="2" maxlength="2000">${esc(typeof payloadObj.constraints === 'string' ? payloadObj.constraints : '')}</textarea></label>`
        + `<label class="chat-org-task-inline-field chat-org-task-precheck-wide"><b>${esc(t('chat.upgrade.acceptance'))}</b><textarea data-precheck-field="acceptance" rows="2" maxlength="2000">${esc(typeof payloadObj.acceptance === 'string' ? payloadObj.acceptance : '')}</textarea></label>`;
    }
    html += '</div>';
    html += '<div class="chat-org-task-error" role="alert" data-precheck-error></div>';
    html += '<div class="chat-org-task-inline-actions">'
      + `<button type="button" class="btn small primary" data-inline-action-btn="1" data-org-task-precheck-save-dispatch="${esc(taskId)}">${esc(t('chat.orgTask.precheckSaveDispatch'))}</button>`
      + `<button type="button" class="btn small" data-inline-action-btn="1" data-org-task-precheck-save="${esc(taskId)}">${esc(t('chat.orgTask.precheckSave'))}</button>`
      + `<button type="button" class="btn small" data-inline-action-btn="1" data-org-task-precheck-preview="${esc(taskId)}">${esc(t('chat.orgTask.precheckPreviewEdit'))}</button>`
      + '</div>';
    html += '</div>';
    return html;
  }

  /** @type {Map<string, any>} */
  const chatOrgTaskSnapshotTimers = new Map();

  /**
   * Push a task snapshot into state, refresh any open task detail hosts and the task strip.
   * @param {any} task @param {string} [taskId] @param {string} [errorMessage]
   */
  function applyChatOrgTaskSnapshot(task, taskId, errorMessage) {
    const id = task && task.id ? String(task.id) : String(taskId || '');
    if (!id) return null;
    if (task && task.id) {
      if (!state.chatOrgTaskDetails) state.chatOrgTaskDetails = {};
      state.chatOrgTaskDetails[id] = task;
    }
    const hosts = document.querySelectorAll('[data-org-task-host]');
    for (const host of hosts) {
      if (!host || host.getAttribute('data-org-task-host') !== id) continue;
      const snapshot = task && task.id ? task : (state.chatOrgTaskDetails ? state.chatOrgTaskDetails[id] : null);
      host.innerHTML = renderChatOrgTaskDetail(snapshot || null, id, errorMessage || '');
    }
    renderChatOrgTaskStrip();
    return task || null;
  }

  /** @param {string} taskId @param {boolean} [silent] */
  async function loadChatOrgTaskSnapshot(taskId, silent) {
    if (!taskId) return null;
    try {
      const task = await api('GET', '/api/v1/org/tasks/' + encodeURIComponent(taskId));
      if (task && task.id) applyChatOrgTaskSnapshot(task);
      return task || null;
    } catch (/** @type {any} */ e) {
      if (!silent) {
        const message = chatOrgTaskErrorText(e, 'chat.orgTask.loadFailed');
        applyChatOrgTaskSnapshot(null, taskId, message);
        toast(message, 'bad');
      }
      return null;
    }
  }

  /** @param {any} task */
  function scheduleChatOrgTaskSnapshotPoll(task) {
    if (!task || !task.id) return;
    const taskId = String(task.id);
    const status = task.status ? String(task.status) : '';
    if (status !== 'running' && status !== 'dispatched' && status !== 'claimed') return;
    if (chatOrgTaskSnapshotTimers.has(taskId)) clearTimeout(chatOrgTaskSnapshotTimers.get(taskId));
    const timer = setTimeout(async () => {
      chatOrgTaskSnapshotTimers.delete(taskId);
      if (!document.querySelector('[data-org-task-host]') && !chatIsTaskGroup(state.chatConversation)) return;
      const next = await loadChatOrgTaskSnapshot(taskId, true);
      if (next) scheduleChatOrgTaskSnapshotPoll(next);
    }, 1500);
    chatOrgTaskSnapshotTimers.set(taskId, timer);
  }

  /** Open an edit-and-retry dialog for a failed or review org task; keeps user input on errors. */
  /** @param {string} taskId @param {string} [mode] */
  const openChatOrgTaskRetryDialog = async (taskId, mode) => {
    const isReviewReject = mode === 'review';
    if (!taskId) return;
    document.querySelectorAll('.dlg-mask.retry-edit-mask').forEach(el => el.remove());
    let task;
    try {
      task = await api('GET', '/api/v1/org/tasks/' + encodeURIComponent(taskId));
    } catch (/** @type {any} */ e) {
      toast(chatOrgTaskErrorText(e), 'bad');
      return;
    }
    if (!task || !task.id || (isReviewReject ? task.status !== 'review' : task.status !== 'failed')) {
      toast(t('chat.orgTask.reviewFailed', { msg: String(task && task.status ? task.status : '') }), 'bad');
      return;
    }
    try { await loadChatUpgradeRepos(); } catch { /* optional repo list */ }
    const taskIdStr = String(task.id);
    const payloadObj = task.payload && typeof task.payload === 'object' && !Array.isArray(task.payload) ? task.payload : {};
    const hasChatGoal = typeof payloadObj.goal === 'string';
    const employees = Array.isArray(state.chatEmployees) ? state.chatEmployees : [];
    const repos = (typeof chatUpgradeReposCache !== 'undefined' && Array.isArray(chatUpgradeReposCache)) ? chatUpgradeReposCache : [];
    const orgId = task.organizationId ? String(task.organizationId) : '';
    const currentEmpId = task.employeeId ? String(task.employeeId) : '';
    const currentRepo = task.workspaceBaseRepo ? String(task.workspaceBaseRepo) : '';
    const retryMask = document.createElement('div');
    retryMask.className = 'dlg-mask retry-edit-mask';
    let html = `<div class="dlg chat-upgrade-create" role="dialog" aria-modal="true" data-retry-dialog="${esc(taskIdStr)}" data-retry-mode="${isReviewReject ? 'review' : 'failed'}">`
      + `<div class="dlg-title">${esc(t(isReviewReject ? 'chat.orgTask.rejectEditTitle' : 'chat.orgTask.retryEditTitle'))}</div>`
      + `<div class="chat-upgrade-field"><b>${esc(t('chat.orgTask.titleField'))}</b><input type="text" data-retry-field="title" maxlength="200" value="${esc(task.title || '')}"></div>`
      + `<label class="chat-upgrade-field"><b>${esc(t('chat.orgTask.precheckSummaryEmployee'))}</b><select data-retry-field="employeeId">${renderChatOrgTaskEmployeeOptions(employees, orgId, currentEmpId)}</select></label>`
      + `<label class="chat-upgrade-field"><b>${esc(t('chat.orgTask.precheckSummaryWorkspace'))}</b><select data-retry-field="workspaceRepo">${renderChatOrgTaskWorkspaceOptions(repos, currentRepo)}</select></label>`;
    if (hasChatGoal) {
      html += `<label class="chat-upgrade-field"><b>${esc(t('chat.upgrade.goal'))}</b><textarea data-retry-field="goal" rows="2">${esc(payloadObj.goal)}</textarea></label>`
        + `<label class="chat-upgrade-field"><b>${esc(t('chat.upgrade.constraints'))}</b><textarea data-retry-field="constraints" rows="2">${esc(typeof payloadObj.constraints === 'string' ? payloadObj.constraints : '')}</textarea></label>`
        + `<label class="chat-upgrade-field"><b>${esc(t('chat.upgrade.acceptance'))}</b><textarea data-retry-field="acceptance" rows="2">${esc(typeof payloadObj.acceptance === 'string' ? payloadObj.acceptance : '')}</textarea></label>`;
    }
    const deadlineMs = typeof payloadObj.deadlineMs === 'number' && payloadObj.deadlineMs > 0 ? payloadObj.deadlineMs : undefined;
    html += `<label class="chat-upgrade-field"><b>${esc(t('chat.upgrade.deadline'))}</b><select data-retry-field="deadlineMinutes">${renderDeadlineMinutesOptions(deadlineMs)}</select></label>`
      + `<label class="chat-upgrade-field"><b>${esc(t('chat.orgTask.retryFeedback'))}</b><textarea data-retry-field="feedback" rows="2" maxlength="2000"></textarea></label>`
      + `<div class="chat-org-task-hint">${esc(t('chat.orgTask.retryFeedbackHint'))}</div>`
      + `<div class="chat-org-task-hint">${esc(t(isReviewReject ? 'chat.orgTask.rejectEditHint' : 'chat.orgTask.retryEditHint'))}</div>`
      + `<div class="chat-org-task-hint">${esc(t('chat.orgTask.retryPrecheckHint'))}</div>`
      + `<div class="chat-upgrade-precheck" data-retry-precheck-box>${renderChatOrgTaskPrecheckResultHtml(null)}</div>`
      + '<div class="chat-org-task-error" role="alert" data-retry-error></div>'
      + `<div class="chat-upgrade-actions"><button type="button" class="btn" data-retry-preflight>${esc(t('chat.upgrade.precheck'))}</button>`
      + `<button type="button" class="btn primary" data-retry-submit>${esc(t(isReviewReject ? 'chat.orgTask.rejectSubmit' : 'chat.orgTask.retrySubmit'))}</button>`
      + (isReviewReject ? `<button type="button" class="btn" data-retry-original>${esc(t('chat.orgTask.rejectOriginal'))}</button>` : '')
      + `<button type="button" class="btn" data-retry-close>${esc(t('dlg.cancel'))}</button></div>`
      + '</div>';
    retryMask.innerHTML = html;
    const fieldVal = (/** @type {string} */ name) => {
      const el = retryMask.querySelector(`[data-retry-field="${name}"]`);
      return el && 'value' in el ? String(el.value || '').trim() : '';
    };
    const errBox = /** @type {HTMLElement | null} */ (retryMask.querySelector('[data-retry-error]'));
    const setRetryError = (/** @type {string} */ msg) => { if (errBox) errBox.textContent = msg || ''; };
    let retryPrecheckSeq = 0;
    let retryPrecheckKey = '';
    /** @type {any} */
    let retryPrecheckResult = null;
    let retryPrecheckError = '';
    let retryPrecheckLoading = false;
    /** @type {Promise<any> | null} */
    let retryPrecheckPromise = null;
    const renderRetryPrecheckBox = () => {
      const box = retryMask.querySelector('[data-retry-precheck-box]');
      if (!box) return;
      if (retryPrecheckLoading) {
        box.innerHTML = `<div class="chat-org-task-hint">${esc(t('chat.orgTask.precheckChecking'))}</div>`;
        return;
      }
      if (retryPrecheckError) {
        box.innerHTML = `<div class="chat-org-task-error" role="alert">${esc(retryPrecheckError)}</div>`;
        return;
      }
      if (retryPrecheckResult) {
        const ready = retryPrecheckResult.ready === true;
        box.innerHTML = `<div class="chat-upgrade-precheck-result" data-retry-precheck-verdict="${ready ? 'ready' : 'blocked'}">`
          + `${renderChatOrgTaskPrecheckResultHtml(retryPrecheckResult)}`
          + `<div class="chat-org-task-hint">${esc(t(ready ? 'chat.upgrade.precheckReady' : 'chat.upgrade.precheckBlocked'))}</div>`
          + '</div>';
        return;
      }
      box.innerHTML = `<div class="chat-org-task-hint">${esc(t('chat.orgTask.retryPrecheckHint'))}</div>`;
    };
    const readRetryPatch = () => {
      const titleVal = fieldVal('title');
      const goalVal = fieldVal('goal');
      const constraintsVal = fieldVal('constraints');
      const acceptanceVal = fieldVal('acceptance');
      if (!titleVal || (hasChatGoal && (!goalVal || !constraintsVal || !acceptanceVal))) {
        return { error: t(hasChatGoal ? 'chat.orgTask.retryNeedFields' : 'chat.orgTask.titleField'), patch: null };
      }
      const empVal = fieldVal('employeeId');
      if (!empVal) return { error: t('chat.orgTask.precheck.msg.EMPLOYEE_REQUIRED'), patch: null };
      /** @type {Record<string, any>} */
      const patch = { title: titleVal };
      if (hasChatGoal) { patch.goal = goalVal; patch.constraints = constraintsVal; patch.acceptance = acceptanceVal; }
      const dl = fieldVal('deadlineMinutes');
      patch.deadlineMs = dl ? Number(dl) * 60000 : null;
      if (empVal !== currentEmpId) patch.employeeId = empVal;
      const repoVal = fieldVal('workspaceRepo');
      if (repoVal !== currentRepo) patch.workspaceBaseRepo = repoVal || null;
      const feedbackVal = fieldVal('feedback');
      if (feedbackVal) patch.feedback = feedbackVal;
      return { error: '', patch };
    };
    const ensureRetryPreflight = async (/** @type {{ force?: boolean }} */ opts) => {
      const force = !!(opts && opts.force);
      const { patch } = readRetryPatch();
      if (!patch) {
        retryPrecheckSeq += 1;
        retryPrecheckPromise = null;
        retryPrecheckLoading = false;
        retryPrecheckResult = null;
        retryPrecheckError = '';
        retryPrecheckKey = '';
        renderRetryPrecheckBox();
        return null;
      }
      const key = JSON.stringify(patch);
      if (!force && key === retryPrecheckKey) {
        if (retryPrecheckPromise) return retryPrecheckPromise;
        if (retryPrecheckResult || retryPrecheckError) return retryPrecheckResult;
      }
      const seq = ++retryPrecheckSeq;
      retryPrecheckKey = key;
      retryPrecheckResult = null;
      retryPrecheckError = '';
      retryPrecheckLoading = true;
      renderRetryPrecheckBox();
      const promise = api('POST', '/api/v1/org/tasks/' + encodeURIComponent(taskIdStr) + '/preflight', { retry: true, patch })
        .then((/** @type {any} */ result) => {
          if (seq !== retryPrecheckSeq) return null;
          if (!result || typeof result.ready !== 'boolean') throw new Error('invalid preflight response');
          retryPrecheckResult = result;
          retryPrecheckLoading = false;
          renderRetryPrecheckBox();
          return result;
        })
        .catch((/** @type {any} */ e) => {
          if (seq !== retryPrecheckSeq) return null;
          const raw = e && e.body && e.body.message ? String(e.body.message) : (e && e.message ? String(e.message) : String(e));
          retryPrecheckError = t('chat.upgrade.precheckFailed', { msg: raw });
          retryPrecheckLoading = false;
          renderRetryPrecheckBox();
          return null;
        })
        .finally(() => { if (seq === retryPrecheckSeq) retryPrecheckPromise = null; });
      retryPrecheckPromise = promise;
      return promise;
    };
    const closeRetryDialog = () => {
      retryPrecheckSeq += 1;
      retryPrecheckPromise = null;
      window.removeEventListener('keydown', onRetryKey, true);
      if (retryMask.parentNode) retryMask.parentNode.removeChild(retryMask);
    };
    const applyReturnedTask = async (/** @type {any} */ result) => {
      closeRetryDialog();
      const returned = result && result.task && result.task.id ? result.task : null;
      toast(t(isReviewReject ? 'chat.orgTask.rejectedRerunning' : 'chat.orgTask.retried'), 'ok');
      if (returned) {
        applyChatOrgTaskSnapshot(returned);
        scheduleChatOrgTaskSnapshotPoll(returned);
      } else {
        const loaded = await loadChatOrgTaskSnapshot(taskIdStr, false);
        if (loaded) scheduleChatOrgTaskSnapshotPoll(loaded);
      }
    };
    /** @param {KeyboardEvent} ev */
    const onRetryKey = (ev) => { if (ev.key === 'Escape' && !document.querySelector('.dlg-mask.confirm-mask')) closeRetryDialog(); };
    retryMask.addEventListener('change', (/** @type {any} */ ev) => {
      const tgt = ev && ev.target;
      if (!tgt || !tgt.matches || !tgt.matches('[data-retry-field]')) return;
      void ensureRetryPreflight({});
    });
    retryMask.addEventListener('click', async (ev) => {
      const tgt = /** @type {any} */ (ev.target);
      if (!tgt || !tgt.closest) return;
      if (ev.target === retryMask || tgt.closest('[data-retry-close]')) { closeRetryDialog(); return; }
      const retryFixTask = tgt.closest('[data-precheck-fix-task]');
      if (retryFixTask) {
        closeRetryDialog();
        await openChatOrgTaskPrecheckFixTask(retryFixTask.getAttribute('data-precheck-fix-task') || '');
        return;
      }
      const retryFixEmployee = tgt.closest('[data-precheck-fix-employee]');
      if (retryFixEmployee) {
        const empId = retryFixEmployee.getAttribute('data-precheck-fix-employee') || '';
        const empOrg = retryFixEmployee.getAttribute('data-precheck-fix-employee-org') || '';
        closeRetryDialog();
        await openChatOrgTaskPrecheckFixEmployee(empId, empOrg);
        return;
      }
      const preflightBtn = tgt.closest('[data-retry-preflight]');
      if (preflightBtn) {
        preflightBtn.disabled = true;
        setRetryError('');
        await ensureRetryPreflight({ force: true });
        if (preflightBtn.isConnected) preflightBtn.disabled = false;
        return;
      }
      const originalBtn = tgt.closest('[data-retry-original]');
      if (originalBtn) {
        if (!(await confirmDialog({ body: t('chat.orgTask.reviewRejectConfirm'), danger: true }))) return;
        originalBtn.disabled = true;
        const submitBtnOrig = /** @type {HTMLButtonElement | null} */ (retryMask.querySelector('[data-retry-submit]'));
        if (submitBtnOrig) submitBtnOrig.disabled = true;
        setRetryError('');
        try {
          const result = await api('POST', '/api/v1/org/tasks/' + encodeURIComponent(taskIdStr) + '/dispatch', { retry: true });
          await applyReturnedTask(result);
        } catch (/** @type {any} */ e) {
          const blocked = e && e.body && e.body.details && e.body.details.preflight && typeof e.body.details.preflight.ready === 'boolean' ? e.body.details.preflight : null;
          if (blocked) {
            retryPrecheckResult = blocked;
            retryPrecheckError = '';
            retryPrecheckLoading = false;
            retryPrecheckKey = '';
            renderRetryPrecheckBox();
            setRetryError(t('chat.upgrade.precheckBlocked'));
            toast(t('chat.orgTask.precheckBlockedToast'), 'bad');
          } else {
            setRetryError(chatOrgTaskErrorText(e));
          }
          if (originalBtn.isConnected) originalBtn.disabled = false;
          if (submitBtnOrig && submitBtnOrig.isConnected) submitBtnOrig.disabled = false;
        }
        return;
      }
      const submitBtn = tgt.closest('[data-retry-submit]');
      if (!submitBtn) return;
      const { patch, error } = readRetryPatch();
      if (!patch) {
        setRetryError(error);
        return;
      }
      submitBtn.disabled = true;
      setRetryError('');
      const preflight = await ensureRetryPreflight({ force: true });
      if (!preflight || preflight.ready !== true) {
        if (submitBtn.isConnected) submitBtn.disabled = false;
        if (preflight) {
          setRetryError(t('chat.upgrade.precheckBlocked'));
          toast(t('chat.orgTask.precheckBlockedToast'), 'bad');
        } else if (retryPrecheckError) {
          setRetryError(retryPrecheckError);
          toast(retryPrecheckError, 'bad');
        }
        return;
      }
      try {
        const result = await api('POST', '/api/v1/org/tasks/' + encodeURIComponent(taskIdStr) + '/dispatch', { retry: true, patch });
        await applyReturnedTask(result);
      } catch (/** @type {any} */ e) {
        const blocked = e && e.body && e.body.details && e.body.details.preflight && typeof e.body.details.preflight.ready === 'boolean' ? e.body.details.preflight : null;
        if (blocked) {
          retryPrecheckResult = blocked;
          retryPrecheckError = '';
          retryPrecheckLoading = false;
          retryPrecheckKey = JSON.stringify(patch);
          renderRetryPrecheckBox();
          setRetryError(t('chat.upgrade.precheckBlocked'));
          toast(t('chat.orgTask.precheckBlockedToast'), 'bad');
        } else {
          setRetryError(chatOrgTaskErrorText(e));
        }
        if (submitBtn.isConnected) submitBtn.disabled = false;
      }
    });
    document.body.appendChild(retryMask);
    window.addEventListener('keydown', onRetryKey, true);
    const firstInput = retryMask.querySelector('[data-retry-field="title"]');
    if (firstInput && typeof firstInput.focus === 'function') firstInput.focus();
    void ensureRetryPreflight({});
  };
  async function openChatGroupDialog() {
    loadChatUpgradeRepos().then(() => { try { populateChatUpgradeWorkspaceSelects(); } catch { /* dialog closed */ } }).catch(() => {});
    const openOpts = (arguments[0] && typeof arguments[0] === 'object') ? arguments[0] : {};
    const focusUpgrades = arguments.length > 0 && (typeof arguments[0] === 'object' ? !!openOpts.upgrades : !!arguments[0]);
    const focusTaskId = openOpts.taskId ? String(openOpts.taskId) : '';
    let focusTaskFlashed = false;
    const conversationId = state.chatConversationId;
    if (!conversationId || !chatIsTaskGroup(state.chatConversation)) return;
    closeChatGroupDialogs();
    const mask = document.createElement('div');
    mask.className = 'dlg-mask chat-group-mask';
    mask.innerHTML = '<div class="dlg chat-group-dlg" role="dialog" aria-modal="true" aria-labelledby="chatGroupDlgTitle">'
      + '<div class="dlg-title" id="chatGroupDlgTitle"></div>'
      + '<div class="dlg-body"></div>'
      + '<div class="dlg-actions"><button type="button" class="btn" data-group-close></button></div>'
      + '</div>';
    document.body.appendChild(mask);
    /** @type {Map<string, any>} */
    const chatOrgTaskTimers = new Map();
    const close = () => {
      for (const timer of chatOrgTaskTimers.values()) clearTimeout(timer);
      chatOrgTaskTimers.clear();
      document.querySelectorAll('.dlg-mask.retry-edit-mask').forEach(el => el.remove());
      if (mask.parentNode) mask.parentNode.removeChild(mask);
    };
    const body = mask.querySelector('.dlg-body');
    const closeBtn = mask.querySelector('[data-group-close]');
    if (closeBtn) closeBtn.textContent = t('common.close');
    /** @param {any} task */
    const updateChatOrgTaskHost = (task) => {
      if (!task || !task.id || !mask.isConnected) return;
      const taskId = String(task.id);
      state.chatOrgTaskDetails = state.chatOrgTaskDetails || {};
      state.chatOrgTaskDetails[taskId] = task;
      const hosts = mask.querySelectorAll('[data-org-task-host]');
      for (const host of hosts) {
        if (host.getAttribute('data-org-task-host') === taskId) host.innerHTML = renderChatOrgTaskDetail(task, taskId);
      }
    };
    /** @param {string} taskId @param {string} message */
    const updateChatOrgTaskHostError = (taskId, message) => {
      if (!taskId || !mask.isConnected) return;
      const hosts = mask.querySelectorAll('[data-org-task-host]');
      const cached = state.chatOrgTaskDetails ? state.chatOrgTaskDetails[taskId] : null;
      for (const host of hosts) {
        if (host.getAttribute('data-org-task-host') === taskId) host.innerHTML = renderChatOrgTaskDetail(cached || null, taskId, message);
      }
    };

    /** @param {string} taskId @param {boolean} [silent] */
    const loadChatOrgTaskIntoDialog = async (taskId, silent) => {
      if (!taskId) return null;
      try {
        const task = await api('GET', '/api/v1/org/tasks/' + encodeURIComponent(taskId));
        if (task && task.id) {
          if (state.chatOrgTaskDetails) state.chatOrgTaskDetails[String(task.id)] = task;
          updateChatOrgTaskHost(task);
        }
        return task || null;
      } catch (/** @type {any} */ e) {
        if (!silent) {
          const message = chatOrgTaskErrorText(e, 'chat.orgTask.loadFailed');
          updateChatOrgTaskHostError(taskId, message);
          toast(message, 'bad');
        }
        return null;
      }
    };
    /** @param {any} task */
    const scheduleChatOrgTaskPoll = (task) => {
      if (!task || !task.id) return;
      const taskId = String(task.id);
      const status = task.status ? String(task.status) : '';
      if (status !== 'running' && status !== 'dispatched' && status !== 'claimed') return;
      if (chatOrgTaskTimers.has(taskId)) clearTimeout(chatOrgTaskTimers.get(taskId));
      const timer = setTimeout(async () => {
        chatOrgTaskTimers.delete(taskId);
        if (!mask.isConnected) return;
        const next = await loadChatOrgTaskIntoDialog(taskId, true);
        if (next) scheduleChatOrgTaskPoll(next);
      }, 1500);
      chatOrgTaskTimers.set(taskId, timer);
    };
    const loadChatOrgTaskLinks = () => {
      const conv = state.chatConversation;
      const links = conv && Array.isArray(conv.links) ? conv.links : [];
      for (const link of links) {
        if (!link || link.kind !== 'org_task' || !link.objectId) continue;
        const taskId = String(link.objectId);
        const cached = state.chatOrgTaskDetails ? state.chatOrgTaskDetails[taskId] : null;
        if (cached) scheduleChatOrgTaskPoll(cached);
        void loadChatOrgTaskIntoDialog(taskId, true);
      }
    };
    const findUpgradePrecheckBox = (/** @type {string} */ upgradeId) => {
      const boxes = mask.querySelectorAll('[data-upgrade-precheck-box]');
      for (const box of boxes) {
        if (box.getAttribute('data-upgrade-precheck-box') === String(upgradeId)) return box;
      }
      return null;
    };
    const upgradePrecheckRootForm = (/** @type {string} */ upgradeId) => {
      if (String(upgradeId) === 'create') {
        return chatUpgradeExecutionFormFrom(mask.querySelector('[data-upgrade-create]'));
      }
      const cards = mask.querySelectorAll('[data-upgrade-card]');
      for (const card of cards) {
        if (card.getAttribute('data-upgrade-card') === String(upgradeId)) return chatUpgradeExecutionFormFrom(card);
      }
      return null;
    };
    const refreshUpgradePrecheckBox = (/** @type {string} */ upgradeId, /** @type {any} */ fallbackForm) => {
      const box = findUpgradePrecheckBox(upgradeId);
      if (!box) return;
      const form = fallbackForm !== undefined ? fallbackForm : upgradePrecheckRootForm(upgradeId);
      const html = renderChatUpgradePrecheckHtml(String(upgradeId), form);
      if (box.innerHTML !== html) box.innerHTML = html;
    };
    /**
     * Ask the conversation-level draft preflight endpoint about an execution
     * form. Caches by form signature so auto-change checks do not duplicate
     * requests; confirmation paths pass { force: true } for a fresh verdict.
     * @param {string} upgradeId @param {any} form @param {{ force?: boolean }} [opts]
     */
    const preflightUpgradeForm = async (upgradeId, form, opts) => {
      const id = String(upgradeId || '');
      if (!id || !form) return null;
      const options = opts || {};
      const key = chatUpgradePrecheckKey(form);
      if (!state.chatUpgradePrechecks) state.chatUpgradePrechecks = {};
      const cached = state.chatUpgradePrechecks[id];
      if (!options.force && cached && cached.key === key && (cached.status === 'ready' || cached.status === 'error')) return cached;
      state.chatUpgradePrechecks[id] = { key, status: 'loading' };
      refreshUpgradePrecheckBox(id, form);
      try {
        const result = await principalApi('POST', `/api/v1/chat/conversations/${encodeURIComponent(conversationId)}/execution-preflight`, form);
        const preflight = result && result.preflight && typeof result.preflight.ready === 'boolean' ? result.preflight : null;
        if (!preflight) throw new Error('invalid preflight response');
        state.chatUpgradePrechecks[id] = { key, status: 'ready', preflight };
        refreshUpgradePrecheckBox(id, form);
        return state.chatUpgradePrechecks[id];
      } catch (/** @type {any} */ e) {
        const message = e && e.body && e.body.message ? String(e.body.message) : (e && e.message ? String(e.message) : String(e));
        state.chatUpgradePrechecks[id] = { key, status: 'error', message };
        refreshUpgradePrecheckBox(id, form);
        return state.chatUpgradePrechecks[id];
      }
    };
    const ensureUpgradePrechecks = () => {
      const conv = state.chatConversation;
      if (!conv || conv.id !== conversationId || !chatIsTaskGroup(conv)) return;
      const upgrades = Array.isArray(conv.upgrades) ? conv.upgrades : [];
      for (const up of upgrades) {
        if (!up || up.kind !== 'execution' || (up.status !== 'requested' && up.status !== 'failed')) continue;
        const id = String(up.id || '');
        if (!id) continue;
        const form = chatUpgradeExecutionFormFromFields(up.execution);
        if (!form) continue;
        if (chatUpgradePrecheckEntry(id, form)) continue;
        void preflightUpgradeForm(id, form, {});
      }
    };
    const renderInfo = () => {
      if (!mask.isConnected) return;
      const conv = state.chatConversation;
      if (!chatIsTaskGroup(conv) || conv.id !== conversationId) { close(); return; }
      const titleEl = mask.querySelector('#chatGroupDlgTitle');
      if (titleEl) titleEl.textContent = t('chat.groupInfoTitle');
      if (closeBtn) closeBtn.textContent = t('common.close');
      const anchor = conv.anchor || null;
      const isOwner = chatTaskGroupOwner(conv);
      const principalId = chatPrincipalId();
      const activeMembers = chatTaskGroupMembers(conv).filter(/** @param {any} [member] */ member => member && member.state === 'active');
      const turns = chatTaskGroupTurns(conversationId);
      let html = '<section class="chat-group-section" data-group-section="anchor">'
        + `<h4>${esc(t('chat.groupAnchorSection'))}</h4>`;
      if (anchor) {
        html += `<div class="chat-group-anchor-title-line"><span class="chat-group-badge">${esc(t('chat.anchor.' + anchor.kind))}</span>`
          + `<strong>${esc(anchor.title || anchor.objectId || '')}</strong>`
          + (anchor.status ? `<span class="chat-group-badge">${esc(anchor.status)}</span>` : '')
          + `</div>`;
        if (anchor.description) html += `<div class="chat-group-field"><b>${esc(t('chat.anchorDescription'))}</b><br>${esc(anchor.description)}</div>`;
        if (anchor.acceptance) html += `<div class="chat-group-field"><b>${esc(t('chat.anchorAcceptance'))}</b><br>${esc(anchor.acceptance)}</div>`;
        if (anchor.constraints) html += `<div class="chat-group-field"><b>${esc(t('chat.anchorConstraints'))}</b><br>${esc(anchor.constraints)}</div>`;
      } else {
        html += `<div class="chat-group-field">${esc(t('chat.noAnchor'))}</div>`;
      }
      html += '</section>';
      html += `<section class="chat-group-section" data-group-section="members"><h4>${esc(t('chat.groupMembersSection'))}</h4>`
        + '<div class="chat-group-member-list">';
      for (const member of activeMembers) {
        const info = chatMemberInfo(member);
        const activeTurn = turns.find(/** @param {any} [turn] */ turn => turn.employeeId === info.id && (turn.status === 'running' || turn.status === 'queued'));
        const statusLabel = activeTurn
          ? t(activeTurn.status === 'queued' ? 'chat.agentQueued' : 'chat.agentRunning')
          : (info.type === 'agent' ? t('chat.agentIdle') : '');
        const roleLabel = info.role === 'owner' ? t('chat.groupOwner') : (info.role === 'agent' ? t('chat.agent') : t('chat.groupMember'));
        const typeLabel = info.type === 'agent' ? t('chat.agent') : t('chat.human');
        const isSelfOwner = member.role === 'owner' && !!info.principalId && info.principalId === principalId;
        const metaParts = Array.from(new Set([roleLabel, typeLabel, info.staffId].filter(Boolean)));
        html += `<div class="chat-group-member" data-group-member="${esc(info.id)}">`
          + `<span class="chat-agent-avatar" aria-hidden="true">${esc(chatEmployeeInitial(info.name))}</span>`
          + `<div class="chat-group-member-main"><span class="chat-group-member-name">${esc(info.name)}</span>`
          + `<span class="chat-group-member-meta">${esc(metaParts.join(' · '))}</span></div>`
          + '<div class="chat-group-member-side">';
        if (statusLabel) html += `<span class="chat-group-badge ${activeTurn ? activeTurn.status : 'idle'}">${esc(statusLabel)}</span>`;
        if (info.type === 'agent') {
          if (isOwner) {
            html += `<select data-group-policy="${esc(info.id)}" aria-label="${esc(t('chat.groupPolicyLabel'))}">`
              + ['manual', 'mention', 'reply'].map(/** @param {string} [policy] */ policy =>
                `<option value="${policy}"${info.policy === policy ? ' selected' : ''}>${esc(chatPolicyLabel(policy))}</option>`).join('')
              + '</select>'
              + `<button type="button" class="btn small" data-group-trigger="${esc(info.id)}">${esc(t('chat.agentTrigger'))}</button>`;
          } else {
            html += `<span class="chat-group-badge">${esc(chatPolicyLabel(info.policy || 'manual'))}</span>`;
          }
        }
        if (isOwner && !isSelfOwner) {
          html += `<button type="button" class="btn small danger" data-group-remove="${esc(info.id)}">${esc(t('chat.groupRemove'))}</button>`;
        }
        html += '</div></div>';
      }
      html += '</div>';
      if (isOwner) {
        const orgId = conv.organizationId || (anchor && anchor.organizationId) || '';
        const activeIds = new Set(activeMembers.map(/** @param {any} [member] */ member => member.employeeId));
        const available = (state.chatEmployees || []).filter(/** @param {any} [employee] */ employee =>
          employee && !activeIds.has(employee.id) && (!orgId || !employee.organizationId || employee.organizationId === orgId));
        html += `<h4>${esc(t('chat.groupAddMember'))}</h4>`;
        if (available.length) {
          html += '<div class="chat-group-add"><select data-group-add-employee aria-label="' + esc(t('chat.groupAddMember')) + '">'
            + available.map(/** @param {any} [employee] */ employee =>
              `<option value="${esc(employee.id)}">${esc(employee.name || employee.id)}${employee.staffId ? ' (' + esc(employee.staffId) + ')' : ''} · ${esc(employee.type === 'agent' ? t('chat.agent') : t('chat.human'))}</option>`).join('')
            + '</select><select data-group-add-policy aria-label="' + esc(t('chat.groupPolicyLabel')) + '">'
            + ['mention', 'manual', 'reply'].map(/** @param {string} [policy] */ policy =>
              `<option value="${policy}">${esc(chatPolicyLabel(policy))}</option>`).join('')
            + '</select>'
            + `<button type="button" class="btn small" data-group-add>${esc(t('chat.groupAdd'))}</button></div>`;
        } else {
          html += `<div class="chat-group-field">${esc(t('chat.groupNoAvailable'))}</div>`;
        }
      }
      html += '<div class="chat-group-error" role="alert" data-group-error></div></section>';
      /** @type {Record<string, any>} */
      const orgTasks = {};
      const dialogLinks = Array.isArray(conv.links) ? conv.links : [];
      for (const link of dialogLinks) {
        if (!link || link.kind !== 'org_task' || !link.objectId) continue;
        const cached = state.chatOrgTaskDetails ? state.chatOrgTaskDetails[String(link.objectId)] : null;
        if (cached) orgTasks[String(link.objectId)] = cached;
      }
      html += renderChatUpgradeSection(conv, { isOwner, messages: state.chatMessages || [], members: activeMembers, orgTasks });
      body.innerHTML = html;
      loadChatOrgTaskLinks();
      ensureUpgradePrechecks();
      const addSel = body.querySelector('[data-group-add-employee]');
      const addPolicy = body.querySelector('[data-group-add-policy]');
      if (addSel && addPolicy) {
        const syncAddPolicy = () => {
          const emp = chatEmployeeById(addSel.value);
          const isAgent = !!(emp && emp.type === 'agent');
          addPolicy.hidden = !isAgent;
          addPolicy.disabled = !isAgent;
        };
        addSel.addEventListener('change', syncAddPolicy);
        syncAddPolicy();
      }
    };

    mask.addEventListener('click', async (ev) => {
      const target = ev.target;
      if (target === mask) { close(); return; }
      if (!target || !target.closest) return;
      if (target.closest('[data-group-close]')) { close(); return; }
      const errorEl = mask.querySelector('[data-group-error]');
      const setError = /** @param {string} message */ (message) => { if (errorEl) errorEl.textContent = message || ''; };
      const taskDispatchBtn = /** @type {any} */ (target.closest('[data-org-task-dispatch]'));
      const taskRetryBtn = /** @type {any} */ (target.closest('[data-org-task-retry]'));
      const taskRetryEditBtn = /** @type {any} */ (target.closest('[data-org-task-retry-edit]'));
      if (taskRetryEditBtn) {
        const editTaskId = taskRetryEditBtn.getAttribute('data-org-task-retry-edit') || '';
        if (editTaskId) void openChatOrgTaskRetryDialog(editTaskId);
        return;
      }
      const taskPrecheckBtn = /** @type {any} */ (target.closest('[data-org-task-precheck]'));
      if (taskPrecheckBtn) {
        const precheckTaskId = taskPrecheckBtn.getAttribute('data-org-task-precheck') || '';
        if (precheckTaskId) {
          close();
          await handleChatOrgTaskPrecheckAction('open', precheckTaskId);
        }
        return;
      }
      if (taskDispatchBtn || taskRetryBtn) {
        const retry = !!taskRetryBtn;
        const taskId = (retry
          ? taskRetryBtn.getAttribute('data-org-task-retry')
          : taskDispatchBtn.getAttribute('data-org-task-dispatch')) || '';
        if (!taskId) return;
        (retry ? taskRetryBtn : taskDispatchBtn).disabled = true;
        try {
          const payload = retry ? { retry: true } : {};
          const result = await api('POST', '/api/v1/org/tasks/' + encodeURIComponent(taskId) + '/dispatch', payload);
          const task = result && result.task && result.task.id ? result.task : (result && result.id ? result : null);
          const doneKey = retry ? 'chat.orgTask.retried' : 'chat.orgTask.dispatched';
          if (task) {
            updateChatOrgTaskHost(task);
            toast(t(doneKey), 'ok');
            scheduleChatOrgTaskPoll(task);
          } else {
            toast(t(doneKey), 'ok');
            const loaded = await loadChatOrgTaskIntoDialog(taskId, false);
            if (loaded) scheduleChatOrgTaskPoll(loaded);
          }
        } catch (/** @type {any} */ e) {
          const message = chatOrgTaskErrorText(e);
          updateChatOrgTaskHostError(taskId, message);
          const blockedPreflight = e && e.body && e.body.details && e.body.details.preflight && typeof e.body.details.preflight.ready === 'boolean' ? e.body.details.preflight : null;
          if (blockedPreflight) {
            if (!state.chatOrgTaskPrecheckCache) state.chatOrgTaskPrecheckCache = {};
            state.chatOrgTaskPrecheckCache[String(taskId)] = blockedPreflight;
          }
          if (retry && blockedPreflight && blockedPreflight.status === 'failed') {
            toast(t('chat.orgTask.precheckBlockedToast'), 'bad');
            void openChatOrgTaskRetryDialog(taskId);
          } else {
            toast(message, 'bad');
          }
        }
        return;
      }
      const taskSourceBtn = target.closest('[data-org-task-source-msg]');
      if (taskSourceBtn) {
        const messageId = taskSourceBtn.getAttribute('data-org-task-source-msg') || '';
        const convId = taskSourceBtn.getAttribute('data-org-task-source-conv') || '';
        if (!messageId) return;
        close();
        if (convId && convId !== state.chatConversationId) {
          await openChatSearchHit({ id: messageId, conversationId: convId });
        } else {
          await jumpToChatMessage(messageId);
        }
        return;
      }
      const taskCancelBtn = /** @type {any} */ (target.closest('[data-org-task-cancel]'));
      if (taskCancelBtn) {
        const taskId = taskCancelBtn.getAttribute('data-org-task-cancel') || '';
        if (!taskId) return;
        if (!(await confirmDialog({ body: t('chat.orgTask.cancelConfirm'), danger: true }))) return;
        taskCancelBtn.disabled = true;
        try {
          const result = await api('POST', '/api/v1/org/tasks/' + encodeURIComponent(taskId) + '/cancel', {});
          const task = result && result.task && result.task.id ? result.task : (result && result.id ? result : null);
          if (task) {
            updateChatOrgTaskHost(task);
            toast(t('chat.orgTask.cancelled'), 'ok');
          } else {
            const loaded = await loadChatOrgTaskIntoDialog(taskId, false);
            if (loaded) updateChatOrgTaskHost(loaded);
            toast(t('chat.orgTask.cancelled'), 'ok');
          }
        } catch (/** @type {any} */ e) {
          const message = chatOrgTaskErrorText(e, 'chat.orgTask.cancelFailed');
          toast(message, 'bad');
          updateChatOrgTaskHostError(taskId, message);
        }
        return;
      }
      const taskReviewAcceptBtn = target.closest('[data-org-task-review-accept]');
      const taskReviewRejectBtn = target.closest('[data-org-task-review-reject]');
      if (taskReviewRejectBtn) {
        const rejectTaskId = taskReviewRejectBtn.getAttribute('data-org-task-review-reject') || '';
        if (rejectTaskId) void openChatOrgTaskRetryDialog(rejectTaskId, 'review');
        return;
      }
      if (taskReviewAcceptBtn) {
        const taskId = taskReviewAcceptBtn.getAttribute('data-org-task-review-accept') || '';
        if (!taskId) return;
        if (!(await confirmDialog({ body: t('chat.orgTask.reviewAcceptConfirm'), danger: false }))) return;
        const btn = /** @type {any} */ (taskReviewAcceptBtn);
        btn.disabled = true;
        try {
          const result = await api('POST', '/api/v1/org/tasks/' + encodeURIComponent(taskId) + '/review/accept', {});
          const task = result && result.task && result.task.id ? result.task : (result && result.id ? result : null);
          if (task) {
            updateChatOrgTaskHost(task);
            toast(t('chat.orgTask.reviewAccepted'), 'ok');
          } else {
            const loaded = await loadChatOrgTaskIntoDialog(taskId, false);
            if (loaded) updateChatOrgTaskHost(loaded);
            toast(t('chat.orgTask.reviewAccepted'), 'ok');
          }
          await loadChatOrgTaskLinks();
        } catch (/** @type {any} */ e) {
          const message = chatOrgTaskErrorText(e, 'chat.orgTask.reviewFailed');
          toast(message, 'bad');
          updateChatOrgTaskHostError(taskId, message);
          btn.disabled = false;
        }
        return;
      }
      const taskRefreshBtn = /** @type {any} */ (target.closest('[data-org-task-refresh]'));
      if (taskRefreshBtn) {
        const taskId = taskRefreshBtn.getAttribute('data-org-task-refresh') || '';
        if (!taskId) return;
        taskRefreshBtn.disabled = true;
        const task = await loadChatOrgTaskIntoDialog(taskId, false);
        if (task) scheduleChatOrgTaskPoll(task);
        return;
      }
      const groupFixTask = target.closest('[data-precheck-fix-task]');
      if (groupFixTask) {
        const depId = groupFixTask.getAttribute('data-precheck-fix-task') || '';
        close();
        await openChatOrgTaskPrecheckFixTask(depId);
        return;
      }
      const groupFixEmployee = target.closest('[data-precheck-fix-employee]');
      if (groupFixEmployee) {
        const empId = groupFixEmployee.getAttribute('data-precheck-fix-employee') || '';
        const empOrg = groupFixEmployee.getAttribute('data-precheck-fix-employee-org') || '';
        close();
        await openChatOrgTaskPrecheckFixEmployee(empId, empOrg);
        return;
      }
      const sourceJump = target.closest('[data-upgrade-source-id]');
      if (sourceJump) {
        const messageId = sourceJump.getAttribute('data-upgrade-source-id');
        if (messageId) { close(); void jumpToChatMessage(messageId); }
        return;
      }
      /** @param {any} root @param {string} name */
      const upgradeFieldValue = (root, name) => {
        const el = root && root.querySelector ? root.querySelector(`[data-upgrade-field="${name}"]`) : null;
        return el ? String(el.value || '').trim() : '';
      };
      const upgradePreflightBlockedText = (/** @type {any} */ entry) => {
        if (entry && entry.status === 'ready' && entry.preflight && entry.preflight.ready === false) return t('chat.upgrade.precheckBlocked');
        return t('chat.upgrade.precheckFailed', { msg: entry && entry.message ? String(entry.message) : '' });
      };
      const upgradePreflightBtn = target.closest('[data-upgrade-preflight]');
      if (upgradePreflightBtn) {
        const upgradeId = upgradePreflightBtn.getAttribute('data-upgrade-preflight') || '';
        const card = upgradePreflightBtn.closest('[data-upgrade-card]');
        if (!upgradeId || !card) return;
        const form = chatUpgradeExecutionFormFrom(card);
        if (!form) {
          const message = t('chat.upgrade.needExecution');
          toast(message, 'bad'); setError(message); return;
        }
        upgradePreflightBtn.disabled = true;
        setError('');
        await preflightUpgradeForm(upgradeId, form, { force: true });
        if (upgradePreflightBtn.isConnected) upgradePreflightBtn.disabled = false;
        return;
      }
      const upgradeSubmit = target.closest('[data-upgrade-submit]');
      if (upgradeSubmit) {
        const createEl = mask.querySelector('[data-upgrade-create]');
        const kindEl = createEl ? createEl.querySelector('[data-upgrade-kind]') : null;
        const rationaleEl = createEl ? createEl.querySelector('[data-upgrade-rationale]') : null;
        const kind = kindEl ? String(kindEl.value || 'meeting') : 'meeting';
        const rationale = rationaleEl ? String(rationaleEl.value || '').trim() : '';
        const sources = createEl ? Array.from(createEl.querySelectorAll('[data-upgrade-source]:checked')).map(/** @param {any} [cb] */ cb => String(cb.value)) : [];
        if (!sources.length) {
          const message = t('chat.upgrade.needSources');
          toast(message, 'bad'); setError(message); return;
        }
        if (!rationale) {
          const message = t('chat.upgrade.needRationale');
          toast(message, 'bad'); setError(message); return;
        }
        /** @type {Record<string, any>} */
        const payload = {
          kind, messageIds: sources, rationale,
          idempotencyKey: (window.crypto && typeof window.crypto.randomUUID === 'function')
            ? window.crypto.randomUUID()
            : 'upgrade-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10),
        };
        if (kind === 'decision') {
          const chosen = upgradeFieldValue(createEl, 'chosen').split(/\r?\n/).map(/** @param {string} v */ v => v.trim()).filter(Boolean);
          const rejected = upgradeFieldValue(createEl, 'rejected').split(/\r?\n/).map(/** @param {string} v */ v => v.trim()).filter(Boolean);
          if (!chosen.length || !rejected.length) {
            const message = t('chat.upgrade.needDecision');
            toast(message, 'bad'); setError(message); return;
          }
          payload.chosen = chosen;
          payload.rejected = rejected;
        }
        let executionForm = null;
        if (kind === 'execution') {
          const form = chatUpgradeExecutionFormFrom(createEl);
          if (!form) {
            const message = t('chat.upgrade.needExecution');
            toast(message, 'bad'); setError(message); return;
          }
          executionForm = form;
        }
        upgradeSubmit.disabled = true;
        setError('');
        try {
          if (executionForm) {
            const entry = await preflightUpgradeForm('create', executionForm, { force: true });
            if (!entry || entry.status !== 'ready' || !entry.preflight || entry.preflight.ready !== true) {
              const message = upgradePreflightBlockedText(entry);
              toast(message, 'bad'); setError(message);
              return;
            }
          }
          const created = await principalApi('POST', `/api/v1/chat/conversations/${encodeURIComponent(conversationId)}/upgrades`, payload);
          if (executionForm && created && created.upgrade && created.upgrade.id) {
            await principalApi('POST', `/api/v1/chat/conversations/${encodeURIComponent(conversationId)}/upgrades/${encodeURIComponent(created.upgrade.id)}/confirm`, executionForm);
          }
          if (state.chatUpgradePrechecks) delete state.chatUpgradePrechecks.create;
          await fetchChatConversationDetail(conversationId);
          renderInfo();
          toast(kind === 'execution' ? t('chat.upgrade.confirmed') : t('chat.upgrade.created'), 'ok');
        } catch (/** @type {any} */ e) {
          const errMsg = e && e.body && e.body.message ? String(e.body.message) : (e && e.message ? e.message : String(e));
          const message = t('chat.upgrade.failed', { msg: errMsg });
          toast(message, 'bad'); setError(message);
          try { await loadChatThread(); renderInfo(); } catch { /* keep dialog usable */ }
        } finally {
          if (upgradeSubmit.isConnected) upgradeSubmit.disabled = false;
        }
        return;
      }
      const upgradeConfirm = target.closest('[data-upgrade-confirm]');
      if (upgradeConfirm) {
        const upgradeId = upgradeConfirm.getAttribute('data-upgrade-confirm');
        const card = upgradeConfirm.closest('[data-upgrade-card]');
        if (!upgradeId || !card) return;
        const form = chatUpgradeExecutionFormFrom(card);
        if (!form) {
          const message = t('chat.upgrade.needExecution');
          toast(message, 'bad'); setError(message); return;
        }
        upgradeConfirm.disabled = true;
        setError('');
        try {
          const entry = await preflightUpgradeForm(upgradeId, form, { force: true });
          if (!entry || entry.status !== 'ready' || !entry.preflight || entry.preflight.ready !== true) {
            const message = upgradePreflightBlockedText(entry);
            toast(message, 'bad'); setError(message);
            if (upgradeConfirm.isConnected) upgradeConfirm.disabled = false;
            return;
          }
          await principalApi('POST', `/api/v1/chat/conversations/${encodeURIComponent(conversationId)}/upgrades/${encodeURIComponent(upgradeId)}/confirm`, form);
          await fetchChatConversationDetail(conversationId);
          renderInfo();
          void refreshChatOrgTaskStrip(true);
          toast(t('chat.upgrade.confirmed'), 'ok');
        } catch (/** @type {any} */ e) {
          const blockedPreflight = e && e.body && e.body.details && e.body.details.preflight && typeof e.body.details.preflight.ready === 'boolean'
            ? e.body.details.preflight
            : null;
          if (blockedPreflight) {
            if (!state.chatUpgradePrechecks) state.chatUpgradePrechecks = {};
            state.chatUpgradePrechecks[String(upgradeId)] = {
              key: chatUpgradePrecheckKey(form), status: 'ready', preflight: blockedPreflight,
            };
          }
          const errMsg = e && e.body && e.body.message ? String(e.body.message) : (e && e.message ? e.message : String(e));
          const message = t('chat.upgrade.failed', { msg: errMsg });
          toast(message, 'bad'); setError(message);
          try { await loadChatThread(); renderInfo(); } catch { /* keep dialog usable */ }
        }
        return;
      }
      const upgradeCancel = target.closest('[data-upgrade-cancel]');
      if (upgradeCancel) {
        const upgradeId = upgradeCancel.getAttribute('data-upgrade-cancel');
        if (!upgradeId) return;
        upgradeCancel.disabled = true;
        try {
          await principalApi('POST', `/api/v1/chat/conversations/${encodeURIComponent(conversationId)}/upgrades/${encodeURIComponent(upgradeId)}/cancel`, {});
          await fetchChatConversationDetail(conversationId);
          renderInfo();
          toast(t('chat.upgrade.cancelled'), 'ok');
        } catch (/** @type {any} */ e) {
          upgradeCancel.disabled = false;
          const errMsg = e && e.body && e.body.message ? String(e.body.message) : (e && e.message ? e.message : String(e));
          const message = t('chat.upgrade.failed', { msg: errMsg });
          toast(message, 'bad'); setError(message);
        }
        return;
      }
      const removeBtn = target.closest('[data-group-remove]');
      if (removeBtn) {
        const employeeId = removeBtn.getAttribute('data-group-remove');
        if (!employeeId) return;
        removeBtn.disabled = true;
        try {
          await principalApi('PATCH', `/api/v1/chat/conversations/${encodeURIComponent(conversationId)}/members/${encodeURIComponent(employeeId)}`, { state: 'left' });
          const conv = state.chatConversation;
          if (conv && Array.isArray(conv.members)) {
            applyChatGroupMembers(conversationId, conv.members.map(/** @param {any} [member] */ member => member.employeeId === employeeId ? { ...member, state: 'left' } : member));
          }
          toast(t('chat.groupRemoved'), 'ok');
          renderInfo();
        } catch (/** @type {any} */ e) {
          removeBtn.disabled = false;
          const message = t('chat.groupRemoveFail', { msg: e.message });
          toast(message, 'bad');
          setError(message);
        }
        return;
      }
      const triggerBtn = target.closest('[data-group-trigger]');
      if (triggerBtn) {
        const employeeId = triggerBtn.getAttribute('data-group-trigger');
        if (!employeeId) return;
        triggerBtn.disabled = true;
        try {
          const clientRequestId = (window.crypto && typeof window.crypto.randomUUID === 'function')
            ? window.crypto.randomUUID()
            : 'trigger-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10);
          const res = await principalApi('POST', `/api/v1/chat/conversations/${encodeURIComponent(conversationId)}/agent-turns`, { employeeId, clientRequestId });
          const turn = res && res.turn;
          if (turn && turn.id) {
            const mapStatus = state.chatTaskGroupStatus || {};
            const existing = Array.isArray(mapStatus[conversationId]) ? mapStatus[conversationId] : [];
            const merged = existing.filter(/** @param {any} [item] */ item => item.id !== turn.id);
            merged.push(turn);
            setChatTaskGroupTurns(conversationId, merged);
          }
          const employee = chatEmployeeById(employeeId);
          const name = employee && employee.name ? employee.name : employeeId;
          toast(res && res.queued ? t('chat.agentQueuedToast', { name }) : t('chat.agentTriggered', { name }), 'ok');
          applyChatGroupMembers(conversationId);
          renderInfo();
          if (turn && turn.id && !(res && res.queued) && !(state.chatStream && state.chatStream.turnId === turn.id)) {
            subscribeChatTurn(turn.id, conversationId, state.chatEmployeeId, turn);
          } else if (res && res.queued) {
            scheduleChatTaskGroupPoll();
          }
        } catch (/** @type {any} */ e) {
          triggerBtn.disabled = false;
          const code = (e && e.code) || (e && e.body && e.body.code) || '';
          const message = code === 'AGENT_QUEUE_FULL' ? t('chat.queueFull') : t('chat.triggerFail', { msg: e.message });
          toast(message, 'bad');
          setError(message);
        }
        return;
      }
      const addBtn = target.closest('[data-group-add]');
      if (addBtn) {
        const addSel = mask.querySelector('[data-group-add-employee]');
        const addPolicy = mask.querySelector('[data-group-add-policy]');
        if (!addSel || !addSel.value) return;
        const employeeId = addSel.value;
        const employee = chatEmployeeById(employeeId);
        /** @type {Record<string, any>} */
        const payload = { employeeId };
        if (employee && employee.type === 'agent' && addPolicy) payload.policy = addPolicy.value;
        addBtn.disabled = true;
        try {
          const created = await principalApi('POST', `/api/v1/chat/conversations/${encodeURIComponent(conversationId)}/members`, payload);
          const conv = state.chatConversation;
          if (conv && created && created.member) {
            const members = (conv.members || []).filter(/** @param {any} [member] */ member => member.employeeId !== employeeId);
            members.push(created.member);
            applyChatGroupMembers(conversationId, members);
          } else {
            const data = await principalApi('GET', `/api/v1/chat/conversations/${encodeURIComponent(conversationId)}/members`);
            if (data) applyChatGroupMembers(conversationId, data.members, data.anchor);
          }
          toast(t('chat.groupAdded'), 'ok');
          renderInfo();
        } catch (/** @type {any} */ e) {
          addBtn.disabled = false;
          const message = t('chat.groupAddFail', { msg: e.message });
          toast(message, 'bad');
          setError(message);
        }
      }
    });

    mask.addEventListener('change', async (ev) => {
      const target = /** @type {any} */ (ev.target);
      if (!target || !target.matches) return;
      if (target.matches('[data-upgrade-kind]')) {
        const kind = String(target.value || 'meeting');
        mask.querySelectorAll('[data-upgrade-panel]').forEach(/** @param {any} [panel] */ panel => {
          panel.hidden = panel.getAttribute('data-upgrade-panel') !== kind;
        });
        return;
      }
      if (target.matches('[data-upgrade-field]')) {
        const card = target.closest('[data-upgrade-card]');
        if (card) {
          const upgradeId = card.getAttribute('data-upgrade-card') || '';
          if (!upgradeId) return;
          const form = chatUpgradeExecutionFormFrom(card);
          if (!form) {
            if (state.chatUpgradePrechecks) delete state.chatUpgradePrechecks[upgradeId];
            refreshUpgradePrecheckBox(upgradeId, null);
            return;
          }
          await preflightUpgradeForm(upgradeId, form, {});
          return;
        }
        const createEl = target.closest('[data-upgrade-create]');
        if (createEl) {
          if (!target.closest('[data-upgrade-panel="execution"]')) return;
          const form = chatUpgradeExecutionFormFrom(createEl);
          if (!form) {
            if (state.chatUpgradePrechecks) delete state.chatUpgradePrechecks.create;
            refreshUpgradePrecheckBox('create', null);
            return;
          }
          await preflightUpgradeForm('create', form, {});
          return;
        }
        return;
      }
      if (!target.matches('[data-group-policy]')) return;
      const employeeId = target.getAttribute('data-group-policy');
      if (!employeeId) return;
      const policy = target.value;
      target.disabled = true;
      try {
        const data = await principalApi('PATCH', `/api/v1/chat/conversations/${encodeURIComponent(conversationId)}/members/${encodeURIComponent(employeeId)}`, { policy });
        const conv = state.chatConversation;
        if (conv && Array.isArray(conv.members)) {
          applyChatGroupMembers(conversationId, conv.members.map(/** @param {any} [member] */ member =>
            member.employeeId === employeeId ? { ...member, ...((data && data.member) || { policy }) } : member));
        }
        toast(t('chat.policyUpdated'), 'ok');
        renderInfo();
      } catch (/** @type {any} */ e) {
        const message = t('chat.policyUpdateFail', { msg: e.message });
        toast(message, 'bad');
        renderInfo();
        const el = mask.querySelector('[data-group-error]');
        if (el) el.textContent = message;
      }
    });

    mask.addEventListener('keydown', (/** @type {any} */ ev) => {
      if (ev.key !== 'Escape') return;
      ev.stopPropagation();
      close();
    });
    body.innerHTML = `<div class="chat-group-field">${esc(t('common.loading'))}</div>`;
    /** @type {any} */
    let membersData = null;
    try {
      const [data] = await Promise.all([
        principalApi('GET', `/api/v1/chat/conversations/${encodeURIComponent(conversationId)}/members`),
        fetchChatConversationDetail(conversationId).catch(() => null),
      ]);
      membersData = data;
    } catch (/** @type {any} */ e) {
      if (mask.isConnected) toast(t('chat.loadFail', { msg: e.message }), 'bad');
    }
    if (!mask.isConnected) return;
    if (membersData) applyChatGroupMembers(conversationId, membersData.members, membersData.anchor);
    renderInfo();
    if (focusUpgrades) {
      const upgradesSection = mask.querySelector('[data-group-section="upgrades"]');
      if (upgradesSection && upgradesSection.scrollIntoView) upgradesSection.scrollIntoView({ block: 'start' });
    }
    if (focusTaskId) {
      const scrollToFocusTask = () => {
        if (!mask.isConnected) return;
        const hosts = mask.querySelectorAll('[data-org-task-host]');
        for (const host of hosts) {
          if (host.getAttribute('data-org-task-host') !== focusTaskId) continue;
          if (host.scrollIntoView) host.scrollIntoView({ block: 'center' });
          if (!focusTaskFlashed) {
            focusTaskFlashed = true;
            const card = host.querySelector('[data-org-task-detail]') || host;
            card.classList.add('chat-org-task-flash');
            setTimeout(() => { try { card.classList.remove('chat-org-task-flash'); } catch { /* noop */ } }, 1800);
          }
          break;
        }
      };
      scrollToFocusTask();
      setTimeout(scrollToFocusTask, 350);
      setTimeout(scrollToFocusTask, 1200);
    }
    if (closeBtn && closeBtn.focus) closeBtn.focus();
  }

  /**
   * Compact, displayable error summary for strip-level preflight failures.
   * @param {any} [e]
   */
  function chatOrgTaskPrecheckErrorMessage(e) {
    const code = e && e.code ? String(e.code) : '';
    if (code === 'ORG_EXECUTOR_UNCONFIGURED') return t('chat.orgTask.executorUnconfigured');
    const bodyMsg = e && e.body && typeof e.body === 'object' && e.body.message ? String(e.body.message) : '';
    const raw = bodyMsg || (e && e.message ? String(e.message) : (typeof e === 'string' ? e : ''));
    const line = String(raw || '').replace(/\s+/g, ' ').trim();
    return line ? line.slice(0, 160) : t('chat.orgTask.stripPrecheckFailedUnknown');
  }

  /**
   * Signature of the task fields that affect dispatch preflight. Auto-preflight reuses
   * cached results until the task's updatedAt/assignment/workspace changes.
   * @param {any} task
   */
  function chatOrgTaskPrecheckKey(task) {
    if (!task || typeof task !== 'object') return '';
    return [
      String(task.status || ''),
      String(task.updatedAt || ''),
      String(task.employeeId || ''),
      String(task.workspaceBaseRepo || ''),
    ].join('|');
  }

  /**
   * Store a preflight result for a task and remember which task signature it belongs to.
   * @param {string} taskId @param {any} preflight @param {any} task
   */
  function rememberChatOrgTaskPreflight(taskId, preflight, task) {
    const id = String(taskId || '');
    if (!id || !preflight || typeof preflight.ready !== 'boolean') return;
    if (!state.chatOrgTaskPrecheckCache) state.chatOrgTaskPrecheckCache = {};
    state.chatOrgTaskPrecheckCache[id] = preflight;
    if (!state.chatOrgTaskPrecheckMeta) state.chatOrgTaskPrecheckMeta = {};
    state.chatOrgTaskPrecheckMeta[id] = chatOrgTaskPrecheckKey(task);
    if (state.chatOrgTaskPrecheckFailed) delete state.chatOrgTaskPrecheckFailed[id];
    if (state.chatOrgTaskPrecheckInflight) delete state.chatOrgTaskPrecheckInflight[id];
  }

  /**
   * Auto-run read-only dispatch preflight for all pending tasks in the current task group
   * (bounded concurrency, cached by task signature, skipped for non-pending/open edits).
   * Populates state.chatOrgTaskPrecheckCache so the strip chips render without clicking.
   * @param {string} convId
   */
  async function ensureChatOrgTaskPreflights(convId) {
    if (!convId || state.chatConversationId !== convId || !chatIsTaskGroup(state.chatConversation)) return false;
    const items = chatOrgTaskStripItems(state.chatConversation, state.chatOrgTaskDetails || {});
    if (!state.chatOrgTaskPrecheckCache) state.chatOrgTaskPrecheckCache = {};
    if (!state.chatOrgTaskPrecheckMeta) state.chatOrgTaskPrecheckMeta = {};
    if (!state.chatOrgTaskPrecheckFailed) state.chatOrgTaskPrecheckFailed = {};
    if (!state.chatOrgTaskPrecheckInflight) state.chatOrgTaskPrecheckInflight = {};
    const cache = state.chatOrgTaskPrecheckCache;
    const meta = state.chatOrgTaskPrecheckMeta;
    const failed = state.chatOrgTaskPrecheckFailed;
    const inflight = state.chatOrgTaskPrecheckInflight;
    /** @type {{ id: string, key: string }[]} */
    const queue = [];
    for (const item of items) {
      const id = item.id;
      const task = item.task;
      if (!task) continue;
      if (item.status !== 'pending') {
        delete cache[id];
        delete meta[id];
        delete failed[id];
        continue;
      }
      if (String(state.chatOrgTaskPrecheckOpenId || '') === id) continue;
      const key = chatOrgTaskPrecheckKey(task);
      if (meta[id] === key && cache[id] && typeof cache[id].ready === 'boolean') continue;
      const failure = failed[id];
      if (failure && ((typeof failure === 'object' && String(failure.key || '') === key) || failure === key)) continue;
      if (inflight[id] === key) continue;
      queue.push({ id, key });
    }
    if (!queue.length) return false;
    let cursor = 0;
    let changed = false;
    const worker = async () => {
      while (cursor < queue.length) {
        const entry = queue[cursor++];
        if (!entry) continue;
        if (state.chatConversationId !== convId) return;
        const current = state.chatOrgTaskDetails ? state.chatOrgTaskDetails[entry.id] : null;
        if (!current || current.status !== 'pending' || chatOrgTaskPrecheckKey(current) !== entry.key) continue;
        inflight[entry.id] = entry.key;
        try {
          const fetched = await api('GET', '/api/v1/org/tasks/' + encodeURIComponent(entry.id) + '/preflight');
          if (state.chatConversationId !== convId) return;
          const latest = state.chatOrgTaskDetails ? state.chatOrgTaskDetails[entry.id] : null;
          if (!latest || latest.status !== 'pending' || chatOrgTaskPrecheckKey(latest) !== entry.key) continue;
          if (fetched && typeof fetched.ready === 'boolean') {
            rememberChatOrgTaskPreflight(entry.id, fetched, latest);
            changed = true;
          } else {
            failed[entry.id] = { key: entry.key, message: t('chat.orgTask.stripPrecheckFailedUnknown') };
            changed = true;
          }
        } catch (/** @type {any} */ e) {
          if (state.chatConversationId === convId) {
            failed[entry.id] = { key: entry.key, message: chatOrgTaskPrecheckErrorMessage(e) };
            changed = true;
          }
        } finally {
          if (inflight[entry.id] === entry.key) delete inflight[entry.id];
        }
      }
    };
    const workers = Math.min(3, queue.length);
    await Promise.all(Array.from({ length: workers }, () => worker()));
    if (changed && state.chatConversationId === convId && chatIsTaskGroup(state.chatConversation)) {
      state.chatOrgTaskPrecheckVersion = (Number(state.chatOrgTaskPrecheckVersion) || 0) + 1;
      renderChatOrgTaskStrip();
    }
    return changed;
  }

  /**
   * Explicit retry bypasses a remembered auto-preflight failure for one pending task.
   * Clears only that task's failure/cache/inflight state, then fetches once and renders the result.
   * @param {string} taskId
   */
  async function retryChatOrgTaskPreflight(taskId) {
    const id = String(taskId || '');
    if (!id) return false;
    const convId = state.chatConversationId;
    if (!convId || !chatIsTaskGroup(state.chatConversation)) return false;
    const task = state.chatOrgTaskDetails ? state.chatOrgTaskDetails[id] : null;
    if (!task || String(task.status || '') !== 'pending') return false;
    const key = chatOrgTaskPrecheckKey(task);
    if (state.chatOrgTaskPrecheckFailed) delete state.chatOrgTaskPrecheckFailed[id];
    if (state.chatOrgTaskPrecheckInflight) delete state.chatOrgTaskPrecheckInflight[id];
    if (state.chatOrgTaskPrecheckCache) delete state.chatOrgTaskPrecheckCache[id];
    if (state.chatOrgTaskPrecheckMeta) delete state.chatOrgTaskPrecheckMeta[id];
    if (!state.chatOrgTaskPrecheckInflight) state.chatOrgTaskPrecheckInflight = {};
    state.chatOrgTaskPrecheckInflight[id] = key;
    renderChatOrgTaskStrip();
    /** @param {string} message */
    const rememberFailure = (message) => {
      if (state.chatConversationId !== convId) return false;
      const latest = state.chatOrgTaskDetails ? state.chatOrgTaskDetails[id] : null;
      if (!latest || String(latest.status || '') !== 'pending' || chatOrgTaskPrecheckKey(latest) !== key) return false;
      if (!state.chatOrgTaskPrecheckFailed) state.chatOrgTaskPrecheckFailed = {};
      state.chatOrgTaskPrecheckFailed[id] = { key, message };
      renderChatOrgTaskStrip();
      return false;
    };
    try {
      const fetched = await api('GET', '/api/v1/org/tasks/' + encodeURIComponent(id) + '/preflight');
      if (state.chatConversationId !== convId) return false;
      const latest = state.chatOrgTaskDetails ? state.chatOrgTaskDetails[id] : null;
      if (!latest || String(latest.status || '') !== 'pending' || chatOrgTaskPrecheckKey(latest) !== key) return false;
      if (fetched && typeof fetched.ready === 'boolean') {
        rememberChatOrgTaskPreflight(id, fetched, latest);
        state.chatOrgTaskPrecheckVersion = (Number(state.chatOrgTaskPrecheckVersion) || 0) + 1;
        renderChatOrgTaskStrip();
        return true;
      }
      return rememberFailure(t('chat.orgTask.stripPrecheckFailedUnknown'));
    } catch (/** @type {any} */ e) {
      return rememberFailure(chatOrgTaskPrecheckErrorMessage(e));
    } finally {
      if (state.chatConversationId === convId) {
        const inflight = state.chatOrgTaskPrecheckInflight;
        if (inflight && inflight[id] === key) delete inflight[id];
      }
    }
  }

  function renderChatOrgTaskStrip() {
    const el = $('chatOrgTaskStrip');
    if (el) {
      if (!chatIsTaskGroup(state.chatConversation)) {
        if (el.innerHTML) el.innerHTML = '';
        el.hidden = true;
      } else {
        const html = renderChatOrgTaskStripHtml(state.chatConversation, state.chatOrgTaskDetails || {}, !!state.chatOrgTaskStripExpandDone, state.chatOrgTaskStripReviewId || '', state.chatOrgTaskPrecheckCache || {}, state.chatOrgTaskPrecheckOpenId || '', state.chatOrgTaskPrecheckFailed || {}, chatTaskGroupOwner(state.chatConversation));
        if (!html) {
          if (el.innerHTML) el.innerHTML = '';
          el.hidden = true;
        } else {
          el.hidden = false;
          if (el.innerHTML !== html) el.innerHTML = html;
          const agentStatusEl = $('chatGroupAgentStatus');
          if (agentStatusEl && state.chatConversation && chatIsTaskGroup(state.chatConversation)) {
            const statusText = chatTaskGroupAgentStatusText(state.chatConversation.id);
            agentStatusEl.textContent = statusText;
            agentStatusEl.hidden = !statusText;
          }
        }
      }
    }
    renderChatOrgTaskInlineReview();
    renderChatOrgTaskInlinePrecheck();
  }

  function renderChatOrgTaskInlineReview() {
    const panel = $('chatOrgTaskInlineReview');
    if (!panel) return;
    const id = state.chatOrgTaskStripReviewId ? String(state.chatOrgTaskStripReviewId) : '';
    const task = id && state.chatOrgTaskDetails ? state.chatOrgTaskDetails[id] : null;
    const status = task && task.status ? String(task.status) : '';
    if (!id || !task || status !== 'review' || !chatIsTaskGroup(state.chatConversation)) {
      if (state.chatOrgTaskStripReviewId) state.chatOrgTaskStripReviewId = '';
      if (!panel.hidden || panel.innerHTML) {
        panel.innerHTML = '';
        panel.hidden = true;
      }
      if (panel.dataset) panel.dataset.renderKey = '';
      return;
    }
    const renderKey = id + ':' + status;
    if (!panel.dataset) panel.dataset = {};
    if (panel.dataset.renderKey === renderKey && panel.innerHTML && !panel.hidden) return;
    panel.dataset.renderKey = renderKey;
    panel.innerHTML = renderChatOrgTaskInlineReviewHtml(task, id);
    panel.hidden = false;
  }

  /**
   * Apply returned task snapshot after strip inline review action and resume strip polling.
   * @param {any} task @param {string} taskId @param {string} fallbackStatus
   */
  function applyChatOrgTaskInlineResult(task, taskId, fallbackStatus) {
    const nextTask = task && task.id ? task : Object.assign({}, (state.chatOrgTaskDetails && state.chatOrgTaskDetails[taskId]) || {}, { id: taskId, status: fallbackStatus });
    if (!state.chatOrgTaskDetails) state.chatOrgTaskDetails = {};
    state.chatOrgTaskDetails[taskId] = nextTask;
    if (state.chatConversationId) {
      if (!state.chatOrgTaskStripSeen) state.chatOrgTaskStripSeen = {};
      state.chatOrgTaskStripSeen[String(state.chatConversationId) + ':' + taskId] = String(nextTask.status || fallbackStatus);
    }
    state.chatOrgTaskStripReviewId = '';
    renderChatOrgTaskStrip();
    stopChatOrgTaskStripPoll();
    scheduleChatOrgTaskStripPoll();
  }

  /** @param {any} panel @param {boolean} disabled */
  function setChatOrgTaskInlineButtonsDisabled(panel, disabled) {
    if (!panel || !panel.querySelectorAll) return;
    const buttons = panel.querySelectorAll('[data-inline-action-btn]');
    for (const btn of buttons) btn.disabled = disabled;
  }

  /**
   * Handle strip inline review actions without opening the group dialog.
   * @param {string} action @param {string} [taskId] @param {any} [panel]
   */
  async function handleChatOrgTaskInlineReviewAction(action, taskId, panel) {
    const id = taskId ? String(taskId) : '';
    if (action === 'toggle') {
      if (!id) return false;
      state.chatOrgTaskStripReviewId = state.chatOrgTaskStripReviewId === id ? '' : id;
      if (state.chatOrgTaskStripReviewId) state.chatOrgTaskPrecheckOpenId = '';
      renderChatOrgTaskStrip();
      if (state.chatOrgTaskStripReviewId) {
        const panelEl = $('chatOrgTaskInlineReview');
        if (panelEl && typeof panelEl.scrollIntoView === 'function') {
          try { panelEl.scrollIntoView({ block: 'nearest' }); } catch { /* scrollIntoView options unsupported */ }
        }
      }
      return true;
    }
    if (action === 'close') {
      state.chatOrgTaskStripReviewId = '';
      renderChatOrgTaskStrip();
      return true;
    }
    if (!id || !panel) return false;
    const errBox = panel.querySelector('[data-strip-reject-error]');
    const setErr = /** @param {string} msg */ (msg) => { if (errBox) errBox.textContent = msg || ''; };

    if (action === 'reject-toggle') {
      const box = panel.querySelector('[data-strip-reject-box]');
      if (!box) return false;
      box.hidden = !box.hidden;
      const toggleBtn = panel.querySelector('[data-org-task-strip-reject-toggle]');
      if (toggleBtn) toggleBtn.setAttribute('aria-expanded', box.hidden ? 'false' : 'true');
      if (!box.hidden) {
        const feedbackInput = box.querySelector('[data-strip-reject-field="feedback"]');
        if (feedbackInput && typeof feedbackInput.focus === 'function') feedbackInput.focus();
      }
      return true;
    }

    if (action === 'accept') {
      if (!(await confirmDialog({ body: t('chat.orgTask.reviewAcceptConfirm'), danger: false }))) return false;
      setChatOrgTaskInlineButtonsDisabled(panel, true);
      try {
        const result = await api('POST', '/api/v1/org/tasks/' + encodeURIComponent(id) + '/review/accept', {});
        const task = result && result.task && result.task.id ? result.task : (result && result.id ? result : null);
        applyChatOrgTaskInlineResult(task, id, 'done');
        toast(t('chat.orgTask.reviewAccepted'), 'ok');
        return true;
      } catch (/** @type {any} */ e) {
        const message = chatOrgTaskErrorText(e, 'chat.orgTask.reviewFailed');
        toast(message, 'bad');
        setChatOrgTaskInlineButtonsDisabled(panel, false);
        return false;
      }
    }

    if (action === 'reject-original') {
      if (!(await confirmDialog({ body: t('chat.orgTask.reviewRejectConfirm'), danger: true }))) return false;
      setChatOrgTaskInlineButtonsDisabled(panel, true);
      setErr('');
      try {
        const result = await api('POST', '/api/v1/org/tasks/' + encodeURIComponent(id) + '/dispatch', { retry: true });
        const task = result && result.task && result.task.id ? result.task : (result && result.id ? result : null);
        applyChatOrgTaskInlineResult(task, id, 'running');
        toast(t('chat.orgTask.rejectedRerunning'), 'ok');
        return true;
      } catch (/** @type {any} */ e) {
        const message = chatOrgTaskErrorText(e);
        setErr(message);
        toast(message, 'bad');
        setChatOrgTaskInlineButtonsDisabled(panel, false);
        return false;
      }
    }

    if (action === 'reject-submit') {
      const fieldVal = (/** @type {string} */ name) => {
        const el = panel.querySelector('[data-strip-reject-field="' + name + '"]');
        return el && 'value' in el ? String(el.value || '').trim() : '';
      };
      const cached = state.chatOrgTaskDetails ? state.chatOrgTaskDetails[id] : null;
      const payloadObj = cached && cached.payload && typeof cached.payload === 'object' && !Array.isArray(cached.payload) ? cached.payload : {};
      const hasChatGoal = typeof payloadObj.goal === 'string';
      const titleVal = fieldVal('title');
      const goalVal = fieldVal('goal');
      const constraintsVal = fieldVal('constraints');
      const acceptanceVal = fieldVal('acceptance');
      if (!titleVal || (hasChatGoal && (!goalVal || !constraintsVal || !acceptanceVal))) {
        setErr(t('chat.orgTask.retryNeedFields'));
        const moreBox = panel.querySelector('[data-strip-reject-more]');
        if (moreBox) moreBox.open = true;
        return false;
      }
      /** @type {Record<string, any>} */
      const patch = { title: titleVal };
      if (hasChatGoal) { patch.goal = goalVal; patch.constraints = constraintsVal; patch.acceptance = acceptanceVal; }
      const dl = fieldVal('deadlineMinutes');
      patch.deadlineMs = dl ? Number(dl) * 60000 : null;
      const feedbackVal = fieldVal('feedback');
      if (feedbackVal) patch.feedback = feedbackVal.slice(0, 2000);
      setChatOrgTaskInlineButtonsDisabled(panel, true);
      setErr('');
      try {
        const result = await api('POST', '/api/v1/org/tasks/' + encodeURIComponent(id) + '/dispatch', { retry: true, patch });
        const task = result && result.task && result.task.id ? result.task : (result && result.id ? result : null);
        applyChatOrgTaskInlineResult(task, id, 'running');
        toast(t('chat.orgTask.rejectedRerunning'), 'ok');
        return true;
      } catch (/** @type {any} */ e) {
        const message = chatOrgTaskErrorText(e);
        setErr(message);
        toast(message, 'bad');
        setChatOrgTaskInlineButtonsDisabled(panel, false);
        return false;
      }
    }
    return false;
  }

  function renderChatOrgTaskInlinePrecheck() {
    const panel = $('chatOrgTaskInlinePrecheck');
    if (!panel) return;
    const id = state.chatOrgTaskPrecheckOpenId ? String(state.chatOrgTaskPrecheckOpenId) : '';
    const task = id && state.chatOrgTaskDetails ? state.chatOrgTaskDetails[id] : null;
    const status = task && task.status ? String(task.status) : '';
    if (!id || !task || status !== 'pending' || !chatIsTaskGroup(state.chatConversation)) {
      if (state.chatOrgTaskPrecheckOpenId) state.chatOrgTaskPrecheckOpenId = '';
      if (!panel.hidden || panel.innerHTML) {
        panel.innerHTML = '';
        panel.hidden = true;
      }
      if (panel.dataset) panel.dataset.renderKey = '';
      return;
    }
    const renderKey = id + ':' + status + ':' + (task.updatedAt ? String(task.updatedAt) : '') + ':' + (Number(state.chatOrgTaskPrecheckVersion) || 0);
    if (!panel.dataset) panel.dataset = {};
    if (panel.dataset.renderKey === renderKey && panel.innerHTML && !panel.hidden) return;
    panel.dataset.renderKey = renderKey;
    const preflight = state.chatOrgTaskPrecheckCache ? state.chatOrgTaskPrecheckCache[id] : null;
    const employees = Array.isArray(state.chatEmployees) ? state.chatEmployees : [];
    const repos = (typeof chatUpgradeReposCache !== 'undefined' && Array.isArray(chatUpgradeReposCache)) ? chatUpgradeReposCache : [];
    panel.innerHTML = renderChatOrgTaskPrecheckHtml(task, id, preflight, employees, repos);
    panel.hidden = false;
  }

  /** @param {any} panel @param {any} preflight */
  function applyChatOrgTaskPrecheckResult(panel, preflight) {
    if (!panel || !preflight || typeof preflight !== 'object') return;
    const box = panel.querySelector ? panel.querySelector('[data-precheck-result]') : null;
    if (box) box.innerHTML = renderChatOrgTaskPrecheckResultHtml(preflight);
  }

  /**
   * Collect the operator's edits from the inline precheck form into a PendingOrgTaskPatch.
   * Returns null when a required text field is empty (chat tasks need goal/constraints/acceptance).
   * @param {any} panel @param {any} task
   */
  function chatOrgTaskPrecheckPatch(panel, task) {
    const read = /** @param {string} name */ (name) => {
      const el = panel && panel.querySelector ? panel.querySelector('[data-precheck-field="' + name + '"]') : null;
      return el && 'value' in el ? String(el.value || '').trim() : '';
    };
    const payloadObj = task && task.payload && typeof task.payload === 'object' && !Array.isArray(task.payload) ? task.payload : {};
    const hasChatGoal = typeof payloadObj.goal === 'string' || typeof payloadObj.constraints === 'string' || typeof payloadObj.acceptance === 'string';
    const title = read('title');
    const goal = read('goal');
    const constraints = read('constraints');
    const acceptance = read('acceptance');
    if (!title || (hasChatGoal && (!goal || !constraints || !acceptance))) return null;
    /** @type {Record<string, any>} */
    const patch = { title };
    if (hasChatGoal) {
      patch.goal = goal;
      patch.constraints = constraints;
      patch.acceptance = acceptance;
    }
    const deadlineRaw = read('deadlineMinutes');
    patch.deadlineMs = deadlineRaw ? Number(deadlineRaw) * 60000 : null;
    const repo = read('workspaceRepo');
    patch.workspaceBaseRepo = repo || null;
    const emp = read('employeeId');
    if (emp) patch.employeeId = emp;
    return patch;
  }

  /**
   * Handle inline preflight actions (open/toggle/close/preview/save/save-dispatch) without opening the group dialog.
   * @param {string} action @param {string} [taskId] @param {any} [panel] @param {any} [preflightOpt]
   */
  async function handleChatOrgTaskPrecheckAction(action, taskId, panel, preflightOpt) {
    const id = taskId ? String(taskId) : '';
    if (action === 'toggle' || action === 'open') {
      if (!id) return false;
      const alreadyOpen = action === 'toggle' && String(state.chatOrgTaskPrecheckOpenId || '') === id;
      if (alreadyOpen) {
        state.chatOrgTaskPrecheckOpenId = '';
        renderChatOrgTaskStrip();
        return true;
      }
      state.chatOrgTaskPrecheckOpenId = id;
      state.chatOrgTaskStripReviewId = '';
      if (!state.chatOrgTaskPrecheckCache) state.chatOrgTaskPrecheckCache = {};
      if (preflightOpt && typeof preflightOpt.ready === 'boolean') {
        rememberChatOrgTaskPreflight(id, preflightOpt, state.chatOrgTaskDetails ? state.chatOrgTaskDetails[id] : null);
        try { if (typeof loadChatUpgradeRepos === 'function') await loadChatUpgradeRepos(); } catch { /* optional repo list */ }
        if (String(state.chatOrgTaskPrecheckOpenId || '') !== id) return true;
        state.chatOrgTaskPrecheckVersion = (Number(state.chatOrgTaskPrecheckVersion) || 0) + 1;
        renderChatOrgTaskStrip();
      } else {
        delete state.chatOrgTaskPrecheckCache[id];
        if (state.chatOrgTaskPrecheckMeta) delete state.chatOrgTaskPrecheckMeta[id];
        if (state.chatOrgTaskPrecheckFailed) delete state.chatOrgTaskPrecheckFailed[id];
        state.chatOrgTaskPrecheckVersion = (Number(state.chatOrgTaskPrecheckVersion) || 0) + 1;
        renderChatOrgTaskStrip();
        let loadError = '';
        try {
          try { if (typeof loadChatUpgradeRepos === 'function') await loadChatUpgradeRepos(); } catch { /* optional repo list */ }
          const fetched = await api('GET', '/api/v1/org/tasks/' + encodeURIComponent(id) + '/preflight');
          if (fetched && typeof fetched.ready === 'boolean') {
            rememberChatOrgTaskPreflight(id, fetched, state.chatOrgTaskDetails ? state.chatOrgTaskDetails[id] : null);
          }
        } catch (/** @type {any} */ e) {
          loadError = chatOrgTaskErrorText(e);
          toast(loadError, 'bad');
        }
        if (String(state.chatOrgTaskPrecheckOpenId || '') !== id) return true;
        state.chatOrgTaskPrecheckVersion = (Number(state.chatOrgTaskPrecheckVersion) || 0) + 1;
        renderChatOrgTaskStrip();
        if (loadError) {
          const pe = $('chatOrgTaskInlinePrecheck');
          const eb = pe && pe.querySelector ? pe.querySelector('[data-precheck-error]') : null;
          if (eb) eb.textContent = loadError;
        }
      }
      const panelEl = $('chatOrgTaskInlinePrecheck');
      if (panelEl && typeof panelEl.scrollIntoView === 'function') {
        try { panelEl.scrollIntoView({ block: 'nearest' }); } catch { /* scrollIntoView options unsupported */ }
      }
      return true;
    }
    if (action === 'close') {
      state.chatOrgTaskPrecheckOpenId = '';
      renderChatOrgTaskStrip();
      return true;
    }
    if (!id || !panel) return false;
    const errBox = panel.querySelector ? panel.querySelector('[data-precheck-error]') : null;
    const setErr = /** @param {string} msg */ (msg) => { if (errBox) errBox.textContent = msg || ''; };
    const task = state.chatOrgTaskDetails ? state.chatOrgTaskDetails[id] : null;
    const patch = chatOrgTaskPrecheckPatch(panel, task || {});
    if (!patch) {
      setErr(t('chat.orgTask.retryNeedFields'));
      return false;
    }

    if (action === 'preview') {
      setChatOrgTaskInlineButtonsDisabled(panel, true);
      setErr('');
      try {
        const result = await api('POST', '/api/v1/org/tasks/' + encodeURIComponent(id) + '/preflight', { patch });
        if (result && typeof result.ready === 'boolean') {
          if (!state.chatOrgTaskPrecheckCache) state.chatOrgTaskPrecheckCache = {};
          state.chatOrgTaskPrecheckCache[id] = result;
          if (state.chatOrgTaskPrecheckMeta) delete state.chatOrgTaskPrecheckMeta[id];
          applyChatOrgTaskPrecheckResult(panel, result);
          renderChatOrgTaskStrip();
        }
        return true;
      } catch (/** @type {any} */ e) {
        setErr(chatOrgTaskErrorText(e));
        return false;
      } finally {
        setChatOrgTaskInlineButtonsDisabled(panel, false);
      }
    }

    if (action === 'save') {
      setChatOrgTaskInlineButtonsDisabled(panel, true);
      setErr('');
      try {
        const result = await api('PATCH', '/api/v1/org/tasks/' + encodeURIComponent(id), { patch });
        const savedTask = result && result.task && result.task.id ? result.task : null;
        const savedPreflight = result && result.preflight && typeof result.preflight.ready === 'boolean' ? result.preflight : null;
        if (savedTask) {
          if (!state.chatOrgTaskDetails) state.chatOrgTaskDetails = {};
          state.chatOrgTaskDetails[id] = savedTask;
        }
        if (savedPreflight) {
          rememberChatOrgTaskPreflight(id, savedPreflight, savedTask || (state.chatOrgTaskDetails ? state.chatOrgTaskDetails[id] : null));
        }
        state.chatOrgTaskPrecheckVersion = (Number(state.chatOrgTaskPrecheckVersion) || 0) + 1;
        renderChatOrgTaskStrip();
        toast(t('chat.orgTask.precheckSaved'), 'ok');
        return true;
      } catch (/** @type {any} */ e) {
        const message = chatOrgTaskErrorText(e);
        setErr(message);
        toast(message, 'bad');
        setChatOrgTaskInlineButtonsDisabled(panel, false);
        return false;
      }
    }

    if (action === 'save-dispatch') {
      setChatOrgTaskInlineButtonsDisabled(panel, true);
      setErr('');
      try {
        const result = await api('POST', '/api/v1/org/tasks/' + encodeURIComponent(id) + '/dispatch', { patch });
        const taskRes = result && result.task && result.task.id ? result.task : (result && result.id ? result : null);
        state.chatOrgTaskPrecheckOpenId = '';
        if (state.chatOrgTaskPrecheckCache) delete state.chatOrgTaskPrecheckCache[id];
        if (state.chatOrgTaskPrecheckMeta) delete state.chatOrgTaskPrecheckMeta[id];
        if (state.chatOrgTaskPrecheckFailed) delete state.chatOrgTaskPrecheckFailed[id];
        applyChatOrgTaskInlineResult(taskRes, id, 'running');
        toast(t('chat.orgTask.dispatched'), 'ok');
        if (state.chatConversationId && typeof fetchChatConversationDetail === 'function') {
          void fetchChatConversationDetail(state.chatConversationId).then(() => renderChatGroupBanner()).catch(() => {});
        }
        return true;
      } catch (/** @type {any} */ e) {
        const message = chatOrgTaskErrorText(e);
        const blocked = e && e.body && e.body.details && e.body.details.preflight && typeof e.body.details.preflight.ready === 'boolean' ? e.body.details.preflight : null;
        if (blocked) {
          rememberChatOrgTaskPreflight(id, blocked, state.chatOrgTaskDetails ? state.chatOrgTaskDetails[id] : null);
          applyChatOrgTaskPrecheckResult(panel, blocked);
          renderChatOrgTaskStrip();
          toast(t('chat.orgTask.precheckBlockedToast'), 'bad');
          setErr(message);
        } else {
          setErr(message);
          toast(message, 'bad');
        }
        setChatOrgTaskInlineButtonsDisabled(panel, false);
        return false;
      }
    }
    return false;
  }

  function stopChatOrgTaskStripPoll() {
    if (state.chatOrgTaskStripTimer) {
      clearTimeout(state.chatOrgTaskStripTimer);
      state.chatOrgTaskStripTimer = null;
    }
  }

  function chatOrgTaskStripDelayMs() {
    const items = chatOrgTaskStripItems(state.chatConversation, state.chatOrgTaskDetails || {});
    if (!items.length) return 0;
    if (items.some(item => item.status === 'running' || item.status === 'dispatched' || item.status === 'claimed')) return 3000;
    if (items.some(item => !item.task || item.status === 'pending' || item.status === 'review' || item.status === 'awaiting_decision')) return 6000;
    return 0;
  }

  function scheduleChatOrgTaskStripPoll() {
    if (state.chatOrgTaskStripTimer) return;
    if (!chatIsTaskGroup(state.chatConversation) || state.view !== 'chat') return;
    const delay = chatOrgTaskStripDelayMs();
    if (!delay) return;
    state.chatOrgTaskStripTimer = setTimeout(async function () {
      state.chatOrgTaskStripTimer = null;
      if (!chatIsTaskGroup(state.chatConversation)) return;
      if (document.hidden) {
        scheduleChatOrgTaskStripPoll();
        return;
      }
      await refreshChatOrgTaskStrip(false);
    }, delay);
  }

  /** @param {boolean} [silent] */
  async function refreshChatOrgTaskStrip(silent) {
    if (state.chatOrgTaskStripRefreshing || !chatIsTaskGroup(state.chatConversation)) {
      scheduleChatOrgTaskStripPoll();
      return;
    }
    const convId = state.chatConversationId;
    const items = chatOrgTaskStripItems(state.chatConversation, state.chatOrgTaskDetails || {});
    state.chatOrgTaskStripRefreshing = true;
    try {
      await Promise.all(items.map(async item => {
        try {
          const task = await api('GET', '/api/v1/org/tasks/' + encodeURIComponent(item.id));
          if (task && task.id) {
            if (!state.chatOrgTaskDetails) state.chatOrgTaskDetails = {};
            state.chatOrgTaskDetails[String(task.id)] = task;
            const status = task.status ? String(task.status) : '';
            const seenKey = String(convId) + ':' + item.id;
            const prev = state.chatOrgTaskStripSeen ? state.chatOrgTaskStripSeen[seenKey] : undefined;
            if (!state.chatOrgTaskStripSeen) state.chatOrgTaskStripSeen = {};
            state.chatOrgTaskStripSeen[seenKey] = status;
            if (!silent && prev !== undefined && prev !== status) {
              const title = String(task.title || item.id).slice(0, 40);
              if (status === 'review' && prev !== 'review') {
                toast(t('chat.orgTask.stripToastReview', { title }), 'ok');
              } else if (status === 'failed' && prev !== 'failed') {
                toast(t('chat.orgTask.stripToastFailed', { title }), 'bad');
              } else if (status === 'done' && prev !== 'done') {
                toast(t('chat.orgTask.stripToastDone', { title }), 'ok');
              }
            }
          }
        } catch { /* keep cached snapshot; next tick retries */ }
      }));
    } finally {
      state.chatOrgTaskStripRefreshing = false;
    }
    if (state.chatConversationId !== convId) return;
    await ensureChatOrgTaskPreflights(convId);
    renderChatOrgTaskStrip();
    scheduleChatOrgTaskStripPoll();
  }

  async function openChatTaskGroupDialog() {
    if (!state.chatPrincipal) { toast(t('chat.groupLoginRequired'), 'bad'); return; }
    closeChatGroupDialogs();
    const mask = document.createElement('div');
    mask.className = 'dlg-mask chat-group-mask';
    mask.innerHTML = '<div class="dlg chat-group-dlg chat-new-group-dlg" role="dialog" aria-modal="true" aria-labelledby="chatNewGroupDlgTitle">'
      + '<div class="dlg-title" id="chatNewGroupDlgTitle"></div>'
      + '<div class="dlg-body"><div class="chat-group-field">' + esc(t('common.loading')) + '</div></div>'
      + '<div class="dlg-actions"><button type="button" class="btn" data-group-close></button>'
      + '<button type="button" class="btn primary" data-new-group-submit disabled>' + esc(t('chat.groupCreate')) + '</button></div>'
      + '</div>';
    document.body.appendChild(mask);
    const close = () => { if (mask.parentNode) mask.parentNode.removeChild(mask); };
    const titleEl = mask.querySelector('#chatNewGroupDlgTitle');
    if (titleEl) titleEl.textContent = t('chat.groupCreateTitle');
    const closeBtn = mask.querySelector('[data-group-close]');
    if (closeBtn) closeBtn.textContent = t('common.close');
    const submitBtn = mask.querySelector('[data-new-group-submit]');
    if (submitBtn) submitBtn.textContent = t('chat.groupCreate');
    mask.addEventListener('click', (/** @type {any} */ ev) => {
      if (ev.target === mask) { close(); return; }
      if (ev.target && ev.target.closest && ev.target.closest('[data-group-close]')) close();
    });
    mask.addEventListener('keydown', (/** @type {any} */ ev) => {
      if (ev.key !== 'Escape') return;
      ev.stopPropagation();
      close();
    });
    let bindings = [];
    let orgOptions = [];
    try {
      const data = await principalApi('GET', '/api/v1/chat/principal-employees');
      if (!mask.isConnected) return;
      bindings = ((data && data.bindings) || []).filter(/** @param {any} [b] */ b => b && !b.revokedAt && b.employeeId && b.organizationId);
      if (!bindings.length) {
        close();
        toast(t('chat.groupNeedBinding'), 'bad');
        return;
      }
      let organizations = [];
      try {
        const orgData = await api('GET', '/api/v1/org/organizations');
        organizations = Array.isArray(orgData && orgData.organizations) ? orgData.organizations : [];
      } catch { organizations = []; }
      const boundOrgIds = Array.from(new Set(bindings.map(/** @param {any} [b] */ b => b.organizationId)));
      const byId = new Map(organizations.map(/** @param {any} [org] */ org => [org && org.id, org]));
      orgOptions = boundOrgIds.map(/** @param {string} [id] */ id => byId.get(id) || { id, name: id });
    } catch (/** @type {any} */ e) {
      if (mask.isConnected) {
        close();
        toast(t('chat.groupNeedBinding'), 'bad');
      }
      void e;
      return;
    }
    const body = mask.querySelector('.dlg-body');
    body.innerHTML = `<p class="chat-group-field">${esc(t('chat.groupCreateHint'))}</p>`
      + '<section class="chat-group-section">'
      + `<label class="chat-group-field"><b>${esc(t('chat.groupOrg'))}</b></label>`
      + `<select data-new-group-org aria-label="${esc(t('chat.groupOrg'))}">`
      + orgOptions.map(/** @param {any} [org] */ org => `<option value="${esc(org.id)}">${esc(org.name || org.id)}</option>`).join('')
      + '</select>'
      + `<label class="chat-group-field"><b>${esc(t('chat.groupAnchorLabel'))}</b></label>`
      + `<select data-new-group-anchor aria-label="${esc(t('chat.groupAnchorLabel'))}" disabled><option value="">${esc(t('chat.groupLoading'))}</option></select>`
      + `<label class="chat-group-field"><b>${esc(t('chat.groupTitleLabel'))}</b></label>`
      + `<input type="text" data-new-group-title maxlength="120" placeholder="${esc(t('chat.groupTitlePlaceholder'))}" aria-label="${esc(t('chat.groupTitleLabel'))}">`
      + `<label class="chat-group-field"><b>${esc(t('chat.groupParticipantsLabel'))}</b></label>`
      + '<div class="chat-participant-list" data-new-group-participants></div>'
      + '<div class="chat-group-error" role="alert" data-new-group-error></div>'
      + '</section>';
    const orgSel = mask.querySelector('[data-new-group-org]');
    const anchorSel = mask.querySelector('[data-new-group-anchor]');
    const titleInput = mask.querySelector('[data-new-group-title]');
    const participantsHost = mask.querySelector('[data-new-group-participants]');
    const errorEl = mask.querySelector('[data-new-group-error]');
    const ownerIdFor = /** @param {string} orgId */ (orgId) => {
      const binding = bindings.find(/** @param {any} [b] */ b => b.organizationId === orgId);
      return binding ? binding.employeeId : '';
    };
    const renderParticipants = /** @param {string} orgId */ (orgId) => {
      const ownerId = ownerIdFor(orgId);
      const employees = (state.chatEmployees || []).filter(/** @param {any} [employee] */ employee =>
        employee && employee.id && employee.id !== ownerId && (!orgId || !employee.organizationId || employee.organizationId === orgId));
      if (!employees.length) {
        participantsHost.innerHTML = `<div class="chat-group-field">${esc(t('chat.groupNoAvailable'))}</div>`;
        return;
      }
      participantsHost.innerHTML = employees.map(/** @param {any} employee @param {number} index */ (employee, index) => {
        const isAgent = employee.type === 'agent';
        const inputId = `chatNewGroupPart-${index}`;
        const meta = [
          isAgent ? t('chat.agent') : t('chat.human'),
          employee.staffId || employee.id,
        ].filter(Boolean).join(' · ');
        return `<div class="chat-participant-option">`
          + `<input id="${esc(inputId)}" type="checkbox" data-new-group-participant value="${esc(employee.id)}">`
          + `<label for="${esc(inputId)}"><span class="chat-mention-name">${esc(employee.name || employee.id)}</span><span class="chat-mention-meta">${esc(meta)}</span></label>`
          + (isAgent
            ? `<select data-new-group-participant-policy data-employee-id="${esc(employee.id)}" aria-label="${esc(t('chat.groupPolicyLabel'))}">`
              + ['mention', 'manual', 'reply'].map(/** @param {string} [policy] */ policy =>
                `<option value="${policy}">${esc(chatPolicyLabel(policy))}</option>`).join('')
              + '</select>'
            : `<span class="chat-group-badge">${esc(t('chat.human'))}</span>`)
          + '</div>';
      }).join('');
    };
    /** @param {string} orgId */
    const loadOrgData = async (orgId) => {
      if (!orgId) return;
      renderParticipants(orgId);
      if (submitBtn) submitBtn.disabled = true;
      anchorSel.disabled = true;
      anchorSel.innerHTML = `<option value="">${esc(t('chat.groupLoading'))}</option>`;
      let cards = [];
      let tasks = [];
      try {
        const [boardData, orgData] = await Promise.all([
          api('GET', `/api/v1/board/tasks?organizationId=${encodeURIComponent(orgId)}`),
          api('GET', `/api/v1/org/tasks?organizationId=${encodeURIComponent(orgId)}`),
        ]);
        cards = Array.isArray(boardData && boardData.tasks) ? boardData.tasks : [];
        tasks = Array.isArray(orgData && orgData.tasks) ? orgData.tasks : [];
      } catch { cards = []; tasks = []; }
      if (!mask.isConnected || !orgSel || orgSel.value !== orgId) return;
      const options = [];
      for (const card of cards) {
        if (!card || !card.id) continue;
        options.push({
          value: `board_card:${card.id}`,
          label: `[${t('chat.anchor.board_card')}] ${card.title || card.id}${card.status ? ' (' + card.status + ')' : ''}`,
        });
      }
      for (const task of tasks) {
        if (!task || !task.id) continue;
        options.push({
          value: `org_task:${task.id}`,
          label: `[${t('chat.anchor.org_task')}] ${task.title || task.id}${task.status ? ' (' + task.status + ')' : ''}`,
        });
      }
      if (!options.length) {
        anchorSel.disabled = true;
        anchorSel.innerHTML = `<option value="">${esc(t('chat.groupNoTasks'))}</option>`;
        return;
      }
      anchorSel.disabled = false;
      anchorSel.innerHTML = options.map(/** @param {any} [option] */ option =>
        `<option value="${esc(option.value)}">${esc(option.label)}</option>`).join('');
      if (submitBtn) submitBtn.disabled = false;
    };
    if (orgSel) {
      orgSel.addEventListener('change', () => { loadOrgData(orgSel.value); });
      await loadOrgData(orgSel.value);
    }
    if (titleInput && titleInput.focus) titleInput.focus();
    mask.addEventListener('click', async (ev) => {
      const target = ev.target;
      if (!target || !target.closest || !target.closest('[data-new-group-submit]')) return;
      if (errorEl) errorEl.textContent = '';
      const orgId = orgSel ? orgSel.value : '';
      const anchorValue = anchorSel ? anchorSel.value : '';
      if (!orgId || !anchorValue) {
        toast(t('chat.groupNeedAnchor'), 'bad');
        if (errorEl) errorEl.textContent = t('chat.groupNeedAnchor');
        return;
      }
      const sep = anchorValue.indexOf(':');
      const kind = sep >= 0 ? anchorValue.slice(0, sep) : '';
      const objectId = sep >= 0 ? anchorValue.slice(sep + 1) : '';
      const participants = Array.from(mask.querySelectorAll('[data-new-group-participant]:checked')).map(/** @param {any} [cb] */ cb => {
        const employeeId = cb.value;
        const employee = chatEmployeeById(employeeId);
        /** @type {Record<string, any>} */
        const entry = { employeeId };
        if (employee && employee.type === 'agent') {
          const policySel = Array.from(mask.querySelectorAll('[data-new-group-participant-policy]'))
            .find(/** @param {any} [sel] */ sel => sel.getAttribute('data-employee-id') === employeeId);
          if (policySel) entry.policy = /** @type {any} */ (policySel).value;
        }
        return entry;
      });
      const title = titleInput ? String(titleInput.value || '').trim() : '';
      /** @type {Record<string, any>} */
      const payload = { kind: 'task_group', organizationId: orgId, anchor: { kind, objectId }, participants };
      if (title) payload.title = title;
      if (submitBtn) submitBtn.disabled = true;
      try {
        const res = await principalApi('POST', '/api/v1/chat/conversations', payload);
        const conv = res && res.conversation;
        if (!conv || !conv.id) throw new Error('no conversation returned');
        close();
        stopChatStream();
        const summary = { ...conv, employeeId: conv.employeeId || '', unreadCount: conv.unreadCount || 0, lastMessage: conv.lastMessage || null };
        state.chatConversations = [summary, ...(state.chatConversations || []).filter(/** @param {any} [c] */ c => c.id !== conv.id)];
        state.chatConversationId = conv.id;
        state.chatConversation = summary;
        state.chatEmployeeId = '';
        state.chatWorkspaceInfo = null;
        state.chatMessages = [];
        state.chatMessageNextBefore = null;
        state.chatMessageHasMore = false;
        state.chatReplyTo = null;
        state.chatMentionOpen = false;
        try { localStorage.setItem('zeus_chat_last_conversation', conv.id); } catch { /* private mode */ }
        renderChatWho();
        renderChatConversations();
        renderChatCompose();
        setChatThreadOpen(true);
        await loadChatThread();
        toast(t('chat.groupCreated'), 'ok');
      } catch (/** @type {any} */ e) {
        if (submitBtn) submitBtn.disabled = false;
        const message = t('chat.groupCreateFail', { msg: e.message });
        toast(message, 'bad');
        if (errorEl) errorEl.textContent = message;
      }
    });
  }

  $('chatSend').addEventListener('click', function () {
    const send = $('chatSend');
    if (send && send.getAttribute('data-mode') === 'stop') { stopChatTurn(); return; }
    sendChat();
  });
  $('chatNew').addEventListener('click', newChatConversation);
  if ($('chatNewGroup')) $('chatNewGroup').addEventListener('click', function () { openChatTaskGroupDialog(); });
  if ($('chatGroupInfoToggle')) $('chatGroupInfoToggle').addEventListener('click', function () { openChatGroupDialog(); });
  if ($('chatOrgTaskStrip')) $('chatOrgTaskStrip').addEventListener('click', async function (/** @type {any} */ ev) {
    const target = ev.target && ev.target.closest ? ev.target.closest('button') : null;
    if (!target) return;
    const stripToggle = target.closest('[data-org-task-strip-toggle]');
    if (stripToggle) {
      state.chatOrgTaskStripExpandDone = !state.chatOrgTaskStripExpandDone;
      renderChatOrgTaskStrip();
      return;
    }
    const stripRetryEdit = target.closest('[data-org-task-strip-retry-edit]');
    if (stripRetryEdit) {
      const retryEditTaskId = stripRetryEdit.getAttribute('data-org-task-strip-retry-edit') || '';
      if (retryEditTaskId) await openChatOrgTaskRetryEditFromStrip(retryEditTaskId, stripRetryEdit);
      return;
    }
    const stripFailedRetry = target.closest('[data-org-task-strip-retry]');
    if (stripFailedRetry) {
      const failedRetryTaskId = stripFailedRetry.getAttribute('data-org-task-strip-retry') || '';
      if (failedRetryTaskId) await retryChatOrgTaskFromStrip(failedRetryTaskId, stripFailedRetry);
      return;
    }
    const stripPrecheckRetry = target.closest('[data-org-task-strip-precheck-retry]');
    if (stripPrecheckRetry) {
      const retryTaskId = stripPrecheckRetry.getAttribute('data-org-task-strip-precheck-retry') || '';
      if (retryTaskId) {
        stripPrecheckRetry.disabled = true;
        await retryChatOrgTaskPreflight(retryTaskId);
      }
      return;
    }
    const stripPrecheck = target.closest('[data-org-task-strip-precheck]');
    if (stripPrecheck) {
      const precheckTaskId = stripPrecheck.getAttribute('data-org-task-strip-precheck') || '';
      if (precheckTaskId) await handleChatOrgTaskPrecheckAction('toggle', precheckTaskId);
      return;
    }
    const stripDispatch = target.closest('[data-org-task-strip-dispatch]');
    if (stripDispatch) {
      const taskId = stripDispatch.getAttribute('data-org-task-strip-dispatch') || '';
      if (!taskId) return;
      stripDispatch.disabled = true;
      try {
        const result = await api('POST', '/api/v1/org/tasks/' + encodeURIComponent(taskId) + '/dispatch', {});
        const task = result && result.task && result.task.id ? result.task : (result && result.id ? result : null);
        if (task) {
          if (!state.chatOrgTaskDetails) state.chatOrgTaskDetails = {};
          state.chatOrgTaskDetails[String(task.id)] = task;
        }
        toast(t('chat.orgTask.dispatched'), 'ok');
        renderChatOrgTaskStrip();
        stopChatOrgTaskStripPoll();
        scheduleChatOrgTaskStripPoll();
        if (state.chatConversationId) void fetchChatConversationDetail(state.chatConversationId).then(() => renderChatGroupBanner()).catch(() => {});
      } catch (/** @type {any} */ e) {
        const blockedPreflight = e && e.body && e.body.details && e.body.details.preflight && typeof e.body.details.preflight.ready === 'boolean' ? e.body.details.preflight : null;
        if (blockedPreflight) {
          toast(t('chat.orgTask.precheckBlockedToast'), 'bad');
          await handleChatOrgTaskPrecheckAction('open', taskId, null, blockedPreflight);
        } else {
          toast(chatOrgTaskErrorText(e), 'bad');
        }
        if (stripDispatch.isConnected) stripDispatch.disabled = false;
      }
      return;
    }
    const stripReviewDiff = target.closest('[data-org-task-strip-review-diff]');
    if (stripReviewDiff) {
      const taskId = stripReviewDiff.getAttribute('data-org-task-strip-review-diff') || '';
      if (taskId) await handleChatOrgTaskInlineReviewAction('toggle', taskId);
      return;
    }
    const stripOpen = target.closest('[data-org-task-strip-open]');
    if (stripOpen) {
      const taskId = stripOpen.getAttribute('data-org-task-strip-open') || '';
      if (taskId) await openChatGroupDialog({ taskId });
    }
  });
  if ($('chatOrgTaskInlineReview')) $('chatOrgTaskInlineReview').addEventListener('click', async function (/** @type {any} */ ev) {
    const target = ev.target && ev.target.closest ? ev.target.closest('button') : null;
    if (!target) return;
    const panel = $('chatOrgTaskInlineReview');
    const closeBtn = target.closest('[data-org-task-strip-review-close]');
    if (closeBtn) {
      await handleChatOrgTaskInlineReviewAction('close', closeBtn.getAttribute('data-org-task-strip-review-close') || '', panel);
      return;
    }
    const rejectToggleBtn = target.closest('[data-org-task-strip-reject-toggle]');
    if (rejectToggleBtn) {
      await handleChatOrgTaskInlineReviewAction('reject-toggle', rejectToggleBtn.getAttribute('data-org-task-strip-reject-toggle') || '', panel);
      return;
    }
    const acceptBtn = target.closest('[data-org-task-strip-accept]');
    if (acceptBtn) {
      await handleChatOrgTaskInlineReviewAction('accept', acceptBtn.getAttribute('data-org-task-strip-accept') || '', panel);
      return;
    }
    const rejectSubmitBtn = target.closest('[data-org-task-strip-reject-submit]');
    if (rejectSubmitBtn) {
      await handleChatOrgTaskInlineReviewAction('reject-submit', rejectSubmitBtn.getAttribute('data-org-task-strip-reject-submit') || '', panel);
      return;
    }
    const rejectOriginalBtn = target.closest('[data-org-task-strip-reject-original]');
    if (rejectOriginalBtn) {
      await handleChatOrgTaskInlineReviewAction('reject-original', rejectOriginalBtn.getAttribute('data-org-task-strip-reject-original') || '', panel);
      return;
    }
    const openDetailBtn = target.closest('[data-org-task-strip-open]');
    if (openDetailBtn) {
      const taskId = openDetailBtn.getAttribute('data-org-task-strip-open') || '';
      if (taskId) await openChatGroupDialog({ taskId });
    }
  });
  if ($('chatOrgTaskInlinePrecheck')) $('chatOrgTaskInlinePrecheck').addEventListener('click', async function (/** @type {any} */ ev) {
    const target = ev.target && ev.target.closest ? ev.target.closest('button') : null;
    if (!target) return;
    const panel = $('chatOrgTaskInlinePrecheck');
    const fixTaskBtn = target.closest('[data-precheck-fix-task]');
    if (fixTaskBtn) {
      await openChatOrgTaskPrecheckFixTask(fixTaskBtn.getAttribute('data-precheck-fix-task') || '');
      return;
    }
    const fixEmployeeBtn = target.closest('[data-precheck-fix-employee]');
    if (fixEmployeeBtn) {
      await openChatOrgTaskPrecheckFixEmployee(
        fixEmployeeBtn.getAttribute('data-precheck-fix-employee') || '',
        fixEmployeeBtn.getAttribute('data-precheck-fix-employee-org') || ''
      );
      return;
    }
    const closeBtn = target.closest('[data-org-task-precheck-close]');
    if (closeBtn) {
      await handleChatOrgTaskPrecheckAction('close', closeBtn.getAttribute('data-org-task-precheck-close') || '', panel);
      return;
    }
    const previewBtn = target.closest('[data-org-task-precheck-preview]');
    if (previewBtn) {
      await handleChatOrgTaskPrecheckAction('preview', previewBtn.getAttribute('data-org-task-precheck-preview') || '', panel);
      return;
    }
    const saveBtn = target.closest('[data-org-task-precheck-save]');
    if (saveBtn) {
      await handleChatOrgTaskPrecheckAction('save', saveBtn.getAttribute('data-org-task-precheck-save') || '', panel);
      return;
    }
    const saveDispatchBtn = target.closest('[data-org-task-precheck-save-dispatch]');
    if (saveDispatchBtn) {
      await handleChatOrgTaskPrecheckAction('save-dispatch', saveDispatchBtn.getAttribute('data-org-task-precheck-save-dispatch') || '', panel);
      return;
    }
  });
  if ($('chatGroupUpgradeToggle')) $('chatGroupUpgradeToggle').addEventListener('click', function () { openChatGroupDialog(true); });
  if ($('chatMentionToggle')) $('chatMentionToggle').addEventListener('click', function (/** @type {any} */ ev) {
    ev.stopPropagation();
    toggleChatMentionMenu();
  });
  if ($('chatMentionMenu')) $('chatMentionMenu').addEventListener('click', function (/** @type {any} */ ev) {
    const target = ev.target && ev.target.closest ? ev.target.closest('[data-chat-mention]') : null;
    if (!target) return;
    insertChatMention(target.getAttribute('data-chat-mention'));
  });
  if ($('chatMentionMenu')) $('chatMentionMenu').addEventListener('keydown', function (/** @type {any} */ ev) {
    if (ev.key === 'ArrowDown') { ev.preventDefault(); ev.stopPropagation(); moveChatMentionSelection(1); return; }
    if (ev.key === 'ArrowUp') { ev.preventDefault(); ev.stopPropagation(); moveChatMentionSelection(-1); return; }
    if (ev.key === 'Escape') { ev.preventDefault(); ev.stopPropagation(); closeChatMentionMenu(); return; }
    if (ev.key === 'Enter' || ev.key === 'Tab') {
      ev.preventDefault();
      ev.stopPropagation();
      const target = ev.target && ev.target.closest ? ev.target.closest('[data-chat-mention]') : null;
      const items = state.chatMentionItems || [];
      const chosen = target ? target.getAttribute('data-chat-mention') : (items[state.chatMentionIndex] || {}).staffId;
      if (chosen) insertChatMention(chosen);
    }
  });
  if ($('chatReplyBar')) $('chatReplyBar').addEventListener('click', function (/** @type {any} */ ev) {
    const cancel = ev.target && ev.target.closest ? ev.target.closest('[data-chat-reply-cancel]') : null;
    if (cancel) clearChatReplyTarget();
  });
  document.addEventListener('click', function (/** @type {any} */ ev) {
    if (!state.chatMentionOpen) return;
    const target = ev.target;
    if (target && target.closest && (target.closest('#chatMentionMenu') || target.closest('#chatMentionToggle'))) return;
    closeChatMentionMenu();
  });
  if ($('chatBack')) $('chatBack').addEventListener('click', function () { setChatThreadOpen(false); });
  $('chatSearch').addEventListener('input', renderChatConversations);
  $('chatRuntimeSel').addEventListener('change', changeChatRuntime);
  $('chatInput').addEventListener('input', function () { autosizeChatInput(); updateChatSlashMenu(); });
  $('chatInput').addEventListener('keydown', chatInputKeydown);
  $('chatSkillMenu').addEventListener('mousedown', function (/** @type {any} */ ev) {
    const item = ev.target && ev.target.closest ? ev.target.closest('.chat-skill-item') : null;
    if (!item) return;
    ev.preventDefault();
    selectChatSkill(Number(item.dataset.idx));
  });
  $('chatSkillChips').addEventListener('click', function (/** @type {any} */ ev) {
    const btn = ev.target && ev.target.closest ? ev.target.closest('[data-chip-id]') : null;
    if (!btn) return;
    state.chatPendingSkills = state.chatPendingSkills.filter(/** @param {any} [s] */ s => s.id !== btn.dataset.chipId);
    renderChatChips();
  });
  $('chatConvs').addEventListener('click', function (/** @type {any} */ ev) {
    /** @type {any} */
    const tgt = ev.target && ev.target.closest ? ev.target : null;
    if (!tgt) return;
    const renameBtn = tgt.closest('[data-conv-rename]');
    if (renameBtn) { ev.stopPropagation(); renameChatConversation(renameBtn.dataset.convRename); return; }
    const deleteBtn = tgt.closest('[data-conv-delete]');
    if (deleteBtn) { ev.stopPropagation(); deleteChatConversation(deleteBtn.dataset.convDelete); return; }
    if (tgt.closest('[data-chat-new]')) { openChatEmployeePicker(); return; }
    const btn = tgt.closest('.chat-conv-main');
    if (!btn) return;
    selectChatConversation(btn.dataset.convId);
  });
  // 代码块复制按钮 + 重试按钮 + 权限卡应答：都委托在消息区上，复制与重试不依赖
  // 是否有流在跑。
  $('chatLog').addEventListener('click', function (ev) {
    const target = ev.target && ev.target.closest ? ev.target : null;
    if (!target || !target.closest) return;
    const earlierBtn = target.closest('[data-chat-earlier]');
    if (earlierBtn) { loadEarlierChatMessages(); return; }
    const replyBtn = target.closest('[data-chat-reply]');
    if (replyBtn) { setChatReplyTarget(replyBtn.getAttribute('data-chat-reply')); return; }
    const foldBtn = target.closest('[data-chat-fold]');
    if (foldBtn) { toggleChatFold(foldBtn.getAttribute('data-chat-fold')); return; }
    const copyBtn = target.closest('[data-copy-code]');
    if (copyBtn) { copyChatCode(copyBtn); return; }
    const retryBtn = target.closest('[data-retry-turn]');
    if (retryBtn) { retryChatTurn(retryBtn.dataset.retryTurn); return; }
    const openWs = target.closest('[data-open-workspace]');
    if (openWs) { openChatWorkspaceDialog(); return; }
    if (target.closest('[data-chat-new]')) { openChatEmployeePicker(); return; }
    const suggestBtn = target.closest('[data-chat-suggest]');
    if (suggestBtn) { applyChatSuggestion(Number(suggestBtn.dataset.chatSuggest)); return; }
    const stream = state.chatStream;
    if (!stream) return;
    const card = target.closest('[data-perm-id]');
    if (!card) return;
    const scopeBtn = target.closest('[data-perm-scope]');
    const rejectBtn = target.closest('[data-perm-reject]');
    if (scopeBtn) answerChatPermission(stream.turnId, card.dataset.permId, 'selected', scopeBtn.dataset.permScope);
    else if (rejectBtn) answerChatPermission(stream.turnId, card.dataset.permId, 'cancelled');
  });
  $('chatLog').addEventListener('scroll', updateChatUserActive, { passive: true });
  if ($('chatUserRail')) $('chatUserRail').addEventListener('click', function (/** @type {any} */ ev) {
    const target = ev.target && ev.target.closest ? ev.target.closest('[data-chat-user-jump]') : null;
    if (!target) return;
    closeChatUserNav();
    jumpToChatMessage(target.getAttribute('data-chat-user-jump'));
  });
  if ($('chatUserRail')) $('chatUserRail').addEventListener('keydown', function (/** @type {any} */ ev) {
    if (ev.key !== 'ArrowDown' && ev.key !== 'ArrowUp' && ev.key !== 'Home' && ev.key !== 'End') return;
    const buttons = Array.from($('chatUserRail').querySelectorAll('[data-chat-user-jump]'));
    if (!buttons.length) return;
    ev.preventDefault();
    const current = buttons.indexOf(document.activeElement);
    let next = current;
    if (ev.key === 'Home') next = 0;
    else if (ev.key === 'End') next = buttons.length - 1;
    else if (ev.key === 'ArrowDown') next = Math.min(buttons.length - 1, current + 1);
    else next = Math.max(0, current - 1);
    const button = buttons[next];
    if (button && button.focus) button.focus();
  });
  if ($('chatUserNavToggle')) $('chatUserNavToggle').addEventListener('click', function () {
    const open = !document.body.classList.contains('chat-user-nav-open');
    closeChatOverlays();
    document.body.classList.toggle('chat-user-nav-open', open);
    $('chatUserNavToggle').setAttribute('aria-expanded', open ? 'true' : 'false');
    $('chatUserNavScrim').hidden = !open;
    if (open) updateChatUserActive();
  });
  if ($('chatUserNavScrim')) $('chatUserNavScrim').addEventListener('click', closeChatUserNav);
  document.addEventListener('keydown', function (/** @type {any} */ ev) {
    if (ev.key === 'Escape' && document.body.classList.contains('chat-user-nav-open')) closeChatUserNav();
    if (ev.key === 'Escape' && state.view === 'chat') closeChatOverlays();
    if ((ev.metaKey || ev.ctrlKey) && String(ev.key || '').toLowerCase() === 'k' && state.view === 'chat') {
      ev.preventDefault();
      closeChatOverlays();
      document.body.classList.add('chat-search-open');
      if ($('chatSearchToggle')) $('chatSearchToggle').setAttribute('aria-expanded', 'true');
      if ($('chatSearchInput')) $('chatSearchInput').focus();
    }
  });
  if ($('chatSearchToggle')) $('chatSearchToggle').addEventListener('click', function () {
    const open = !document.body.classList.contains('chat-search-open');
    closeChatOverlays();
    document.body.classList.toggle('chat-search-open', open);
    $('chatSearchToggle').setAttribute('aria-expanded', open ? 'true' : 'false');
    if (open && $('chatSearchInput')) $('chatSearchInput').focus();
  });
  if ($('chatOptionsToggle')) $('chatOptionsToggle').addEventListener('click', function () {
    const open = !document.body.classList.contains('chat-options-open');
    closeChatOverlays();
    document.body.classList.toggle('chat-options-open', open);
    $('chatOptionsToggle').setAttribute('aria-expanded', open ? 'true' : 'false');
  });
  if ($('chatWorkspaceChip')) $('chatWorkspaceChip').addEventListener('click', function () { openChatWorkspaceDialog(); });
  if ($('chatSearchForm')) $('chatSearchForm').addEventListener('submit', function (/** @type {any} */ ev) { ev.preventDefault(); runChatSearch(); });
  if ($('chatSearchClear')) $('chatSearchClear').addEventListener('click', function () { resetChatSearch(); });
  if ($('chatExport')) $('chatExport').addEventListener('click', downloadChatExport);
  if ($('chatSearchInput')) $('chatSearchInput').addEventListener('keydown', function (/** @type {any} */ ev) { if (ev.key === 'Escape') resetChatSearch(); });
  if ($('chatSearchResults')) $('chatSearchResults').addEventListener('click', function (/** @type {any} */ ev) {
    const target = ev.target && ev.target.closest ? ev.target : null;
    if (!target || !target.closest) return;
    const step = target.closest('[data-chat-search-step]');
    if (step) {
      const hits = state.chatSearchResults || [];
      if (!hits.length) return;
      const delta = Number(step.getAttribute('data-chat-search-step'));
      const next = state.chatSearchActiveIndex < 0 ? 0 : state.chatSearchActiveIndex + delta;
      if (next < 0 || next >= hits.length) return;
      openChatSearchHit(hits[next], next);
      return;
    }
    const hit = target.closest('[data-chat-search-hit]');
    if (hit) {
      const hits = state.chatSearchResults || [];
      const index = hits.findIndex(/** @param {any} [item] */ item => item.id === hit.getAttribute('data-chat-search-hit'));
      openChatSearchHit(hits[index], index);
    }
  });

  function startPoll() {
    if (state.timer) return;
    state.timer = setInterval(function () {
      // 标签页隐藏时暂停后台轮询，与采样器一致，避免不可见时空打接口。
      if (state.poll && state.view !== 'connect' && state.conn.base && !document.hidden) refreshView();
    }, 10000);
  }
  function stopPoll() { if (state.timer) { clearInterval(state.timer); state.timer = null; } }

  // 标签页重新可见时立即刷新一次，不必等下一个 10s 周期。
  document.addEventListener('visibilitychange', function () {
    if (!document.hidden && state.poll && state.view !== 'connect' && state.conn.base) refreshView();
  });

  // 并发趋势采样器：3s 常驻，仅在监控视图且页面可见时取数
  setInterval(sampleMetrics, 3000);

  /**
   * @param {any} [root]
   */
function enhanceResponsiveTables(root) {
    if (!root || !root.querySelectorAll) return;
    root.querySelectorAll('table').forEach(/** @param {any} [table] */ table => {
      if (table.classList.contains('org-table') || table.classList.contains('responsive-table')) return;
      const firstRow = table.rows && table.rows[0];
      if (!firstRow || !firstRow.cells.length) return;
      const headerCells = Array.from(firstRow.cells);
      if (!headerCells.every(cell => cell.tagName === 'TH')) return;
      const headers = headerCells.map(cell => (cell.textContent || '').trim());
      if (!headers.some(Boolean)) return;
      table.classList.add('responsive-table');
      firstRow.classList.add('responsive-table-head');
      for (let r = 1; r < table.rows.length; r++) {
        Array.from(table.rows[r].cells).forEach((cell, index) => {
          if (cell.colSpan > 1) return;
          if (!cell.getAttribute('data-label') && headers[index]) cell.setAttribute('data-label', headers[index]);
          if (cell.querySelector('button,a,[role="button"]')) cell.classList.add('responsive-table-actions');
        });
      }
    });
  }
  function observeResponsiveTables() {
    const main = document.querySelector('.main');
    if (!main) return;
    enhanceResponsiveTables(main);
    if (typeof MutationObserver === 'undefined') return;
    let queued = false;
    const observer = new MutationObserver(function () {
      if (queued) return;
      queued = true;
      requestAnimationFrame(function () {
        queued = false;
        enhanceResponsiveTables(main);
      });
    });
    observer.observe(main, { childList: true, subtree: true });
  }

  function initMobileFolds() {
    if (typeof window.matchMedia !== 'function') return;
    if (!window.matchMedia('(max-width: 760px)').matches) return;
    document.querySelectorAll('details.mobile-fold').forEach(details => { (/** @type {HTMLDetailsElement} */ (details)).open = false; });
  }

  // ===== 初始化 =====
  initMobileFolds();
  observeResponsiveTables();
  $('cBase').value = state.conn.base;
  $('cToken').value = state.conn.token;
  loadSkills();
  startPoll();
  route();
})();
