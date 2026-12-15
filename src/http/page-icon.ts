/**
 * Tab icon for the server-rendered pages.
 *
 * `board` and `scheduled` shipped with no icon at all: every tab showed the
 * browser's blank-page glyph and `/favicon.ico` answered 404. The `portal` and
 * `supervisor` static sites already draw this shield inline, so the served
 * pages reuse the same mark — one product should not look like four.
 *
 * Inlined as a data URI on purpose: it costs no route, no static directory and
 * no extra request, and it keeps working behind the token guard.
 */
const SHIELD_SVG =
  "%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24'%3E" +
  "%3Crect width='24' height='24' rx='5' fill='%230f1419'/%3E" +
  "%3Cpath d='M12 4l5 3.5v5c0 3.6-2.2 6.3-5 7.5-2.8-1.2-5-3.9-5-7.5v-5L12 4z' fill='none' stroke='%23e2a336' stroke-width='1.6'/%3E" +
  "%3Ccircle cx='12' cy='11.5' r='2' fill='%23e2a336'/%3E" +
  "%3C/svg%3E";

export const ZEUS_FAVICON_DATA_URI = `data:image/svg+xml,${SHIELD_SVG}`;

export const ZEUS_FAVICON_LINK = `<link rel="icon" type="image/svg+xml" href="${ZEUS_FAVICON_DATA_URI}">`;