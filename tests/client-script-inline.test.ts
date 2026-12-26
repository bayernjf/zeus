import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { describe, expect, it } from 'vitest';
import { ESLint } from 'eslint';
import {
  readInlineClientScript,
  stripInlineClientScriptWrapper,
} from '../src/http/client-script.js';
import { SCHEDULED_PAGE_HTML } from '../src/http/scheduled-page.js';
import { BOARD_PAGE_HTML } from '../src/http/board-page.js';
import { readSupervisorHtml } from '../src/http/supervisor-page.js';

describe('inline client script embedding', () => {
  it('serves the external scheduled script inline without adding script tags', () => {
    const script = readInlineClientScript('scheduled');
    expect(script.length).toBeGreaterThan(1000);
    expect(script).not.toMatch(/<\/script\b/i);
    expect(SCHEDULED_PAGE_HTML.split('<script>')).toHaveLength(2);
    expect(SCHEDULED_PAGE_HTML).toContain(script);

    const boardScript = readInlineClientScript('board');
    expect(boardScript.length).toBeGreaterThan(1000);
    expect(boardScript).not.toMatch(/<\/script\b/i);
    expect(BOARD_PAGE_HTML.split('<script>')).toHaveLength(2);
    expect(BOARD_PAGE_HTML).toContain(boardScript);

    const supervisorScript = readInlineClientScript('supervisor');
    expect(supervisorScript.length).toBeGreaterThan(1000);
    expect(supervisorScript).not.toMatch(/<\/script\b/i);
    const supervisorHtml = readSupervisorHtml();
    expect(supervisorHtml.split('<script>')).toHaveLength(2);
    expect(supervisorHtml).toContain(supervisorScript);
  });

  it('strips the tsc module epilogue so built inline scripts stay classic scripts', () => {
    expect(
      stripInlineClientScriptWrapper('(function () {})();\nexport {};\n//# sourceMappingURL=supervisor.js.map'),
    ).toBe('(function () {})();');
    expect(stripInlineClientScriptWrapper('// @ts-check\n(function () {})();\n')).toBe(
      '(function () {})();\n',
    );
    for (const name of ['scheduled', 'board', 'supervisor'] as const) {
      const script = readInlineClientScript(name);
      expect(() => new vm.Script(script)).not.toThrow();
      expect(script).not.toMatch(/(^|\n)\s*export\s*\{/);
      expect(script).not.toContain('sourceMappingURL=');
    }
  });

  it('keeps the checked client module free of ts-nocheck and compiles from source', () => {
    for (const name of ['scheduled', 'board', 'supervisor']) {
      const source = readFileSync(`src/http/client/${name}.js`, 'utf8');
      expect(source.startsWith('// @ts-check\n')).toBe(true);
      expect(source).not.toContain('@ts-nocheck');
    }
  });

  it('fences bare fetch everywhere except the exact client script module', async () => {
    const eslint = new ESLint();
    const rulesFor = async (filePath: string, code: string) => {
      const [result] = await eslint.lintText(code, { filePath });
      if (!result) throw new Error('ESLint returned no result');
      return result.messages.map(message => message.ruleId);
    };

    expect(await rulesFor('src/http/client/not-exempt.js', "fetch('/api/x');\n")).toContain('no-restricted-globals');

    const exempt = await rulesFor('src/http/client/scheduled.js', "fetch('/api/x');\nglobalThis.fetch('/api/x');\n");
    expect(exempt).not.toContain('no-restricted-globals');
    expect(exempt).toContain('no-restricted-syntax');

    const exemptBoard = await rulesFor('src/http/client/board.js', "fetch('/api/x');\nglobalThis.fetch('/api/x');\n");
    expect(exemptBoard).not.toContain('no-restricted-globals');
    expect(exemptBoard).toContain('no-restricted-syntax');

    expect(await rulesFor('src/http/scheduled-page.ts', "export const probe = fetch('https://example.com');\n")).toContain('no-restricted-globals');
    expect(await rulesFor('src/http/board-page.ts', "export const probe = fetch('https://example.com');\n")).toContain('no-restricted-globals');

    const exemptSupervisor = await rulesFor('src/http/client/supervisor.js', "fetch('/api/x');\nglobalThis.fetch('/api/x');\n");
    expect(exemptSupervisor).not.toContain('no-restricted-globals');
    expect(exemptSupervisor).toContain('no-restricted-syntax');
    expect(await rulesFor('src/http/page-routes.ts', "export const probe = fetch('https://example.com');\n")).toContain('no-restricted-globals');
  });
});
