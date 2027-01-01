import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import http from 'node:http';
import { fileURLToPath } from 'node:url';
import { ROOT, loadConfig, getRuntimeStatus } from './config.js';
import { ProjectStore, reviewStatusOf } from './core/store.js';
import { JobManager } from './core/jobs.js';
import { runPreviewJob, runVideoJob, runExportJob } from './core/blender.js';
import { compactProject } from './core/compact.js';
import { saveUploadedAsset } from './core/assets.js';

const UI_DIR = path.join(ROOT, 'src', 'ui');
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.mp4': 'video/mp4',
  '.json': 'application/json; charset=utf-8',
  '.glb': 'model/gltf-binary',
  '.gltf': 'model/gltf+json',
  '.obj': 'text/plain; charset=utf-8',
  '.mtl': 'text/plain; charset=utf-8',
  '.stl': 'application/octet-stream',
  '.blend': 'application/octet-stream',
};
const MEDIA_EXT = new Set(Object.keys(MIME).filter((e) => !['.html', '.js', '.css'].includes(e)));

function sendJson(res, status, data) {
  const body = JSON.stringify(data);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

function sendError(res, err) {
  const status = err.status || (err.name === 'ZodError' ? 400 : 500);
  sendJson(res, status, { error: err.message || String(err), code: err.code || 'ERROR', details: err.details || undefined });
}

async function readBody(req, maxBytes = 20 * 1024 * 1024) {
  const chunks = [];
  let total = 0;
  for await (const chunk of req) {
    total += chunk.length;
    if (total > maxBytes) {
      const e = new Error('Request body too large.');
      e.status = 413;
      throw e;
    }
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

async function readJsonBody(req) {
  const buf = await readBody(req);
  if (!buf.length) return {};
  try {
    return JSON.parse(buf.toString('utf8'));
  } catch {
    const e = new Error('Request body is not valid JSON.');
    e.status = 400;
    throw e;
  }
}

function serveFileWithRange(req, res, filePath, cacheControl = 'no-store') {
  const stat = fs.statSync(filePath);
  const ext = path.extname(filePath).toLowerCase();
  const type = MIME[ext] || 'application/octet-stream';
  const range = req.headers.range;
  res.setHeader('Accept-Ranges', 'bytes');
  res.setHeader('Cache-Control', cacheControl);
  res.setHeader('Content-Type', type);
  if (range) {
    const m = String(range).match(/bytes=(\d*)-(\d*)/);
    if (!m) {
      res.writeHead(416, { 'Content-Range': `bytes */${stat.size}` });
      res.end();
      return;
    }
    const start = m[1] ? parseInt(m[1], 10) : 0;
    const end = m[2] ? Math.min(stat.size - 1, parseInt(m[2], 10)) : stat.size - 1;
    if (start >= stat.size || start > end) {
      res.writeHead(416, { 'Content-Range': `bytes */${stat.size}` });
      res.end();
      return;
    }
    res.writeHead(206, {
      'Content-Range': `bytes ${start}-${end}/${stat.size}`,
      'Content-Length': end - start + 1,
    });
    if (req.method === 'HEAD') res.end();
    else fs.createReadStream(filePath, { start, end }).pipe(res);
    return;
  }
  res.writeHead(200, { 'Content-Length': stat.size });
  if (req.method === 'HEAD') res.end();
  else fs.createReadStream(filePath).pipe(res);
}

export function createStudioServer({ dataDir, host, port, concurrency = 1 } = {}) {
  const cfg = loadConfig();
  const resolvedDataDir = dataDir || cfg.dataDir;
  const store = new ProjectStore(resolvedDataDir);
  const jobs = new JobManager(resolvedDataDir, { concurrency });
  const actualHost = host || cfg.host;
  let requestedPort = port === undefined ? cfg.port : port;

  const submitPreview = (projectId, settings = {}) => {
    const id = store.resolveId(projectId);
    const meta = store.readMeta(id);
    const version = settings.version || meta.currentVersion;
    const spec = store.readVersion(id, version);
    return jobs.submit({
      type: 'preview',
      projectId: id,
      title: `预览 v${version}`,
      payload: { version, settings },
      timeoutMs: settings.timeoutMs || 240000,
      run: (ctx) => runPreviewJob(id, version, spec, settings, { ...ctx, store }),
    });
  };

  const submitVideo = async (projectId, settings = {}) => {
    const id = store.resolveId(projectId);
    const meta = store.readMeta(id);
    const version = settings.version || meta.currentVersion;
    if (meta.approvedVersion !== version && !settings.skipApproval) {
      const e = new Error(`Scene v${version} is not approved for final rendering (approvedVersion=${meta.approvedVersion ?? 'none'}, status=${reviewStatusOf(meta)}). Render a preview, confirm with the user, then call approve. Pass skipApproval=true only when the user explicitly requested fully automatic rendering.`);
      e.status = 409;
      e.code = 'APPROVAL_REQUIRED';
      const detail = await store.getProjectDetail(id);
      e.details = {
        version,
        reviewStatus: reviewStatusOf(meta),
        previewUrls: detail.meta.lastPreview?.urls || [],
        previewPage: cfg.url + detail.meta.url,
      };
      return Promise.reject(e);
    }
    const spec = store.readVersion(id, version);
    return jobs.submit({
      type: 'video',
      projectId: id,
      title: `渲染 MP4 v${version}`,
      payload: { version, settings },
      timeoutMs: settings.timeoutMs || 45 * 60 * 1000,
      run: (ctx) => runVideoJob(id, version, spec, settings, { ...ctx, store }),
    });
  };

  const submitExport = (projectId, settings = {}) => {
    const id = store.resolveId(projectId);
    const meta = store.readMeta(id);
    const version = settings.version || meta.currentVersion;
    const spec = store.readVersion(id, version);
    return jobs.submit({
      type: 'export',
      projectId: id,
      title: `导出 ${String(settings.format || 'glb').toUpperCase()} v${version}`,
      payload: { version, settings },
      timeoutMs: 240000,
      run: (ctx) => runExportJob(id, version, spec, settings, { ...ctx, store }),
    });
  };

  const server = http.createServer(async (req, res) => {
    const started = Date.now();
    try {
      // Trust the listener, never a caller-supplied hostname. CLI/MCP omit Origin.
      const { localAddress, localPort } = req.socket;
      const hosts = [actualHost, localAddress];
      if (localAddress === '127.0.0.1' || localAddress === '::1') hosts.push('localhost');
      const authority = req.headers.host?.toLowerCase();
      const validHost = hosts.some(host => {
        const name = host.includes(':') ? `[${host}]` : host.toLowerCase();
        return authority === (localPort === 80 ? name : `${name}:${localPort}`);
      });
      const origin = req.headers.origin;
      if (!validHost || (origin !== undefined && origin !== `http://${authority}`)) {
        return sendJson(res, 403, { error: 'Forbidden Host or Origin' });
      }
      const url = new URL(req.url || '/', `http://${authority}`);
      const pathname = decodeURIComponent(url.pathname);
      const q = Object.fromEntries(url.searchParams.entries());

      if (req.method === 'OPTIONS') {
        res.writeHead(204);
        res.end();
        return;
      }

      if (pathname === '/api/health') {
        sendJson(res, 200, {
          ok: true, service: 'agent-3d-studio', version: '0.1.0',
          runtime: getRuntimeStatus(), activeProjectId: store.readGlobalState().activeProjectId,
          concurrency, time: new Date().toISOString(),
        });
        return;
      }
      if (pathname === '/api/integration' && req.method === 'GET') {
        const mcpScript = path.join(ROOT, 'src', 'mcp-server.js');
        sendJson(res, 200, {
          home: ROOT,
          skillPath: path.join(ROOT, '.trae', 'skills', 'agent-3d-studio', 'SKILL.md'),
          skillDir: path.join(ROOT, '.trae', 'skills', 'agent-3d-studio'),
          mcpConfig: {
            mcpServers: {
              'agent-3d-studio': {
                command: process.execPath,
                args: [mcpScript],
                env: { AGENT_STUDIO_HOME: ROOT },
              },
            },
          },
          cliExample: `node "${path.join(ROOT, 'src', 'cli.js')}" status`,
        });
        return;
      }
      if (pathname === '/api/templates' && req.method === 'GET') {
        sendJson(res, 200, { templates: store.listTemplates() });
        return;
      }
      if (pathname === '/api/projects' && req.method === 'GET') {
        sendJson(res, 200, { projects: await store.listProjects(), activeProjectId: store.readGlobalState().activeProjectId });
        return;
      }
      if (pathname === '/api/projects' && req.method === 'POST') {
        const body = await readJsonBody(req);
        const detail = await store.createProject(body);
        sendJson(res, 201, { detail, compact: compactProject(detail) });
        return;
      }

      const mProj = pathname.match(/^\/api\/projects\/([^/]+)(?:\/(.*))?$/);
      if (mProj) {
        const id = mProj[1];
        const sub = mProj[2] || '';
        if (req.method === 'GET' && sub === '') {
          const detail = await store.getProjectDetail(id, q.version ? Number(q.version) : undefined);
          sendJson(res, 200, { detail, compact: compactProject(detail, { detailLevel: q.detail || 'normal' }), assets: store.listAssets(id) });
          return;
        }
        if (req.method === 'POST' && sub === 'activate') {
          sendJson(res, 200, { detail: await store.activateProject(id) });
          return;
        }
        if (req.method === 'POST' && sub === 'commands') {
          const body = await readJsonBody(req);
          const result = await store.applyCommands(id, body.commands, { source: body.source || 'api', note: body.note || '' });
          sendJson(res, 200, { compact: compactProject(result), results: result.results, warnings: result.warnings, appliedVersion: result.appliedVersion });
          return;
        }
        if (req.method === 'POST' && (sub === 'undo' || sub === 'redo')) {
          const detail = await store.stepHistory(id, sub === 'undo' ? -1 : 1);
          sendJson(res, 200, { compact: compactProject(detail) });
          return;
        }
        if (req.method === 'POST' && sub === 'approve') {
          const body = await readJsonBody(req);
          const detail = await store.approve(id, body.version);
          sendJson(res, 200, { compact: compactProject(detail) });
          return;
        }
        if (req.method === 'POST' && sub === 'request-changes') {
          const body = await readJsonBody(req);
          const detail = await store.requestChanges(id, body.note);
          sendJson(res, 200, { compact: compactProject(detail) });
          return;
        }
        if (req.method === 'POST' && sub === 'preview') {
          const body = await readJsonBody(req);
          const job = submitPreview(id, body);
          const waitMs = Math.min(55000, Math.max(0, Number(body.waitMs ?? q.waitMs ?? 0)));
          sendJson(res, 200, { job: await jobs.wait(job.id, waitMs) });
          return;
        }
        if (req.method === 'POST' && sub === 'video') {
          const body = await readJsonBody(req);
          const job = await submitVideo(id, body);
          const waitMs = Math.min(55000, Math.max(0, Number(body.waitMs ?? q.waitMs ?? 0)));
          sendJson(res, 200, { job: await jobs.wait(job.id, waitMs) });
          return;
        }
        if (req.method === 'POST' && sub === 'export') {
          const body = await readJsonBody(req);
          const job = submitExport(id, body);
          const waitMs = Math.min(200000, Math.max(0, Number(body.waitMs ?? q.waitMs ?? 120000)));
          sendJson(res, 200, { job: await jobs.wait(job.id, waitMs) });
          return;
        }
        if (req.method === 'PUT' && sub === 'assets') {
          const buf = await readBody(req, 200 * 1024 * 1024);
          const filename = q.name || req.headers['x-file-name'] || 'model.glb';
          const assetPath = await saveUploadedAsset(store.getProjectDir(id), String(filename), buf);
          let result = null;
          if (q.add !== 'false') {
            const fitSize = q.fitSize !== undefined && q.fitSize !== '' ? Number(q.fitSize) : undefined;
            result = await store.applyCommands(id, [{
              op: 'object.add',
              object: {
                id: `import_${Math.random().toString(36).slice(2, 8)}`,
                name: String(filename).replace(/\.[^.]+$/, ''),
                type: 'import',
                grounded: q.grounded !== 'false',
                ...(fitSize && Number.isFinite(fitSize) ? { fitSize } : {}),
                params: { path: assetPath },
              },
            }], { source: 'ui-upload', note: `Uploaded model ${filename}` });
          }
          sendJson(res, 200, { assetPath, compact: result ? compactProject(result) : undefined });
          return;
        }
      }

      if (pathname === '/api/jobs' && req.method === 'GET') {
        sendJson(res, 200, { jobs: jobs.list({ projectId: q.projectId || undefined, limit: q.limit ? Number(q.limit) : 30 }) });
        return;
      }
      const mJob = pathname.match(/^\/api\/jobs\/([^/]+)(?:\/(cancel))?$/);
      if (mJob) {
        if (req.method === 'GET' && !mJob[2]) {
          const waitMs = Math.min(55000, Math.max(0, Number(q.waitMs || 0)));
          sendJson(res, 200, { job: await jobs.wait(mJob[1], waitMs) });
          return;
        }
        if (req.method === 'POST' && mJob[2] === 'cancel') {
          sendJson(res, 200, { job: jobs.cancel(mJob[1]) });
          return;
        }
      }

      if (pathname === '/api/admin/shutdown' && req.method === 'POST') {
        const body = await readJsonBody(req);
        if (body.confirm !== true) {
          sendJson(res, 400, { error: 'Pass {confirm:true} to stop the local studio server.' });
          return;
        }
        sendJson(res, 200, { stopping: true });
        setTimeout(() => shutdown(), 120);
        return;
      }

      if (pathname.startsWith('/media/') && (req.method === 'GET' || req.method === 'HEAD')) {
        const rest = pathname.slice('/media/'.length).split('/').filter(Boolean);
        const projectId = rest.shift();
        const projectDir = store.getProjectDir(projectId || '');
        const target = path.resolve(projectDir, ...rest);
        if (!target.startsWith(projectDir + path.sep) || !MEDIA_EXT.has(path.extname(target).toLowerCase()) || !fs.existsSync(target) || !fs.statSync(target).isFile()) {
          sendJson(res, 404, { error: 'Media file not found.' });
          return;
        }
        serveFileWithRange(req, res, target, 'no-cache');
        return;
      }

      if (req.method === 'GET' || req.method === 'HEAD') {
        const rel = pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, '');
        const target = path.resolve(UI_DIR, rel);
        if (target.startsWith(UI_DIR + path.sep) && fs.existsSync(target) && fs.statSync(target).isFile() && ['.html', '.js', '.css', '.png', '.svg'].includes(path.extname(target).toLowerCase())) {
          serveFileWithRange(req, res, target);
          return;
        }
      }

      sendJson(res, 404, { error: `Not found: ${req.method} ${pathname}` });
    } catch (err) {
      if (!res.headersSent) sendError(res, err);
      else res.end();
    }
    void started;
  });

  let shuttingDown = false;
  async function shutdown() {
    if (shuttingDown) return;
    shuttingDown = true;
    for (const job of jobs.list({ limit: 100 })) {
      if (job.status === 'running' || job.status === 'queued') jobs.cancel(job.id);
    }
    await new Promise((r) => setTimeout(r, 600));
    await new Promise((resolve) => server.close(() => resolve()));
    jobs.persist(true);
  }

  async function start() {
    await new Promise((resolve, reject) => {
      const onError = (err) => { server.off('listening', onListening); reject(err); };
      const onListening = () => { server.off('error', onError); resolve(); };
      server.once('error', onError);
      server.once('listening', onListening);
      server.listen(requestedPort, actualHost);
    });
    const addr = server.address();
    const actualPort = typeof addr === 'object' && addr ? addr.port : requestedPort;
    requestedPort = actualPort;
    return { host: actualHost, port: actualPort, url: `http://${actualHost}:${actualPort}`, store, jobs, shutdown, server };
  }

  return { server, start, shutdown, store, jobs, host: actualHost, get port() { return requestedPort; } };
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const app = createStudioServer();
  app.start().then((info) => {
    console.log(`[agent-3d-studio] listening on ${info.url}`);
    console.log(`[agent-3d-studio] data dir: ${app.store.dataDir}`);
    const rt = getRuntimeStatus();
    console.log(`[agent-3d-studio] blender=${rt.blenderReady ? rt.blenderPath : 'NOT READY'} ffmpeg=${rt.ffmpegReady ? rt.ffmpegPath : 'NOT READY'}`);
  }).catch(async (err) => {
    if (err.code === 'EADDRINUSE') {
      const cfg = loadConfig();
      try {
        const r = await fetch(`http://127.0.0.1:${cfg.port}/api/health`);
        if (r.ok) {
          console.log(`[agent-3d-studio] server already running at ${cfg.url}`);
          process.exit(0);
        }
      } catch {
        // Fall through to failure.
      }
    }
    console.error(`[agent-3d-studio] failed to start: ${err.stack || err.message}`);
    process.exit(1);
  });

  const onSignal = () => app.shutdown().then(() => process.exit(0));
  process.on('SIGINT', onSignal);
  process.on('SIGTERM', onSignal);
}
