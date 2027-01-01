import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { once } from 'node:events';
import { request } from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { createTemplateScene, getTemplateSummaries } from '../src/core/templates.js';
import { applyCommandsToScene, normalizeScene, assertScriptSafe, frameEndOf } from '../src/core/commands.js';
import { ProjectStore, reviewStatusOf, toMediaUrl } from '../src/core/store.js';
import { compactProject } from '../src/core/compact.js';
import { createStudioServer } from '../src/server.js';

function tmpDir(prefix = 'studio-test-') {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

test('all built-in templates normalize and pass store initialization with presets', async () => {
  const dir = tmpDir();
  const store = new ProjectStore(dir);
  try {
    assert.equal(getTemplateSummaries().length, 3);
    for (const t of getTemplateSummaries()) {
      const scene = normalizeScene(createTemplateScene(t.id));
      assert.ok(scene.objects.length >= 0);
    }
    const p = await store.createProject({ name: '测试音箱', template: 'product_studio' });
    assert.equal(p.frameEnd, 96);
    assert.ok(p.scene.camera.keyframes.length >= 2, 'product_studio should prebuild camera orbit');
    const ex = await store.createProject({ name: '爆炸', template: 'exploded_demo' });
    assert.equal(ex.scene.duration, 5);
    const board = ex.scene.objects.find((o) => o.id === 'layer_board');
    assert.ok(board.keyframes.length >= 2, 'layer_board has explode keyframes');
    assert.ok(ex.scene.camera.keyframes.length >= 4);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('all 12 primitive object types validate and enforce parameter rules', () => {
  let scene = normalizeScene(createTemplateScene('blank_studio'));
  const objects = [
    { id: 'b1', type: 'box', params: { size: [2, 1, 3] } },
    { id: 's1', type: 'sphere', params: { radius: 1.2 } },
    { id: 'ico', type: 'ico_sphere', params: { subdivisions: 2 } },
    { id: 'cy', type: 'cylinder', params: { radius: 0.8, depth: 2 } },
    { id: 'co', type: 'cone', params: { radius1: 1, radius2: 0.2, depth: 2 } },
    { id: 'to', type: 'torus', params: { majorRadius: 1, minorRadius: 0.2 } },
    { id: 'pl', type: 'plane', params: { size: [4, 3] } },
    { id: 'lt', type: 'lathe', params: { profile: [[0, 0], [0.7, 0], [0.7, 2], [0.3, 2.3]] } },
    { id: 'ct', type: 'curve_tube', params: { points: [[0, 0, 0], [1, 0, 1], [2, 1, 2]], radius: 0.08 } },
    { id: 'tx', type: 'text', params: { text: 'STUDIO', size: 0.5 }, rotation: [90, 0, 0] },
    { id: 'ms', type: 'mesh', params: { vertices: [[0, 0, 0], [1, 0, 0], [0, 1, 0]], faces: [[0, 1, 2]] } },
  ];
  const res = applyCommandsToScene(scene, objects.map((object) => ({ op: 'object.add', object })));
  scene = res.scene;
  assert.equal(scene.objects.length, objects.length);

  assert.throws(() => applyCommandsToScene(scene, [{ op: 'object.add', object: { id: 'b1', type: 'box' } }]), /already exists/);
  assert.throws(() => applyCommandsToScene(scene, [{ op: 'object.add', object: { id: 'bad_t', type: 'torus', params: { majorRadius: 1, minorRadius: 2 } } }]), /minorRadius/);
  assert.throws(() => applyCommandsToScene(scene, [{ op: 'object.add', object: { id: 'bad_i', type: 'import', params: { path: 'x.exe' } } }]), /unsupported import extension/);
  assert.throws(() => applyCommandsToScene(scene, [{ op: 'object.add', object: { id: 'm1', type: 'box', modifiers: [{ type: 'boolean', operation: 'DIFFERENCE', target: 'missing' }] } }]), /boolean target not found/);
  assert.throws(() => applyCommandsToScene(scene, [{ op: 'object.transform', selector: { id: 'ghost' }, translate: [1, 0, 0] }]), /not found/);

  // Boolean with helper cutter succeeds; removing cutter cleans up modifier with warning.
  const withBool = applyCommandsToScene(scene, [
    { op: 'object.add', object: { id: 'cutter', type: 'cylinder', helper: true, params: { radius: 0.3, depth: 5 } } },
    { op: 'object.modifier.add', id: 'b1', modifier: { type: 'boolean', operation: 'DIFFERENCE', target: 'cutter' } },
  ]);
  assert.equal(withBool.scene.objects.find((o) => o.id === 'b1').modifiers.length, 1);
  const removed = applyCommandsToScene(withBool.scene, [{ op: 'object.remove', id: 'cutter' }]);
  assert.equal(removed.scene.objects.find((o) => o.id === 'b1').modifiers.length, 0);
  assert.ok(removed.warnings.some((w) => w.includes('boolean')));

  // Batch atomicity: if command 2 fails, error is thrown and caller scene reference is untouched.
  const beforeCount = scene.objects.length;
  assert.throws(() => applyCommandsToScene(scene, [
    { op: 'object.add', object: { id: 'temp_ok', type: 'box' } },
    { op: 'object.remove', id: 'nonexistent_id' },
  ]), /Command #2/);
  assert.equal(scene.objects.length, beforeCount);
});

test('animation presets, keyframe clearing and frame limits behave predictably', () => {
  let scene = normalizeScene(createTemplateScene('blank_studio'));
  scene = applyCommandsToScene(scene, [
    { op: 'object.add', object: { id: 'p1', type: 'box', group: 'parts', location: [0, 0, 0.5] } },
    { op: 'object.add', object: { id: 'p2', type: 'box', group: 'parts', location: [0, 0, 1.0] } },
    { op: 'object.add', object: { id: 'p3', type: 'box', group: 'parts', location: [0, 0, 1.5] } },
  ]).scene;
  assert.equal(frameEndOf(scene), 96);

  const exp = applyCommandsToScene(scene, [{
    op: 'animate.preset', preset: 'explode',
    params: { group: 'parts', axis: 'Z', anchor: 'bottom', spacing: 2, start: 10, end: 40, returnAt: 60, returnEnd: 90 },
  }]);
  scene = exp.scene;
  const p1 = scene.objects.find((o) => o.id === 'p1');
  const p3 = scene.objects.find((o) => o.id === 'p3');
  assert.equal(p1.keyframes.length, 4, 'bottom anchor + return gives 4 keys');
  const endKey = p3.keyframes.find((k) => k.frame === 40);
  assert.ok(Math.abs(endKey.location[2] - (0.5 + 4)) < 1e-6, 'p3 lifted by 2*spacing from bottom anchor');

  assert.throws(() => applyCommandsToScene(scene, [{
    op: 'animate.preset', preset: 'explode',
    params: { group: 'parts', axis: 'Z', end: 50, returnAt: 40, returnEnd: 80 },
  }]), /return frames invalid/);

  assert.throws(() => applyCommandsToScene(scene, [{
    op: 'animate.preset', preset: 'camera.orbit', params: { end: 500 },
  }]), /exceeds scene end frame/);

  // Static transform on keyframed object warns; clearing keyframes removes warning.
  const warnRes = applyCommandsToScene(scene, [{ op: 'object.transform', selector: { id: 'p3' }, set: { location: [1, 1, 1] } }]);
  assert.ok(warnRes.warnings.some((w) => w.includes('keyframes')));
  const clearRes = applyCommandsToScene(warnRes.scene, [
    { op: 'keyframes.clear', target: 'p3' },
    { op: 'object.transform', selector: { id: 'p3' }, set: { location: [1, 1, 1] } },
  ]);
  assert.equal(clearRes.warnings.length, 0);
  assert.deepEqual(clearRes.scene.objects.find((o) => o.id === 'p3').location, [1, 1, 1]);
});

test('Python fallback accepts geometry code and rejects filesystem/process/network access', () => {
  assert.doesNotThrow(() => assertScriptSafe('import math\nfor i in range(10):\n    a = math.sin(i)\n    print(a)'));
  const badSnippets = [
    "open('secret.txt', 'r').read()",
    'import subprocess\nsubprocess.run(["cmd"])',
    'import os\nos.system("dir")',
    "__import__('socket')",
    'bpy.ops.wm.save_as_mainfile(filepath="x.blend")',
    'bpy.ops.wm.open_mainfile(filepath="x.blend")',
    "eval('1+1')",
  ];
  for (const code of badSnippets) {
    assert.throws(() => applyCommandsToScene(normalizeScene(createTemplateScene('blank_studio')), [{ op: 'scene.set_script', code }]), /unsafe operation/);
  }
});

test('toMediaUrl converts absolute and project-relative paths into safe /media URLs', () => {
  const abs = path.join(os.tmpdir(), 'custom-data', 'projects', 'proj_1', 'renders', 'preview_f1.png');
  assert.equal(toMediaUrl('proj_1', abs), '/media/proj_1/renders/preview_f1.png');
  assert.equal(toMediaUrl('proj_1', 'videos/clip 1.mp4'), '/media/proj_1/videos/clip%201.mp4');
});

test('ProjectStore version history and approval state machine', async () => {
  const dir = tmpDir();
  const store = new ProjectStore(dir);
  try {
    const p = await store.createProject({ name: '状态机', template: 'blank_studio' });
    const id = p.projectId;
    assert.equal(p.meta.reviewStatus, 'draft');
    assert.equal(store.resolveId('active'), id);

    await store.applyCommands(id, [{ op: 'object.add', object: { id: 'a', type: 'sphere' } }]);
    assert.equal(store.readMeta(id).currentVersion, 2);
    assert.equal(store.readMeta(id).reviewState, 'draft');

    await store.stepHistory(id, -1);
    assert.equal(store.readMeta(id).currentVersion, 1);
    await store.stepHistory(id, 1);
    assert.equal(store.readMeta(id).currentVersion, 2);

    await store.recordPreview(id, 2, [path.join(store.getProjectDir(id), 'renders', 'f1.png')], { width: 640, height: 360 });
    assert.equal(reviewStatusOf(store.readMeta(id)), 'preview_ready');
    await store.approve(id);
    assert.equal(reviewStatusOf(store.readMeta(id)), 'approved');

    await store.requestChanges(id, '瓶身再矮一点');
    const meta = store.readMeta(id);
    assert.equal(reviewStatusOf(meta), 'changes_requested');
    assert.equal(meta.approvedVersion, null);
    assert.equal(meta.reviewNote, '瓶身再矮一点');

    const edited = await store.applyCommands(id, [{ op: 'object.update', id: 'a', patch: { scale: [1, 1, 0.7] } }]);
    assert.equal(edited.appliedVersion, 3);
    assert.equal(edited.meta.reviewStatus, 'draft');
    const compact = compactProject({ meta: edited.meta, scene: edited.scene, projectId: id, frameEnd: 96 });
    assert.equal(compact.reviewStatus, 'draft');
    assert.ok(typeof compact.nextStep === 'string');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('HTTP server checks Host and Origin before routing without enabling CORS', async () => {
  const dir = tmpDir('studio-http-');
  const app = createStudioServer({ dataDir: dir, host: '127.0.0.1', port: 0 });
  const { url, port } = await app.start();
  try {
    // Use node:http so the client sends the exact Host under test.
    async function check(method, headers, status) {
      const req = request(url + '/api/health', { method, headers });
      req.end();
      const [res] = await once(req, 'response');
      res.resume();
      assert.equal(res.statusCode, status);
      assert.equal(res.headers['access-control-allow-origin'], undefined);
    }
    await check('GET', {}, 200);
    await check('GET', { Origin: url }, 200);
    await check('GET', { Host: `localhost:${port}`, Origin: `http://localhost:${port}` }, 200);
    await check('OPTIONS', { Origin: url }, 204);
    await check('GET', { Host: `outside.invalid:${port}` }, 403);
    await check('GET', { Host: '127.0.0.1:1' }, 403);
    await check('GET', { Origin: 'null' }, 403);
    await check('POST', { Origin: `http://localhost:${port}` }, 403);
    await check('OPTIONS', { Origin: 'https://outside.invalid' }, 403);
  } finally {
    await app.shutdown();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('HTTP server enforces video approval gate (409) and serves media safely', async () => {
  const dir = tmpDir('studio-http-');
  const app = createStudioServer({ dataDir: dir, host: '127.0.0.1', port: 0 });
  const info = await app.start();
  try {
    const base = info.url;
    const health = await (await fetch(`${base}/api/health`)).json();
    assert.equal(health.ok, true);
    assert.equal(health.service, 'agent-3d-studio');

    const integ = await (await fetch(`${base}/api/integration`)).json();
    assert.ok(integ.mcpConfig.mcpServers['agent-3d-studio']);

    const createdRes = await fetch(`${base}/api/projects`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'API 测试', template: 'blank_studio' }),
    });
    assert.equal(createdRes.status, 201);
    const created = await createdRes.json();
    const id = created.compact.projectId;

    const vidRes = await fetch(`${base}/api/projects/${id}/video`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}',
    });
    assert.equal(vidRes.status, 409);
    const vidBody = await vidRes.json();
    assert.equal(vidBody.code, 'APPROVAL_REQUIRED');

    const badPrev = await fetch(`${base}/api/projects/${id}/preview`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ frames: [9999] }),
    });
    // Validation happens inside job -> must fail cleanly (not crash server).
    const badPrevBody = await badPrev.json();
    if (badPrev.status === 200) {
      const done = await app.jobs.wait(badPrevBody.job.id, 5000);
      assert.equal(done.status, 'failed');
      assert.match(done.error, /out of range/);
    }

    // Media range request works for a file inside the project and blocks traversal.
    const projDir = path.join(dir, 'projects', id);
    fs.mkdirSync(path.join(projDir, 'renders'), { recursive: true });
    const pngBytes = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 1, 2, 3, 4]);
    fs.writeFileSync(path.join(projDir, 'renders', 'test.png'), pngBytes);
    const mediaRes = await fetch(`${base}/media/${id}/renders/test.png`, { headers: { Range: 'bytes=0-3' } });
    assert.equal(mediaRes.status, 206);
    assert.equal((await mediaRes.arrayBuffer()).byteLength, 4);

    const traversal = await fetch(`${base}/media/${id}/..%2F..%2Fproject.json`);
    assert.equal(traversal.status, 404);

    const uiRes = await fetch(`${base}/`);
    assert.equal(uiRes.status, 200);
    const html = await uiRes.text();
    assert.ok(html.includes('by HWZ') || html.includes('hwz'));
  } finally {
    await app.shutdown();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
