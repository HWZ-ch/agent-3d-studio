import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { ensureServer, getBaseUrl } from '../src/client.js';
import { loadConfig } from '../src/config.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function log(msg) {
  console.log(`[smoke ${new Date().toISOString().slice(11, 19)}] ${msg}`);
}

function parseJsonResult(res) {
  const text = (res.content || []).find((c) => c.type === 'text')?.text || '{}';
  try {
    return JSON.parse(text);
  } catch {
    return { raw: text };
  }
}

async function main() {
  const health = await ensureServer();
  log(`Studio daemon healthy at ${getBaseUrl()} (blender=${health.runtime.blenderReady}, ffmpeg=${health.runtime.ffmpegReady})`);

  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [path.join(ROOT, 'src', 'mcp-server.js')],
    env: { ...process.env },
    stderr: 'pipe',
  });
  transport.stderr?.on('data', (d) => {
    const s = String(d).trim();
    if (s && !s.includes('MCP stdio server connected')) log(`[mcp-stderr] ${s}`);
  });
  const client = new Client({ name: 'agent-3d-studio-e2e', version: '1.0.0' }, { capabilities: {} });
  await client.connect(transport);

  const call = async (name, args = {}, { expectError = false } = {}) => {
    const res = await client.callTool({ name, arguments: args }, undefined, { timeout: 90000 });
    const data = parseJsonResult(res);
    if (res.isError && !expectError) {
      throw new Error(`Tool ${name} failed: ${data.raw || JSON.stringify(data)}`);
    }
    if (!res.isError && expectError) {
      throw new Error(`Tool ${name} expected error but succeeded`);
    }
    return { isError: Boolean(res.isError), data, content: res.content || [] };
  };

  const waitJob = async (jobId, timeoutMs = 15 * 60 * 1000) => {
    const start = Date.now();
    let lastLog = 0;
    while (Date.now() - start < timeoutMs) {
      const r = await call('studio_get_job', { jobId, waitMs: 20000, includeImages: false });
      const j = r.data;
      if (Date.now() - lastLog > 15000 || ['succeeded', 'failed', 'canceled'].includes(j.status)) {
        log(`  job ${jobId.slice(-6)}: ${j.status} ${Math.round((j.progress || 0) * 100)}% - ${j.stage}`);
        lastLog = Date.now();
      }
      if (['succeeded', 'failed', 'canceled'].includes(j.status)) {
        if (j.status !== 'succeeded') throw new Error(`Job ${jobId} ${j.status}: ${j.error}\n${(j.recentLogs || []).join('\n')}`);
        return j;
      }
    }
    throw new Error(`Job ${jobId} exceeded timeout ${timeoutMs}ms`);
  };

  const summary = { studioUrl: getBaseUrl(), demos: {} };

  try {
    // ---------------------------------------------------------------
    // Demo 1: Perfume bottle showcase (structured commands + animation)
    // ---------------------------------------------------------------
    log('Step 1/6: Create perfume showcase scene via MCP');
    const p1 = await call('studio_create_scene', { name: '琥珀香水 · 产品展示', template: 'blank_studio' });
    const perfumeId = p1.data.compact.projectId;

    await call('studio_apply_commands', {
      projectId: perfumeId,
      note: '琥珀香水瓶、金属瓶盖、标签与文字、展台金环、镜头环绕',
      commands: [
        { op: 'scene.update', patch: {
          fps: 12, duration: 3,
          resolution: { width: 960, height: 540 },
          render: { engine: 'cycles', samples: 24, previewSamples: 12, denoise: true, crf: 20 },
          world: { color: '#1E2128', strength: 0.42 },
          ground: { enabled: true, color: '#232730', roughness: 0.55 },
          camera: { location: [-3.1, -10.4, 4.3], target: [0, 0, 1.66], lens: 50, dof: false },
        } },
        { op: 'object.add', object: {
          id: 'pedestal', name: '黑曜石展台', type: 'cylinder', location: [0, 0, 0.12],
          params: { radius: 2.05, depth: 0.24, vertices: 96 },
          bevel: { width: 0.04, segments: 3 }, smooth: true,
          material: { color: '#1E2229', metallic: 0.15, roughness: 0.32 },
        } },
        { op: 'object.add', object: {
          id: 'pedestal_trim', name: '展台金环', type: 'torus', location: [0, 0, 0.21],
          params: { majorRadius: 2.045, minorRadius: 0.016 },
          smooth: true, material: { color: '#D7B57A', metallic: 1, roughness: 0.22 },
        } },
        { op: 'object.add', object: {
          id: 'bottle_body', name: '琥珀瓶身', type: 'lathe', group: 'hero', location: [0, 0, 0.24],
          params: { profile: [[0, 0], [0.74, 0], [0.78, 0.05], [0.78, 1.85], [0.72, 2.05], [0.38, 2.2], [0.34, 2.28]], segments: 96 },
          smooth: true,
          material: { color: '#8C3F14', roughness: 0.16, metallic: 0.05, transmission: 0.3, ior: 1.48 },
        } },
        { op: 'object.add', object: {
          id: 'bottle_neck', name: '瓶颈金圈', type: 'cylinder', group: 'cap_parts', location: [0, 0, 2.55],
          params: { radius: 0.34, depth: 0.13, vertices: 64 },
          bevel: { width: 0.015, segments: 2 }, smooth: true,
          material: { color: '#C9A46A', metallic: 1, roughness: 0.22 },
        } },
        { op: 'object.add', object: {
          id: 'cap', name: '金属瓶盖', type: 'cylinder', group: 'cap_parts', location: [0, 0, 2.98],
          params: { radius: 0.48, depth: 0.78, vertices: 96 },
          bevel: { width: 0.035, segments: 4 }, smooth: true,
          material: { color: '#D7B57A', metallic: 1, roughness: 0.2 },
        } },
        { op: 'object.add', object: {
          id: 'cap_top_disc', name: '瓶盖顶饰', type: 'cylinder', group: 'cap_parts', location: [0, 0, 3.38],
          params: { radius: 0.36, depth: 0.022, vertices: 96 },
          material: { color: '#2A2622', metallic: 0.2, roughness: 0.28 },
        } },
        { op: 'object.add', object: {
          id: 'label_band', name: '标签圈', type: 'lathe', group: 'label', location: [0, 0, 0.24],
          params: { profile: [[0.786, 0.42], [0.788, 1.2]], segments: 96, capEnds: false },
          smooth: true, material: { color: '#F4EFE6', roughness: 0.65 },
        } },
        { op: 'object.add', object: {
          id: 'label_title', name: '标签主标', type: 'text', group: 'label',
          location: [0, -0.796, 1.06], rotation: [90, 0, 0],
          params: { text: 'MAISON', size: 0.21, extrude: 0.004, bevelDepth: 0.001 },
          material: { color: '#2B2520', roughness: 0.5 },
        } },
        { op: 'object.add', object: {
          id: 'label_sub', name: '标签副标', type: 'text', group: 'label',
          location: [0, -0.796, 0.79], rotation: [90, 0, 0],
          params: { text: 'PARFUM', size: 0.105, extrude: 0.003, bevelDepth: 0.0008 },
          material: { color: '#5D4E40', roughness: 0.55 },
        } },
        { op: 'light.update', id: 'key_light', patch: { energy: 1250, size: 4.2 } },
        { op: 'light.update', id: 'rim_light', patch: { energy: 1550, location: [-2.5, 4.8, 5.5] } },
        { op: 'animate.preset', preset: 'camera.orbit', params: { degrees: 50, start: 1, end: 36, easing: 'linear' } },
      ],
    });

    // Approval gate must block video before confirmation.
    await call('studio_render_video', { projectId: perfumeId, width: 640, height: 360 }, { expectError: true });
    log('Approval gate verified: unapproved video rejected.');

    log('Rendering perfume previews (frames 1, 18, 36 @ 640x360, 12spp Cycles)');
    const prev1 = await call('studio_render_preview', { projectId: perfumeId, frames: [1, 18, 36], width: 640, height: 360, samples: 12, engine: 'cycles', waitMs: 55000 });
    const job1 = prev1.data.status === 'succeeded' ? prev1.data : (await waitJob(prev1.data.jobId)).result ? await (async () => { const j = await call('studio_get_job', { jobId: prev1.data.jobId }); return j.data; })() : null;
    const previewFiles1 = job1?.result?.files || prev1.data.result?.files;
    if (!previewFiles1?.length) throw new Error('Perfume preview returned no files');
    log(`Perfume preview files: ${previewFiles1.join(', ')}`);
    summary.demos.perfume = { projectId: perfumeId, previewFiles: previewFiles1, previewUrls: (job1?.result?.urls || prev1.data.result?.urls || []) };

    // ---------------------------------------------------------------
    // Demo 2: Exploded view template framing check
    // ---------------------------------------------------------------
    log('Step 2/6: Create exploded demo & render closed/open/reassembled previews');
    const p2 = await call('studio_create_scene', { name: '分层拆解 · 结构爆炸演示', template: 'exploded_demo' });
    const explodeId = p2.data.compact.projectId;
    const prev2 = await call('studio_render_preview', { projectId: explodeId, frames: [1, 58, 120], width: 640, height: 360, samples: 12, engine: 'cycles', waitMs: 55000 });
    const job2 = prev2.data.status === 'succeeded' ? prev2.data : await (async () => { const j = await waitJob(prev2.data.jobId); return (await call('studio_get_job', { jobId: prev2.data.jobId })).data; })();
    summary.demos.exploded = { projectId: explodeId, previewFiles: job2.result.files, previewUrls: job2.result.urls };
    log(`Exploded preview files: ${job2.result.files.join(', ')}`);

    // ---------------------------------------------------------------
    // Demo 3: Python fallback procedural sculpture + sandbox checks
    // ---------------------------------------------------------------
    log('Step 3/6: Python fallback safe geometry render & runtime whitelist check');
    const p3 = await call('studio_create_scene', { name: '螺旋雕塑 · Python 扩展演示', template: 'blank_studio' });
    const pyId = p3.data.compact.projectId;

    const helixCode = [
      'import math',
      'import bmesh',
      'from mathutils import Vector',
      '',
      'def build_helix(oid, phase, turns=1.8, height=2.4, radius=0.78, tube=0.08):',
      '    bm = bmesh.new()',
      '    steps = 120',
      '    sides = 12',
      '    rings = []',
      '    for i in range(steps + 1):',
      '        t = i / steps',
      '        ang = phase + t * turns * 2 * math.pi',
      '        center = Vector((radius * math.cos(ang), radius * math.sin(ang), t * height))',
      '        tang = Vector((-radius * math.sin(ang), radius * math.cos(ang), height / (turns * 2 * math.pi))).normalized()',
      '        n1 = tang.cross(Vector((0, 0, 1))).normalized()',
      '        n2 = tang.cross(n1).normalized()',
      '        ring = []',
      '        for j in range(sides):',
      '            a = 2 * math.pi * j / sides',
      '            ring.append(bm.verts.new(center + tube * (math.cos(a) * n1 + math.sin(a) * n2)))',
      '        rings.append(ring)',
      '    for i in range(steps):',
      '        for j in range(sides):',
      '            nj = (j + 1) % sides',
      '            bm.faces.new((rings[i][j], rings[i][nj], rings[i + 1][nj], rings[i + 1][j]))',
      '    bm.normal_update()',
      '    mesh = bpy.data.meshes.new(oid + "_mesh")',
      '    bm.to_mesh(mesh)',
      '    bm.free()',
      '    for poly in mesh.polygons:',
      '        poly.use_smooth = True',
      '    obj = bpy.data.objects.new(oid, mesh)',
      '    bpy.context.scene.collection.objects.link(obj)',
      '    obj["studio_id"] = oid',
      '    obj.location = (0, 0, 0.24)',
      '    return obj',
      '',
      'for idx, (phase, color) in enumerate([(0.0, (0.72, 0.50, 0.18)), (math.pi, (0.80, 0.83, 0.88))]):',
      '    ob = build_helix("helix_" + str(idx), phase)',
      '    mat = bpy.data.materials.new("HelixMat_" + str(idx))',
      '    mat.use_nodes = True',
      '    bsdf = mat.node_tree.nodes.get("Principled BSDF")',
      '    bsdf.inputs["Base Color"].default_value = (color[0], color[1], color[2], 1.0)',
      '    bsdf.inputs["Metallic"].default_value = 1.0',
      '    bsdf.inputs["Roughness"].default_value = 0.2',
      '    ob.data.materials.append(mat)',
    ].join('\n');

    await call('studio_apply_commands', {
      projectId: pyId,
      commands: [
        { op: 'scene.update', patch: { fps: 12, duration: 2, camera: { location: [5.5, -6.6, 4.0], target: [0, 0, 1.48], lens: 50 } } },
        { op: 'object.add', object: { id: 'plinth', type: 'cylinder', location: [0, 0, 0.12], params: { radius: 1.65, depth: 0.24, vertices: 96 }, bevel: { width: 0.03, segments: 3 }, smooth: true, material: { color: '#20242B', roughness: 0.35 } } },
        { op: 'scene.set_script', code: helixCode },
        { op: 'animate.preset', preset: 'camera.orbit', params: { degrees: 45, start: 1, end: 24, easing: 'linear' } },
      ],
    });
    const prev3 = await call('studio_render_preview', { projectId: pyId, frames: [1], width: 640, height: 360, samples: 12, engine: 'cycles', waitMs: 55000 });
    const job3 = prev3.data.status === 'succeeded' ? prev3.data : await (async () => { const j = await waitJob(prev3.data.jobId); return (await call('studio_get_job', { jobId: prev3.data.jobId })).data; })();
    summary.demos.pythonSculpture = { projectId: pyId, previewFiles: job3.result.files, previewUrls: job3.result.urls };
    log(`Python sculpture preview: ${job3.result.files.join(', ')}`);

    // Runtime whitelist check: `import os` passes regex but must be blocked by safe_import at runtime.
    await call('studio_set_script', { projectId: pyId, code: 'import os\nprint(os.getcwd())' });
    const badJob = await call('studio_render_preview', { projectId: pyId, frames: [1], width: 320, height: 180, samples: 4, waitMs: 55000 });
    let badStatus = badJob.data;
    if (!['succeeded', 'failed', 'canceled'].includes(badStatus.status)) {
      const j = await call('studio_get_job', { jobId: badStatus.jobId, waitMs: 30000, includeImages: false });
      badStatus = j.data;
    }
    if (badStatus.status !== 'failed' || !/not allowed|ImportError/.test(badStatus.error || '')) {
      throw new Error(`Expected runtime module whitelist failure, got: ${JSON.stringify(badStatus).slice(0, 600)}`);
    }
    log(`Runtime sandbox verified: blocked unsafe import with message "${(badStatus.error || '').split('\n').find((l) => l.includes('not allowed'))?.slice(0, 100)}".`);
    // Restore safe script on Python demo and render one clean preview again so UI has latest preview.
    await call('studio_set_script', { projectId: pyId, code: helixCode });
    await call('studio_render_preview', { projectId: pyId, frames: [1], width: 640, height: 360, samples: 12, engine: 'cycles', waitMs: 55000 }).then(async (r) => {
      if (r.data.status !== 'succeeded') await waitJob(r.data.jobId);
    });

    // ---------------------------------------------------------------
    // Approve & render MP4 for Perfume demo, plus export & re-import GLB
    // ---------------------------------------------------------------
    log('Step 4/6: Approve perfume scene and export GLB + re-import round-trip');
    await call('studio_approve_scene', { projectId: perfumeId });
    const expGlb = await call('studio_export_scene', { projectId: perfumeId, format: 'glb', waitMs: 90000 });
    const glbJob = expGlb.data.status === 'succeeded' ? expGlb.data : (await waitJob(expGlb.data.jobId)).result ? (await call('studio_get_job', { jobId: expGlb.data.jobId })).data : null;
    const glbFile = glbJob.result.file;
    const fd = fs.openSync(glbFile, 'r');
    const magicBuf = Buffer.alloc(4);
    fs.readSync(fd, magicBuf, 0, 4, 0);
    fs.closeSync(fd);
    if (magicBuf.toString('ascii') !== 'glTF') throw new Error('Exported GLB magic header invalid');
    log(`GLB export verified: ${glbFile} (${fs.statSync(glbFile).size} bytes)`);
    summary.demos.perfume.glbFile = glbFile;
    summary.demos.perfume.glbUrl = glbJob.result.url;

    log('Re-import exported GLB into a fresh scene and render check frame');
    const pImp = await call('studio_create_scene', { name: '导入模型复用验证', template: 'product_studio', activate: false });
    const impId = pImp.data.compact.projectId;
    await call('studio_apply_commands', { projectId: impId, commands: [{ op: 'object.remove', group: 'hero' }, { op: 'object.remove', group: 'front_parts' }] });
    await call('studio_import_model', { projectId: impId, path: glbFile, id: 'imported_perfume', fitSize: 2.6, location: [0, 0, 0.24] });
    await call('studio_apply_commands', {
      projectId: impId,
      commands: [
        { op: 'keyframes.clear', target: 'camera' },
        { op: 'scene.update', patch: { camera: { location: [4.2, -6.2, 3.2], target: [0, 0, 1.5] } } },
      ],
    });
    const prevImp = await call('studio_render_preview', { projectId: impId, frames: [1], width: 640, height: 360, samples: 12, engine: 'cycles', waitMs: 55000 });
    const jobImp = prevImp.data.status === 'succeeded' ? prevImp.data : await (async () => { const j = await waitJob(prevImp.data.jobId); return (await call('studio_get_job', { jobId: prevImp.data.jobId })).data; })();
    summary.demos.reimport = { projectId: impId, previewFiles: jobImp.result.files, previewUrls: jobImp.result.urls };
    log(`Imported GLB preview verified: ${jobImp.result.files.join(', ')}`);

    // Keep temporary re-import verification scene on disk until caller visually checks it.
    log(`Re-import verification scene kept at ${impId} (can be deleted after visual check).`);
    log('Step 5/6: Render approved perfume MP4 (36 frames, 3s @ 12fps, 640x360 Cycles 12spp)');
    const vStart = Date.now();
    const vid = await call('studio_render_video', { projectId: perfumeId, width: 640, height: 360, fps: 12, duration: 3, samples: 12, engine: 'cycles', crf: 20, waitMs: 0 });
    log(`Video job started: ${vid.data.jobId}`);
    const vJob = await waitJob(vid.data.jobId);
    const res = vJob.result;
    if (!fs.existsSync(res.file) || fs.statSync(res.file).size < 1000) throw new Error('MP4 missing or too small');
    if (!res.probe?.streams?.[0] || res.probe.streams[0].codec_name !== 'h264') {
      throw new Error(`ffprobe codec check failed: ${JSON.stringify(res.probe)}`);
    }
    const durSec = Number(res.probe.format?.duration || 0);
    log(`MP4 verified: ${res.file} (${(res.sizeBytes / 1024).toFixed(1)} KB, duration=${durSec}s, frames=${res.probe.streams[0].nb_frames})`);

    // Verify HTTP media serving (200 + Range 206) for the rendered MP4 and preview PNG.
    const mp4Get = await fetch(`${getBaseUrl()}${res.url}`, { headers: { Range: 'bytes=0-1023' } });
    if (mp4Get.status !== 206) throw new Error(`MP4 range request failed with HTTP ${mp4Get.status}`);
    const pngGet = await fetch(`${getBaseUrl()}${summary.demos.perfume.previewUrls[0]}`);
    if (pngGet.status !== 200 || !(pngGet.headers.get('content-type') || '').includes('image/png')) {
      throw new Error(`Preview image HTTP fetch failed: ${pngGet.status}`);
    }

    // Set perfume showcase active again for UI first-open.
    await fetch(`${getBaseUrl()}/api/projects/${perfumeId}/activate`, { method: 'POST' });

    summary.demos.perfume.mp4File = res.file;
    summary.demos.perfume.mp4Url = `${getBaseUrl()}${res.url}`;
    summary.demos.perfume.blendFile = res.blendFile;
    summary.demos.perfume.probe = res.probe;
    summary.perfumePreviewPage = `${getBaseUrl()}/?project=${perfumeId}`;
    summary.totalVideoRenderSec = Math.round((Date.now() - vStart) / 1000);
    summary.ffprobeExe = loadConfig().ffprobePath;

    log('Step 6/6: ALL E2E CHECKS PASSED');
    console.log('\n===E2E_SUMMARY_JSON===');
    console.log(JSON.stringify(summary, null, 2));
    console.log('===END_E2E_SUMMARY===');
  } finally {
    await client.close().catch(() => {});
    await transport.close().catch(() => {});
  }
}

main().catch((err) => {
  console.error(`\nE2E FAILED: ${err.stack || err.message}`);
  process.exit(1);
});
