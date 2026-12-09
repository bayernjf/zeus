import { describe, expect, it } from 'vitest';
import { detectedTerms, enclosingClause, hitsWithContext } from '../src/core/orchestrator/prohibited.js';

const OFFENDING = '这是全网最好的产品。用过的人都说最好。可以闭眼入。';

describe('prohibited term location', () => {
  it('names every occurrence and quotes the enclosing sentence', () => {
    const { hits, total } = hitsWithContext(OFFENDING, ['最']);
    expect(total).toBe(2);
    expect(hits).toHaveLength(1);
    expect(hits[0]!.term).toBe('最');
    expect(hits[0]!.count).toBe(2);
    // Both sentences, in document order: fixing one hit is not enough.
    expect(hits[0]!.snippets).toEqual(['这是全网最好的产品。', '用过的人都说最好。']);
  });

  it('does not break a clause at a Chinese comma', () => {
    const clause = enclosingClause('前面的话，这是最好的产品。后面', 8, 1);
    expect(clause).toBe('前面的话，这是最好的产品。');
  });

  it('falls back to a window with ellipses for an over-long unpunctuated clause', () => {
    const long = `${'甲'.repeat(80)}最${'乙'.repeat(80)}`;
    const clause = enclosingClause(long, long.indexOf('最'), 1);
    expect(clause.startsWith('…')).toBe(true);
    expect(clause.endsWith('…')).toBe(true);
    expect(clause).toContain('最');
    expect(clause.length).toBeLessThanOrEqual(35);
  });

  it('caps snippets but reports the true count', () => {
    const text = '最。最。最。最。';
    const { hits, total } = hitsWithContext(text, ['最'], { perTerm: 1, totalSnippets: 1 });
    expect(total).toBe(4);
    expect(hits[0]!.count).toBe(4);
    expect(hits[0]!.snippets).toHaveLength(1);
  });

  it('de-duplicates identical clauses for one term', () => {
    const { hits } = hitsWithContext('最好的。最好的。最好的。', ['最'], { perTerm: 3 });
    expect(hits[0]!.count).toBe(3);
    expect(hits[0]!.snippets).toEqual(['最好的。']);
  });

  it('reports per-term order as declared and ignores empty terms', () => {
    const { hits } = hitsWithContext('第一最好，第二最差', ['', '最', '第一']);
    expect(hits.map(hit => hit.term)).toEqual(['最', '第一']);
    expect(detectedTerms('第一最好，第二最差', ['', '最', '第一'])).toEqual(['最', '第一']);
  });
});
