import { readFileSync } from 'node:fs';

/**
 * Browser-side console scripts live as checked `.js` modules so tsc (`@ts-check`)
 * and ESLint can inspect them directly. They are still embedded inline into the
 * page HTML at serve time, so no static-asset HTTP route is added and the route
 * census / public-surface gates stay unchanged.
 */
export type InlineClientScriptName = 'scheduled' | 'board' | 'supervisor';

export function readInlineClientScript(name: InlineClientScriptName): string {
  const url = new URL(`./client/${name}.js`, import.meta.url);
  const raw = readFileSync(url, 'utf8');
  const body = raw.replace(/^\/\/ @ts-check\s*\n/, '');
  if (/<\/script\b/i.test(body)) {
    throw new Error(`Inline client script ${name} contains a closing </script> sequence`);
  }
  return body;
}
