import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const WRAPPER = fileURLToPath(new URL('../scripts/launchd/tier0-serve.sh', import.meta.url));

describe('tier0 launchd service wrapper', () => {
  it('mounts the dispatch audit trail next to the decision audit file', () => {
    const script = readFileSync(WRAPPER, 'utf8');
    expect(script).toContain('export ZEUS_AUDIT_FILE="$ROOT/data/audit.jsonl"');
    expect(script).toContain('export ZEUS_DECISION_AUDIT_FILE="$ROOT/data/decision-audit.jsonl"');
  });
});
