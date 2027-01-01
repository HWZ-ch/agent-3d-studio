import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { ROOT } from '../config.js';

const ALLOWED_EXT = new Set(['.glb', '.gltf', '.obj', '.stl', '.ply', '.fbx']);
const MTL_TEX_KEYS = new Set(['map_kd', 'map_ka', 'map_ks', 'map_ke', 'map_ns', 'map_d', 'map_bump', 'bump', 'norm', 'map_pr', 'map_pm', 'map_ps']);

function safeFileName(name) {
  const clean = path.basename(name).replace(/[<>:"/\\|?*\x00-\x1F]/g, '_');
  return clean || 'asset';
}

function uniqueName(used, preferred) {
  const ext = path.extname(preferred);
  const stem = preferred.slice(0, preferred.length - ext.length);
  let candidate = preferred;
  let n = 2;
  while (used.has(candidate.toLowerCase())) candidate = `${stem}_${n++}${ext}`;
  used.add(candidate.toLowerCase());
  return candidate;
}

function copyReferencedFile(sourceDir, uri, destDir, used) {
  const decoded = decodeURIComponent(String(uri).trim());
  if (!decoded || decoded.startsWith('data:') || /^https?:\/\//i.test(decoded)) return uri;
  const src = path.resolve(sourceDir, decoded);
  if (!fs.existsSync(src) || !fs.statSync(src).isFile()) return uri;
  const destName = uniqueName(used, safeFileName(decoded));
  fs.copyFileSync(src, path.join(destDir, destName));
  return destName;
}

export function resolveModelSource(sourcePath, projectDir) {
  if (!sourcePath || typeof sourcePath !== 'string') throw new Error('Import model path must be a non-empty string.');
  const candidates = path.isAbsolute(sourcePath)
    ? [sourcePath]
    : [path.resolve(process.cwd(), sourcePath), path.resolve(ROOT, sourcePath), path.resolve(projectDir, sourcePath)];
  const found = candidates.find((p) => fs.existsSync(p) && fs.statSync(p).isFile());
  if (!found) throw new Error(`Model file not found: ${sourcePath}. Tried: ${candidates.join(', ')}`);
  const ext = path.extname(found).toLowerCase();
  if (!ALLOWED_EXT.has(ext)) throw new Error(`Unsupported model format "${ext}". Supported: GLB, GLTF, OBJ, STL, PLY, FBX.`);
  return found;
}

export async function prepareImportForProject(projectDir, sourcePath) {
  const src = resolveModelSource(sourcePath, projectDir);
  const ext = path.extname(src).toLowerCase();
  const hash = crypto.createHash('sha256').update(fs.readFileSync(src)).digest('hex').slice(0, 12);
  const pkgDir = path.join(projectDir, 'assets', `pkg_${hash}`);
  await fsp.mkdir(pkgDir, { recursive: true });
  const used = new Set();
  const mainName = uniqueName(used, safeFileName(path.basename(src)));
  const destMain = path.join(pkgDir, mainName);

  if (ext === '.gltf') {
    const gltf = JSON.parse(await fsp.readFile(src, 'utf8'));
    const sourceDir = path.dirname(src);
    for (const buf of gltf.buffers || []) if (buf.uri) buf.uri = copyReferencedFile(sourceDir, buf.uri, pkgDir, used);
    for (const img of gltf.images || []) if (img.uri) img.uri = copyReferencedFile(sourceDir, img.uri, pkgDir, used);
    await fsp.writeFile(destMain, JSON.stringify(gltf, null, 2));
  } else if (ext === '.obj') {
    const sourceDir = path.dirname(src);
    const lines = (await fsp.readFile(src, 'utf8')).split(/\r?\n/);
    const mtlNames = [];
    for (let i = 0; i < lines.length; i++) {
      const m = lines[i].match(/^\s*mtllib\s+(.+)\s*$/i);
      if (!m) continue;
      const copied = m[1].split(/\s+/).map((name) => copyReferencedFile(sourceDir, name, pkgDir, used));
      mtlNames.push(...copied.filter((n, idx) => copied.indexOf(n) === idx));
      lines[i] = `mtllib ${copied.join(' ')}`;
    }
    await fsp.writeFile(destMain, lines.join('\n'));

    for (const mtlName of mtlNames) {
      const mtlPath = path.join(pkgDir, mtlName);
      if (!fs.existsSync(mtlPath) || !mtlName.toLowerCase().endsWith('.mtl')) continue;
      const mtlLines = (await fsp.readFile(mtlPath, 'utf8')).split(/\r?\n/);
      for (let i = 0; i < mtlLines.length; i++) {
        const trimmed = mtlLines[i].trim();
        if (!trimmed || trimmed.startsWith('#')) continue;
        const tokens = trimmed.split(/\s+/);
        if (MTL_TEX_KEYS.has(tokens[0].toLowerCase()) && tokens.length >= 2) {
          const newTex = copyReferencedFile(sourceDir, tokens[tokens.length - 1], pkgDir, used);
          tokens[tokens.length - 1] = newTex;
          mtlLines[i] = tokens.join(' ');
        }
      }
      await fsp.writeFile(mtlPath, mtlLines.join('\n'));
    }
  } else {
    await fsp.copyFile(src, destMain);
  }

  return path.relative(projectDir, destMain).split(path.sep).join('/');
}

export async function saveUploadedAsset(projectDir, filename, buffer) {
  const ext = path.extname(filename || '').toLowerCase();
  if (!ALLOWED_EXT.has(ext)) throw new Error(`Unsupported upload format "${ext}". Allowed: GLB, GLTF, OBJ, STL, PLY, FBX.`);
  if (!buffer?.length) throw new Error('Uploaded file is empty.');
  if (buffer.length > 200 * 1024 * 1024) throw new Error('Uploaded file exceeds 200 MB limit.');
  const dir = path.join(projectDir, 'assets', 'uploads');
  await fsp.mkdir(dir, { recursive: true });
  const name = `${Date.now().toString(36)}_${safeFileName(filename)}`;
  await fsp.writeFile(path.join(dir, name), buffer);
  return path.relative(projectDir, path.join(dir, name)).split(path.sep).join('/');
}
