import {
  createMCPClient,
  type MCPClient,
  type MCPClientConfig,
  type MCPTransport,
  type OAuthClientProvider,
} from '@ai-sdk/mcp';
import { StdioMCPTransport, type StdioConfig } from '@ai-sdk/mcp/mcp-stdio';
import type { ToolSet } from 'ai';

export const CLAUDE_MEM_MCP_VERSION = '17.18.1' as const;
export const CLAUDE_MEM_HOSTED_MCP_URL = 'https://cmem.ai/api/mcp' as const;

export const CLAUDE_MEM_READ_ONLY_TOOLS = [
  'search',
  'timeline',
  'get_observations',
  'observation_search',
  'observation_context',
  'memory_search',
  'memory_context',
] as const;

export const CLAUDE_MEM_WRITE_TOOLS = [
  'save_memory',
  'observation_add',
  'observation_record_event',
  'memory_add',
  'work_state_write',
  'reobserve_transcript',
  'import_review_cards',
  'save_meta_observation',
  'build_corpus',
  'rebuild_corpus',
] as const;

export const CLAUDE_MEM_CORE_TOOLS = [
  'search',
  'timeline',
  'get_observations',
  'save_memory',
  'observation_search',
  'observation_context',
  'observation_add',
  'memory_search',
  'memory_context',
  'memory_add',
] as const;

export const CLAUDE_MEM_INSTRUCTIONS = [
  'You have persistent memory via Claude-Mem.',
  'Follow the 3-step progressive recall workflow before answering questions about prior work or decisions:',
  '1. Call `search` with a focused query to get compact index results with observation IDs.',
  '2. Call `timeline` around promising IDs when surrounding context is needed.',
  '3. Call `get_observations` with only the selected IDs to inspect full details.',
  'Use `save_memory` only when the user asks to remember something or states a durable preference or decision.',
].join('\n');

export type ClaudeMemTransportMode = 'stdio' | 'http';
export type ClaudeMemHttpTransportConfig = Extract<
  MCPClientConfig['transport'],
  { type: 'http' | 'sse' }
>;

export interface ClaudeMemStdioOptions {
  /** Transport mode. Defaults to `'stdio'` unless `url` or `authProvider` is provided. */
  transport?: 'stdio';
  /** Command used to launch the Claude-Mem MCP server. Defaults to `'npx'`. */
  command?: string;
  /** Arguments passed to `command`. Defaults to `['-y', 'claude-mem@17.18.1', 'mcp']`. */
  args?: string[];
  /** Working directory for project-scoped local memory. */
  cwd?: string;
  /** Optional explicit data directory (`CLAUDE_MEM_DATA_DIR`) for isolated storage. */
  dataDir?: string;
  /** Platform source tag (`CLAUDE_MEM_PLATFORM_SOURCE`). Defaults to `'ai-sdk'`. */
  platformSource?: string;
  /** Additional environment variables forwarded to the stdio subprocess. */
  env?: Record<string, string>;
  /** Optional stderr handling for the stdio subprocess. */
  stderr?: StdioConfig['stderr'];
}

export interface ClaudeMemHttpOptions {
  /** Transport mode for hosted Streamable-HTTP MCP (OAuth 2.1). */
  transport: 'http';
  /** Hosted MCP endpoint URL. Defaults to `'https://cmem.ai/api/mcp'`. */
  url?: string;
  /** OAuth 2.1 client provider (PKCE + Dynamic Client Registration). */
  authProvider?: OAuthClientProvider;
  /** Optional HTTP headers (for custom proxies or session headers). */
  headers?: Record<string, string>;
  /** Redirect behavior for HTTP transport requests. */
  redirect?: 'follow' | 'error';
  /** Optional custom fetch implementation. */
  fetch?: ClaudeMemHttpTransportConfig['fetch'];
}

export interface ClaudeMemSharedOptions {
  /** MCP client name advertised during initialization. Defaults to `'claude-mem-ai-sdk'`. */
  clientName?: string;
  /** Pre-built custom MCP transport (useful for tests or custom transports). */
  customTransport?: MCPTransport;
  /** Optional factory override for creating the MCP client (useful for unit tests). */
  createClient?: (config: {
    name: string;
    transport: MCPClientConfig['transport'];
  }) => Promise<MCPClient>;
  /** Error handler forwarded to `@ai-sdk/mcp` `createMCPClient`. */
  onUncaughtError?: (error: unknown) => void;
}

export type ClaudeMemOptions = (ClaudeMemStdioOptions | ClaudeMemHttpOptions) &
  ClaudeMemSharedOptions;

export interface ClaudeMemToolFilterOptions {
  /** When `true`, expose only read-only memory recall tools (excludes `save_memory` and all write tools). */
  readOnly?: boolean;
  /** When `true`, expose every tool advertised by the connected Claude-Mem MCP server instead of just the core memory tools. */
  includeAllTools?: boolean;
  /** Custom tool allowlist or predicate applied after `readOnly`/`includeAllTools`. */
  toolFilter?: readonly string[] | ((toolName: string) => boolean);
}

export type ClaudeMemToolsOptions = ClaudeMemOptions & ClaudeMemToolFilterOptions;

export interface ClaudeMemClient {
  /** Whether an MCP client connection is currently open. */
  readonly isConnected: boolean;
  /** Connect lazily to Claude-Mem MCP (no subprocess or network call runs before this). */
  connect(): Promise<MCPClient>;
  /** Fetch AI SDK-compatible memory tools from the connected Claude-Mem MCP server. */
  tools(filterOptions?: ClaudeMemToolFilterOptions): Promise<ToolSet>;
  /** Close the underlying MCP client connection (idempotent). */
  close(): Promise<void>;
}

export interface ClaudeMemSession {
  /** AI SDK-compatible tool set ready for `generateText`, `streamText`, or `ToolLoopAgent`. */
  tools: ToolSet;
  /** Underlying `@ai-sdk/mcp` client instance. */
  client: MCPClient;
  /** Close the underlying MCP client connection. */
  close: () => Promise<void>;
}

const CORE_TOOL_SET = new Set<string>(CLAUDE_MEM_CORE_TOOLS);
const WRITE_TOOL_SET = new Set<string>(CLAUDE_MEM_WRITE_TOOLS);

function assertValidHttpUrl(rawUrl: string): string {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new Error(`Invalid Claude-Mem MCP URL: "${rawUrl}"`);
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw new Error(
      `Unsupported Claude-Mem MCP URL protocol "${parsed.protocol}"; expected "https:" or "http:"`,
    );
  }
  return parsed.toString();
}

export function buildStdioEnv(
  options: ClaudeMemStdioOptions,
): Record<string, string> | undefined {
  const merged: Record<string, string> = { ...options.env };
  if (options.dataDir !== undefined) {
    merged.CLAUDE_MEM_DATA_DIR = options.dataDir;
  }
  if (options.platformSource !== undefined) {
    merged.CLAUDE_MEM_PLATFORM_SOURCE = options.platformSource;
  } else if (!('CLAUDE_MEM_PLATFORM_SOURCE' in merged)) {
    merged.CLAUDE_MEM_PLATFORM_SOURCE = 'ai-sdk';
  }
  return Object.keys(merged).length > 0 ? merged : undefined;
}

export function resolveTransportMode(options: ClaudeMemOptions): ClaudeMemTransportMode {
  if (options.transport === 'http') return 'http';
  return 'stdio';
}

export function buildClaudeMemTransportConfig(
  options: ClaudeMemOptions = {},
):
  | { mode: 'custom'; transport: MCPTransport }
  | { mode: 'stdio'; stdioConfig: StdioConfig }
  | { mode: 'http'; httpConfig: ClaudeMemHttpTransportConfig } {
  if (options.customTransport) {
    return { mode: 'custom', transport: options.customTransport };
  }

  if (resolveTransportMode(options) === 'http') {
    const httpOptions = options as ClaudeMemHttpOptions;
    const url = assertValidHttpUrl(httpOptions.url ?? CLAUDE_MEM_HOSTED_MCP_URL);
    return {
      mode: 'http',
      httpConfig: {
        type: 'http',
        url,
        ...(httpOptions.authProvider !== undefined
          ? { authProvider: httpOptions.authProvider }
          : {}),
        ...(httpOptions.headers !== undefined ? { headers: httpOptions.headers } : {}),
        ...(httpOptions.redirect !== undefined ? { redirect: httpOptions.redirect } : {}),
        ...(httpOptions.fetch !== undefined ? { fetch: httpOptions.fetch } : {}),
      },
    };
  }

  const stdioOptions = options as ClaudeMemStdioOptions;
  const env = buildStdioEnv(stdioOptions);
  return {
    mode: 'stdio',
    stdioConfig: {
      command: stdioOptions.command ?? 'npx',
      args: stdioOptions.args
        ? [...stdioOptions.args]
        : ['-y', `claude-mem@${CLAUDE_MEM_MCP_VERSION}`, 'mcp'],
      ...(stdioOptions.cwd !== undefined ? { cwd: stdioOptions.cwd } : {}),
      ...(env !== undefined ? { env } : {}),
      ...(stdioOptions.stderr !== undefined ? { stderr: stdioOptions.stderr } : {}),
    },
  };
}

export function filterClaudeMemTools<T extends Record<string, unknown>>(
  tools: T,
  options: ClaudeMemToolFilterOptions = {},
): T {
  const { readOnly = false, includeAllTools = false, toolFilter } = options;
  const allowSet = Array.isArray(toolFilter) ? new Set<string>(toolFilter) : null;
  const predicate = typeof toolFilter === 'function' ? toolFilter : null;

  const filtered: Record<string, unknown> = {};
  for (const [name, definition] of Object.entries(tools)) {
    if (!includeAllTools && !CORE_TOOL_SET.has(name)) {
      continue;
    }
    if (readOnly && WRITE_TOOL_SET.has(name)) {
      continue;
    }
    if (allowSet && !allowSet.has(name)) {
      continue;
    }
    if (predicate && !predicate(name)) {
      continue;
    }
    filtered[name] = definition;
  }

  return filtered as T;
}

function createTransportFromOptions(
  options: ClaudeMemOptions,
): MCPClientConfig['transport'] {
  const resolved = buildClaudeMemTransportConfig(options);
  if (resolved.mode === 'custom') {
    return resolved.transport;
  }
  if (resolved.mode === 'http') {
    return resolved.httpConfig;
  }
  return new StdioMCPTransport(resolved.stdioConfig);
}

/**
 * Creates a lazy, opt-in Claude-Mem MCP client wrapper for the Vercel AI SDK.
 *
 * No subprocess is spawned and no network request is made until `.connect()` or
 * `.tools()` is awaited.
 */
export function createClaudeMem(options: ClaudeMemOptions = {}): ClaudeMemClient {
  let client: MCPClient | null = null;
  let connectPromise: Promise<MCPClient> | null = null;

  const connect = async (): Promise<MCPClient> => {
    if (client) {
      return client;
    }
    if (connectPromise) {
      return connectPromise;
    }

    const clientName = options.clientName ?? 'claude-mem-ai-sdk';
    const transport = createTransportFromOptions(options);

    connectPromise = (async () => {
      try {
        const created = options.createClient
          ? await options.createClient({ name: clientName, transport })
          : await createMCPClient({
              name: clientName,
              transport,
              ...(options.onUncaughtError !== undefined
                ? { onUncaughtError: options.onUncaughtError }
                : {}),
            });
        client = created;
        return created;
      } finally {
        connectPromise = null;
      }
    })();

    return connectPromise;
  };

  const tools = async (
    filterOptions: ClaudeMemToolFilterOptions = {},
  ): Promise<ToolSet> => {
    const activeClient = await connect();
    const allTools = (await activeClient.tools()) as ToolSet;
    return filterClaudeMemTools(allTools, filterOptions);
  };

  const close = async (): Promise<void> => {
    const pending = connectPromise;
    if (pending) {
      try {
        await pending;
      } catch {
        // Ignore connection error during close; clean up whatever succeeded.
      }
    }
    const active = client;
    client = null;
    if (active) {
      await active.close();
    }
  };

  return {
    get isConnected() {
      return client !== null;
    },
    connect,
    tools,
    close,
  };
}

/**
 * Connects to Claude-Mem MCP and returns `{ tools, client, close }`.
 * Automatically closes the client if fetching tools fails.
 */
export async function connectClaudeMem(
  options: ClaudeMemToolsOptions = {},
): Promise<ClaudeMemSession> {
  const { readOnly, includeAllTools, toolFilter, ...clientOptions } = options;
  const mem = createClaudeMem(clientOptions);
  try {
    const client = await mem.connect();
    const tools = await mem.tools({ readOnly, includeAllTools, toolFilter });
    return {
      tools,
      client,
      close: () => mem.close(),
    };
  } catch (error) {
    await mem.close();
    throw error;
  }
}

/**
 * Runs `callback` with connected Claude-Mem AI SDK tools and always closes
 * the MCP transport afterward.
 */
export async function withClaudeMem<T>(
  options: ClaudeMemToolsOptions,
  callback: (tools: ToolSet) => Promise<T>,
): Promise<T> {
  const session = await connectClaudeMem(options);
  try {
    return await callback(session.tools);
  } finally {
    await session.close();
  }
}
