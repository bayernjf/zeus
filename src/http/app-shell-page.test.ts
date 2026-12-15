import { describe, expect, it } from 'vitest';

import { APP_SHELL_PAGE_HTML } from './app-shell-page.js';
import { BOARD_PAGE_HTML } from './board-page.js';
import { SCHEDULED_PAGE_HTML } from './scheduled-page.js';

/**
 * The shell is the only page that composes two others, so the things worth
 * pinning are the seams: which frames it loads, what it asks them for, and
 * whether it leaves them mounted. A regression here is invisible until someone
 * clicks a tab and watches the board lose its filters.
 */
describe('app shell page', () => {
  it('mounts exactly the two faces and no third', () => {
    const frames = [...APP_SHELL_PAGE_HTML.matchAll(/<iframe id="frame-([a-z]+)"/g)].map((m) => m[1]);
    expect(frames).toEqual(['board', 'scheduled']);
  });

  it('asks each frame for the embed variant so its own nav is dropped', () => {
    expect(APP_SHELL_PAGE_HTML).toContain("src: '/board?embed=1'");
    expect(APP_SHELL_PAGE_HTML).toContain("src: '/scheduled?embed=1'");
  });

  it('loads a frame lazily and never resets it', () => {
    // src is set on first activation only; there is no code path that clears it,
    // which is what keeps the board's scroll and filters alive across switches.
    expect(APP_SHELL_PAGE_HTML).toContain("if (active && !pane.frame.getAttribute('src'))");
    expect(APP_SHELL_PAGE_HTML).not.toMatch(/removeAttribute\('src'\)|\.src\s*=\s*''/);
  });

  it('starts with both frames hidden so nothing flashes before the first show', () => {
    const hidden = [...APP_SHELL_PAGE_HTML.matchAll(/<iframe id="frame-[a-z]+"[^>]*hidden/g)];
    expect(hidden).toHaveLength(2);
  });

  it('keeps the direct links working for deep links', () => {
    expect(APP_SHELL_PAGE_HTML).toContain("direct: '/board'");
    expect(APP_SHELL_PAGE_HTML).toContain("direct: '/scheduled'");
  });
});

describe('embed mode on the two faces', () => {
  for (const [name, html] of [
    ['board', BOARD_PAGE_HTML],
    ['scheduled', SCHEDULED_PAGE_HTML],
  ] as const) {
    it(`${name} removes only its own nav when embedded`, () => {
      expect(html).toContain("new URLSearchParams(location.search).has('embed')");
      // The removal target is the nav inside the top header, not every link.
      expect(html).toContain("document.querySelector('header.top nav.nav')");
    });

    it(`${name} points its nav at the shell, not at the other page`, () => {
      expect(html).toContain('href="/app"');
      expect(html).toContain('href="/app?tab=scheduled"');
      expect(html).not.toContain('<a href="/board"');
      expect(html).not.toContain('<a href="/scheduled"');
    });
  }
});