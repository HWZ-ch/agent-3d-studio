import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { createStudioServer } from '../src/server.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function parseToolJson(result) {
  const textPart = (result.content || []).find((c) => c.type === 'text');
  assert.ok(textPart, 'tool returned text content');
  return JSON.parse(textPart.text);
}

test('MCP stdio server exposes studio tools and shares state with HTTP daemon', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'studio-mcp-test-'));
  const app = createStudioServer({ dataDir: dir, host: '127.0.0.1', port: 0 });
  const info = await app.start();

  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [path.join(ROOT, 'src', 'mcp-server.js')],
    env: {
      ...process.env,
      AGENT_STUDIO_URL: info.url,
      AGENT_STUDIO_PORT: String(info.port),
      AGENT_STUDIO_DATA_DIR: dir,
      AGENT_STUDIO_NO_AUTOSTART: '1',
    },
    stderr: 'pipe',
  });
  const client = new Client({ name: 'studio-test-client', version: '1.0.0' }, { capabilities: {} });

  try {
    await client.connect(transport);
    const { tools } = await client.listTools();
    const names = new Set(tools.map((t) => t.name));
    for (const expected of [
      'studio_status', 'studio_create_scene', 'studio_get_scene', 'studio_add_object',
      'studio_apply_commands', 'studio_animate', 'studio_render_preview', 'studio_approve_scene',
      'studio_request_changes', 'studio_render_video', 'studio_get_job', 'studio_export_scene',
      'studio_undo', 'studio_redo', 'studio_set_script',
    ]) {
      assert.ok(names.has(expected), `MCP tool missing: ${expected}`);
    }

    const statusRes = parseToolJson(await client.callTool({ name: 'studio_status', arguments: {} }));
    assert.equal(statusRes.ok, true);

    const created = parseToolJson(await client.callTool({
      name: 'studio_create_scene',
      arguments: { name: 'MCP 测试场景', template: 'blank_studio' },
    }));
    const projectId = created.compact.projectId;

    const applied = parseToolJson(await client.callTool({
      name: 'studio_apply_commands',
      arguments: {
        projectId,
        commands: [
          { op: 'object.add', object: { id: 'bottle', type: 'lathe', params: { profile: [[0, 0], [0.7, 0], [0.7, 1.8], [0.3, 2.0]] } } },
          { op: 'animate.preset', preset: 'camera.orbit', params: { degrees: 90, start: 1, end: 96 } },
        ],
      },
    }));
    assert.equal(applied.appliedVersion, 2);
    assert.equal(applied.compact.objectCount, 1);

    // Video without approval must fail via MCP isError with approval message.
    const blocked = await client.callTool({ name: 'studio_render_video', arguments: { projectId, width: 320, height: 180 } });
    assert.equal(blocked.isError, true);
    assert.match(blocked.content[0].text, /not approved/);

    // Same HTTP server sees the exact same scene (shared daemon store).
    const httpDetail = await (await fetch(`${info.url}/api/projects/${projectId}`)).json();
    assert.equal(httpDetail.compact.version, 2);
    assert.equal(httpDetail.compact.objects[0].id, 'bottle');

    const approved = parseToolJson(await client.callTool({ name: 'studio_approve_scene', arguments: { projectId } }));
    assert.equal(approved.compact.reviewStatus, 'approved');

    const changes = parseToolJson(await client.callTool({
      name: 'studio_request_changes', arguments: { projectId, note: '改小一点' },
    }));
    assert.equal(changes.compact.reviewStatus, 'changes_requested');
    assert.equal(changes.compact.reviewNote, '改小一点');

    const unsafe = await client.callTool({
      name: 'studio_set_script', arguments: { projectId, code: "open('a.txt','w').write('x')" },
    });
    assert.equal(unsafe.isError, true);
    const afterUnsafe = parseToolJson(await client.callTool({ name: 'studio_get_scene', arguments: { projectId } }));
    assert.equal(afterUnsafe.compact.version, 2, 'rejected script must not create a version');

    const safeScript = parseToolJson(await client.callTool({
      name: 'studio_set_script', arguments: { projectId, code: "import math\nprint('pi =', math.pi)" },
    }));
    assert.equal(safeScript.appliedVersion, 3);

    const undo = parseToolJson(await client.callTool({ name: 'studio_undo', arguments: { projectId } }));
    assert.equal(undo.compact.version, 2);
    const redo = parseToolJson(await client.callTool({ name: 'studio_redo', arguments: { projectId } }));
    assert.equal(redo.compact.version, 3);
  } finally {
    await client.close().catch(() => {});
    await transport.close().catch(() => {});
    await app.shutdown();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
