import { describe, expect, it } from 'vitest';
import { BOARD_PAGE_HTML } from './board-page.js';
import { SCHEDULED_PAGE_HTML } from './scheduled-page.js';
import { ZEUS_FAVICON_DATA_URI, ZEUS_FAVICON_LINK } from './page-icon.js';

/**
 * The served pages shipped without any icon for months: every tab showed the
 * blank-page glyph and /favicon.ico answered 404. These assertions exist so a
 * page rewrite cannot quietly drop the declaration again.
 */
describe('zeus served pages declare a tab icon', () => {
  it('inlines the shield as a data URI', () => {
    expect(ZEUS_FAVICON_DATA_URI.startsWith('data:image/svg+xml,')).toBe(true);
    // Raw `<` or `#` inside a data URI truncates it at the fragment boundary.
    expect(ZEUS_FAVICON_DATA_URI.slice('data:image/svg+xml,'.length)).not.toMatch(/[<>#"]/);
    expect(ZEUS_FAVICON_LINK).toContain('rel="icon"');
    expect(ZEUS_FAVICON_LINK).toContain('type="image/svg+xml"');
  });

  it('board and scheduled both carry it', () => {
    expect(BOARD_PAGE_HTML).toContain(ZEUS_FAVICON_LINK);
    expect(SCHEDULED_PAGE_HTML).toContain(ZEUS_FAVICON_LINK);
    // One occurrence each: a duplicated head would mean the template was
    // patched twice rather than rendered from the shared constant.
    expect(BOARD_PAGE_HTML.split('rel="icon"').length - 1).toBe(1);
    expect(SCHEDULED_PAGE_HTML.split('rel="icon"').length - 1).toBe(1);
  });
});