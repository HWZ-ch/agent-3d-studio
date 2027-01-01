import { z } from 'zod';
import {
  sceneSchema, commandSchema, objectSpecSchema, lightSchema,
  keyframeSchema, cameraKeyframeSchema,
} from './schemas.js';

const ALLOWED_IMPORT_EXT = new Set(['.glb', '.gltf', '.obj', '.stl', '.ply', '.fbx']);
const DANGEROUS_SCRIPT_RE = /(\bos\.(?:system|popen|remove|unlink|rmdir|removedirs|rename|exec\w*|spawn\w*)|\bsubprocess\b|\bshutil\b|\bsocket\b|\burllib\b|\brequests\b|\bhttp\.client\b|\bctypes\b|\bwinreg\b|\bpathlib\b|\bopen\s*\(|\beval\s*\(|\bexec\s*\(|\b__import__\s*\(|\bsys\.exit\b|\bexit\s*\(|\bquit\s*\(|bpy\.ops\.wm\.(?:open_mainfile|save_as_mainfile|save_mainfile|read_factory_settings|read_homefile)|bpy\.data\.(?:libraries|images\.load))/;

export function assertScriptSafe(code) {
  const match = String(code || '').match(DANGEROUS_SCRIPT_RE);
  if (match) {
    throw new Error(`Python fallback rejected unsafe operation "${match[0]}". Keep scripts limited to bpy/bmesh/mathutils geometry and scene edits.`);
  }
}

export function isPlainObject(v) {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
}

export function deepMerge(base, patch) {
  if (!isPlainObject(patch)) return structuredClone(patch);
  const out = isPlainObject(base) ? structuredClone(base) : {};
  for (const [key, value] of Object.entries(patch)) {
    if (value === undefined) continue;
    out[key] = isPlainObject(value) && isPlainObject(out[key]) ? deepMerge(out[key], value) : structuredClone(value);
  }
  return out;
}

export function frameEndOf(scene) {
  return Math.max(1, Math.round((scene.fps || 24) * (scene.duration || 4)));
}

export function normalizeObject(raw) {
  const obj = structuredClone(raw);
  obj.location ||= [0, 0, 0];
  obj.rotation ||= [0, 0, 0];
  obj.scale ||= [1, 1, 1];
  obj.params ||= {};
  obj.modifiers ||= [];
  obj.visible = obj.visible !== false && !obj.helper;
  obj.keyframes ||= [];
  if (obj.type === 'box' && typeof obj.params.size === 'number') obj.params.size = [obj.params.size, obj.params.size, obj.params.size];
  if (obj.type === 'plane' && typeof obj.params.size === 'number') obj.params.size = [obj.params.size, obj.params.size];
  validateObjectParams(obj);
  return obj;
}

export function normalizeScene(raw) {
  const scene = structuredClone(raw);
  scene.schemaVersion = 1;
  scene.fps ||= 24;
  scene.duration ||= 4;
  scene.resolution = { width: 960, height: 540, ...(scene.resolution || {}) };
  scene.render = { engine: 'cycles', samples: 24, previewSamples: 12, denoise: true, transparent: false, exposure: 0, crf: 20, ...(scene.render || {}) };
  scene.world = { color: '#20242B', strength: 0.35, ...(scene.world || {}) };
  scene.ground = { enabled: true, size: 40, z: 0, color: '#2B3038', roughness: 0.6, ...(scene.ground || {}) };
  scene.camera = {
    location: [6, -6.5, 4.2], target: [0, 0, 1], lens: 50, ortho: false, orthoScale: 6,
    clipStart: 0.05, clipEnd: 300, dof: false, fstop: 3.2, interpolation: 'BEZIER', keyframes: [],
    ...(scene.camera || {}),
  };
  scene.camera.keyframes ||= [];
  scene.lights ||= [];
  scene.objects = (scene.objects || []).map(normalizeObject);
  scene.metadata ||= {};
  return sceneSchema.parse(scene);
}

function isPositiveVec(v, len = 3) {
  return Array.isArray(v) && v.length === len && v.every((n) => Number.isFinite(n) && n > 0);
}

function validateObjectParams(obj) {
  const p = obj.params || {};
  const numPos = (key, def) => (p[key] === undefined ? def : p[key]);
  switch (obj.type) {
    case 'box':
      if (p.size !== undefined && !isPositiveVec(p.size)) throw new Error(`${obj.id}: params.size must be [x,y,z] positive numbers`);
      break;
    case 'plane':
      if (p.size !== undefined && !(isPositiveVec(p.size, 2) || (Number.isFinite(p.size) && p.size > 0))) throw new Error(`${obj.id}: params.size must be a positive number or [x,y]`);
      break;
    case 'sphere':
      if (numPos('radius', 1) <= 0) throw new Error(`${obj.id}: radius must be > 0`);
      break;
    case 'ico_sphere':
      if (numPos('radius', 1) <= 0 || (p.subdivisions !== undefined && (p.subdivisions < 1 || p.subdivisions > 6))) throw new Error(`${obj.id}: invalid radius or subdivisions (1-6)`);
      break;
    case 'cylinder':
      if (numPos('radius', 1) <= 0 || numPos('depth', 2) <= 0) throw new Error(`${obj.id}: radius and depth must be > 0`);
      break;
    case 'cone':
      if ((p.radius1 ?? 1) < 0 || (p.radius2 ?? 0) < 0 || ((p.radius1 ?? 1) === 0 && (p.radius2 ?? 0) === 0) || numPos('depth', 2) <= 0) {
        throw new Error(`${obj.id}: invalid cone radii/depth`);
      }
      break;
    case 'torus': {
      const major = numPos('majorRadius', 1);
      const minor = numPos('minorRadius', 0.25);
      if (major <= 0 || minor <= 0 || minor >= major) throw new Error(`${obj.id}: torus requires 0 < minorRadius < majorRadius`);
      break;
    }
    case 'curve_tube':
      if (!Array.isArray(p.points) || p.points.length < 2 || !p.points.every((pt) => Array.isArray(pt) && pt.length === 3)) throw new Error(`${obj.id}: curve_tube params.points needs at least 2 [x,y,z] points`);
      if (numPos('radius', 0.05) <= 0) throw new Error(`${obj.id}: curve_tube radius must be > 0`);
      break;
    case 'lathe':
      if (!Array.isArray(p.profile) || p.profile.length < 2 || !p.profile.every((pt) => Array.isArray(pt) && pt.length === 2 && pt[0] >= 0 && Number.isFinite(pt[1]))) {
        throw new Error(`${obj.id}: lathe params.profile needs at least 2 [radius,z] pairs`);
      }
      break;
    case 'text':
      if (typeof p.text !== 'string' || !p.text.trim() || p.text.length > 300) throw new Error(`${obj.id}: text params.text must be 1-300 characters`);
      break;
    case 'mesh': {
      if (!Array.isArray(p.vertices) || p.vertices.length < 3 || !p.vertices.every((v) => Array.isArray(v) && v.length === 3)) throw new Error(`${obj.id}: mesh vertices invalid`);
      if (!Array.isArray(p.faces) || p.faces.length < 1 || !p.faces.every((f) => Array.isArray(f) && f.length >= 3 && f.every((i) => Number.isInteger(i) && i >= 0 && i < p.vertices.length))) {
        throw new Error(`${obj.id}: mesh faces contain invalid vertex indices`);
      }
      break;
    }
    case 'import': {
      if (typeof p.path !== 'string' || !p.path) throw new Error(`${obj.id}: import params.path is required`);
      const ext = p.path.toLowerCase().slice(p.path.lastIndexOf('.'));
      if (!ALLOWED_IMPORT_EXT.has(ext)) throw new Error(`${obj.id}: unsupported import extension ${ext}; allowed GLB/GLTF/OBJ/STL/PLY/FBX`);
      break;
    }
    default:
      throw new Error(`${obj.id}: unsupported object type ${obj.type}`);
  }
}

export function resolveSelector(scene, selector, { allowEmpty = false } = {}) {
  const ids = new Set();
  if (selector?.id) ids.add(selector.id);
  if (selector?.ids) for (const id of selector.ids) ids.add(id);
  if (selector?.group) for (const obj of scene.objects) if (obj.group === selector.group) ids.add(obj.id);
  if (!selector?.id && !selector?.ids && !selector?.group) throw new Error('Selector requires id, ids or group.');
  const map = new Map(scene.objects.map((o) => [o.id, o]));
  for (const id of ids) if (!map.has(id)) throw new Error(`Target object not found: ${id}`);
  if (!ids.size && !allowEmpty) throw new Error(`Selector matched no objects (group=${selector?.group ?? 'n/a'}).`);
  return [...ids];
}

function assertLightIdsUnique(scene) {
  const objIds = new Set(scene.objects.map((o) => o.id));
  const seen = new Set();
  for (const light of scene.lights) {
    if (seen.has(light.id)) throw new Error(`Duplicate light id: ${light.id}`);
    if (objIds.has(light.id)) throw new Error(`Light id conflicts with object id: ${light.id}`);
    seen.add(light.id);
  }
}

function assertObjectIntegrity(scene) {
  const ids = new Set();
  for (const obj of scene.objects) {
    if (ids.has(obj.id)) throw new Error(`Duplicate object id: ${obj.id}`);
    ids.add(obj.id);
  }
  for (const obj of scene.objects) {
    if (obj.parent) {
      if (!ids.has(obj.parent)) throw new Error(`${obj.id}: parent object not found: ${obj.parent}`);
      let cur = obj.parent;
      const visited = new Set([obj.id]);
      while (cur) {
        if (visited.has(cur)) throw new Error(`Parent cycle detected at ${cur}`);
        visited.add(cur);
        cur = scene.objects.find((o) => o.id === cur)?.parent;
      }
    }
    if (obj.bevel && obj.modifiers.some((m) => m.type === 'bevel')) {
      // Both are allowed; explicit modifiers run after the convenience bevel.
    }
    for (const mod of obj.modifiers) {
      if (mod.type === 'boolean') {
        if (!ids.has(mod.target)) throw new Error(`${obj.id}: boolean target not found: ${mod.target}`);
        if (mod.target === obj.id) throw new Error(`${obj.id}: boolean modifier cannot target itself`);
      }
    }
  }
  assertLightIdsUnique(scene);
}

function mergeKeyframes(existing, additions, schema, fields, startFrame, endFrame) {
  const kept = [];
  for (const kf of existing || []) {
    if (kf.frame >= startFrame && kf.frame <= endFrame) {
      const copy = { frame: kf.frame };
      if (kf.interpolation) copy.interpolation = kf.interpolation;
      for (const f of fields) if (kf[f] !== undefined && !additions.some((a) => a.frame === kf.frame && a[f] !== undefined)) copy[f] = structuredClone(kf[f]);
      if (Object.keys(copy).some((k) => k !== 'frame' && k !== 'interpolation')) kept.push(copy);
    } else {
      kept.push(structuredClone(kf));
    }
  }
  const byFrame = new Map(kept.map((kf) => [kf.frame, kf]));
  for (const add of additions) {
    const current = byFrame.get(add.frame) || { frame: add.frame };
    for (const f of fields) if (add[f] !== undefined) current[f] = structuredClone(add[f]);
    if (add.interpolation) current.interpolation = add.interpolation;
    byFrame.set(add.frame, current);
  }
  return [...byFrame.values()].sort((a, b) => a.frame - b.frame).map((kf) => schema.parse(kf));
}

function requireFrameRange(scene, params, defaults = {}) {
  const endLimit = frameEndOf(scene);
  const start = params.start === undefined ? (defaults.start ?? 1) : params.start;
  const end = params.end === undefined ? (defaults.end ?? endLimit) : params.end;
  if (!Number.isInteger(start) || !Number.isInteger(end) || start < 1 || end <= start) throw new Error(`Invalid frame range start=${start}, end=${end}; require 1 <= start < end.`);
  if (end > endLimit) throw new Error(`Frame end ${end} exceeds scene end frame ${endLimit}. Increase scene duration first via scene.update.`);
  return { start, end };
}

function normVec(v, fallback = [1, 0, 0]) {
  const len = Math.hypot(v[0], v[1], v[2]);
  if (len < 1e-8) return [...fallback];
  return v.map((n) => n / len);
}

function applyPreset(scene, preset, params) {
  const endLimit = frameEndOf(scene);
  const warnings = [];

  if (preset === 'camera.orbit') {
    const { start, end } = requireFrameRange(scene, params, { start: 1, end: endLimit });
    const center = params.center || scene.camera.target || [0, 0, 1];
    const from = params.from || scene.camera.location || [6, -6, 4];
    const dx = from[0] - center[0];
    const dy = from[1] - center[1];
    const radius = params.radius || Math.hypot(dx, dy) || 6;
    const baseAz = Math.atan2(dy, dx);
    const baseZ = from[2] - center[2];
    const degrees = Number(params.degrees ?? 90) * (params.clockwise === false ? -1 : 1);
    if (!Number.isFinite(degrees) || degrees === 0) throw new Error('camera.orbit degrees must be non-zero.');
    const elevationDelta = Number(params.elevationDelta || 0);
    const easing = params.easing || 'linear';
    let additions;
    if (easing === 'smooth') {
      const azEnd = baseAz + (degrees * Math.PI) / 180;
      const posAt = (az, dz) => [center[0] + radius * Math.cos(az), center[1] + radius * Math.sin(az), center[2] + baseZ + dz];
      additions = [
        { frame: start, location: posAt(baseAz, 0), ...(params.center ? { target: center } : {}), interpolation: 'BEZIER' },
        { frame: end, location: posAt(azEnd, elevationDelta * 0.02), ...(params.center ? { target: center } : {}), interpolation: 'BEZIER' },
      ];
    } else {
      const steps = Math.max(2, Math.ceil(Math.abs(degrees) / 12) + 1);
      additions = [];
      for (let i = 0; i < steps; i++) {
        const t = i / (steps - 1);
        const az = baseAz + (degrees * Math.PI / 180) * t;
        const z = center[2] + baseZ + elevationDelta * 0.02 * t;
        additions.push({
          frame: Math.round(start + (end - start) * t),
          location: [center[0] + radius * Math.cos(az), center[1] + radius * Math.sin(az), z],
          ...(params.center ? { target: center } : {}),
          interpolation: 'LINEAR',
        });
      }
    }
    scene.camera.keyframes = mergeKeyframes(scene.camera.keyframes, additions, cameraKeyframeSchema, ['location', 'target'], start, end);
    return warnings;
  }

  if (preset === 'camera.dolly') {
    const { start, end } = requireFrameRange(scene, params, { start: 1, end: endLimit });
    const from = params.from || scene.camera.location || [6, -6, 4];
    const target = params.toTarget || scene.camera.target || [0, 0, 1];
    const distance = params.distance ?? 1.5;
    const viewDir = normVec([target[0] - from[0], target[1] - from[1], target[2] - from[2]], [0, 1, 0]);
    const to = params.to || [from[0] + viewDir[0] * distance, from[1] + viewDir[1] * distance, from[2] + viewDir[2] * distance];
    const interp = params.easing === 'linear' ? 'LINEAR' : 'BEZIER';
    const additions = [
      { frame: start, location: from, ...(params.toTarget ? { target } : {}), interpolation: interp },
      { frame: end, location: to, ...(params.toTarget ? { target } : {}), interpolation: interp },
    ];
    scene.camera.keyframes = mergeKeyframes(scene.camera.keyframes, additions, cameraKeyframeSchema, ['location', 'target'], start, end);
    return warnings;
  }

  if (preset === 'object.spin') {
    const ids = resolveSelector(scene, params.selector || params);
    const { start, end } = requireFrameRange(scene, params, { start: 1, end: endLimit });
    const axisMap = { X: 0, Y: 1, Z: 2, x: 0, y: 1, z: 2 };
    const axisIdx = axisMap[params.axis || 'Z'];
    if (axisIdx === undefined) throw new Error('object.spin axis must be X, Y or Z');
    const degrees = Number(params.degrees ?? 360);
    const interp = params.easing === 'smooth' ? 'BEZIER' : 'LINEAR';
    for (const id of ids) {
      const obj = scene.objects.find((o) => o.id === id);
      const base = [...(obj.rotation || [0, 0, 0])];
      const targetRot = [...base];
      targetRot[axisIdx] += degrees;
      obj.keyframes = mergeKeyframes(obj.keyframes, [
        { frame: start, rotation: base, interpolation: interp },
        { frame: end, rotation: targetRot, interpolation: interp },
      ], keyframeSchema, ['rotation'], start, end);
    }
    return warnings;
  }

  if (preset === 'object.move') {
    const ids = resolveSelector(scene, params.selector || params);
    const stagger = Math.max(0, Number(params.stagger || 0));
    const span = (params.end ?? endLimit) - (params.start ?? 1) - stagger * (ids.length - 1);
    if (span < 1) throw new Error('object.move stagger is too large for the frame range.');
    const interp = params.easing === 'linear' ? 'LINEAR' : 'BEZIER';
    if (params.to && ids.length > 1) throw new Error('object.move with multiple objects uses offset, not to (avoids stacking objects).');
    ids.forEach((id, i) => {
      const obj = scene.objects.find((o) => o.id === id);
      const s = (params.start ?? 1) + i * stagger;
      const e = s + span;
      requireFrameRange(scene, { start: Math.round(s), end: Math.round(e) });
      const base = [...(obj.location || [0, 0, 0])];
      const off = params.offset || [0, 0, 1];
      const to = params.to ? [...params.to] : [base[0] + off[0], base[1] + off[1], base[2] + off[2]];
      obj.keyframes = mergeKeyframes(obj.keyframes, [
        { frame: Math.round(s), location: base, interpolation: interp },
        { frame: Math.round(e), location: to, interpolation: interp },
      ], keyframeSchema, ['location'], Math.round(s), Math.round(e));
    });
    return warnings;
  }

  if (preset === 'object.scale') {
    const ids = resolveSelector(scene, params.selector || params);
    const { start, end } = requireFrameRange(scene, params, { start: 1, end: endLimit });
    const factor = params.factor ?? 1.5;
    const interp = params.easing === 'linear' ? 'LINEAR' : 'BEZIER';
    for (const id of ids) {
      const obj = scene.objects.find((o) => o.id === id);
      const base = [...(obj.scale || [1, 1, 1])];
      const fromScale = params.fromScale || base;
      const toScale = params.toScale || [base[0] * factor, base[1] * factor, base[2] * factor];
      obj.keyframes = mergeKeyframes(obj.keyframes, [
        { frame: start, scale: fromScale, interpolation: interp },
        { frame: end, scale: toScale, interpolation: interp },
      ], keyframeSchema, ['scale'], start, end);
    }
    return warnings;
  }

  if (preset === 'explode') {
    let entries = [];
    if (Array.isArray(params.items) && params.items.length) {
      for (const item of params.items) {
        const obj = scene.objects.find((o) => o.id === item.id);
        if (!obj) throw new Error(`explode item object not found: ${item.id}`);
        if (!Array.isArray(item.offset) || item.offset.length !== 3) throw new Error(`explode item ${item.id} offset must be [x,y,z]`);
        entries.push({ obj, offset: item.offset });
      }
    } else {
      const ids = resolveSelector(scene, params.selector || params);
      const objs = ids.map((id) => scene.objects.find((o) => o.id === id));
      if (params.axis) {
        const axisKey = String(params.axis).toUpperCase();
        const idx = { X: 0, Y: 1, Z: 2 }[axisKey];
        if (idx === undefined) throw new Error('explode axis must be X, Y or Z');
        objs.sort((a, b) => a.location[idx] - b.location[idx]);
        const mean = objs.reduce((s, o) => s + o.location[idx], 0) / objs.length;
        const anchor = params.anchor || 'bottom';
        const anchorBase = anchor === 'top' ? objs[objs.length - 1].location[idx] : anchor === 'center' ? mean : objs[0].location[idx];
        const spacing = Number(params.spacing ?? 2.0);
        entries = objs.map((obj, i) => {
          let desired;
          if (anchor === 'top') desired = anchorBase - (objs.length - 1 - i) * spacing;
          else if (anchor === 'center') desired = anchorBase + (i - (objs.length - 1) / 2) * spacing;
          else desired = anchorBase + i * spacing;
          const offset = [0, 0, 0];
          offset[idx] = desired - obj.location[idx];
          return { obj, offset };
        });
      } else {
        const center = [0, 1, 2].map((i) => objs.reduce((s, o) => s + o.location[i], 0) / objs.length);
        const distance = Number(params.distance ?? 2.2);
        entries = objs.map((obj, i) => {
          const delta = [obj.location[0] - center[0], obj.location[1] - center[1], obj.location[2] - center[2]];
          const angle = (i / Math.max(1, objs.length)) * Math.PI * 2;
          const dir = normVec(delta, [Math.cos(angle), Math.sin(angle), 0.3]);
          return { obj, offset: [dir[0] * distance, dir[1] * distance, dir[2] * distance] };
        });
      }
    }
    const defaultEnd = Math.min(endLimit, Math.max(2, Math.round(endLimit * 0.6)));
    const start = params.start ?? Math.min(24, Math.max(1, Math.round(defaultEnd * 0.35)));
    const end = params.end ?? defaultEnd;
    requireFrameRange(scene, { start, end });
    const hasReturn = params.returnAt !== undefined || params.returnEnd !== undefined;
    const returnAt = params.returnAt ?? end;
    const returnEnd = params.returnEnd ?? endLimit;
    if (hasReturn && !(end <= returnAt && returnAt < returnEnd && returnEnd <= endLimit)) {
      throw new Error(`explode return frames invalid: require end(${end}) <= returnAt(${returnAt}) < returnEnd(${returnEnd}) <= ${endLimit}.`);
    }
    for (const { obj, offset } of entries) {
      const base = [...(obj.location || [0, 0, 0])];
      const out = [base[0] + offset[0], base[1] + offset[1], base[2] + offset[2]];
      const additions = [
        { frame: start, location: base, interpolation: 'BEZIER' },
        { frame: end, location: out, interpolation: 'BEZIER' },
      ];
      if (hasReturn) {
        additions.push({ frame: returnAt, location: out, interpolation: 'BEZIER' });
        additions.push({ frame: returnEnd, location: base, interpolation: 'BEZIER' });
      }
      obj.keyframes = mergeKeyframes(obj.keyframes, additions, keyframeSchema, ['location'], start, hasReturn ? returnEnd : end);
    }
    return warnings;
  }

  throw new Error(`Unknown animation preset: ${preset}`);
}

function formatZodError(error) {
  if (!(error instanceof z.ZodError)) return error.message || String(error);
  return error.issues.slice(0, 8).map((i) => `${i.path.join('.') || 'value'}: ${i.message}`).join('; ');
}

export function applyCommandsToScene(inputScene, commands, { source = 'agent' } = {}) {
  if (!Array.isArray(commands) || commands.length < 1 || commands.length > 200) {
    throw new Error('commands must be an array of 1 to 200 command objects.');
  }
  let parsedCommands;
  try {
    parsedCommands = z.array(commandSchema).parse(commands);
  } catch (err) {
    throw new Error(`Invalid command schema: ${formatZodError(err)}`);
  }

  const scene = normalizeScene(inputScene);
  const warnings = [];
  const results = [];

  parsedCommands.forEach((cmd, index) => {
    try {
      switch (cmd.op) {
        case 'scene.update': {
          const p = cmd.patch;
          for (const key of ['name', 'fps', 'duration']) if (p[key] !== undefined) scene[key] = p[key];
          for (const key of ['resolution', 'render', 'world', 'ground', 'metadata']) if (p[key] !== undefined) scene[key] = deepMerge(scene[key], p[key]);
          if (p.camera !== undefined) scene.camera = deepMerge(scene.camera, p.camera);
          break;
        }
        case 'object.add': {
          const obj = normalizeObject(cmd.object);
          if (scene.objects.some((o) => o.id === obj.id)) throw new Error(`Object id already exists: ${obj.id}. Use object.update or a new id.`);
          if (scene.lights.some((l) => l.id === obj.id)) throw new Error(`Object id conflicts with light id: ${obj.id}`);
          scene.objects.push(obj);
          results.push({ op: cmd.op, id: obj.id });
          break;
        }
        case 'object.update': {
          const obj = scene.objects.find((o) => o.id === cmd.id);
          if (!obj) throw new Error(`Object not found: ${cmd.id}`);
          const { params, material, modifiers, keyframes, ...rest } = cmd.patch;
          Object.assign(obj, structuredClone(rest));
          if (params !== undefined) obj.params = deepMerge(obj.params, params);
          if (material !== undefined) obj.material = deepMerge(obj.material || {}, material);
          if (modifiers !== undefined) obj.modifiers = structuredClone(modifiers);
          if (keyframes !== undefined) obj.keyframes = structuredClone(keyframes);
          const normalized = normalizeObject(obj);
          Object.keys(obj).forEach((k) => delete obj[k]);
          Object.assign(obj, normalized);
          results.push({ op: cmd.op, id: obj.id });
          break;
        }
        case 'object.remove': {
          const ids = resolveSelector(scene, cmd, { allowEmpty: Boolean(cmd.group) });
          const removed = new Set(ids);
          scene.objects = scene.objects.filter((o) => !removed.has(o.id));
          for (const obj of scene.objects) {
            if (obj.parent && removed.has(obj.parent)) {
              delete obj.parent;
              warnings.push(`Removed parent reference ${obj.id} -> deleted parent.`);
            }
            const before = obj.modifiers.length;
            obj.modifiers = obj.modifiers.filter((m) => !(m.type === 'boolean' && removed.has(m.target)));
            if (obj.modifiers.length !== before) warnings.push(`Removed boolean modifier on ${obj.id} referencing deleted object.`);
          }
          results.push({ op: cmd.op, removed: ids });
          break;
        }
        case 'object.duplicate': {
          const src = scene.objects.find((o) => o.id === cmd.id);
          if (!src) throw new Error(`Object not found: ${cmd.id}`);
          const specs = cmd.placements?.length ? cmd.placements : Array.from({ length: cmd.count || 1 }, (_, i) => ({
            location: [src.location[0] + (cmd.offset?.[0] ?? 1.5) * (i + 1), src.location[1] + (cmd.offset?.[1] ?? 0) * (i + 1), src.location[2] + (cmd.offset?.[2] ?? 0) * (i + 1)],
          }));
          const created = [];
          for (const placement of specs) {
            let newId = placement.id || `${src.id}_${scene.objects.length + 1}`;
            let n = 1;
            while (scene.objects.some((o) => o.id === newId)) newId = `${src.id}_copy_${scene.objects.length + (++n)}`;
            const copy = normalizeObject({
              ...structuredClone(src),
              id: newId,
              name: placement.id ? newId : `${src.name || src.id} copy`,
              location: placement.location || src.location,
              rotation: placement.rotation || src.rotation,
              scale: placement.scale || src.scale,
              // Animation keyframes in absolute scene space would snap duplicates; keep only static transform.
              keyframes: [],
            });
            scene.objects.push(copy);
            created.push(newId);
          }
          results.push({ op: cmd.op, created });
          break;
        }
        case 'object.transform': {
          const ids = resolveSelector(scene, cmd.selector);
          for (const id of ids) {
            const obj = scene.objects.find((o) => o.id === id);
            if (cmd.set) {
              for (const key of ['location', 'rotation', 'scale']) if (cmd.set[key] !== undefined) obj[key] = [...cmd.set[key]];
            }
            if (cmd.translate) obj.location = obj.location.map((v, i) => v + cmd.translate[i]);
            if (cmd.rotate) obj.rotation = obj.rotation.map((v, i) => v + cmd.rotate[i]);
            if (cmd.scaleBy) obj.scale = obj.scale.map((v, i) => v * cmd.scaleBy[i]);
            if (obj.keyframes.length && (cmd.set?.location || cmd.translate || cmd.set?.rotation || cmd.rotate || cmd.set?.scale || cmd.scaleBy)) {
              warnings.push(`${id} has ${obj.keyframes.length} keyframes; static transform fields do not override keyframed channels. Use keyframes.clear or keyframes.set to change motion.`);
            }
          }
          results.push({ op: cmd.op, ids });
          break;
        }
        case 'object.material': {
          const ids = resolveSelector(scene, cmd.selector);
          for (const id of ids) {
            const obj = scene.objects.find((o) => o.id === id);
            obj.material = deepMerge(obj.material || {}, cmd.material);
          }
          results.push({ op: cmd.op, ids });
          break;
        }
        case 'object.modifier.add': {
          const obj = scene.objects.find((o) => o.id === cmd.id);
          if (!obj) throw new Error(`Object not found: ${cmd.id}`);
          const idx = cmd.index === undefined ? obj.modifiers.length : Math.min(cmd.index, obj.modifiers.length);
          obj.modifiers.splice(idx, 0, structuredClone(cmd.modifier));
          results.push({ op: cmd.op, id: cmd.id, index: idx });
          break;
        }
        case 'object.modifier.remove': {
          const obj = scene.objects.find((o) => o.id === cmd.id);
          if (!obj) throw new Error(`Object not found: ${cmd.id}`);
          if (cmd.index === undefined && !cmd.type) throw new Error('object.modifier.remove requires index or type');
          if (cmd.index !== undefined) {
            if (cmd.index >= obj.modifiers.length) throw new Error(`Modifier index ${cmd.index} out of range on ${obj.id}`);
            obj.modifiers.splice(cmd.index, 1);
          } else {
            obj.modifiers = obj.modifiers.filter((m) => m.type !== cmd.type);
          }
          results.push({ op: cmd.op, id: cmd.id });
          break;
        }
        case 'keyframes.set': {
          const isCamera = cmd.target === 'camera';
          const obj = isCamera ? scene.camera : scene.objects.find((o) => o.id === cmd.target);
          if (!obj) throw new Error(`Keyframe target not found: ${cmd.target} (use "camera" or an object id)`);
          const schema = isCamera ? cameraKeyframeSchema : keyframeSchema;
          const fields = isCamera ? ['location', 'target', 'lens'] : ['location', 'rotation', 'scale'];
          const clean = cmd.keyframes.map((kf) => schema.parse(kf));
          if (cmd.mode === 'merge') obj.keyframes = mergeKeyframes(obj.keyframes || [], clean, schema, fields, 0, 1000000);
          else obj.keyframes = clean.sort((a, b) => a.frame - b.frame);
          results.push({ op: cmd.op, target: cmd.target, count: clean.length });
          break;
        }
        case 'keyframes.clear': {
          const obj = cmd.target === 'camera' ? scene.camera : scene.objects.find((o) => o.id === cmd.target);
          if (!obj) throw new Error(`Keyframe target not found: ${cmd.target}`);
          obj.keyframes = [];
          results.push({ op: cmd.op, target: cmd.target });
          break;
        }
        case 'animate.preset': {
          warnings.push(...applyPreset(scene, cmd.preset, cmd.params));
          results.push({ op: cmd.op, preset: cmd.preset });
          break;
        }
        case 'light.add': {
          if (scene.lights.some((l) => l.id === cmd.light.id)) throw new Error(`Light id already exists: ${cmd.light.id}`);
          const light = lightSchema.parse({ type: 'AREA', location: [4, -4, 6], target: [0, 0, 1], energy: 800, color: '#FFFFFF', size: 4, ...cmd.light });
          if (scene.objects.some((o) => o.id === light.id)) throw new Error(`Light id conflicts with object id: ${light.id}`);
          scene.lights.push(light);
          results.push({ op: cmd.op, id: light.id });
          break;
        }
        case 'light.update': {
          const light = scene.lights.find((l) => l.id === cmd.id);
          if (!light) throw new Error(`Light not found: ${cmd.id}`);
          Object.assign(light, deepMerge(light, cmd.patch));
          results.push({ op: cmd.op, id: cmd.id });
          break;
        }
        case 'light.remove': {
          const before = scene.lights.length;
          scene.lights = scene.lights.filter((l) => l.id !== cmd.id);
          if (scene.lights.length === before) throw new Error(`Light not found: ${cmd.id}`);
          results.push({ op: cmd.op, id: cmd.id });
          break;
        }
        case 'scene.set_script':
          assertScriptSafe(cmd.code);
          scene.script = { enabled: cmd.enabled !== false, code: cmd.code };
          results.push({ op: cmd.op, enabled: scene.script.enabled });
          break;
        case 'scene.clear_script':
          scene.script = { enabled: false, code: '' };
          results.push({ op: cmd.op });
          break;
        default:
          throw new Error(`Unsupported op ${cmd.op}`);
      }
      if (scene.duration > 120) throw new Error('scene.duration cannot exceed 120 seconds.');
      assertObjectIntegrity(scene);
      normalizeScene(scene);
    } catch (err) {
      throw new Error(`Command #${index + 1} (${cmd.op}) failed: ${formatZodError(err)}`);
    }
  });

  const finalScene = normalizeScene(scene);
  if (source) finalScene.metadata.lastEditedBy = source;
  return { scene: finalScene, results, warnings };
}
