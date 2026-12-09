// Deterministic prohibited-term detection with rewrite-ready context.
//
// The gate must reject copy containing any term declared on an upstream node
// and send the rejection back for a rewrite. Naming only the first hit via a
// fixed-width window let a model fix that one spot, fail the next gate on the
// rest, and burn the whole rework budget until the line halted with zero output.
// That failure is in the source product's history (2026-08-28, run qc-k7qhs:
// term 「最」 hit three times across attempts, then onExhausted=halt); the
// per-occurrence location below is the fix, ported intact.

export type ProhibitedHit = {
  term: string;
  /** Every occurrence in the text, substring ("contains") semantics. */
  count: number;
  /** Enclosing clauses for the first few occurrences, capped and de-duplicated. */
  snippets: string[];
};

/**
 * Clause boundaries used to quote the clause a banned word sits in. Deliberately
 * richer than a fixed-width window so the writer can rewrite the whole clause,
 * and a Chinese comma (，) is deliberately NOT a boundary: the model needs the
 * full sentence containing the hit, not a fragment on either side of a comma.
 */
const CLAUSE_BOUNDARY = /[。！？!?；;\n\r]/;
const MAX_SNIPPET_CHARS = 60;
const WINDOW = 16;
const DEFAULT_PER_TERM = 2;
const DEFAULT_TOTAL_SNIPPETS = 6;

function clean(value: string): string {
  return value.replace(/\s+/g, ' ').trim();
}

/**
 * The clause enclosing [index, index + termLength). A clause with no
 * punctuation at all falls back to a window around the hit, so one giant
 * paragraph cannot flood the rework prompt with its whole body.
 */
export function enclosingClause(text: string, index: number, termLength: number): string {
  let start = index;
  while (start > 0 && !CLAUSE_BOUNDARY.test(text[start - 1] ?? '')) start -= 1;
  let end = index + termLength;
  while (end < text.length && !CLAUSE_BOUNDARY.test(text[end] ?? '')) end += 1;
  if (end < text.length) end += 1; // keep the trailing boundary punctuation
  const clause = clean(text.slice(start, end));
  if (clause.length <= MAX_SNIPPET_CHARS) return clause;
  const from = Math.max(start, index - WINDOW);
  const to = Math.min(end, index + termLength + WINDOW);
  return `${from > start ? '…' : ''}${clean(text.slice(from, to))}${to < end ? '…' : ''}`;
}

/**
 * Locate every occurrence of every term, not just the first.
 *
 * `count` always reports the true number so the writer knows the full scale of
 * the rewrite; `snippets` is capped per term and overall so a term repeated
 * dozens of times cannot flood the prompt.
 */
export function hitsWithContext(
  text: string,
  terms: readonly string[],
  options: { perTerm?: number; totalSnippets?: number } = {},
): { hits: ProhibitedHit[]; total: number } {
  const perTerm = options.perTerm ?? DEFAULT_PER_TERM;
  let budget = options.totalSnippets ?? DEFAULT_TOTAL_SNIPPETS;
  const hits: ProhibitedHit[] = [];
  let total = 0;

  for (const term of terms) {
    if (term.length === 0) continue;
    const snippets: string[] = [];
    let count = 0;
    let from = 0;
    let index = text.indexOf(term, from);
    while (index >= 0) {
      count += 1;
      if (budget > 0 && snippets.length < perTerm) {
        const clause = enclosingClause(text, index, term.length);
        if (clause.length > 0 && !snippets.includes(clause)) {
          snippets.push(clause);
          budget -= 1;
        }
      }
      from = index + term.length;
      index = text.indexOf(term, from);
    }
    if (count > 0) hits.push({ term, count, snippets });
    total += count;
  }

  return { hits, total };
}

/** Terms present in the text, in the order they were declared. */
export function detectedTerms(text: string, terms: readonly string[]): string[] {
  return terms.filter(term => term.length > 0 && text.includes(term));
}
