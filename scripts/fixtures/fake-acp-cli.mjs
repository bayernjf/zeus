#!/usr/bin/env node
/**
 * Scriptable ACP agent CLI for `scripts/e2e-chat-acp.mjs`.
 *
 * The real chat path spawns `codebuddy --acp`; the e2e script puts a small
 * executable wrapper named `codebuddy` on PATH that runs this fixture with a
 * scenario name. It answers the ACP v1 handshake enough for ChatTurnService and
 * then behaves according to the scenario:
 *
 *   - `streaming`        answers initialize / session/new / prompt normally
 *   - `hang-initialize`  never answers initialize (proves the 30s management
 *                        RPC bound in the real server)
 *   - `hang-prompt`      answers the handshake, never answers session/prompt
 *                        (used with a short chat turn timeout to prove the
 *                        prompt is bounded by maxWallSeconds)
 *   - `slow-prompt`      answers the handshake, delays the prompt answer past
 *                        30s (proves session/prompt is exempt from the
 *                        management RPC default)
 *
 * Usage: fake-acp-cli.mjs <streaming|hang-initialize|hang-prompt|slow-prompt>
 */
import { createInterface } from 'node:readline';

const scenario = process.argv[2] ?? 'streaming';
const JSONRPC = '2.0';
const SESSION_ID = 'fake-e2e-session';
const SLOW_PROMPT_MS = 31_000;

function write(message) {
  process.stdout.write(`${JSON.stringify(message)}\n`);
}

function reply(id, result) {
  write({ jsonrpc: JSONRPC, id: id ?? null, result });
}

function updateText(sessionUpdate, text) {
  write({
    jsonrpc: JSONRPC,
    method: 'session/update',
    params: {
      sessionId: SESSION_ID,
      update: { sessionUpdate, content: { type: 'text', text } },
    },
  });
}

function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

const lines = createInterface({ input: process.stdin, crlfDelay: Infinity });
for await (const line of lines) {
  if (!line.trim()) continue;
  let request;
  try {
    request = JSON.parse(line);
  } catch {
    continue;
  }
  if (request.id === undefined || request.id === null) continue;

  if (request.method === 'initialize') {
    if (scenario === 'hang-initialize') continue;
    reply(request.id, {
      protocolVersion: 1,
      agentCapabilities: {
        loadSession: true,
        sessionCapabilities: {
          resume: true,
          close: true,
          systemPrompt: { mode: 'append' },
        },
        promptCapabilities: { image: false, audio: false, embeddedContext: true },
        mcpCapabilities: { http: true, sse: false },
      },
      agentInfo: { name: 'fake-acp-e2e', title: 'Fake ACP E2E Agent', version: '0.0.0' },
      authMethods: [],
    });
    continue;
  }

  if (request.method === 'session/new') {
    reply(request.id, { sessionId: SESSION_ID, modes: ['default', 'auto'] });
    continue;
  }

  if (request.method === 'session/prompt') {
    if (scenario === 'hang-prompt') continue;
    if (scenario === 'slow-prompt') {
      await sleep(SLOW_PROMPT_MS);
      updateText('agent_message_chunk', 'slow ACP answer after 31s');
      reply(request.id, { stopReason: 'end_turn' });
      continue;
    }
    updateText('agent_message_chunk', 'fake ACP streaming answer');
    reply(request.id, { stopReason: 'end_turn' });
    continue;
  }

  if (request.method === 'session/cancel') continue;

  write({
    jsonrpc: JSONRPC,
    id: request.id,
    error: { code: -32601, message: `method not found: ${String(request.method ?? '')}` },
  });
}
