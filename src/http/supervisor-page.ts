import { readFileSync } from 'node:fs';
import { readInlineClientScript } from './client-script.js';

const PLACEHOLDER = '/* Inline client script embedded by readSupervisorHtml() from src/http/client/supervisor.js. */';

let assembledHtml: string | undefined;

/**
 * Supervise console HTML shell + checked browser client script assembled inline.
 * Keeps the single-script HTML contract (and route census) unchanged while the
 * client source lives as a typed/linted module under src/http/client/.
 * Throws when the shell is missing so page-routes can preserve its 404 fallback.
 */
export function readSupervisorHtml(): string {
  if (assembledHtml !== undefined) return assembledHtml;
  const shell = readFileSync(new URL('../../web/supervisor/index.html', import.meta.url), 'utf8');
  if (!shell.includes(PLACEHOLDER) || shell.split('<script>').length !== 2 || shell.split('</script>').length !== 2) {
    throw new Error('web/supervisor/index.html shell placeholder missing or script tags unbalanced');
  }
  const script = readInlineClientScript('supervisor');
  assembledHtml = shell.replace(PLACEHOLDER, script.trim());
  return assembledHtml;
}
