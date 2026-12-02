/**
 * E7 MCP connectors (PRD): external systems connect via Model Context
 * Protocol. A connector declaration binds an endpoint to a minimum-privilege
 * boundary; connection discovers its resources/tools/prompts; disconnect
 * revokes immediately.
 */

export type ConnectorStatus = 'declared' | 'connected' | 'revoked';

/**
 * Outbound connectors support two MCP transports:
 * - http:  a streamable-HTTP endpoint URL (default, backwards compatible)
 * - stdio: a local subprocess speaking newline-delimited JSON-RPC on its
 *          stdio. Local-first MCP servers (e.g. work-learn's stdio server,
 *          Zeus's own dataDomain mcp-stdio) have no HTTP face.
 */
export type ConnectorTransport =
  | { type?: 'http'; endpoint: string; token?: string }
  | {
      type: 'stdio';
      command: string;
      args?: string[];
      env?: Record<string, string>;
      /** S16 V2 (design-sandbox §5): spawn env allow-list. */
      envAllowList?: string[];
      /** S16 V2: wall-clock bound in seconds for the spawned process. */
      maxWallSeconds?: number;
    };

export interface ConnectorDeclaration {
  id: string;
  name: string;
  /** MCP streamable-HTTP endpoint (http transport). */
  endpoint?: string;
  /** Explicit transport; inferred from `command` when omitted. */
  transport?: ConnectorTransport;
  /** stdio transport: executable to spawn. */
  command?: string;
  args?: string[];
  /** Extra environment variables for the spawned process (merged over process.env). */
  env?: Record<string, string>;
  /** S16 V2 (design-sandbox §5): the spawned child inherits only these variables (stdio only). */
  envAllowList?: string[];
  /** S16 V2: wall-clock bound in seconds for the spawned child (stdio only). */
  maxWallSeconds?: number;
  /** Minimum rights the connector may exercise; closed Skill vocabulary. */
  permissions: string[];
  /** Optional bearer token presented to the connected system. */
  token?: string;
  /** Optional rotating service-identity credential (preferred over token). */
  credential?: { hubUrl: string; projectToken: string };
}

export interface ConnectorCapabilities {
  tools: string[];
  resources: string[];
  prompts: string[];
}

export interface ConnectorRecord extends ConnectorDeclaration {
  status: ConnectorStatus;
  declaredAt: string;
  connectedAt?: string;
  capabilities?: ConnectorCapabilities;
}

/**
 * The persistable form of a connector record: everything except the bearer
 * token and a stdio connector's env map. The runtime state file is a plaintext
 * document, and every backup bundle is built from it, so a credential must not
 * cross that boundary. A stdio env map may carry upstream API keys, so it is
 * held to the same rule as the HTTP token. Both live in memory for the life of
 * the process; a connector restored from a snapshot comes back without them and
 * has to be re-declared to authenticate upstream again.
 */
export type PersistedConnectorRecord = Omit<ConnectorRecord, 'token' | 'env' | 'credential'>;

export interface McpClientDeps {
  fetchImpl?: typeof fetch;
  token?: string;
  /** Rotating credential supplier; preferred over a static token. */
  tokenProvider?: { getToken(): Promise<string> };
  /** Per-request wall-clock bound in seconds before the request is aborted. */
  callTimeoutSeconds?: number;
  /** Maximum response body size in bytes; larger bodies are rejected. */
  maxResponseBytes?: number;
}
