import path from 'node:path';
import { ROOT } from '../src/config.js';

const config = {
  mcpServers: {
    'agent-3d-studio': {
      command: process.execPath,
      args: [path.join(ROOT, 'src', 'mcp-server.js')],
      env: { AGENT_STUDIO_HOME: ROOT },
    },
  },
};

if (process.argv.includes('--servers-only')) {
  console.log(JSON.stringify(config.mcpServers, null, 2));
} else {
  console.log('Merge the following into your Agent client MCP settings (mcp.json):\n');
  console.log(JSON.stringify(config, null, 2));
}
