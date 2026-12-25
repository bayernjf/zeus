/**
 * P2-1（2026-11-02 评审）防漂移：src/ 下禁止裸全局 `fetch` 出站。
 *
 * 背景：2026-09 的 DNS 重绑定守卫只接了 registry/dispatch/mcp 三个面，之后
 * 新增的 6 个出局面（hub-embedder、agent-world、webhook、exporter、judge 及
 * 自查补进的 decision×3、tui）又回到裸 fetch 默认——本测试把"所有出站走
 * guardedFetch"钉成机器判据。两类写法各一组正则：
 *   - 默认值/回退（`?? fetch` / `?? globalThis.fetch` / `= fetch`）：2026-11-02。
 *   - 直接调用（`fetch(`）：2026-12-20 补上。此前只有前一组，llm-agent、
 *     hub-auth、service-credential-provider 五处直接调用因此一直没被判到。
 * 逃生通道照旧是 ZEUS_OUTBOUND_ALLOW_HOSTS。
 *
 * 豁免见 CLIENT_SIDE_FETCH：guardedFetch 定义处包装全局 fetch；board /
 * scheduled / supervisor 页面客户端脚本模块里的 `fetch(` 内联给浏览器执行，不经过
 * Node 出站。这是文本匹配，认空格和注释，只是一道轻量防线；精确到语法树的
 * 那一层在 eslint.config.js（no-restricted-globals / no-restricted-syntax /
 * no-restricted-imports，范围同为 src/）。两层互补：这里抓得到内联脚本文本，
 * 那里抓得到 `cond ? fetch : x`、`fetch.bind` 和从 undici 导入的请求 API。
 */
import { describe, expect, it } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const SRC = fileURLToPath(new URL('../src', import.meta.url));

function walk(dir: string): string[] {
  // 迭代式遍历（生成器递归在某些 transform 链路上会炸栈，这里不需要递归）
  const out: string[] = [];
  const stack = [dir];
  while (stack.length > 0) {
    const cur = stack.pop()!;
    for (const entry of readdirSync(cur, { withFileTypes: true })) {
      const full = join(cur, entry.name);
      if (entry.isDirectory()) stack.push(full);
      else if (entry.name.endsWith('.ts') || entry.name.endsWith('.js')) out.push(full);
    }
  }
  return out;
}

// 裸全局 fetch 作为默认值/回退的两种写法。
const BARE_FALLBACK = /\?\?\s*(?:globalThis\.)?fetch\b/;
const BARE_DEFAULT = /=\s*(?:globalThis\.)?fetch\s*[,;)\n]/;

// 直接调用裸 fetch（`fetch(`）同样绕过守卫，上面两个默认值正则抓不到，单独盯。
// 无空格紧贴 `(`：注释里的 "fetch (tests)" 这类带空格散文不会误报，本仓调用点一律无空格。
const BARE_CALL = /\bfetch\(/;

// 合法豁免：guardedFetch 定义处包装全局 fetch；拆出的纯浏览器客户端脚本里的
// 同源 fetch 不走 Node 出站守卫。只按精确文件路径豁免，页面壳 .ts 不再整文件豁免。
const CLIENT_SIDE_FETCH = new Set([
  join('util', 'outbound-dns.ts'),
  join('http', 'client', 'scheduled.js'),
  join('http', 'client', 'board.js'),
  join('http', 'client', 'supervisor.js'),
]);

describe('P2-1 outbound guard drift fence', () => {
  it('no src/ module defaults to the bare global fetch', () => {
    const offenders: string[] = [];
    for (const file of walk(SRC)) {
      if (relative(SRC, file) === join('util', 'outbound-dns.ts')) continue;
      const text = readFileSync(file, 'utf8');
      if (BARE_FALLBACK.test(text) || BARE_DEFAULT.test(text)) {
        offenders.push(relative(SRC, file));
      }
    }
    expect(offenders).toEqual([]);
  });

  it('no server-side module calls the bare global fetch', () => {
    const offenders: string[] = [];
    for (const file of walk(SRC)) {
      const rel = relative(SRC, file);
      if (CLIENT_SIDE_FETCH.has(rel)) continue;
      const text = readFileSync(file, 'utf8');
      if (BARE_CALL.test(text)) offenders.push(rel);
    }
    expect(offenders).toEqual([]);
  });

  it('keeps server page shells fenced and scans extracted browser client modules', () => {
    const walked = walk(SRC).map(file => relative(SRC, file));
    expect(CLIENT_SIDE_FETCH.has(join('http', 'scheduled-page.ts'))).toBe(false);
    expect(CLIENT_SIDE_FETCH.has(join('http', 'board-page.ts'))).toBe(false);
    expect(CLIENT_SIDE_FETCH.has(join('http', 'page-routes.ts'))).toBe(false);
    expect(walked).toContain(join('http', 'client', 'scheduled.js'));
    expect(walked).toContain(join('http', 'client', 'board.js'));
    expect(walked).toContain(join('http', 'client', 'supervisor.js'));
  });

  it('guardedFetch stays the shared default and is exported', async () => {
    const mod = await import('../src/util/outbound-dns.js');
    expect(typeof mod.guardedFetch).toBe('function');
  });
});
