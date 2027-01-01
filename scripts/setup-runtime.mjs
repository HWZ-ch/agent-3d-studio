import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const RUNTIME_DIR = path.join(ROOT, 'runtime');
const DOWNLOAD_DIR = path.join(RUNTIME_DIR, 'downloads');
const args = new Set(process.argv.slice(2));
const onlyBlender = args.has('--blender-only');
const onlyFfmpeg = args.has('--ffmpeg-only');
const force = args.has('--force');

async function findFile(dir, predicate, maxDepth = 5, depth = 0) {
  if (!fs.existsSync(dir) || depth > maxDepth) return null;
  const entries = await fsp.readdir(dir, { withFileTypes: true });
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isFile() && predicate(full)) return full;
  }
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    const found = await findFile(path.join(dir, entry.name), predicate, maxDepth, depth + 1);
    if (found) return found;
  }
  return null;
}

function runCapture(cmd, cmdArgs, timeoutMs = 120000) {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, cmdArgs, { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    let err = '';
    const timer = setTimeout(() => {
      child.kill('SIGKILL');
      reject(new Error(`${cmd} timed out after ${timeoutMs}ms`));
    }, timeoutMs);
    child.stdout.on('data', (d) => { out += d.toString(); });
    child.stderr.on('data', (d) => { err += d.toString(); });
    child.on('error', (e) => { clearTimeout(timer); reject(e); });
    child.on('close', (code) => {
      clearTimeout(timer);
      if (code === 0) resolve({ out, err });
      else reject(new Error(`${cmd} exited ${code}\n${err.slice(-2000)}\n${out.slice(-2000)}`));
    });
  });
}

async function fetchText(url) {
  const res = await fetch(url, { redirect: 'follow' });
  if (!res.ok) throw new Error(`GET ${url} -> HTTP ${res.status}`);
  return res.text();
}

async function downloadFile(url, targetPath, expectedSha256 = null) {
  await fsp.mkdir(path.dirname(targetPath), { recursive: true });
  const partPath = `${targetPath}.part`;
  if (fs.existsSync(targetPath) && !force) {
    console.log(`[skip] already downloaded: ${path.basename(targetPath)}`);
    return;
  }

  let offset = fs.existsSync(partPath) ? (await fsp.stat(partPath)).size : 0;
  const headers = {};
  if (offset > 0) headers.Range = `bytes=${offset}-`;
  console.log(`[download] ${url}${offset ? ` (resume from ${(offset / 1048576).toFixed(1)} MB)` : ''}`);
  const res = await fetch(url, { redirect: 'follow', headers });
  if (!res.ok || !res.body) throw new Error(`Download failed HTTP ${res.status}: ${url}`);
  if (offset > 0 && res.status !== 206) offset = 0;
  const total = Number(res.headers.get('content-length') || 0) + offset;
  const out = fs.createWriteStream(partPath, { flags: offset > 0 ? 'a' : 'w' });
  const body = Readable.fromWeb(res.body);
  let received = offset;
  let lastLog = Date.now();
  body.on('data', (chunk) => {
    received += chunk.length;
    const now = Date.now();
    if (now - lastLog > 5000) {
      lastLog = now;
      const pct = total ? ` (${((received / total) * 100).toFixed(1)}%)` : '';
      console.log(`  ${(received / 1048576).toFixed(1)} MB${pct}`);
    }
  });
  await pipeline(body, out);
  await fsp.rename(partPath, targetPath);
  const crypto = await import('node:crypto');
  const digest = crypto.createHash('sha256');
  for await (const chunk of fs.createReadStream(targetPath)) digest.update(chunk);
  const hex = digest.digest('hex');
  if (expectedSha256 && hex.toLowerCase() !== expectedSha256.toLowerCase()) {
    throw new Error(`SHA256 mismatch for ${targetPath}: expected ${expectedSha256}, got ${hex}`);
  }
  console.log(`[downloaded] ${path.basename(targetPath)} sha256=${hex.slice(0, 16)}...`);
}

async function extractZip(zipPath, destDir) {
  await fsp.mkdir(destDir, { recursive: true });
  console.log(`[extract] ${path.basename(zipPath)}`);
  await runCapture('tar.exe', ['-xf', zipPath, '-C', destDir], 15 * 60 * 1000);
}

async function setupBlender() {
  const base = 'https://download.blender.org/release/Blender4.5/';
  const html = await fetchText(base);
  const names = [...new Set(html.match(/blender-4\.5\.\d+-windows-x64\.zip/g) || [])];
  if (!names.length) throw new Error('Could not find Blender 4.5 Windows x64 archive in release listing.');
  names.sort((a, b) => {
    const va = a.match(/4\.5\.(\d+)/)[1] - b.match(/4\.5\.(\d+)/)[1];
    return va;
  });
  const zipName = names[names.length - 1];
  const version = zipName.match(/(4\.5\.\d+)/)[1];
  const blenderDir = path.join(RUNTIME_DIR, 'blender');
  let exe = force ? null : await findFile(blenderDir, (f) => path.basename(f) === 'blender.exe', 3);
  if (exe && exe.includes(version)) {
    console.log(`[skip] Blender ${version} already extracted: ${exe}`);
  } else {
    let sha = null;
    try {
      const shaText = await fetchText(`${base}blender-${version}.sha256`);
      const line = shaText.split(/\r?\n/).find((l) => l.includes(zipName));
      if (line) sha = line.trim().split(/\s+/)[0];
    } catch (e) {
      console.warn(`[warn] checksum file unavailable: ${e.message}`);
    }
    const zipPath = path.join(DOWNLOAD_DIR, zipName);
    await downloadFile(`${base}${zipName}`, zipPath, sha);
    await extractZip(zipPath, blenderDir);
    exe = await findFile(blenderDir, (f) => path.basename(f) === 'blender.exe' && f.includes(version), 4);
  }
  if (!exe || !fs.existsSync(exe)) throw new Error('blender.exe not found after extraction.');
  const { out } = await runCapture(exe, ['--version']);
  console.log(`[blender] ${out.split(/\r?\n/)[0]}`);
  return { blenderExe: exe, blenderVersion: version };
}

async function setupFfmpeg() {
  const ffmpegDir = path.join(RUNTIME_DIR, 'ffmpeg');
  let exe = force ? null : await findFile(ffmpegDir, (f) => f.toLowerCase().endsWith(`${path.sep}bin${path.sep}ffmpeg.exe`.toLowerCase()), 4);
  if (exe) {
    console.log(`[skip] FFmpeg already extracted: ${exe}`);
  } else {
    const url = 'https://www.gyan.dev/ffmpeg/builds/ffmpeg-release-essentials.zip';
    const zipPath = path.join(DOWNLOAD_DIR, 'ffmpeg-release-essentials.zip');
    await downloadFile(url, zipPath);
    await extractZip(zipPath, ffmpegDir);
    exe = await findFile(ffmpegDir, (f) => f.toLowerCase().endsWith(`${path.sep}bin${path.sep}ffmpeg.exe`.toLowerCase()), 4);
  }
  if (!exe || !fs.existsSync(exe)) throw new Error('ffmpeg.exe not found after extraction.');
  const ffprobeExe = path.join(path.dirname(exe), 'ffprobe.exe');
  const { out } = await runCapture(exe, ['-version']);
  console.log(`[ffmpeg] ${out.split(/\r?\n/)[0]}`);
  return { ffmpegExe: exe, ffprobeExe: fs.existsSync(ffprobeExe) ? ffprobeExe : null };
}

function findOnPath(exeName) {
  const dirs = String(process.env.PATH || '').split(path.delimiter).filter(Boolean);
  for (const d of dirs) {
    const full = path.join(d, exeName);
    try {
      if (fs.existsSync(full) && fs.statSync(full).isFile()) return full;
    } catch {
      // Skip unreadable PATH entries.
    }
  }
  return null;
}

async function setupSystemRuntime() {
  await fsp.mkdir(RUNTIME_DIR, { recursive: true });
  const infoPath = path.join(RUNTIME_DIR, 'runtime-info.json');
  const previous = fs.existsSync(infoPath) ? JSON.parse(await fsp.readFile(infoPath, 'utf8')) : {};
  const result = { ...previous, platform: process.platform };

  if (!onlyFfmpeg) {
    const candidates = [
      process.env.BLENDER_PATH,
      findOnPath(process.platform === 'win32' ? 'blender.exe' : 'blender'),
      process.platform === 'darwin' ? '/Applications/Blender.app/Contents/MacOS/Blender' : null,
      process.platform === 'darwin' ? '/Applications/Blender.app/Contents/MacOS/blender' : null,
    ].filter(Boolean);
    const exe = candidates.find((p) => fs.existsSync(p));
    if (!exe) {
      throw new Error(
        'Blender not found. Install Blender 4.5+ first:\n' +
        '  macOS:  brew install --cask blender\n' +
        '  Linux:  sudo apt install blender   (or download from https://www.blender.org/download/ and add to PATH)\n' +
        'Or set environment variable BLENDER_PATH to your blender executable and re-run npm run setup.'
      );
    }
    const { out } = await runCapture(exe, ['--version']);
    result.blenderExe = path.resolve(exe);
    result.blenderVersion = out.match(/Blender\s+(\d+\.\d+\.\d+)/)?.[1] || null;
    console.log(`[blender] detected ${result.blenderExe} (${out.split(/\r?\n/)[0]})`);
    await fsp.writeFile(infoPath, JSON.stringify(result, null, 2));
  }

  if (!onlyBlender) {
    const ffmpegCandidates = [process.env.FFMPEG_PATH, findOnPath('ffmpeg')].filter(Boolean);
    const ffprobeCandidates = [process.env.FFPROBE_PATH, findOnPath('ffprobe')].filter(Boolean);
    const ffmpegExe = ffmpegCandidates.find((p) => fs.existsSync(p));
    if (!ffmpegExe) {
      throw new Error(
        'FFmpeg not found. Install FFmpeg first:\n' +
        '  macOS:  brew install ffmpeg\n' +
        '  Linux:  sudo apt install ffmpeg\n' +
        'Or set environment variable FFMPEG_PATH to your ffmpeg executable and re-run npm run setup.'
      );
    }
    const ffprobeExe = ffprobeCandidates.find((p) => fs.existsSync(p)) || path.join(path.dirname(ffmpegExe), 'ffprobe');
    const { out } = await runCapture(ffmpegExe, ['-version']);
    result.ffmpegExe = path.resolve(ffmpegExe);
    result.ffprobeExe = fs.existsSync(ffprobeExe) ? path.resolve(ffprobeExe) : null;
    console.log(`[ffmpeg] detected ${result.ffmpegExe} (${out.split(/\r?\n/)[0]})`);
  }

  result.installedAt = new Date().toISOString();
  await fsp.writeFile(infoPath, JSON.stringify(result, null, 2));
  console.log(`[done] runtime info: ${infoPath}`);
}

async function main() {
  if (process.platform !== 'win32' && !args.has('--portable')) {
    return setupSystemRuntime();
  }
  await fsp.mkdir(DOWNLOAD_DIR, { recursive: true });
  const infoPath = path.join(RUNTIME_DIR, 'runtime-info.json');
  const previous = fs.existsSync(infoPath) ? JSON.parse(await fsp.readFile(infoPath, 'utf8')) : {};
  const result = { ...previous };
  if (!onlyFfmpeg) {
    Object.assign(result, await setupBlender());
    await fsp.writeFile(infoPath, JSON.stringify(result, null, 2));
  }
  if (!onlyBlender) {
    Object.assign(result, await setupFfmpeg());
  }
  result.installedAt = new Date().toISOString();
  await fsp.writeFile(infoPath, JSON.stringify(result, null, 2));
  console.log(`[done] runtime info: ${infoPath}`);
}

main().catch((err) => {
  console.error(`[setup failed] ${err.stack || err.message}`);
  process.exit(1);
});
