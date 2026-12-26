import { readFileSync } from 'node:fs';

/**
 * Browser-side console scripts live as checked `.js` modules so tsc (`@ts-check`)
 * and ESLint can inspect them directly. They are still embedded inline into the
 * page HTML at serve time, so no static-asset HTTP route is added and the route
 * census / public-surface gates stay unchanged.
 */
export type InlineClientScriptName = 'scheduled' | 'board' | 'supervisor';

/**
 * tsc compiles the `@ts-check` browser files as modules and appends
 * `export {};` (plus an optional sourceMappingURL comment). Those tokens are
 * invalid inside a classic inline `<script>`, so strip the compiler epilogue
 * before embedding the file in HTML. Works with both source and built files.
 */
export function stripInlineClientScriptWrapper(raw: string): string {
  return raw
    .replace(/^\/\/ @ts-check\s*\n/, '')
    .replace(/\n?export\s*\{\s*\}\s*;?[ \t]*(?:\n?\/\/# sourceMappingURL=[^\n]*)?\s*$/, '')
    .replace(/\n?\/\/# sourceMappingURL=[^\n]*\s*$/, '');
}

export function readInlineClientScript(name: InlineClientScriptName): string {
  const url = new URL(`./client/${name}.js`, import.meta.url);
  const raw = readFileSync(url, 'utf8');
  const body = stripInlineClientScriptWrapper(raw);
  if (/<\/script\b/i.test(body)) {
    throw new Error(`Inline client script ${name} contains a closing </script> sequence`);
  }
  return body;
}
