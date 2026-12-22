import assert from 'node:assert/strict';
import test from 'node:test';
import type { JSONRPCMessage, MCPTransport } from '@ai-sdk/mcp';
import {
  CLAUDE_MEM_CORE_TOOLS,
  CLAUDE_MEM_HOSTED_MCP_URL,
  CLAUDE_MEM_INSTRUCTIONS,
  CLAUDE_MEM_MCP_VERSION,
  CLAUDE_MEM_READ_ONLY_TOOLS,
  buildClaudeMemTransportConfig,
  connectClaudeMem,
  createClaudeMem,
  filterClaudeMemTools,
  withClaudeMem,
} from '../src/index.js';

class InMemoryMcpServerTransport implements MCPTransport {
  public started = false;
  public closed = false;
  public readonly calledTools: Array<{ name: string; arguments: unknown }> = [];

  public onclose?: () => void;
  public onerror?: (error: Error) => void;
  public onmessage?: (message: JSONRPCMessage) => void;

  private readonly advertisedTools: Array<{
    name: string;
    description: string;
    inputSchema: Record<string, unknown>;
  }>;

  constructor(
    advertisedTools = [
      {
        name: 'search',
        description: 'Step 1 progressive recall index',
        inputSchema: {
          type: 'object',
          properties: {
            query: { type: 'string' },
            limit: { type: 'number' },
          },
          required: ['query'],
        },
      },
      {
        name: 'timeline',
        description: 'Step 2 surrounding context',
        inputSchema: {
          type: 'object',
          properties: {
            anchor: { type: 'number' },
          },
          required: ['anchor'],
        },
      },
      {
        name: 'get_observations',
        description: 'Step 3 fetch full details for selected IDs',
        inputSchema: {
          type: 'object',
          properties: {
            ids: { type: 'array', items: { type: 'number' } },
          },
          required: ['ids'],
        },
      },
      {
        name: 'save_memory',
        description: 'Save durable memory note',
        inputSchema: {
          type: 'object',
          properties: {
            text: { type: 'string' },
            title: { type: 'string' },
          },
          required: ['text'],
        },
      },
      {
        name: 'work_state_read',
        description: 'Read work state',
        inputSchema: {
          type: 'object',
          properties: {},
        },
      },
      {
        name: 'work_state_write',
        description: 'Write work state',
        inputSchema: {
          type: 'object',
          properties: { list: { type: 'string' } },
          required: ['list'],
        },
      },
    ],
  ) {
    this.advertisedTools = advertisedTools;
  }

  async start(): Promise<void> {
    this.started = true;
  }

  async close(): Promise<void> {
    this.closed = true;
    this.onclose?.();
  }

  async send(message: JSONRPCMessage): Promise<void> {
    if (!('method' in message)) return;
    if (!('id' in message) || message.id === undefined) return;

    const id = message.id;
    if (message.method === 'initialize') {
      queueMicrotask(() => {
        this.onmessage?.({
          jsonrpc: '2.0',
          id,
          result: {
            protocolVersion: '2025-06-18',
            capabilities: { tools: {} },
            serverInfo: { name: 'claude-mem-mock', version: CLAUDE_MEM_MCP_VERSION },
          },
        });
      });
      return;
    }

    if (message.method === 'tools/list') {
      queueMicrotask(() => {
        this.onmessage?.({
          jsonrpc: '2.0',
          id,
          result: { tools: this.advertisedTools },
        });
      });
      return;
    }

    if (message.method === 'tools/call') {
      const params = (message.params ?? {}) as { name?: string; arguments?: unknown };
      const toolName = String(params.name ?? '');
      this.calledTools.push({ name: toolName, arguments: params.arguments });
      queueMicrotask(() => {
        this.onmessage?.({
          jsonrpc: '2.0',
          id,
          result: {
            content: [
              {
                type: 'text',
                text: JSON.stringify({ ok: true, tool: toolName, args: params.arguments }),
              },
            ],
            isError: false,
          },
        });
      });
      return;
    }

    queueMicrotask(() => {
      this.onmessage?.({
        jsonrpc: '2.0',
        id,
        error: { code: -32601, message: `Method not found: ${message.method}` },
      });
    });
  }
}

test('default stdio config pins claude-mem@17.18.1 mcp with zero API keys', () => {
  const config = buildClaudeMemTransportConfig({
    cwd: '/tmp/example-workspace',
    dataDir: '/tmp/isolated-cmem-data',
  });
  assert.equal(config.mode, 'stdio');
  assert.equal(config.stdioConfig.command, 'npx');
  assert.deepEqual(config.stdioConfig.args, ['-y', 'claude-mem@17.18.1', 'mcp']);
  assert.equal(config.stdioConfig.cwd, '/tmp/example-workspace');
  assert.equal(config.stdioConfig.env?.CLAUDE_MEM_DATA_DIR, '/tmp/isolated-cmem-data');
  assert.equal(config.stdioConfig.env?.CLAUDE_MEM_PLATFORM_SOURCE, 'ai-sdk');
});

test('http config defaults to https://cmem.ai/api/mcp and rejects invalid protocols', () => {
  const config = buildClaudeMemTransportConfig({ transport: 'http' });
  assert.equal(config.mode, 'http');
  assert.equal(config.httpConfig.type, 'http');
  assert.equal(config.httpConfig.url, CLAUDE_MEM_HOSTED_MCP_URL);

  assert.throws(
    () => buildClaudeMemTransportConfig({ transport: 'http', url: 'ftp://cmem.ai/api/mcp' }),
    /Unsupported Claude-Mem MCP URL protocol/,
  );
  assert.throws(
    () => buildClaudeMemTransportConfig({ transport: 'http', url: 'not a url' }),
    /Invalid Claude-Mem MCP URL/,
  );
});

test('createClaudeMem is strictly opt-in until connect() or tools() is awaited', async () => {
  const transport = new InMemoryMcpServerTransport();
  const mem = createClaudeMem({ customTransport: transport });

  assert.equal(mem.isConnected, false);
  assert.equal(transport.started, false);

  await mem.close();
  assert.equal(transport.closed, false);
});

test('filterClaudeMemTools enforces core memory tools, readOnly mode, and custom filters', () => {
  const all = {
    search: { id: 'search' },
    timeline: { id: 'timeline' },
    get_observations: { id: 'get_observations' },
    save_memory: { id: 'save_memory' },
    work_state_read: { id: 'work_state_read' },
    work_state_write: { id: 'work_state_write' },
  };

  assert.deepEqual(Object.keys(filterClaudeMemTools(all)), [
    'search',
    'timeline',
    'get_observations',
    'save_memory',
  ]);
  assert.deepEqual(Object.keys(filterClaudeMemTools(all, { readOnly: true })), [
    'search',
    'timeline',
    'get_observations',
  ]);
  assert.deepEqual(
    Object.keys(filterClaudeMemTools(all, { includeAllTools: true, readOnly: true })),
    ['search', 'timeline', 'get_observations', 'work_state_read'],
  );
  assert.deepEqual(
    Object.keys(filterClaudeMemTools(all, { toolFilter: ['search', 'get_observations'] })),
    ['search', 'get_observations'],
  );
  assert.ok(CLAUDE_MEM_CORE_TOOLS.includes('search'));
  assert.ok(CLAUDE_MEM_READ_ONLY_TOOLS.includes('timeline'));
  assert.ok(CLAUDE_MEM_INSTRUCTIONS.includes('get_observations'));
});

test('end-to-end @ai-sdk/mcp round-trip exposes AI SDK tools and closes cleanly', async () => {
  const transport = new InMemoryMcpServerTransport();
  const mem = createClaudeMem({ customTransport: transport });

  const [c1, c2] = await Promise.all([mem.connect(), mem.connect()]);
  assert.equal(c1, c2);
  assert.equal(mem.isConnected, true);
  assert.equal(transport.started, true);

  const tools = await mem.tools();
  assert.deepEqual(Object.keys(tools).sort(), [
    'get_observations',
    'save_memory',
    'search',
    'timeline',
  ]);

  const searchTool = tools.search;
  assert.ok(searchTool && typeof searchTool.execute === 'function');
  const searchResult = await searchTool.execute(
    { query: 'auth migration', limit: 5 },
    { toolCallId: 'tc-1', messages: [], context: undefined },
  );
  assert.ok(searchResult);
  assert.equal(transport.calledTools[0]?.name, 'search');
  assert.deepEqual(transport.calledTools[0]?.arguments, {
    query: 'auth migration',
    limit: 5,
  });

  await mem.close();
  assert.equal(mem.isConnected, false);
  assert.equal(transport.closed, true);
});

test('connectClaudeMem and withClaudeMem always close transport on completion or error', async () => {
  const transport1 = new InMemoryMcpServerTransport();
  const session = await connectClaudeMem({
    customTransport: transport1,
    readOnly: true,
  });
  assert.deepEqual(Object.keys(session.tools).sort(), [
    'get_observations',
    'search',
    'timeline',
  ]);
  await session.close();
  assert.equal(transport1.closed, true);

  const transport2 = new InMemoryMcpServerTransport();
  await assert.rejects(
    () =>
      withClaudeMem({ customTransport: transport2 }, async tools => {
        assert.ok(tools.save_memory);
        throw new Error('simulated agent failure');
      }),
    /simulated agent failure/,
  );
  assert.equal(transport2.closed, true);
});
