import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { createMcpServer } from './server.ts';

const apiUrl = process.env.VS_API_URL ?? 'http://localhost:3000';
const apiKey = process.env.VS_API_KEY;
if (!apiKey) {
  console.error('Set VS_API_KEY to an agent API key (create one in the Control Centre or via POST /api/v1/agencies/:aid/api-keys).');
  process.exit(1);
}
await createMcpServer({ apiUrl, apiKey }).connect(new StdioServerTransport());
