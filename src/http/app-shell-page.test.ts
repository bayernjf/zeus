import { describe, expect, it } from 'vitest';

import { APP_SHELL_PAGE_HTML } from './app-shell-page.js';
import { BOARD_PAGE_HTML } from './board-page.js';
import { SCHEDULED_PAGE_HTML } from './scheduled-page.js';

/**
 * The panel is the only page that composes two others, so the things worth
 * pinning are the seams: what the rail offers, what it asks each frame for, and
 * whether the frames stay mounted. A regression here is invisible until someone
 * clicks a menu item and watches the board lose its filters.
 */
describe('zeus panel shell', () => {
  it('offers the faces as menu items under the zeus brand', () => {
    const views = [...APP_SHELL_PAGE_HTML.matchAll(/data-view="([a-z]+)"/g)].map((m) => m[1]);
    expect(views).toEqual(['board', 'scheduled']);
    expect(APP_SHELL_PAGE_HTML).toContain('<div class="name">zeus</div>');
    expect(APP_SHELL_PAGE_HTML).toContain('Tier 0 工作台');
    // Frame titles belong to the panel, not to the faces' own product names.
    expect(APP_SHELL_PAGE_HTML).toContain("title: 'zeus · 项目看板'");
    expect(APP_SHELL_PAGE_HTML).toContain("title: 'zeus · 定时任务'");
  });

  it('mounts exactly the two faces and no third', () => {
    const frames = [...APP_SHELL_PAGE_HTML.matchAll(/<iframe id="frame-([a-z]+)"/g)].map((m) => m[1]);
    expect(frames).toEqual(['board', 'scheduled']);
  });

  it('asks each frame for the embed variant', () => {
    expect(APP_SHELL_PAGE_HTML).toContain("src: '/board?embed=1'");
    expect(APP_SHELL_PAGE_HTML).toContain("src: '/scheduled?embed=1'");
  });

  it('loads a frame lazily and never resets it', () => {
    // src is set on first activation only; no code path clears it, which is what
    // keeps the board's scroll and filters alive across menu switches.
    expect(APP_SHELL_PAGE_HTML).toContain("if (active && !view.frame.getAttribute('src'))");
    expect(APP_SHELL_PAGE_HTML).not.toMatch(/removeAttribute\('src'\)|\.src\s*=\s*''/);
  });

  it('starts with both frames hidden so nothing flashes before the first show', () => {
    const hidden = [...APP_SHELL_PAGE_HTML.matchAll(/<iframe id="frame-[a-z]+"[^>]*hidden/g)];
    expect(hidden).toHaveLength(2);
  });

  it('keeps the deep links working', () => {
    expect(APP_SHELL_PAGE_HTML).toContain("direct: '/board'");
    expect(APP_SHELL_PAGE_HTML).toContain("direct: '/scheduled'");
  });
});

describe('embed mode on the two faces', () => {
  for (const [name, html] of [
    ['board', BOARD_PAGE_HTML],
    ['scheduled', SCHEDULED_PAGE_HTML],
  ] as const) {
    it(`${name} drops its own nav and title block when embedded`, () => {
      expect(html).toContain("new URLSearchParams(location.search).has('embed')");
      expect(html).toContain("document.querySelector('header.top nav.nav')");
      expect(html).toContain("document.querySelector('header.top .brand')");
    });

    it(`${name} points its standalone nav at the panel`, () => {
      expect(html).toContain('href="/app"');
      expect(html).toContain('href="/app?tab=scheduled"');
      expect(html).not.toContain('<a href="/board"');
      expect(html).not.toContain('<a href="/scheduled"');
    });
  }
});