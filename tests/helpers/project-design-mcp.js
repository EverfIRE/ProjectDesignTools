import { resolve } from 'node:path';
import { accessSync } from 'node:fs';

// Run the external stdio client only when a trusted ProjectDesign checkout is supplied.
const root = process.env.LUOJIAN_TEST_PROJECT_DESIGN;
export const mcpEntry = root && resolve(root, 'plugins/luojian-mcp/dist/server.cjs');
export const skipMcp = mcpEntry ? false : 'Set LUOJIAN_TEST_PROJECT_DESIGN to run the ProjectDesign MCP integration tests';
if (mcpEntry) accessSync(mcpEntry);
