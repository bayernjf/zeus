/**
 * HTML page handlers: the root console entry, the supervisor console, its token
 * stylesheet, the board page and the scheduled-prompt console. Each page is a
 * build-time artefact under `web/` (or an inline page template) served from the
 * same origin as the API it drives; auth/org scripts are injected per request.
 *
 * Extracted from `server.ts` (2026-12-25, structural debt 6.2 fourth slice).
 * Route registrations stay in `server.ts`.
 */
import type { FastifyReply, FastifyRequest } from 'fastify';
import type { HttpDeps } from './server.js';
import { readFileSync } from 'node:fs';
import { readSupervisorHtml } from './supervisor-page.js';
import { BOARD_PAGE_HTML } from './board-page.js';
import { SCHEDULED_PAGE_HTML } from './scheduled-page.js';
import { ZEUS_FAVICON_LINK } from './page-icon.js';

let supervisorHtmlCache: string | undefined;
/** The supervisor page as shipped in `web/`. Read once: it is a build-time
 *  artefact of this repo, not something the process writes. */
function supervisorPageHtml(): string | undefined {
  if (supervisorHtmlCache !== undefined) return supervisorHtmlCache;
  try {
    // `dist/http/server.js` and `src/http/server.ts` both sit one level under
    // the package root, so `../../web` resolves identically in build and test.
    supervisorHtmlCache = readSupervisorHtml();
  } catch {
    return undefined;
  }
  return supervisorHtmlCache;
}
const webAssetCache = new Map<string, string>();
/** A static file under `web/`, cached after the first read. Undefined when the
 *  file is missing, so the caller can answer 404 instead of a 500. */
function readWebAsset(relativePath: string): string | undefined {
  const hit = webAssetCache.get(relativePath);
  if (hit !== undefined) return hit;
  try {
    const text = readFileSync(new URL(`../../web/${relativePath}`, import.meta.url), 'utf8');
    webAssetCache.set(relativePath, text);
    return text;
  } catch {
    return undefined;
  }
}
export function createPageRoutes(deps: HttpDeps) {
  // With hub auth configured the page boots in session mode: it asks
  // /api/auth/me first and never prompts for the operator token. The flag
  // is injected rather than baked into BOARD_PAGE_HTML so a build without
  // hub auth keeps the token-paste behaviour it documents.
  const boardAuthScript = deps.hubAuth
    ? '<script>window.__ZEUS_HUB_AUTH__=true;</script>'
    : '';
  // Inject the org list so the pages can scope every call without holding
  // an org-read credential. Read per request so an org created after boot
  // appears on the next page load. Oldest first: a fresh browser lands on
  // the primary org instead of an empty helper org.
  const orgListScript = (): string => {
    const orgs =
      typeof deps.orgService!.listOrganizations === 'function'
        ? deps.orgService!.listOrganizations()
            .slice()
            .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
            .map((org) => ({
              id: org.id,
              name: org.name,
              ...(org.code ? { code: org.code } : {}),
            }))
        : [];
    // `<` is escaped so an org name can never close the script tag.
    return `<script>window.__ZEUS_BOARD_ORGS__=${JSON.stringify(orgs).replace(
      /</g,
      '\\u003c',
    )};</script>`;
  };
  const renderSupervisorPage = (reply: FastifyReply) => {
    const html = supervisorPageHtml();
    if (html === undefined) {
      return reply
        .code(404)
        .send({ message: 'web/supervisor/index.html not found', error: 'Not Found', statusCode: 404 });
    }
    // Served from the same origin as the API it drives, so the page needs
    // no hand-typed address and no CORS whitelist. The operator token is
    // injected the same way the board page's org list is: the process
    // already holds it, and asking the operator to paste it into a second
    // page is what kept this console half-connected.
    const connScript = deps.internalToken
      ? `<script>window.__ZEUS_SUPERVISOR_CONN__=${JSON.stringify({
          token: deps.internalToken,
        }).replace(/</g, '\\u003c')};</script>`
      : '';
    return reply
      .type('text/html; charset=utf-8')
      .send(html.replace('</head>', `${ZEUS_FAVICON_LINK}${connScript}</head>`));
  };
  return {
    // Both addresses are the same console page. `/` is the primary entry so
    // opening zeus lands on the chat view directly without a URL redirect;
    // `/supervisor` stays as a compatible alias for existing bookmarks.
    root: async (_request: FastifyRequest, reply: FastifyReply) => renderSupervisorPage(reply),
    supervisor: async (_request: FastifyRequest, reply: FastifyReply) => renderSupervisorPage(reply),
    tokensCss: async (_request: FastifyRequest, reply: FastifyReply) => {
      const css = readWebAsset('zeus-tokens.css');
      if (css === undefined) {
        return reply
          .code(404)
          .send({ message: 'web/zeus-tokens.css not found', error: 'Not Found', statusCode: 404 });
      }
      return reply.type('text/css; charset=utf-8').send(css);
    },
    board: async (request: FastifyRequest, reply: FastifyReply) => {
      // Embedded in the supervisor's #/board view (`?embed=1`): hand the
      // frame the host's operator token instead of starting a hub sign-in,
      // which inside the iframe would replace the board with a login form.
      const embedded = (request.query as Record<string, unknown>).embed === '1';
      const embeddedToken =
        embedded && deps.internalToken
          ? `<script>window.__ZEUS_PAGE_TOKEN__=${JSON.stringify(deps.internalToken).replace(
              /</g,
              '\\u003c',
            )};</script>`
          : '';
      const authScript = embedded && deps.internalToken ? embeddedToken : boardAuthScript;
      const html = BOARD_PAGE_HTML.replace('</head>', `${authScript}${orgListScript()}</head>`);
      return reply.type('text/html; charset=utf-8').send(html);
    },
    scheduled: async (request: FastifyRequest, reply: FastifyReply) => {
      // Embedded in the supervisor's own content area (`?embed=1`). There the
      // host already holds the operator token, so this hands the same token
      // down instead of booting the hub sign-in: a sign-in redirect inside an
      // iframe replaces the panel with a login form, which reads as "the
      // console is gone" rather than "you are signed out".
      const embedded = (request.query as Record<string, unknown>).embed === '1';
      const embeddedToken =
        embedded && deps.internalToken
          ? `<script>window.__ZEUS_PAGE_TOKEN__=${JSON.stringify(deps.internalToken).replace(
              /</g,
              '\\u003c',
            )};</script>`
          : '';
      const authScript = embedded && deps.internalToken ? embeddedToken : boardAuthScript;
      const html = SCHEDULED_PAGE_HTML.replace('</head>', `${authScript}${orgListScript()}</head>`);
      return reply.type('text/html; charset=utf-8').send(html);
    },
  };
}
