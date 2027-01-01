import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { ROOT, loadConfig, getRuntimeStatus } from '../config.js';
import { frameEndOf } from './commands.js';
import { toMediaUrl } from './store.js';

const WORKER_PATH = path.join(ROOT, 'src', 'blender', 'worker.py');

function stamp() {
  const d = new Date();
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`;
}

function even(n) {
  const v = Math.max(64, Math.round(n));
  return v % 2 === 0 ? v : v + 1;
}

export function runProcess(cmd, args, { cwd, timeoutMs = 600000, onLine, env = {}, registerCancel } = {}) {
  return new Promise((resolve, reject) => {
    let child;
    try {
      child = spawn(cmd, args, {
        cwd,
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'pipe'],
        env: { ...process.env, PYTHONIOENCODING: 'utf-8', PYTHONUNBUFFERED: '1', ...env },
      });
    } catch (err) {
      reject(err);
      return;
    }

    let timedOut = false;
    let canceled = false;
    const tail = [];
    let carryOut = '';
    let carryErr = '';
    let settled = false;

    const killTree = () => {
      if (!child || child.exitCode !== null || !child.pid) return;
      try {
        if (process.platform === 'win32') {
          spawn('taskkill.exe', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' });
        } else {
          child.kill('SIGKILL');
        }
      } catch {
        child.kill('SIGKILL');
      }
    };

    registerCancel?.(() => {
      canceled = true;
      killTree();
    });

    const timer = setTimeout(() => {
      timedOut = true;
      killTree();
    }, timeoutMs);

    const pushLine = (line) => {
      const clean = line.replace(/\r/g, '').trimEnd();
      if (!clean) return;
      tail.push(clean);
      if (tail.length > 240) tail.shift();
      onLine?.(clean);
    };

    const flushChunk = (chunk, isErr) => {
      if (isErr) {
        carryErr += chunk;
        const parts = carryErr.split(/\r?\n/);
        carryErr = parts.pop() || '';
        for (const p of parts) pushLine(p);
      } else {
        carryOut += chunk;
        const parts = carryOut.split(/\r?\n/);
        carryOut = parts.pop() || '';
        for (const p of parts) pushLine(p);
      }
    };

    child.stdout.on('data', (d) => flushChunk(d.toString('utf8'), false));
    child.stderr.on('data', (d) => flushChunk(d.toString('utf8'), true));
    child.on('error', (err) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(new Error(`Failed to start process ${cmd}: ${err.message}`));
    });
    child.on('close', (code, signal) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (carryOut) pushLine(carryOut);
      if (carryErr) pushLine(carryErr);
      resolve({ code, signal, timedOut, canceled, tail });
    });
  });
}

function previewFramesFromSpec(spec, frames) {
  const end = frameEndOf(spec);
  const list = (frames?.length ? frames : [1, Math.max(1, Math.round(end / 2)), end]).map((f) => Math.round(Number(f)));
  for (const f of list) if (!Number.isFinite(f) || f < 1 || f > end) throw new Error(`Preview frame ${f} out of range 1..${end} (scene duration=${spec.duration}s, fps=${spec.fps}).`);
  return [...new Set(list)].sort((a, b) => a - b);
}

function basePayload(spec, projectDir, job, overrides = {}) {
  const render = spec.render || {};
  return {
    jobId: job.id,
    version: overrides.version,
    projectDir,
    spec,
    engine: overrides.engine || render.engine || 'cycles',
    samples: overrides.samples ?? render.samples ?? 48,
    previewSamples: overrides.previewSamples ?? render.previewSamples ?? 16,
    denoise: render.denoise !== false,
    transparent: Boolean(render.transparent),
    exposure: render.exposure || 0,
  };
}

async function runBlenderOnce(payload, ctx, { timeoutMs, expectedFrames, onBlenderLine }) {
  const projectDir = payload.projectDir;
  const payloadPath = path.join(projectDir, 'renders', `.payload-${payload.jobId}-${payload.engine}.json`);
  await fsp.writeFile(payloadPath, JSON.stringify(payload, null, 2), 'utf8');
  ctx.log(`Blender render start: engine=${payload.engine}, mode=${payload.mode}, payload=${path.basename(payloadPath)}`);
  const seen = new Set();
  let sawUserError = false;
  const userBase = path.join(ROOT, 'runtime', 'blender-user');
  for (const sub of ['config', 'scripts', 'datafiles', 'extensions', 'tmp']) fs.mkdirSync(path.join(userBase, sub), { recursive: true });
  const res = await runProcess(loadConfig().blenderPath, [
    '-b', '--factory-startup', '--python-exit-code', '1', '--python', WORKER_PATH, '--', payloadPath,
  ], {
    cwd: projectDir,
    timeoutMs,
    env: {
      BLENDER_USER_CONFIG: path.join(userBase, 'config'),
      BLENDER_USER_SCRIPTS: path.join(userBase, 'scripts'),
      BLENDER_USER_DATAFILES: path.join(userBase, 'datafiles'),
      BLENDER_USER_EXTENSIONS: path.join(userBase, 'extensions'),
      TMP: path.join(userBase, 'tmp'),
      TEMP: path.join(userBase, 'tmp'),
    },
    registerCancel: ctx.registerCancel,
    onLine: (line) => {
      if (line.includes('[STUDIO_USER_ERROR]') || line.includes('[STUDIO_SCRIPT_ERROR]')) sawUserError = true;
      onBlenderLine?.(line);
      if (line.startsWith('[STUDIO_FRAME]')) {
        try {
          const info = JSON.parse(line.slice('[STUDIO_FRAME]'.length).trim());
          const key = info.file || info.frame;
          if (key !== undefined && !seen.has(key)) {
            seen.add(key);
            if (expectedFrames) {
              const ratio = Math.min(1, seen.size / expectedFrames);
              ctx.update({ progress: Number(((payload.mode === 'video' ? 0.82 : 0.92) * ratio + 0.04).toFixed(4)), stage: `rendering frame ${seen.size}/${expectedFrames}` });
            }
          }
        } catch {
          // Ignore malformed progress marker.
        }
      }
      if (line.includes('Error') || line.includes('Traceback')) ctx.log(line.slice(0, 240));
    },
  });
  const manifest = fs.existsSync(payload.manifestPath) ? JSON.parse(await fsp.readFile(payload.manifestPath, 'utf8')) : null;
  const tailText = res.tail.join('\n');
  return {
    ok: !res.canceled && !res.timedOut && res.code === 0 && manifest?.ok === true,
    res,
    manifest,
    tailText,
    sawUserError,
  };
}

export async function runPreviewJob(projectId, version, spec, settings, ctx) {
  const runtime = getRuntimeStatus();
  if (!runtime.blenderReady) throw new Error(`Blender runtime not ready. Run: ${runtime.setupCommand}`);
  const store = ctx.store;
  const projectDir = store.getProjectDir(projectId);
  const frames = previewFramesFromSpec(spec, settings.frames);
  const width = even(settings.width || Math.round((spec.resolution?.width || 960) * 2 / 3));
  const height = even(settings.height || Math.round((spec.resolution?.height || 540) * 2 / 3));
  ctx.update({ stage: 'preparing scene', progress: 0.02 });
  ctx.log(`Preview version=${version}, frames=[${frames.join(', ')}], ${width}x${height}`);

  const previewSampleCount = settings.samples || (spec.render?.previewSamples ?? 12);
  const initialEngine = settings.engine || spec.render?.engine || 'cycles';
  const makePayload = (engine) => ({
    ...basePayload(spec, projectDir, { id: ctx.job().id }, { version, engine, samples: previewSampleCount, previewSamples: previewSampleCount }),
    mode: 'preview',
    frames,
    width,
    height,
    outputDir: path.join(projectDir, 'renders'),
    manifestPath: path.join(projectDir, 'renders', `manifest_preview_${ctx.job().id}_${engine}.json`),
  });

  const timeoutMs = settings.timeoutMs || 240000;
  let attempt = await runBlenderOnce(makePayload(initialEngine), ctx, { timeoutMs, expectedFrames: frames.length });
  let usedEngine = initialEngine;
  if (!attempt.ok && usedEngine === 'eevee' && !attempt.sawUserError && !ctx.job().cancelRequested) {
    ctx.log('EEVEE render did not complete cleanly on this GPU/driver; retrying with Cycles CPU (automatic fallback).');
    usedEngine = 'cycles';
    const fallbackPayload = { ...makePayload('cycles'), samples: Math.min(settings.samples || spec.render?.previewSamples || 16, 24) };
    attempt = await runBlenderOnce(fallbackPayload, ctx, { timeoutMs, expectedFrames: frames.length });
  }

  if (!attempt.ok) {
    if (attempt.res.timedOut) throw new Error(`Preview timed out after ${Math.round(timeoutMs / 1000)}s. Try fewer samples or Cycles/EEVEE switch.`);
    const detail = attempt.tailText.split('\n').slice(-25).join('\n');
    throw new Error(`Blender preview failed (exit=${attempt.res.code}).\n${detail}`);
  }

  const files = (attempt.manifest.outputs || []).filter((f) => fs.existsSync(f));
  if (!files.length) throw new Error('Blender reported success but no preview PNG files were found.');
  await store.recordPreview(projectId, version, files, { width, height, samples: settings.samples || (usedEngine === 'cycles' ? Math.min(spec.render?.previewSamples || 16, 24) : spec.render?.previewSamples || 16), engine: usedEngine, frames });
  return {
    version,
    engine: usedEngine,
    files,
    urls: files.map((f) => toMediaUrl(projectId, f)),
    width,
    height,
    frames,
  };
}

export async function runVideoJob(projectId, version, spec, settings, ctx) {
  const runtime = getRuntimeStatus();
  if (!runtime.blenderReady || !runtime.ffmpegReady) throw new Error(`Render runtime incomplete. Run: ${runtime.setupCommand}`);
  const store = ctx.store;
  const projectDir = store.getProjectDir(projectId);
  const fps = settings.fps || spec.fps || 24;
  const duration = settings.duration || spec.duration || 4;
  const renderSpec = {
    ...spec,
    fps,
    duration,
    render: { ...(spec.render || {}), engine: settings.engine || spec.render?.engine || 'cycles' },
  };
  const totalFrames = Math.max(1, Math.round(fps * duration));
  const width = even(settings.width || spec.resolution?.width || 960);
  const height = even(settings.height || spec.resolution?.height || 540);
  const samples = settings.samples || (renderSpec.render.engine === 'cycles' ? 24 : (spec.render?.samples || 48));
  const framesDir = path.join(projectDir, 'frames', ctx.job().id);
  await fsp.mkdir(framesDir, { recursive: true });
  await fsp.mkdir(path.join(projectDir, 'videos'), { recursive: true });

  const makePayload = (engine, sampleOverride) => ({
    ...basePayload(renderSpec, projectDir, { id: ctx.job().id }, { version, engine, samples: sampleOverride || samples }),
    mode: 'video',
    width,
    height,
    frameStart: 1,
    frameEnd: totalFrames,
    fps,
    outputDir: framesDir,
    saveBlendPath: path.join(projectDir, 'videos', `scene_v${version}_${stamp()}.blend`),
    manifestPath: path.join(projectDir, 'renders', `manifest_video_${ctx.job().id}_${engine}.json`),
  });

  ctx.log(`Video render: ${totalFrames} frames (${duration}s @ ${fps}fps), ${width}x${height}, samples=${samples}`);
  const timeoutMs = settings.timeoutMs || 45 * 60 * 1000;
  let usedEngine = renderSpec.render.engine;
  let attempt = await runBlenderOnce(makePayload(usedEngine), ctx, { timeoutMs, expectedFrames: totalFrames });
  if (!attempt.ok && usedEngine === 'eevee' && !attempt.sawUserError && !ctx.job().cancelRequested) {
    ctx.log('EEVEE render failed on this machine; falling back to Cycles CPU. Reducing samples to fit CPU budget.');
    usedEngine = 'cycles';
    attempt = await runBlenderOnce(makePayload('cycles', Math.min(samples, 24)), ctx, { timeoutMs, expectedFrames: totalFrames });
  }

  if (!attempt.ok) {
    if (attempt.res.timedOut) throw new Error(`Video render timed out. Frames are kept at ${framesDir} for inspection.`);
    const detail = attempt.tailText.split('\n').slice(-30).join('\n');
    throw new Error(`Blender animation render failed (exit=${attempt.res.code}).\n${detail}`);
  }

  const frameFiles = (await fsp.readdir(framesDir)).filter((f) => /^frame_\d+\.png$/i.test(f));
  if (!frameFiles.length) throw new Error(`No rendered frames found in ${framesDir}`);

  ctx.update({ stage: 'encoding MP4 with FFmpeg', progress: 0.86 });
  ctx.log(`Encoding ${frameFiles.length} PNG frames to H.264 MP4`);
  const mp4Path = path.join(projectDir, 'videos', `video_v${version}_${stamp()}_${ctx.job().id.slice(-4)}.mp4`);
  const crf = settings.crf || spec.render?.crf || 20;
  const ffmpegArgs = [
    '-y', '-hide_banner', '-loglevel', 'error', '-nostats',
    '-framerate', String(fps), '-i', path.join(framesDir, 'frame_%04d.png'),
    '-frames:v', String(totalFrames),
    '-c:v', 'libx264', '-preset', 'medium', '-crf', String(crf),
    '-pix_fmt', 'yuv420p', '-movflags', '+faststart',
    '-progress', 'pipe:1',
    mp4Path,
  ];
  const ff = await runProcess(loadConfig().ffmpegPath, ffmpegArgs, {
    cwd: projectDir,
    timeoutMs: 10 * 60 * 1000,
    registerCancel: ctx.registerCancel,
    onLine: (line) => {
      const m = line.match(/^frame=(\d+)/);
      if (m) {
        const ratio = Math.min(1, Number(m[1]) / totalFrames);
        ctx.update({ progress: Number((0.86 + ratio * 0.13).toFixed(4)), stage: 'encoding MP4' });
      } else if (/error|invalid/i.test(line)) {
        ctx.log(line);
      }
    },
  });
  if (ff.code !== 0 || !fs.existsSync(mp4Path) || fs.statSync(mp4Path).size === 0) {
    throw new Error(`FFmpeg MP4 encoding failed (exit=${ff.code}):\n${ff.tail.join('\n').slice(-1200)}`);
  }

  let probe = null;
  if (fs.existsSync(loadConfig().ffprobePath) || loadConfig().ffprobePath === 'ffprobe') {
    const pr = await runProcess(loadConfig().ffprobePath, [
      '-v', 'error', '-select_streams', 'v:0',
      '-show_entries', 'stream=codec_name,width,height,nb_frames:format=duration',
      '-of', 'json', mp4Path,
    ], { cwd: projectDir, timeoutMs: 30000 });
    if (pr.code === 0) {
      try { probe = JSON.parse(pr.tail.join('\n')); } catch { probe = null; }
    }
  }

  if (!settings.keepFrames) await fsp.rm(framesDir, { recursive: true, force: true }).catch(() => {});
  const blendFile = attempt.manifest.blendFile && fs.existsSync(attempt.manifest.blendFile) ? attempt.manifest.blendFile : undefined;
  await store.recordVideo(projectId, version, mp4Path, { width, height, fps, duration, samples: usedEngine === 'cycles' ? Math.min(samples, attempt.manifest.samples || samples) : samples, engine: usedEngine, blendFile });
  ctx.update({ progress: 1, stage: 'done' });
  ctx.log(`MP4 ready: ${mp4Path}`);

  const outputs = [mp4Path, ...(blendFile ? [blendFile] : [])];
  return {
    version,
    file: mp4Path,
    url: toMediaUrl(projectId, mp4Path),
    blendFile,
    blendUrl: blendFile ? toMediaUrl(projectId, blendFile) : null,
    files: outputs,
    framesRendered: frameFiles.length,
    engine: usedEngine,
    probe,
    sizeBytes: fs.statSync(mp4Path).size,
  };
}

export async function runExportJob(projectId, version, spec, settings, ctx) {
  const runtime = getRuntimeStatus();
  if (!runtime.blenderReady) throw new Error(`Blender runtime not ready. Run: ${runtime.setupCommand}`);
  const format = String(settings.format || 'glb').toLowerCase();
  if (!['glb', 'obj', 'stl', 'blend'].includes(format)) throw new Error(`Unsupported export format "${format}". Choose glb, obj, stl or blend.`);
  const store = ctx.store;
  const projectDir = store.getProjectDir(projectId);
  await fsp.mkdir(path.join(projectDir, 'exports'), { recursive: true });
  const exportPath = path.join(projectDir, 'exports', `${projectId}_v${version}_${Date.now()}.${format}`);
  const payload = {
    ...basePayload(spec, projectDir, { id: ctx.job().id }, { version }),
    mode: 'export',
    exportFormat: format,
    exportPath,
    manifestPath: path.join(projectDir, 'renders', `manifest_export_${ctx.job().id}.json`),
  };
  ctx.update({ stage: `exporting ${format.toUpperCase()}`, progress: 0.2 });
  const res = await runBlenderOnce(payload, ctx, { timeoutMs: 240000, expectedFrames: 0 });
  if (!res.ok || !fs.existsSync(exportPath)) {
    throw new Error(`Export failed: ${res.tailText.split('\n').slice(-15).join('\n')}`);
  }
  const files = [exportPath];
  if (format === 'obj') {
    const mtl = exportPath.replace(/\.obj$/i, '.mtl');
    if (fs.existsSync(mtl)) files.push(mtl);
  }
  await store.recordExport(projectId, version, format, exportPath);
  return {
    version,
    format,
    file: exportPath,
    url: toMediaUrl(projectId, exportPath),
    files,
    urls: files.map((f) => toMediaUrl(projectId, f)),
    sizeBytes: fs.statSync(exportPath).size,
  };
}
