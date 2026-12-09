/**
 * Failure diagnosis for a DAG run.
 *
 * Ported from agent-world's `diagnose.ts`, minus the database and provider
 * coupling: this is three steps — distil the event log into structured failure
 * info, build a prompt from it, hand the prompt to an injected text generator.
 * The first two are deterministic and testable with no IO; only the third
 * touches a model, and only through a port the caller supplies.
 *
 * The event type here is a deliberately small, layer-neutral shape. `core/`
 * must not import the execution module's stored-event types, so callers map
 * their rows onto `DiagnosticEvent` (a straight projection of type/nodeId/
 * attempt/error/errorCode).
 */

/** One failed node, distilled from the run's event log. */
export type NodeFailure = {
  nodeId: string;
  /** The node's skill, when the caller supplied the DAG. */
  skill: string | null;
  attempt: number;
  errorCode: string | null;
  error: string;
};

/** Everything the diagnosis prompt needs, independent of storage. */
export type FailureInfo = {
  dagId: string;
  status: string;
  dataDomain: string | null;
  failures: NodeFailure[];
  /** Compact node lifecycle trail, oldest first, capped. */
  trail: string[];
  /** Set when the run stopped waiting rather than failing. */
  haltedNodeId: string | null;
  haltKind: string | null;
};

/** The only event fields diagnosis reads. */
export type DiagnosticEvent = {
  type: string;
  nodeId?: string | null;
  attempt?: number | null;
  error?: string | null;
  errorCode?: string | null;
  /** Free-text cause on skip / gate rows; kept for callers that have it. */
  reason?: string | null;
};

export type DiagnosticNode = { id: string; skill: string };

const MAX_TRAIL = 40;
const MAX_FAILURES = 10;
const MAX_ERROR_CHARS = 600;

/**
 * Distil a failed run's event log into the structured failure information the
 * prompt is built from. Pure and deterministic.
 *
 * Two honesty rules carried from the source: the trail is capped (a long run
 * must not overflow the prompt), and when no node failure exists the caller
 * gets an empty list rather than a fabricated one — a cancelled or halted run
 * genuinely has no failing node.
 */
export function buildFailureInfo(input: {
  dagId: string;
  status: string;
  dataDomain?: string | null;
  nodes?: readonly DiagnosticNode[];
  events: readonly DiagnosticEvent[];
  haltedNodeId?: string | null;
  haltKind?: string | null;
}): FailureInfo {
  const skills = new Map<string, string>();
  for (const node of input.nodes ?? []) skills.set(node.id, node.skill);

  const labelOf = (nodeId: string): string => {
    const skill = skills.get(nodeId);
    return skill ? `${nodeId}(${skill})` : nodeId;
  };

  const failures: NodeFailure[] = [];
  const trail: string[] = [];

  for (const event of input.events) {
    const nodeId = event.nodeId ?? null;
    switch (event.type) {
      case 'node.started':
        if (nodeId) trail.push(`▶ ${labelOf(nodeId)}`);
        break;
      case 'node.finished':
        if (nodeId) trail.push(`✓ ${labelOf(nodeId)}`);
        break;
      case 'node.failed': {
        if (!nodeId) break;
        const code = event.errorCode ?? null;
        trail.push(`✗ ${labelOf(nodeId)}${code ? ` [${code}]` : ''}`);
        failures.push({
          nodeId,
          skill: skills.get(nodeId) ?? null,
          attempt: event.attempt ?? 1,
          errorCode: code,
          error: (event.error ?? '').slice(0, MAX_ERROR_CHARS),
        });
        break;
      }
      case 'node.skipped':
        if (nodeId) trail.push(`⤼ ${labelOf(nodeId)}`);
        break;
      case 'gate.exhausted':
        if (nodeId) trail.push(`⊘ ${labelOf(nodeId)} retries exhausted`);
        break;
      case 'gate.verdict':
        if (nodeId) trail.push(`⊘ ${labelOf(nodeId)} rejected`);
        break;
    }
  }

  // The final attempt of a node wins: a retry that failed twice is one failure,
  // reported with its latest error.
  const deduped = new Map<string, NodeFailure>();
  for (const failure of failures) deduped.set(failure.nodeId, failure);

  return {
    dagId: input.dagId,
    status: input.status,
    dataDomain: input.dataDomain ?? null,
    failures: [...deduped.values()].slice(-MAX_FAILURES),
    trail: trail.slice(-MAX_TRAIL),
    haltedNodeId: input.haltedNodeId ?? null,
    haltKind: input.haltKind ?? null,
  };
}

/**
 * Build the diagnosis prompt.
 *
 * Server-side prompt, not UI copy, so it is written in Chinese to match the
 * rest of zeus's operator-facing text. It states the shape it wants and forbids
 * inventing detail the run did not provide — a diagnosis that invents a cause
 * is worse than none.
 */
export function buildDiagnosisPrompt(info: FailureInfo): string {
  const failureLines =
    info.failures.length > 0
      ? info.failures
          .map(failure => {
            const code = failure.errorCode ? `，错误码 ${failure.errorCode}` : '';
            const skill = failure.skill ? `，skill ${failure.skill}` : '';
            return `- 节点「${failure.nodeId}」${skill}，第 ${String(failure.attempt)} 次尝试${code}：${failure.error}`;
          })
          .join('\n')
      : '- 运行没有产生节点失败事件（可能是被中断、取消或等待人工决策）';

  const haltLine =
    info.haltedNodeId !== null
      ? `\n停机节点：${info.haltedNodeId}（类型 ${info.haltKind ?? 'unknown'}）`
      : '';

  return [
    '你是 zeus DAG 编排的执行故障诊断助手。请根据下面一次运行的信息，判断最可能的根因，并给出可以直接照做的修复建议。',
    '',
    `DAG：${info.dagId}`,
    `运行状态：${info.status}`,
    `数据域：${info.dataDomain ?? '（未指定）'}`,
    haltLine,
    '',
    '失败节点：',
    failureLines,
    '',
    '节点执行轨迹（按时间）：',
    info.trail.join(' → ') || '（无节点事件）',
    '',
    '请用简洁中文按以下结构输出，不要编造未提供的细节：',
    '1. 根因判断：一句话说明最可能的原因；',
    '2. 修复步骤：分条给出具体操作（精确到要改哪个节点的哪个配置，或需要补什么外部条件）；',
    '3. 若属于外部原因（限流 429、鉴权 401/403、超时、预算熔断），明确指出是平台侧还是配置侧的问题。',
  ]
    .filter(line => line !== '')
    .join('\n');
}

/** Port the caller supplies: one prompt in, one diagnosis out. */
export type TextGenPort = (prompt: string) => Promise<string>;

/**
 * Run the diagnosis through the injected port.
 *
 * An empty reply is an error, not a result: a blank diagnosis shown to an
 * operator reads as "no problem found", which is the opposite of the truth.
 */
export async function diagnoseRun(
  info: FailureInfo,
  textGen: TextGenPort,
): Promise<{ diagnosis: string }> {
  const prompt = buildDiagnosisPrompt(info);
  const diagnosis = await textGen(prompt);
  if (diagnosis.trim() === '') throw new Error('diagnosis model returned nothing');
  return { diagnosis };
}
