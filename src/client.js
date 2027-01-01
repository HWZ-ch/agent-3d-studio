import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { ROOT, loadConfig } from './config.js';

export class ApiError extends Error {
  constructor(message, status, code, details) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export function getBaseUrl() {
  return loadConfig().url.replace(/\/+$/, '');
}

export async function apiFetch(endpoint, { method = 'GET', body, rawBody, headers = {}, timeoutMs = 65000, baseUrl } = {}) {
  const base = (baseUrl || getBaseUrl()).replace(/\/+$/, '');
  const init = { method, headers: { ...headers }, signal: AbortSignal.timeout(timeoutMs) };
  if (rawBody !== undefined) {
    init.body = rawBody;
  } else if (body !== undefined) {
    init.headers['Content-Type'] = 'application/json';
    init.body = JSON.stringify(body);
  }
  let res;
  try {
    res = await fetch(`${base}${endpoint}`, init);
  } catch (err) {
    throw new ApiError(`Cannot reach Agent 3D Studio server at ${base}: ${err.message}`, 0, 'SERVER_UNREACHABLE');
  }
  const text = await res.text();
  let data = null;
  try { data = text ? JSON.parse(text) : {}; } catch { data = { raw: text }; }
  if (!res.ok || data?.error) {
    throw new ApiError(data?.error || `HTTP ${res.status}`, res.status, data?.code || 'HTTP_ERROR', data?.details);
  }
  return data;
}

let ensurePromise = null;

export async function ensureServer({ startupTimeoutMs = 25000 } = {}) {
  const cfg = loadConfig();
  try {
    const health = await apiFetch('/api/health', { timeoutMs: 2000 });
    if (health.service === 'agent-3d-studio') return health;
  } catch {
    // Start local daemon below.
  }

  if (process.env.AGENT_STUDIO_NO_AUTOSTART === '1') {
    throw new ApiError(`Agent 3D Studio server is not running at ${cfg.url}. Run "npm start" first.`, 503, 'SERVER_NOT_RUNNING');
  }

  if (!ensurePromise) {
    ensurePromise = (async () => {
      fs.mkdirSync(cfg.dataDir, { recursive: true });
      const logPath = path.join(cfg.dataDir, 'daemon.log');
      const out = fs.openSync(logPath, 'a');
      const child = spawn(process.execPath, [path.join(ROOT, 'src', 'server.js')], {
        cwd: ROOT,
        env: { ...process.env, AGENT_STUDIO_PORT: String(cfg.port), AGENT_STUDIO_DATA_DIR: cfg.dataDir },
        detached: true,
        stdio: ['ignore', out, out],
        windowsHide: true,
      });
      child.unref();
      fs.closeSync(out);

      const start = Date.now();
      while (Date.now() - start < startupTimeoutMs) {
        await new Promise((r) => setTimeout(r, 300));
        try {
          const health = await apiFetch('/api/health', { timeoutMs: 2000 });
          if (health.service === 'agent-3d-studio') return health;
        } catch {
          // Still starting.
        }
      }
      throw new ApiError(`Studio server did not start within ${startupTimeoutMs / 1000}s. Check log: ${logPath}`, 503, 'SERVER_START_TIMEOUT');
    })().finally(() => { ensurePromise = null; });
  }
  return ensurePromise;
}

export async function callApi(endpoint, options = {}) {
  if (!options.baseUrl) await ensureServer();
  return apiFetch(endpoint, options);
}
