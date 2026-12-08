import { describe, expect, it } from 'vitest';
import type { DagSpec } from '../src/core/orchestrator/dag.js';
import { collectUpstreamTerms, ruleGate } from '../src/core/orchestrator/rule-gate.js';

/**
 * Ported from the source product's gate-prohibited-feedback test (92 lines,
 * one `it`): the model judge passes the copy, the deterministic prohibited
 * rule rejects it anyway, names every occurrence with its enclosing sentence,
 * and the rejection is what the upstream node is reworked with.
 */

const OFFENDING = '这是全网最好的产品。用过的人都说最好。可以闭眼入。';

describe('rule gate: deterministic rules outrank the model judge', () => {
  it('rejects passing copy that contains a prohibited term, with every occurrence', () => {
    const verdict = ruleGate({
      output: OFFENDING,
      attempt: 1,
      modelVerdict: { passed: true, reason: 'model ok' },
      prohibitedTerms: ['最'],
    });

    expect(verdict.passed).toBe(false);
    expect(verdict.rule).toBe('prohibited');
    expect(verdict.reason).toContain('命中禁用词共 2 处');
    expect(verdict.reason).toContain('最×2');
    expect(verdict.reason).toContain('这是全网最好的产品');
    expect(verdict.reason).toContain('用过的人都说最好');
    expect(verdict.prohibited?.total).toBe(2);
  });

  it('changes the rejection text between attempts on identical input', () => {
    const first = ruleGate({
      output: OFFENDING, attempt: 1, modelVerdict: { passed: true, reason: 'ok' }, prohibitedTerms: ['最'],
    });
    const second = ruleGate({
      output: OFFENDING, attempt: 2, modelVerdict: { passed: true, reason: 'ok' }, prohibitedTerms: ['最'],
    });
    // Same violation, same text, same "best" copy: a deterministic endpoint
    // would regenerate the identical artifact forever.
    expect(second.reason).toContain('第 2 次质检');
    expect(second.reason).not.toBe(first.reason);
    // The content problem itself must still be spelled out identically.
    expect(second.reason).toContain('命中禁用词共 2 处');
  });

  it('passes the model verdict through when no rule fires', () => {
    const verdict = ruleGate({
      output: '干净的文案。', attempt: 1, modelVerdict: { passed: true, reason: 'model ok' }, prohibitedTerms: ['最'],
    });
    expect(verdict.passed).toBe(true);
    expect(verdict.rule).toBe('model');
    expect(verdict.reason).toBe('model ok');
  });

  it('fails on brand coverage below the threshold', () => {
    const verdict = ruleGate({
      output: '只提到甲品牌。', attempt: 1, modelVerdict: { passed: true, reason: 'ok' },
      brandTerms: ['甲品牌', '乙品牌'], minBrandCoverage: 0.75,
    });
    expect(verdict.rule).toBe('brand-coverage');
    expect(verdict.brandCoverage).toBe(0.5);
    expect(verdict.reason).toContain('50%');
  });

  it('fails on a score below the threshold, and keeps the score', () => {
    const verdict = ruleGate({
      output: '一般文案。', attempt: 1, modelVerdict: { passed: true, reason: 'ok', score: 6 }, minScore: 8,
    });
    expect(verdict.rule).toBe('min-score');
    expect(verdict.score).toBe(6);
    expect(verdict.reason).toContain('6');
  });

  it('ranks prohibited above brand coverage and minimum score', () => {
    const verdict = ruleGate({
      output: '这是最好的产品。', attempt: 1,
      modelVerdict: { passed: true, reason: 'ok', score: 3 },
      prohibitedTerms: ['最'], brandTerms: ['甲品牌'], minBrandCoverage: 1, minScore: 9,
    });
    expect(verdict.rule).toBe('prohibited');
  });

  it('reports no brand requirement as full coverage', () => {
    const verdict = ruleGate({
      output: '文案。', attempt: 1, modelVerdict: { passed: true, reason: 'ok' },
    });
    expect(verdict.brandCoverage).toBe(1);
  });
});

describe('upstream term collection', () => {
  const spec: DagSpec = {
    dataDomain: 'personal',
    nodes: [
      { id: 'intake', skill: 'source', executors: ['e'], params: { prohibited: '最\n最好,绝了、第一' } },
      { id: 'brand', skill: 'brand', executors: ['e'], params: { brandTerms: '甲品牌 乙品牌' } },
      { id: 'forge', skill: 'text', executors: ['e'], dependsOn: ['intake', 'brand'] },
      { id: 'critic', skill: 'gate', executors: ['e'], dependsOn: ['forge'] },
    ],
  };

  it('walks ancestors and splits on the declared separators', () => {
    expect(collectUpstreamTerms(spec, 'critic', 'prohibited')).toEqual(['最', '最好', '绝了', '第一']);
    expect(collectUpstreamTerms(spec, 'critic', 'brandTerms')).toEqual(['甲品牌', '乙品牌']);
  });

  it('does not collect from a node that is not an ancestor', () => {
    expect(collectUpstreamTerms(spec, 'brand', 'prohibited')).toEqual([]);
  });

  it('de-duplicates a term declared on two ancestors', () => {
    const two: DagSpec = {
      dataDomain: 'personal',
      nodes: [
        { id: 'a', skill: 'source', executors: ['e'], params: { prohibited: '最' } },
        { id: 'b', skill: 'source', executors: ['e'], params: { prohibited: '最,绝了' } },
        { id: 'c', skill: 'text', executors: ['e'], dependsOn: ['a', 'b'] },
      ],
    };
    expect(collectUpstreamTerms(two, 'c', 'prohibited')).toEqual(['最', '绝了']);
  });
});
