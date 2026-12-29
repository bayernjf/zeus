/**
 * Server-sent-events handlers: one intent's live progress (H3) and one chat
 * turn's live event stream (M10a a4). Both hijack the raw socket, re-apply the
 * CORS whitelist by hand and share the live-attachment counter in `sse.ts`.
 * A terminal intent or turn replays inline and never occupies a live slot.
 *
 * Extracted from `server.ts` (2026-12-25, structural debt 6.2 fourth slice).
 * Route registrations and preHandler gates stay in `server.ts`.
 */
import type { FastifyReply, FastifyRequest } from 'fastify';
import type { HttpDeps } from './server.js';
import { liveSseStreams, streamIntentProgress } from './sse.js';
import { streamChatTurnEvents } from '../core/org/chat-stream.js';
import { isTerminalTurnStatus } from '../core/org/chat-turn-lifecycle.js';
import { error } from './route-support.js';
import { canAccessChatConversation } from './chat-v1.js';
export function createEventStreamRoutes(deps: HttpDeps, ctx: { attachGraceMs: number }) {
  const { attachGraceMs } = ctx;
  const chat = deps.chat!;
  return {
    intentEvents: async (request: FastifyRequest, reply: FastifyReply) => {
      const { id } = request.params as { id: string };
      const stored = deps.orchestrator!.getIntent(id);
      if (!stored && !deps.progressHub) {
        return error(reply, 404, 'not_found', `unknown intent: ${id}`);
      }
      // M-04: bound live attachments before hijacking (a 503 still goes
      // through Fastify). Only live streams count; the stored replay below
      // closes in this tick and must stay available on a saturated process.
      if (!stored && deps.sseMaxStreams !== undefined && liveSseStreams.count >= deps.sseMaxStreams) {
        return error(reply, 503, 'sse_unavailable', 'live event stream capacity is exhausted');
      }

      const raw = reply.raw;
      reply.hijack();
      // The socket is taken over from Fastify here, so the global onRequest
      // CORS hook can no longer attach its headers to this reply: re-apply the
      // whitelist check against the raw response. Without this, a browser-held
      // EventSource/fetch stream is blocked by the CORS policy (no ACAO).
      const origin = request.headers.origin;
      const corsHeaders: Record<string, string> = {};
      if (typeof origin === 'string' && deps.corsOrigins && deps.corsOrigins.includes(origin)) {
        corsHeaders['Access-Control-Allow-Origin'] = origin;
        corsHeaders['Vary'] = 'Origin';
      }
      raw.writeHead(200, {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache, no-transform',
        Connection: 'keep-alive',
        'X-Accel-Buffering': 'no',
        ...corsHeaders,
      });
      raw.flushHeaders();

      if (stored) {
        raw.write('event: intent\n');
        raw.write(`data: ${JSON.stringify(stored)}\n\n`);
        raw.end();
        return;
      }

      liveSseStreams.count += 1;
      streamIntentProgress(raw, deps.progressHub!, id, {
        attachGraceMs,
        onTeardown: () => {
          liveSseStreams.count -= 1;
        },
      });
    },
    chatTurnEvents: (request: FastifyRequest, reply: FastifyReply) => {
      const { turnId } = request.params as { turnId: string };
      const turn = chat.store.getTurn(turnId);
      if (!turn) return error(reply, 404, 'not_found', `unknown turn: ${turnId}`);
      const conversation = chat.store.getConversation(turn.conversationId);
      if (!conversation || !canAccessChatConversation(chat, request, conversation)) {
        return error(reply, 404, 'not_found', `conversation not found: ${turn.conversationId}`);
      }
      if (!chat.hub) return error(reply, 503, 'unavailable', 'chat event hub is not assembled');

      const terminal = isTerminalTurnStatus(turn.status);
      if (!terminal && deps.sseMaxStreams !== undefined && liveSseStreams.count >= deps.sseMaxStreams) {
        return error(reply, 503, 'sse_unavailable', 'live event stream capacity is exhausted');
      }

      const raw = reply.raw;
      reply.hijack();
      const origin = request.headers.origin;
      const corsHeaders: Record<string, string> = {};
      if (typeof origin === 'string' && deps.corsOrigins && deps.corsOrigins.includes(origin)) {
        corsHeaders['Access-Control-Allow-Origin'] = origin;
        corsHeaders['Vary'] = 'Origin';
      }
      raw.writeHead(200, {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache, no-transform',
        Connection: 'keep-alive',
        'X-Accel-Buffering': 'no',
        ...corsHeaders,
      });
      raw.flushHeaders();

      if (terminal) {
        streamChatTurnEvents(raw, { turnId, store: chat.store, hub: chat.hub });
      } else {
        liveSseStreams.count += 1;
        streamChatTurnEvents(raw, {
          turnId,
          store: chat.store,
          hub: chat.hub,
          onTeardown: () => {
            liveSseStreams.count -= 1;
          },
        });
      }
    },
  };
}
