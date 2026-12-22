# @ajsai47/claude-mem-ai-sdk

Vercel AI SDK memory adapter for [Claude-Mem](https://github.com/thedotmack/claude-mem).

Connects `generateText`, `streamText`, and `ToolLoopAgent` to Claude-Mem using `@ai-sdk/mcp` over either:

- **Local stdio MCP (default, zero API keys):** `npx -y claude-mem@17.18.1 mcp`
- **Hosted Streamable-HTTP MCP (OAuth 2.1):** `https://cmem.ai/api/mcp` with `OAuthClientProvider`

Connection is strictly opt-in: importing or calling `createClaudeMem()` performs no subprocess spawn or network call until `.connect()` or `.tools()` is awaited.

## Installation

```bash
pnpm add @ajsai47/claude-mem-ai-sdk @ai-sdk/mcp ai
```

## Quick Start (Local Stdio, Opt-In)

```ts
import {
  CLAUDE_MEM_INSTRUCTIONS,
  createClaudeMem,
} from '@ajsai47/claude-mem-ai-sdk';
import { ToolLoopAgent } from 'ai';

const memory = createClaudeMem({
  cwd: process.cwd(),
});

try {
  const agent = new ToolLoopAgent({
    model: 'anthropic/claude-sonnet-5.5',
    tools: await memory.tools(),
    instructions: CLAUDE_MEM_INSTRUCTIONS,
  });

  const result = await agent.generate({
    prompt: 'Remember that we use PostgreSQL 17 with pgvector.',
  });

  console.log(result.text);
} finally {
  await memory.close();
}
```

## Hosted OAuth 2.1 (`https://cmem.ai/api/mcp`)

```ts
import { connectClaudeMem } from '@ajsai47/claude-mem-ai-sdk';
import { generateText, isStepCount } from 'ai';

const { tools, close } = await connectClaudeMem({
  transport: 'http',
  url: 'https://cmem.ai/api/mcp',
  authProvider: myOAuthClientProvider,
});

try {
  const { text } = await generateText({
    model: 'anthropic/claude-sonnet-5.5',
    tools,
    stopWhen: isStepCount(5),
    prompt: 'What did we decide about the database?',
  });
  console.log(text);
} finally {
  await close();
}
```

## Read-Only Recall

Pass `readOnly: true` to expose only `search`, `timeline`, and `get_observations` (excluding `save_memory` and all write tools):

```ts
const tools = await memory.tools({ readOnly: true });
```

## License

MIT
