import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { loadConfig } from '../config.js';
import { createTemplateScene, getTemplateSummaries } from './templates.js';
import { normalizeScene, applyCommandsToScene, frameEndOf } from './commands.js';
import { prepareImportForProject } from './assets.js';

function nowIso() {
  return new Date().toISOString();
}

function versionFileName(v) {
  return `v${String(v).padStart(6, '0')}.json`;
}

function atomicWriteJson(file, data) {
  const tmp = `${file}.${process.pid}.${Math.random().toString(36).slice(2)}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2), 'utf8');
  fs.renameSync(tmp, file);
}

export function toMediaUrl(projectId, absPath) {
  if (!absPath) return null;
  const norm = String(absPath).replace(/\\/g, '/');
  const marker = `/projects/${projectId}/`;
  const idx = norm.toLowerCase().lastIndexOf(marker.toLowerCase());
  let rel;
  if (idx !== -1) {
    rel = norm.slice(idx + marker.length);
  } else if (!path.isAbsolute(absPath)) {
    rel = norm;
  } else {
    rel = path.relative(path.join(loadConfig().dataDir, 'projects', projectId), absPath).replace(/\\/g, '/');
  }
  const cleanRel = rel.split('/').filter((s) => s && s !== '.' && s !== '..').map(encodeURIComponent).join('/');
  return `/media/${encodeURIComponent(projectId)}/${cleanRel}`;
}

export function reviewStatusOf(meta) {
  const v = meta.currentVersion;
  if (meta.approvedVersion === v) return 'approved';
  if (meta.reviewState === 'changes_requested' && meta.reviewForVersion === v) return 'changes_requested';
  if (meta.lastPreview?.version === v) return 'preview_ready';
  return 'draft';
}

export class ProjectStore {
  constructor(dataDir = loadConfig().dataDir) {
    this.dataDir = path.resolve(dataDir);
    this.projectsDir = path.join(this.dataDir, 'projects');
    this.stateFile = path.join(this.dataDir, 'studio-state.json');
    this.locks = new Map();
    fs.mkdirSync(this.projectsDir, { recursive: true });
  }

  getProjectDir(id) {
    if (!/^[A-Za-z0-9_-]{1,80}$/.test(id || '')) throw new Error(`Invalid project id: ${id}`);
    return path.join(this.projectsDir, id);
  }

  async withLock(id, fn) {
    const prev = this.locks.get(id) || Promise.resolve();
    let release;
    const gate = new Promise((r) => { release = r; });
    const chain = prev.then(() => gate);
    this.locks.set(id, chain);
    await prev;
    try {
      return await fn();
    } finally {
      release();
      if (this.locks.get(id) === chain) this.locks.delete(id);
    }
  }

  readGlobalState() {
    try {
      return JSON.parse(fs.readFileSync(this.stateFile, 'utf8'));
    } catch {
      return { activeProjectId: null };
    }
  }

  writeGlobalState(state) {
    atomicWriteJson(this.stateFile, state);
  }

  readMeta(id) {
    const file = path.join(this.getProjectDir(id), 'project.json');
    if (!fs.existsSync(file)) throw new Error(`Project not found: ${id}. Use studio_list_scenes or studio_create_scene.`);
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  }

  writeMeta(id, meta) {
    atomicWriteJson(path.join(this.getProjectDir(id), 'project.json'), { ...meta, updatedAt: nowIso() });
  }

  resolveId(projectId) {
    const id = (!projectId || projectId === 'active') ? this.readGlobalState().activeProjectId : projectId;
    if (!id) throw new Error('No active scene yet. Call studio_create_scene first or pass projectId.');
    this.readMeta(id);
    return id;
  }

  readVersion(id, version) {
    const file = path.join(this.getProjectDir(id), 'versions', versionFileName(version));
    if (!fs.existsSync(file)) throw new Error(`Scene version not found: project=${id}, version=${version}`);
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  }

  writeVersion(id, version, scene) {
    atomicWriteJson(path.join(this.getProjectDir(id), 'versions', versionFileName(version)), scene);
  }

  toPublicMeta(id, meta) {
    const projectDir = this.getProjectDir(id);
    const previews = meta.lastPreview ? { ...meta.lastPreview, urls: meta.lastPreview.files.map((f) => toMediaUrl(id, f)) } : null;
    const video = meta.lastVideo ? { ...meta.lastVideo, url: toMediaUrl(id, meta.lastVideo.file) } : null;
    const exports = (meta.exports || []).slice(-10).map((e) => ({ ...e, url: toMediaUrl(id, e.file), file: undefined }));
    return {
      ...meta,
      reviewStatus: reviewStatusOf(meta),
      url: `/?project=${encodeURIComponent(id)}`,
      lastPreview: previews,
      lastVideo: video,
      exports,
      _hasAssets: fs.existsSync(path.join(projectDir, 'assets')),
    };
  }

  listTemplates() {
    return getTemplateSummaries();
  }

  async listProjects() {
    const dirs = (await fsp.readdir(this.projectsDir, { withFileTypes: true })).filter((d) => d.isDirectory());
    const out = [];
    for (const d of dirs) {
      try {
        const meta = this.readMeta(d.name);
        const scene = this.readVersion(d.name, meta.currentVersion);
        const pub = this.toPublicMeta(d.name, meta);
        delete pub._hasAssets;
        out.push({ ...pub, objectCount: scene.objects.length, frameEnd: frameEndOf(scene) });
      } catch {
        // Ignore half-written directories.
      }
    }
    return out.sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)));
  }

  async createProject({ name, template = 'product_studio', scene: customScene, activate = true, source = 'agent' } = {}) {
    const base = customScene ? normalizeScene(customScene) : createTemplateScene(template || 'product_studio');
    if (name) base.name = name;
    let scene = normalizeScene(base);
    const endFrame = frameEndOf(scene);

    if (!customScene && template === 'product_studio') {
      scene = applyCommandsToScene(scene, [
        { op: 'animate.preset', preset: 'camera.orbit', params: { degrees: 40, start: 1, end: endFrame, easing: 'linear' } },
      ]).scene;
    } else if (!customScene && template === 'exploded_demo') {
      scene = applyCommandsToScene(scene, [
        { op: 'animate.preset', preset: 'explode', params: { group: 'layers', axis: 'Z', anchor: 'bottom', spacing: 1.05, start: 24, end: 58, returnAt: 84, returnEnd: Math.min(endFrame, 114) } },
      ]).scene;
      const startPos = scene.camera.location;
      const startTarget = scene.camera.target;
      const baseAz = Math.atan2(startPos[1] - startTarget[1], startPos[0] - startTarget[0]);
      const baseRadius = Math.hypot(startPos[0] - startTarget[0], startPos[1] - startTarget[1]);
      const baseHeight = startPos[2] - startTarget[2];
      const keys = [
        [1, 0, 0], [24, 6, 0.05], [58, 22, 1], [84, 28, 1], [Math.min(114, endFrame - 1), 36, 0.1], [endFrame, 38, 0],
      ];
      const camKeys = keys.map(([frame, deg, lift]) => {
        const az = baseAz + (deg * Math.PI) / 180;
        const r = baseRadius + lift * 4.4;
        const tz = startTarget[2] + lift * 0.62;
        return {
          frame,
          location: [startTarget[0] + r * Math.cos(az), startTarget[1] + r * Math.sin(az), tz + baseHeight + lift * 0.95],
          target: [startTarget[0], startTarget[1], tz],
          interpolation: 'BEZIER',
        };
      });
      scene = applyCommandsToScene(scene, [{ op: 'keyframes.set', target: 'camera', keyframes: camKeys }]).scene;
    }

    const slug = String(scene.name || 'scene').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 28) || 'scene';
    const id = `${slug}-${crypto.randomBytes(2).toString('hex')}`;
    const dir = this.getProjectDir(id);
    for (const sub of ['versions', 'renders', 'videos', 'frames', 'assets', 'exports']) {
      fs.mkdirSync(path.join(dir, sub), { recursive: true });
    }
    const ts = nowIso();
    const meta = {
      id,
      name: scene.name,
      currentVersion: 1,
      latestVersion: 1,
      approvedVersion: null,
      approvedAt: null,
      reviewState: 'draft',
      reviewNote: '',
      reviewForVersion: null,
      lastPreview: null,
      lastVideo: null,
      exports: [],
      commandLog: [{ version: 1, at: ts, source, note: `Created from template ${customScene ? 'custom' : template}` }],
      createdAt: ts,
      updatedAt: ts,
    };
    fs.writeFileSync(path.join(dir, 'project.json'), JSON.stringify(meta, null, 2));
    this.writeVersion(id, 1, scene);
    if (activate) {
      const state = this.readGlobalState();
      state.activeProjectId = id;
      this.writeGlobalState(state);
    }
    return this.getProjectDetail(id);
  }

  async getProjectDetail(projectId, version) {
    const id = this.resolveId(projectId);
    const meta = this.readMeta(id);
    const v = version === undefined || version === null ? meta.currentVersion : Number(version);
    if (!Number.isInteger(v) || v < 1 || v > meta.latestVersion) throw new Error(`Version ${version} out of range (1..${meta.latestVersion}).`);
    const scene = this.readVersion(id, v);
    const pub = this.toPublicMeta(id, meta);
    delete pub._hasAssets;
    return {
      projectId: id,
      meta: { ...pub, viewingVersion: v, reviewStatus: v === meta.currentVersion ? pub.reviewStatus : 'historical' },
      scene,
      frameEnd: frameEndOf(scene),
      activeProjectId: this.readGlobalState().activeProjectId,
    };
  }

  async activateProject(projectId) {
    const id = this.resolveId(projectId);
    const state = this.readGlobalState();
    state.activeProjectId = id;
    this.writeGlobalState(state);
    return this.getProjectDetail(id);
  }

  async applyCommands(projectId, commands, { source = 'agent', note = '' } = {}) {
    const id = this.resolveId(projectId);
    return this.withLock(id, async () => {
      const meta = this.readMeta(id);
      const projectDir = this.getProjectDir(id);
      const current = this.readVersion(id, meta.currentVersion);

      // Copy external model references into the project so renders are reproducible.
      const prepared = structuredClone(commands);
      for (const cmd of prepared || []) {
        if (cmd?.op === 'object.add' && cmd.object?.type === 'import' && cmd.object.params?.path) {
          cmd.object.params = { ...cmd.object.params, path: await prepareImportForProject(projectDir, cmd.object.params.path) };
        }
        if (cmd?.op === 'object.update' && cmd.patch?.params?.path) {
          const target = current.objects.find((o) => o.id === cmd.id);
          if ((cmd.patch.type || target?.type) === 'import' && !String(cmd.patch.params.path).startsWith('assets/')) {
            cmd.patch.params.path = await prepareImportForProject(projectDir, cmd.patch.params.path);
          }
        }
      }

      const { scene, results, warnings } = applyCommandsToScene(current, prepared, { source });
      if (scene.name !== meta.name) meta.name = scene.name;
      const newVersion = meta.latestVersion + 1;
      scene.name = scene.name || meta.name;
      this.writeVersion(id, newVersion, scene);
      meta.currentVersion = newVersion;
      meta.latestVersion = newVersion;
      meta.reviewState = 'draft';
      meta.commandLog = [...(meta.commandLog || []), { version: newVersion, at: nowIso(), source, note: String(note || '').slice(0, 300), ops: prepared.map((c) => c.op) }].slice(-80);
      this.writeMeta(id, meta);
      return { ...(await this.getProjectDetail(id)), results, warnings, appliedVersion: newVersion };
    });
  }

  async stepHistory(projectId, delta) {
    const id = this.resolveId(projectId);
    return this.withLock(id, async () => {
      const meta = this.readMeta(id);
      const next = meta.currentVersion + delta;
      if (next < 1 || next > meta.latestVersion) throw new Error(`Cannot ${delta < 0 ? 'undo' : 'redo'} beyond history bounds (1..${meta.latestVersion}).`);
      meta.currentVersion = next;
      this.writeMeta(id, meta);
      return this.getProjectDetail(id);
    });
  }

  async approve(projectId, version) {
    const id = this.resolveId(projectId);
    return this.withLock(id, async () => {
      const meta = this.readMeta(id);
      const v = version === undefined || version === null ? meta.currentVersion : Number(version);
      if (!Number.isInteger(v) || v < 1 || v > meta.latestVersion) throw new Error(`Invalid version to approve: ${version}`);
      meta.approvedVersion = v;
      meta.approvedAt = nowIso();
      meta.reviewState = 'approved';
      meta.reviewNote = '';
      this.writeMeta(id, meta);
      return this.getProjectDetail(id);
    });
  }

  async requestChanges(projectId, note) {
    const id = this.resolveId(projectId);
    return this.withLock(id, async () => {
      const meta = this.readMeta(id);
      meta.approvedVersion = null;
      meta.reviewState = 'changes_requested';
      meta.reviewNote = String(note || '').slice(0, 1000);
      meta.reviewForVersion = meta.currentVersion;
      this.writeMeta(id, meta);
      return this.getProjectDetail(id);
    });
  }

  async recordPreview(projectId, version, files, settings) {
    return this.withLock(projectId, async () => {
      const meta = this.readMeta(projectId);
      meta.lastPreview = { version, files, settings, createdAt: nowIso() };
      if (meta.currentVersion === version && meta.reviewState !== 'changes_requested') meta.reviewState = 'preview_ready';
      this.writeMeta(projectId, meta);
      return this.getProjectDetail(projectId);
    });
  }

  async recordVideo(projectId, version, file, settings) {
    return this.withLock(projectId, async () => {
      const meta = this.readMeta(projectId);
      const entry = { version, file, settings, createdAt: nowIso() };
      meta.lastVideo = entry;
      meta.videos = [...(meta.videos || []), entry].slice(-30);
      this.writeMeta(projectId, meta);
      return this.getProjectDetail(projectId);
    });
  }

  async recordExport(projectId, version, format, file) {
    return this.withLock(projectId, async () => {
      const meta = this.readMeta(projectId);
      meta.exports = [...(meta.exports || []), { version, format, file, createdAt: nowIso() }].slice(-40);
      this.writeMeta(projectId, meta);
      return this.getProjectDetail(projectId);
    });
  }

  listAssets(projectId) {
    const dir = path.join(this.getProjectDir(projectId), 'assets');
    const files = [];
    const walk = (d) => {
      if (!fs.existsSync(d)) return;
      for (const e of fs.readdirSync(d, { withFileTypes: true })) {
        const full = path.join(d, e.name);
        if (e.isDirectory()) walk(full);
        else if (/\.(glb|gltf|obj|stl|ply|fbx)$/i.test(e.name)) files.push(path.relative(this.getProjectDir(projectId), full).split(path.sep).join('/'));
      }
    };
    walk(dir);
    return files;
  }
}
