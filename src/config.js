import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function readJsonIfExists(file) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return {};
  }
}

export function loadConfig() {
  const fileConfig = readJsonIfExists(path.join(ROOT, 'agent-3d.config.json'));
  const runtimeInfo = readJsonIfExists(path.join(RUNTIME_DIR, 'runtime-info.json'));
  const port = Number(process.env.AGENT_STUDIO_PORT || fileConfig.port || 3737);
  const dataDir = path.resolve(process.env.AGENT_STUDIO_DATA_DIR || fileConfig.dataDir || path.join(ROOT, 'data'));
  const blenderPath = process.env.BLENDER_PATH || fileConfig.blenderPath || runtimeInfo.blenderExe || '';
  const ffmpegPath = process.env.FFMPEG_PATH || fileConfig.ffmpegPath || runtimeInfo.ffmpegExe || 'ffmpeg';
  const ffprobePath = process.env.FFPROBE_PATH || fileConfig.ffprobePath || runtimeInfo.ffprobeExe || (path.basename(String(ffmpegPath)).toLowerCase() === 'ffmpeg.exe' ? path.join(path.dirname(ffmpegPath), 'ffprobe.exe') : 'ffprobe');
  return {
    root: ROOT,
    port,
    host: process.env.AGENT_STUDIO_HOST || fileConfig.host || '127.0.0.1',
    url: process.env.AGENT_STUDIO_URL || `http://127.0.0.1:${port}`,
    dataDir,
    blenderPath,
    ffmpegPath,
    ffprobePath,
    blenderVersion: runtimeInfo.blenderVersion || null,
  };
}

const RUNTIME_DIR = path.join(ROOT, 'runtime');

export function getRuntimeStatus() {
  const cfg = loadConfig();
  const blenderReady = Boolean(cfg.blenderPath && (cfg.blenderPath === 'blender' || fs.existsSync(cfg.blenderPath)));
  const ffmpegReady = cfg.ffmpegPath === 'ffmpeg' || fs.existsSync(cfg.ffmpegPath);
  return {
    blenderReady,
    ffmpegReady,
    blenderPath: cfg.blenderPath || null,
    blenderVersion: cfg.blenderVersion || null,
    ffmpegPath: cfg.ffmpegPath,
    setupCommand: `node "${path.join(ROOT, 'scripts', 'setup-runtime.mjs')}"`,
    url: cfg.url,
    dataDir: cfg.dataDir,
  };
}
