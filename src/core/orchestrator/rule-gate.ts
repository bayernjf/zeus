// The gate's verdict, decided by deterministic rules first and the model judge
// second. A model judge can slip forbidden copy through; the rules cannot.
//
// Ported order from the source product's gate node: prohibited terms > brand
// coverage > minimum score > model verdict. The attempt number appears in the
// rejection text on purpose: a deterministic endpoint that receives an
// identical rework note regenerates identical input and the same violation
// forever, so the note must change between attempts.

import type { DagSpec } from './dag.js';
import { hitsWithContext, type ProhibitedHit } from './prohibited.js';

export type RuleGateLocale = 'zh' | 'en';

export type RuleGateModelVerdict = {
  passed: boolean;
  reason: string;
  score?: number;
};

export type RuleGateOptions = {
  /** The artifact under review. */
  output: string;
  /** 1-based attempt number; carried into the rejection text. */
  attempt: number;
  modelVerdict: RuleGateModelVerdict;
  /** Terms declared upstream; any occurrence fails the gate. */
  prohibitedTerms?: readonly string[];
  /** Brand words that must appear at least `minBrandCoverage` of. */
  brandTerms?: readonly string[];
  minBrandCoverage?: number;
  minScore?: number;
  locale?: RuleGateLocale;
};

export type RuleGateRule = 'prohibited' | 'brand-coverage' | 'min-score' | 'model';

export type RuleGateResult = {
  passed: boolean;
  reason: string;
  rule: RuleGateRule;
  score?: number;
  /** Present when the prohibited rule decided; every hit is enumerated. */
  prohibited?: { total: number; hits: ProhibitedHit[] };
  /** Fraction of declared brand terms found; 1 when none were declared. */
  brandCoverage: number;
};

const TERM_SEPARATORS = /[\n,，、;；\s]+/;

/**
 * Terms declared on any ancestor node's params under `key`, walked through
 * `dependsOn`. The source product read this from its `source` node kind; a
 * generic DAG has no such kind, so any ancestor may declare them.
 */
export function collectUpstreamTerms(spec: DagSpec, nodeId: string, key: string): string[] {
  const byId = new Map(spec.nodes.map(node => [node.id, node]));
  const visited = new Set<string>();
  const terms = new Set<string>();
  const pending = [...(byId.get(nodeId)?.dependsOn ?? [])];

  while (pending.length > 0) {
    const id = pending.pop() as string;
    if (visited.has(id)) continue;
    visited.add(id);
    const node = byId.get(id);
    if (node === undefined) continue;
    const raw = node.params?.[key];
    if (typeof raw === 'string') {
      for (const part of raw.split(TERM_SEPARATORS)) {
        if (part.length > 0) terms.add(part);
      }
    }
    pending.push(...(node.dependsOn ?? []));
  }

  return [...terms];
}

function termCounts(hits: readonly ProhibitedHit[], locale: RuleGateLocale): string {
  const joiner = locale === 'zh' ? '、' : ', ';
  return hits
    .map(hit => (hit.count > 1 ? `${hit.term}×${hit.count}` : hit.term))
    .join(joiner);
}

function locations(hits: readonly ProhibitedHit[]): string {
  return hits.flatMap(hit => hit.snippets.map(snippet => `「${hit.term}」${snippet}`)).join('；');
}

function prohibitedReason(
  report: { total: number; hits: readonly ProhibitedHit[] },
  attempt: number,
  locale: RuleGateLocale,
): string {
  const where = locations(report.hits);
  if (locale === 'en') {
    return (
      `${String(report.total)} prohibited term occurrence(s) (${termCounts(report.hits, locale)}), attempt ${String(attempt)}.` +
      (where.length > 0 ? ` Locations: ${where}.` : '') +
      ' Rewrite every sentence above and remove these words and any phrase containing them' +
      ' (matching is by substring, so compounds containing the character also count),' +
      ' then re-read the whole text for anything missed. Returned upstream for a rewrite.'
    );
  }
  return (
    `命中禁用词共 ${String(report.total)} 处（${termCounts(report.hits, locale)}），第 ${String(attempt)} 次质检。` +
    (where.length > 0 ? ` 出现位置：${where}。` : '') +
    '请逐句改写上述句子，彻底移除这些词及任何包含它们的短语（质检按“包含”匹配，含该字的词组同样违规），' +
    '并通读全文确认没有其它遗漏处，已退回上游重写'
  );
}

/**
 * Decide the gate: deterministic rules override the model, in a fixed order.
 * The model verdict is the fallback, not the authority.
 */
export function ruleGate(options: RuleGateOptions): RuleGateResult {
  const locale = options.locale ?? 'zh';
  const prohibitedTerms = options.prohibitedTerms ?? [];
  const brandTerms = options.brandTerms ?? [];
  const hits = hitsWithContext(options.output, prohibitedTerms);
  const brandHits = brandTerms.filter(term => options.output.includes(term));
  const brandCoverage = brandTerms.length > 0 ? brandHits.length / brandTerms.length : 1;

  if (hits.total > 0) {
    return {
      passed: false,
      rule: 'prohibited',
      reason: prohibitedReason(hits, options.attempt, locale),
      prohibited: hits,
      brandCoverage,
      ...(options.modelVerdict.score !== undefined ? { score: options.modelVerdict.score } : {}),
    };
  }

  const minBrand = options.minBrandCoverage;
  if (minBrand !== undefined && brandCoverage < minBrand) {
    const reason =
      locale === 'en'
        ? `brand term coverage ${String(Math.round(brandCoverage * 100))}% is below the ${String(Math.round(minBrand * 100))}% threshold (returned upstream for a rewrite)`
        : `品牌词覆盖率 ${String(Math.round(brandCoverage * 100))}% 低于门槛 ${String(Math.round(minBrand * 100))}%（已退回上游重写）`;
    return {
      passed: false,
      rule: 'brand-coverage',
      reason,
      brandCoverage,
      ...(options.modelVerdict.score !== undefined ? { score: options.modelVerdict.score } : {}),
    };
  }

  const minScore = options.minScore;
  const score = options.modelVerdict.score;
  if (minScore !== undefined && score !== undefined && score < minScore) {
    const reason =
      locale === 'en'
        ? `quality score ${String(score)} is below the ${String(minScore)} threshold (returned upstream for a rewrite)`
        : `质量分 ${String(score)} 低于门槛 ${String(minScore)}（已退回上游重写）`;
    return { passed: false, rule: 'min-score', reason, score, brandCoverage };
  }

  return {
    passed: options.modelVerdict.passed,
    rule: 'model',
    reason: options.modelVerdict.reason,
    brandCoverage,
    ...(score !== undefined ? { score } : {}),
  };
}
