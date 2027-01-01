#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { callApi, getBaseUrl, ensureServer } from './client.js';
import { getRuntimeStatus, ROOT } from './config.js';

const BOOL_FLAGS = new Set(['json', 'help', 'h', 'wait', 'async', 'skip-approval', 'full', 'no-open', 'clear']);

function parseArgv(argv) {
  const pos = [];
  const flags = {};
  for (let i = 0; i < argv.length; i++) {
    const token = argv[i];
    if (!token.startsWith('--')) { pos.push(token); continue; }
    const eq = token.indexOf('=');
    if (eq !== -1) {
      flags[token.slice(2, eq)] = token.slice(eq + 1);
      continue;
    }
    const key = token.slice(2);
    if (BOOL_FLAGS.has(key) || i + 1 >= argv.length || argv[i + 1].startsWith('--')) flags[key] = true;
    else { flags[key] = argv[++i]; }
  }
  return { pos, flags };
}

function vec(str, fallback) {
  if (str === undefined || str === true) return fallback;
  return String(str).split(',').map((x) => Number(x.trim()));
}

function pidFrom(flags) {
  return flags.project || flags.p || 'active';
}

function enc(s) { return encodeURIComponent(String(s)); }

async function waitForJob(jobId, timeoutMs = 45 * 60 * 1000) {
  const start = Date.now();
  let lastPrinted = -1;
  while (Date.now() - start < timeoutMs) {
    const r = await callApi(`/api/jobs/${enc(jobId)}?waitMs=8000`, { timeoutMs: 15000 });
    const j = r.job;
    const pct = Math.floor((j.progress || 0) * 100);
    if (pct !== lastPrinted && (pct % 10 === 0 || j.status !== 'running')) {
      process.stderr.write(`[job ${j.id}] ${j.status} ${pct}% - ${j.stage}\n`);
      lastPrinted = pct;
    }
    if (['succeeded', 'failed', 'canceled'].includes(j.status)) return j;
  }
  throw new Error(`Job ${jobId} did not finish within ${timeoutMs}ms (still running in background).`);
}

function printHelp() {
  console.log(`Agent 3D Studio CLI

Usage: node src/cli.js <command> [options]

Setup & server
  setup                         Download portable Blender + FFmpeg into runtime/
  status                        Show server & runtime status
  serve                         Run server in foreground
  stop                          Gracefully stop background studio server
  open                          Open preview page in default browser

Scenes & modeling (Z-up, meters, degrees)
  templates                     List starter templates
  create [--name N] [--template blank_studio|product_studio|exploded_demo]
  list                          List scenes
  get [--project ID] [--version N] [--full] [--out scene.json]
  add --type box|cylinder|sphere|... --id ID [--size 2,1,3] [--at 0,0,1] [--rot 0,0,45]
      [--radius R] [--depth D] [--color "#D97745"] [--metallic 0.2] [--roughness 0.4] [--bevel 0.05]
  transform [--id ID | --ids a,b | --group G] [--at x,y,z] [--rot x,y,z] [--scale x,y,z]
  material [--id ID | --group G] [--color "#hex"] [--metallic M] [--roughness R]
  animate --preset camera.orbit|explode|object.spin|object.move|... [--group G | --id ID]
      [--degrees 360] [--axis Z] [--spacing 1.5] [--start 1] [--end 96] [--return-at 100]
  camera [--at x,y,z] [--target x,y,z] [--lens 50]
  apply --file commands.json    Apply structured commands (--file - for stdin, or --commands '<json>')
  script --file code.py         Set Python fallback script (--clear to remove)

Preview, approval, video & export
  preview [--project ID] [--frames 1,48,96] [--width 640] [--height 360] [--samples 16] [--async]
  approve [--project ID] [--version N]
  changes --note "修改意见"
  video [--project ID] [--width 960] [--height 540] [--fps 24] [--duration 4] [--samples 32] [--skip-approval] [--async]
  export [--project ID] --format glb|obj|stl|blend
  jobs [--project ID]           List jobs
  job --id JOB_ID               Show one job
  cancel --id JOB_ID            Cancel job
  undo | redo [--project ID]

Global flags: --json (machine-readable output)
`);
}

async function main() {
  const { pos, flags } = parseArgv(process.argv.slice(2));
  const cmd = pos[0] || (flags.help || flags.h ? 'help' : 'help');
  const jsonOnly = Boolean(flags.json);

  if (cmd === 'help' || cmd === '--help') { printHelp(); return; }
  if (cmd === 'setup') {
    const { spawnSync } = await import('node:child_process');
    const r = spawnSync(process.execPath, [path.join(ROOT, 'scripts', 'setup-runtime.mjs')], { stdio: 'inherit' });
    process.exitCode = r.status || 0;
    return;
  }
  if (cmd === 'serve') {
    const { createStudioServer } = await import('./server.js');
    const app = createStudioServer();
    const info = await app.start();
    console.log(`Agent 3D Studio running at ${info.url}`);
    return;
  }

  if (cmd === 'status') {
    const health = await ensureServer();
    const rt = getRuntimeStatus();
    const out = { serverUrl: getBaseUrl(), health: health.ok, runtime: rt, activeProjectId: health.activeProjectId, mcpServer: path.join(ROOT, 'src', 'mcp-server.js'), projectSkill: path.join(ROOT, '.trae', 'skills', 'agent-3d-studio', 'SKILL.md') };
    if (jsonOnly) console.log(JSON.stringify(out, null, 2));
    else {
      console.log(`Server:       ${out.serverUrl} (running)`);
      console.log(`Blender:      ${rt.blenderReady ? rt.blenderPath : 'NOT READY -> npm run setup'}`);
      console.log(`FFmpeg:       ${rt.ffmpegReady ? rt.ffmpegPath : 'NOT READY -> npm run setup'}`);
      console.log(`Active scene: ${out.activeProjectId || '(none yet)'}`);
      console.log(`Preview UI:   ${out.serverUrl}`);
      console.log(`MCP script:   ${out.mcpServer}`);
      console.log(`TRAE skill:   ${out.projectSkill}`);
    }
    return;
  }

  if (cmd === 'open') {
    const url = flags.project ? `${getBaseUrl()}/?project=${enc(flags.project)}` : getBaseUrl();
    console.log(url);
    if (!flags['no-open']) {
      if (process.platform === 'win32') spawn('cmd.exe', ['/c', 'start', '', url], { detached: true, stdio: 'ignore', windowsHide: true }).unref();
      else if (process.platform === 'darwin') spawn('open', [url], { detached: true, stdio: 'ignore' }).unref();
      else spawn('xdg-open', [url], { detached: true, stdio: 'ignore' }).unref();
    }
    return;
  }
  if (cmd === 'stop') {
    const r = await callApi('/api/admin/shutdown', { method: 'POST', body: { confirm: true } });
    console.log(jsonOnly ? JSON.stringify(r) : 'Studio server is shutting down.');
    return;
  }

  await ensureServer();

  if (cmd === 'templates') {
    const r = await callApi('/api/templates');
    console.log(JSON.stringify(r.templates, null, 2));
    return;
  }
  if (cmd === 'create') {
    const r = await callApi('/api/projects', { method: 'POST', body: { name: flags.name, template: flags.template || 'product_studio' } });
    if (jsonOnly) console.log(JSON.stringify(r.compact, null, 2));
    else console.log(`Created scene ${r.compact.projectId} (v${r.compact.version})\nPreview: ${getBaseUrl()}${r.compact.previewUrl}`);
    return;
  }
  if (cmd === 'list') {
    const r = await callApi('/api/projects');
    console.log(jsonOnly ? JSON.stringify(r, null, 2) : JSON.stringify(r.projects.map((p) => ({ id: p.id, name: p.name, v: p.currentVersion, review: p.reviewStatus, objects: p.objectCount })), null, 2));
    return;
  }
  if (cmd === 'get') {
    const qs = `?detail=${flags.full ? 'full' : 'normal'}${flags.version ? `&version=${flags.version}` : ''}`;
    const r = await callApi(`/api/projects/${enc(pidFrom(flags))}${qs}`);
    if (flags.out) {
      fs.writeFileSync(path.resolve(String(flags.out)), JSON.stringify(r.detail.scene, null, 2));
      console.log(`Saved scene JSON to ${path.resolve(String(flags.out))}`);
    } else {
      console.log(JSON.stringify(jsonOnly ? r : r.compact, null, 2));
    }
    return;
  }
  if (cmd === 'add') {
    const params = { ...(flags.params ? JSON.parse(flags.params) : {}) };
    for (const [flag, key] of [['size', 'size'], ['radius', 'radius'], ['depth', 'depth'], ['major-radius', 'majorRadius'], ['minor-radius', 'minorRadius'], ['text', 'text']]) {
      if (flags[flag] !== undefined) {
        if (flag === 'text') params[key] = String(flags[flag]);
        else if (flag === 'size') params[key] = String(flags[flag]).includes(',') ? vec(flags[flag]) : Number(flags[flag]);
        else params[key] = Number(flags[flag]);
      }
    }
    if (flags.points) params.points = JSON.parse(flags.points);
    if (flags.profile) params.profile = JSON.parse(flags.profile);
    const material = {};
    if (flags.color) material.color = flags.color;
    if (flags.metallic !== undefined) material.metallic = Number(flags.metallic);
    if (flags.roughness !== undefined) material.roughness = Number(flags.roughness);
    const object = {
      id: flags.id || `obj_${Date.now().toString(36)}`,
      type: flags.type || 'box',
      ...(flags['at'] ? { location: vec(flags.at) } : {}),
      ...(flags.rot ? { rotation: vec(flags.rot) } : {}),
      ...(flags.scale ? { scale: vec(flags.scale) } : {}),
      ...(flags.group ? { group: flags.group } : {}),
      ...(flags['fit-size'] ? { fitSize: Number(flags['fit-size']) } : {}),
      ...(flags.grounded === 'false' ? { grounded: false } : flags.grounded ? { grounded: true } : {}),
      ...(Object.keys(params).length ? { params } : {}),
      ...(Object.keys(material).length ? { material } : {}),
      ...(flags.bevel ? { bevel: { width: Number(flags.bevel), segments: Number(flags['bevel-segments'] || 4) } } : {}),
    };
    const r = await callApi(`/api/projects/${enc(pidFrom(flags))}/commands`, { method: 'POST', body: { commands: [{ op: 'object.add', object }], source: 'cli', note: `Add ${object.type} ${object.id}` } });
    console.log(JSON.stringify(r.compact, null, 2));
    return;
  }
  if (cmd === 'transform') {
    const selector = flags.id ? { id: flags.id } : flags.ids ? { ids: String(flags.ids).split(',') } : flags.group ? { group: flags.group } : {};
    const cmdObj = { op: 'object.transform', selector };
    const set = {};
    if (flags.at) set.location = vec(flags.at);
    if (flags.rot) set.rotation = vec(flags.rot);
    if (flags.scale) set.scale = vec(flags.scale);
    if (Object.keys(set).length) cmdObj.set = set;
    if (flags.translate) cmdObj.translate = vec(flags.translate);
    const r = await callApi(`/api/projects/${enc(pidFrom(flags))}/commands`, { method: 'POST', body: { commands: [cmdObj], source: 'cli' } });
    console.log(JSON.stringify(r.compact, null, 2));
    return;
  }
  if (cmd === 'material') {
    const selector = flags.id ? { id: flags.id } : flags.ids ? { ids: String(flags.ids).split(',') } : { group: flags.group };
    const material = {};
    if (flags.color) material.color = flags.color;
    if (flags.metallic !== undefined) material.metallic = Number(flags.metallic);
    if (flags.roughness !== undefined) material.roughness = Number(flags.roughness);
    const r = await callApi(`/api/projects/${enc(pidFrom(flags))}/commands`, { method: 'POST', body: { commands: [{ op: 'object.material', selector, material }], source: 'cli' } });
    console.log(JSON.stringify(r.compact, null, 2));
    return;
  }
  if (cmd === 'animate') {
    const params = {};
    for (const [k, target] of [['degrees', 'degrees'], ['spacing', 'spacing'], ['distance', 'distance'], ['factor', 'factor']]) if (flags[k] !== undefined) params[target] = Number(flags[k]);
    for (const k of ['axis', 'easing', 'anchor']) if (flags[k] !== undefined) params[k] = flags[k];
    for (const [k, target] of [['start', 'start'], ['end', 'end'], ['return-at', 'returnAt'], ['return-end', 'returnEnd']]) if (flags[k] !== undefined) params[target] = Number(flags[k]);
    if (flags.offset) params.offset = vec(flags.offset);
    if (flags['camera-preset'] || String(flags.preset).startsWith('camera.')) {
      // camera presets take params directly (degrees/offset etc. already mapped)
    } else if (flags.id || flags.ids || flags.group) {
      params.selector = flags.id ? { id: flags.id } : flags.ids ? { ids: String(flags.ids).split(',') } : { group: flags.group };
    }
    const r = await callApi(`/api/projects/${enc(pidFrom(flags))}/commands`, { method: 'POST', body: { commands: [{ op: 'animate.preset', preset: flags.preset || 'camera.orbit', params }], source: 'cli' } });
    console.log(JSON.stringify(r.compact, null, 2));
    return;
  }
  if (cmd === 'camera') {
    const camera = {};
    if (flags.at) camera.location = vec(flags.at);
    if (flags.target) camera.target = vec(flags.target);
    if (flags.lens !== undefined) camera.lens = Number(flags.lens);
    const r = await callApi(`/api/projects/${enc(pidFrom(flags))}/commands`, { method: 'POST', body: { commands: [{ op: 'scene.update', patch: { camera } }], source: 'cli' } });
    console.log(JSON.stringify(r.compact, null, 2));
    return;
  }
  if (cmd === 'apply') {
    let raw;
    if (flags.file === '-') raw = fs.readFileSync(0, 'utf8');
    else if (flags.file) raw = fs.readFileSync(path.resolve(String(flags.file)), 'utf8');
    else if (typeof flags.commands === 'string') raw = flags.commands;
    else throw new Error('Provide --file commands.json, --commands \'<json>\', or --file - for stdin.');
    const parsed = JSON.parse(raw);
    const commands = Array.isArray(parsed) ? parsed : parsed.commands;
    const r = await callApi(`/api/projects/${enc(pidFrom(flags))}/commands`, { method: 'POST', body: { commands, source: 'cli', note: flags.note || '' } });
    console.log(JSON.stringify(jsonOnly ? r : { appliedVersion: r.appliedVersion, warnings: r.warnings, objectCount: r.compact.objectCount, reviewStatus: r.compact.reviewStatus }, null, 2));
    return;
  }
  if (cmd === 'script') {
    if (!flags.clear && !flags.file) throw new Error('Provide --file code.py or --clear.');
    const command = flags.clear
      ? { op: 'scene.clear_script' }
      : { op: 'scene.set_script', code: fs.readFileSync(path.resolve(String(flags.file)), 'utf8') };
    const r = await callApi(`/api/projects/${enc(pidFrom(flags))}/commands`, { method: 'POST', body: { commands: [command], source: 'cli' } });
    console.log(JSON.stringify({ version: r.compact.version, script: r.compact.script }, null, 2));
    return;
  }
  if (cmd === 'preview') {
    const body = {
      ...(flags.frames ? { frames: String(flags.frames).split(',').map(Number) } : {}),
      ...(flags.width ? { width: Number(flags.width) } : {}),
      ...(flags.height ? { height: Number(flags.height) } : {}),
      ...(flags.samples ? { samples: Number(flags.samples) } : {}),
      ...(flags.engine ? { engine: flags.engine } : {}),
    };
    let r = await callApi(`/api/projects/${enc(pidFrom(flags))}/preview`, { method: 'POST', body });
    let job = r.job;
    if (!flags.async) job = await waitForJob(job.id);
    if (job.status !== 'succeeded' && !flags.async) throw new Error(job.error || `Preview job ${job.status}`);
    console.log(JSON.stringify(job.result ? { ...job.result, previewPage: `${getBaseUrl()}/?project=${enc(job.projectId)}` } : { jobId: job.id, status: job.status, progress: job.progress }, null, 2));
    return;
  }
  if (cmd === 'approve') {
    const r = await callApi(`/api/projects/${enc(pidFrom(flags))}/approve`, { method: 'POST', body: { ...(flags.version ? { version: Number(flags.version) } : {}) } });
    console.log(`Approved v${r.compact.approvedVersion} (current v${r.compact.version}, status=${r.compact.reviewStatus})`);
    return;
  }
  if (cmd === 'changes') {
    const r = await callApi(`/api/projects/${enc(pidFrom(flags))}/request-changes`, { method: 'POST', body: { note: String(flags.note || '') } });
    console.log(JSON.stringify({ reviewStatus: r.compact.reviewStatus, reviewNote: r.compact.reviewNote }, null, 2));
    return;
  }
  if (cmd === 'video') {
    const body = {
      ...(flags.width ? { width: Number(flags.width) } : {}),
      ...(flags.height ? { height: Number(flags.height) } : {}),
      ...(flags.fps ? { fps: Number(flags.fps) } : {}),
      ...(flags.duration ? { duration: Number(flags.duration) } : {}),
      ...(flags.samples ? { samples: Number(flags.samples) } : {}),
      ...(flags.engine ? { engine: flags.engine } : {}),
      ...(flags['skip-approval'] ? { skipApproval: true } : {}),
    };
    const r = await callApi(`/api/projects/${enc(pidFrom(flags))}/video`, { method: 'POST', body });
    const job = flags.async ? r.job : await waitForJob(r.job.id);
    if (job.status !== 'succeeded' && !flags.async) throw new Error(job.error || `Video job ${job.status}`);
    console.log(JSON.stringify(job.result || { jobId: job.id, status: job.status, progress: job.progress }, null, 2));
    return;
  }
  if (cmd === 'export') {
    const r = await callApi(`/api/projects/${enc(pidFrom(flags))}/export`, { method: 'POST', body: { format: flags.format || 'glb', waitMs: 180000 } });
    if (r.job.status !== 'succeeded') throw new Error(r.job.error || `Export job status=${r.job.status}`);
    console.log(JSON.stringify(r.job.result, null, 2));
    return;
  }
  if (cmd === 'jobs') {
    const r = await callApi(`/api/jobs?projectId=${flags.project ? enc(flags.project) : ''}&limit=20`);
    console.log(JSON.stringify(r.jobs.map((j) => ({ id: j.id, type: j.type, projectId: j.projectId, status: j.status, progress: j.progress, stage: j.stage, error: j.error })), null, 2));
    return;
  }
  if (cmd === 'job') {
    const r = await callApi(`/api/jobs/${enc(flags.id)}`);
    console.log(JSON.stringify(r.job, null, 2));
    return;
  }
  if (cmd === 'cancel') {
    const r = await callApi(`/api/jobs/${enc(flags.id)}/cancel`, { method: 'POST', body: {} });
    console.log(JSON.stringify({ id: r.job.id, status: r.job.status }, null, 2));
    return;
  }
  if (cmd === 'undo' || cmd === 'redo') {
    const r = await callApi(`/api/projects/${enc(pidFrom(flags))}/${cmd}`, { method: 'POST', body: {} });
    console.log(JSON.stringify({ version: r.compact.version, reviewStatus: r.compact.reviewStatus }, null, 2));
    return;
  }

  throw new Error(`Unknown command "${cmd}". Run "node src/cli.js --help".`);
}

main().catch((err) => {
  process.stderr.write(`Error: ${err.message}\n`);
  if (err.details) process.stderr.write(`Details: ${JSON.stringify(err.details)}\n`);
  process.exit(1);
});
