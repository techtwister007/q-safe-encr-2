// Regenerates AGENTS.md from the guide the MCP server serves: npx tsx scripts/write-agents-md.ts
import { writeFileSync } from 'node:fs';
import { AGENT_GUIDE } from '../apps/mcp/src/guide.ts';
writeFileSync('AGENTS.md', `${AGENT_GUIDE}
## Connecting
- REST: \`Authorization: Bearer vs_ak_...\` against \`/api/v1\`; schema at \`/api/v1/openapi.json\`.
- MCP: \`VS_API_URL=... VS_API_KEY=vs_ak_... npm run mcp\` (tools are generated from the same API routes).
- Writes accept \`Idempotency-Key\`; repeats replay the first response.

## For coding agents working on this repository
- Business logic lives in \`packages/core\`; every new API route goes through \`route()\` in \`apps/server/src/routes.ts\` so it appears in OpenAPI and (with \`mcp\`) as an MCP tool.
- All data access runs inside \`withTx(actor, …)\`; tenant isolation is enforced by Postgres RLS, so never use the owner pool for request handling.
- Use \`ctx.now\`, not \`new Date()\`, so tests can time-travel.
- Run \`npm test\` and \`npm run typecheck\` before committing.
`);
