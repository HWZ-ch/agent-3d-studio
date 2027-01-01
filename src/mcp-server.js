import fs from 'node:fs';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';
import { callApi, ensureServer, getBaseUrl } from './client.js';
import { ROOT, getRuntimeStatus } from './config.js';
import { materialSchema, vec3Schema, colorSchema } from './core/schemas.js';

const COORD_NOTE = 'Coordinate convention: Blender Z-up, meters, Euler rotation in degrees (XYZ). Front-facing product parts often face -Y (e.g. camera near [6,-7,4] looking at target).';

function okResult(data, images = []) {
  return { content: [{ type: 'text', text: JSON.stringify(data, null, 2) }, ...images] };
}

function imagesForFiles(files = [], maxImages = 3) {
  const out = [];
  for (const file of files) {
    if (out.length >= maxImages) break;
    try {
      if (!fs.existsSync(file)) continue;
      const stat = fs.statSync(file);
      if (stat.size > 4 * 1024 * 1024) continue;
      out.push({ type: 'image', data: fs.readFileSync(file).toString('base64'), mimeType: 'image/png' });
    } catch {
      // Non-fatal; file paths are still returned.
    }
  }
  return out;
}

function formatJob(job, includeImages = true) {
  const data = {
    jobId: job.id,
    type: job.type,
    projectId: job.projectId,
    status: job.status,
    progress: job.progress,
    stage: job.stage,
    result: job.result || undefined,
    error: job.error || undefined,
    createdAt: job.createdAt,
    finishedAt: job.finishedAt || undefined,
  };
  if (job.status === 'running' || job.status === 'queued') {
    data.poll = `Call studio_get_job with jobId="${job.id}" and waitMs=30000 to wait for completion.`;
  } else if (job.status === 'failed') {
    data.recentLogs = (job.logs || []).slice(-12);
  }
  const images = includeImages && job.status === 'succeeded' && job.type === 'preview'
    ? imagesForFiles(job.result?.files || job.outputs || [], 3)
    : [];
  if (images.length) data.inlineImages = `${images.length} preview image(s) attached inline for visual inspection.`;
  return { data, images };
}

function pickDefined(obj, keys) {
  const out = {};
  for (const k of keys) if (obj[k] !== undefined) out[k] = obj[k];
  return out;
}

const server = new McpServer({
  name: 'agent-3d-studio',
  version: '0.1.0',
});

function register(name, description, inputSchema, handler, annotations = {}) {
  server.registerTool(name, {
    description,
    inputSchema,
    annotations: { openWorldHint: false, ...annotations },
  }, async (args) => {
    try {
      return await handler(args || {});
    } catch (err) {
      const detail = err.details ? `\nDetails: ${JSON.stringify(err.details)}` : '';
      return { isError: true, content: [{ type: 'text', text: `${err.message || String(err)}${detail}` }] };
    }
  });
}

register('studio_status', 'Check local 3D studio daemon, portable Blender/FFmpeg readiness, active scene, and setup instructions.', {}, async () => {
  const health = await ensureServer();
  const runtime = getRuntimeStatus();
  let active = null;
  if (health.activeProjectId) {
    try {
      const r = await callApi(`/api/projects/${encodeURIComponent(health.activeProjectId)}?detail=minimal`);
      active = { projectId: r.compact.projectId, name: r.compact.name, version: r.compact.version, reviewStatus: r.compact.reviewStatus };
    } catch { active = null; }
  }
  return okResult({ ok: true, serverUrl: getBaseUrl(), previewPage: getBaseUrl(), runtime, active, skillDirectory: `${ROOT}/.trae/skills/agent-3d-studio` });
}, { readOnlyHint: true });

register('studio_list_templates', 'List built-in starter scenes (blank_studio, product_studio, exploded_demo).', {}, async () => {
  return okResult(await callApi('/api/templates'));
}, { readOnlyHint: true });

register('studio_list_scenes', 'List existing 3D scenes/projects, versions, approval state, preview and MP4 URLs.', { limit: z.number().int().min(1).max(100).optional() }, async ({ limit }) => {
  const r = await callApi('/api/projects');
  const projects = r.projects.slice(0, limit || 30).map((p) => ({
    projectId: p.id, name: p.name, currentVersion: p.currentVersion, latestVersion: p.latestVersion,
    approvedVersion: p.approvedVersion, reviewStatus: p.reviewStatus, objectCount: p.objectCount,
    previewUrl: p.url, lastVideo: p.lastVideo?.url || null,
  }));
  return okResult({ activeProjectId: r.activeProjectId, projects });
}, { readOnlyHint: true });

register('studio_create_scene', 'Create a new 3D scene from a template and make it active. product_studio includes a sample speaker and gentle camera orbit; blank_studio is an empty lit studio; exploded_demo has layered explode animation.', {
  name: z.string().min(1).max(120).optional().describe('Scene name, e.g. 香水瓶展示'),
  template: z.enum(['blank_studio', 'product_studio', 'exploded_demo']).optional().describe('Defaults to product_studio.'),
  activate: z.boolean().optional().describe('Make active for subsequent tools that omit projectId. Default true.'),
}, async ({ name, template, activate }) => {
  const r = await callApi('/api/projects', { method: 'POST', body: { name, template, activate: activate !== false } });
  return okResult({ compact: r.compact, previewPage: getBaseUrl() + r.compact.previewUrl });
});

const detailEnum = z.enum(['minimal', 'normal', 'full']).optional();
register('studio_get_scene', 'Get scene state, objects, camera, lights, review status and next-step guidance. Avoid detail="full" on huge custom meshes unless vertices are needed.', {
  projectId: z.string().optional().describe('Omit or pass "active" for current active scene.'),
  version: z.number().int().min(1).optional(),
  detail: detailEnum,
}, async ({ projectId, version, detail }) => {
  const qs = new URLSearchParams();
  if (version) qs.set('version', String(version));
  qs.set('detail', detail || 'normal');
  const r = await callApi(`/api/projects/${encodeURIComponent(projectId || 'active')}?${qs}`);
  return okResult({ compact: r.compact, previewPage: getBaseUrl() + r.compact.previewUrl, assets: r.assets });
}, { readOnlyHint: true });

const selectorFields = {
  id: z.string().optional().describe('Single object id.'),
  ids: z.array(z.string()).optional().describe('Multiple object ids.'),
  group: z.string().optional().describe('Object group name.'),
};

function selectorFrom(a) {
  const s = pickDefined(a, ['id', 'ids', 'group']);
  if (!Object.keys(s).length) throw new Error('Specify one of id, ids or group as target selector.');
  return s;
}

register('studio_add_object', `Add a parametric 3D object in one call. ${COORD_NOTE}`, {
  projectId: z.string().optional(),
  id: z.string().regex(/^[A-Za-z0-9_-]{1,64}$/).describe('Unique object id, e.g. bottle_body.'),
  type: z.enum(['box', 'sphere', 'ico_sphere', 'cylinder', 'cone', 'torus', 'plane', 'lathe', 'curve_tube', 'text', 'mesh']),
  name: z.string().optional(),
  group: z.string().optional().describe('Group label for batch animation/selection, e.g. hero or front_parts.'),
  location: vec3Schema.optional(),
  rotation: vec3Schema.optional(),
  scale: vec3Schema.optional(),
  size: z.union([z.number().positive(), vec3Schema]).optional().describe('For box [x,y,z] or scalar; for plane [x,y] or scalar.'),
  radius: z.number().positive().optional().describe('For sphere, cylinder, ico_sphere.'),
  radius1: z.number().min(0).optional(),
  radius2: z.number().min(0).optional(),
  depth: z.number().positive().optional().describe('Height/depth of cylinder, cone or text extrusion depth via params.'),
  majorRadius: z.number().positive().optional(),
  minorRadius: z.number().positive().optional(),
  profile: z.array(z.tuple([z.number().min(0), z.number()])).min(2).optional().describe('For lathe: [radius, z] pairs revolved around Z. Great for bottles/vases.'),
  points: z.array(vec3Schema).min(2).optional().describe('For curve_tube: control points [x,y,z].'),
  text: z.string().min(1).max(300).optional().describe('For text object. Text lies in local XY plane; rotate [90,0,0] to face -Y.'),
  segments: z.number().int().min(8).max(256).optional(),
  params: z.record(z.any()).optional().describe('Extra/advanced params merged over shorthand params.'),
  material: materialSchema.optional(),
  color: colorSchema.optional().describe('Shorthand material base color (#RRGGBB or [r,g,b] linear).'),
  metallic: z.number().min(0).max(1).optional(),
  roughness: z.number().min(0.02).max(1).optional(),
  bevelWidth: z.number().min(0.0001).max(5).optional(),
  bevelSegments: z.number().int().min(1).max(16).optional(),
  smooth: z.boolean().optional(),
  grounded: z.boolean().optional().describe('Place object bottom at location.z (default false).'),
  fitSize: z.number().min(0.001).max(1000).optional(),
  helper: z.boolean().optional().describe('True for hidden boolean cutter objects (used by modifiers, invisible in renders).'),
}, async (a) => {
  const params = { ...(a.params || {}) };
  for (const k of ['size', 'radius', 'radius1', 'radius2', 'depth', 'majorRadius', 'minorRadius', 'profile', 'points', 'text', 'segments']) {
    if (a[k] !== undefined) {
      if (k === 'depth' && a.type === 'text') params.extrude = a[k];
      else params[k] = a[k];
    }
  }
  let material = a.material ? { ...a.material } : undefined;
  if (a.color !== undefined || a.metallic !== undefined || a.roughness !== undefined) {
    material = { ...(material || {}), ...pickDefined(a, ['color', 'metallic', 'roughness']) };
  }
  const obj = {
    id: a.id, type: a.type,
    ...pickDefined(a, ['name', 'group', 'location', 'rotation', 'scale', 'smooth', 'grounded', 'fitSize', 'helper']),
    ...(Object.keys(params).length ? { params } : {}),
    ...(material ? { material } : {}),
    ...(a.bevelWidth !== undefined ? { bevel: { width: a.bevelWidth, segments: a.bevelSegments || 4 } } : {}),
  };
  const r = await callApi(`/api/projects/${encodeURIComponent(a.projectId || 'active')}/commands`, {
    method: 'POST',
    body: { commands: [{ op: 'object.add', object: obj }], source: 'mcp', note: `Add ${a.type} ${a.id}` },
  });
  return okResult({ appliedVersion: r.appliedVersion, warnings: r.warnings, compact: r.compact });
});

register('studio_import_model', `Import GLB/GLTF/OBJ/STL/PLY/FBX into the scene (copies file + textures into project). ${COORD_NOTE}`, {
  projectId: z.string().optional(),
  path: z.string().min(1).describe('Absolute path or workspace-relative path to model file.'),
  id: z.string().regex(/^[A-Za-z0-9_-]{1,64}$/).optional().describe('Object id; auto-generated if omitted.'),
  location: vec3Schema.optional(),
  rotation: vec3Schema.optional().describe('Degrees. If imported model lies sideways try [90,0,0] or [-90,0,0].'),
  scale: vec3Schema.optional(),
  fitSize: z.number().min(0.001).max(1000).nullable().optional().describe('Normalize largest dimension to this size. Default 2; pass null to keep original units.'),
  grounded: z.boolean().optional().describe('Rest bottom on location.z (default true).'),
  group: z.string().optional(),
  material: materialSchema.optional().describe('Override imported materials. Omit to preserve imported materials.'),
}, async (a) => {
  const id = a.id || `model_${Math.random().toString(36).slice(2, 7)}`;
  const fit = a.fitSize === null ? undefined : (a.fitSize ?? 2);
  const obj = {
    id, type: 'import',
    location: a.location || [0, 0, 0],
    ...(a.rotation ? { rotation: a.rotation } : {}),
    ...(a.scale ? { scale: a.scale } : {}),
    grounded: a.grounded !== false,
    ...(fit !== undefined ? { fitSize: fit } : {}),
    ...(a.group ? { group: a.group } : {}),
    ...(a.material ? { material: a.material } : {}),
    params: { path: a.path },
  };
  const r = await callApi(`/api/projects/${encodeURIComponent(a.projectId || 'active')}/commands`, {
    method: 'POST',
    body: { commands: [{ op: 'object.add', object: obj }], source: 'mcp', note: `Import model ${a.path}` },
  });
  return okResult({ appliedVersion: r.appliedVersion, warnings: r.warnings, compact: r.compact, previewPage: getBaseUrl() + r.compact.previewUrl });
});

register('studio_transform_objects', `Move, rotate or scale target objects. set fields overwrite; translate/rotate/scaleBy are deltas. ${COORD_NOTE}`, {
  projectId: z.string().optional(),
  ...selectorFields,
  location: vec3Schema.optional(), rotation: vec3Schema.optional(), scale: vec3Schema.optional(),
  translate: vec3Schema.optional(), rotate: vec3Schema.optional(), scaleBy: vec3Schema.optional(),
}, async (a) => {
  const cmd = { op: 'object.transform', selector: selectorFrom(a) };
  const set = pickDefined(a, ['location', 'rotation', 'scale']);
  if (Object.keys(set).length) cmd.set = set;
  for (const k of ['translate', 'rotate', 'scaleBy']) if (a[k] !== undefined) cmd[k] = a[k];
  const r = await callApi(`/api/projects/${encodeURIComponent(a.projectId || 'active')}/commands`, {
    method: 'POST', body: { commands: [cmd], source: 'mcp', note: 'Transform objects' },
  });
  return okResult({ appliedVersion: r.appliedVersion, warnings: r.warnings, compact: r.compact });
});

register('studio_set_material', 'Update material properties on target objects (hex color, metallic, roughness, glass transmission, alpha, emission).', {
  projectId: z.string().optional(),
  ...selectorFields,
  material: materialSchema.optional(),
  color: colorSchema.optional(),
  metallic: z.number().min(0).max(1).optional(),
  roughness: z.number().min(0.02).max(1).optional(),
  transmission: z.number().min(0).max(1).optional(),
  alpha: z.number().min(0).max(1).optional(),
  emission: colorSchema.optional(),
  emissionStrength: z.number().min(0).max(100).optional(),
}, async (a) => {
  const inline = pickDefined(a, ['color', 'metallic', 'roughness', 'transmission', 'alpha', 'emission', 'emissionStrength']);
  const material = { ...(a.material || {}), ...inline };
  if (!Object.keys(material).length) throw new Error('Provide at least one material field.');
  const r = await callApi(`/api/projects/${encodeURIComponent(a.projectId || 'active')}/commands`, {
    method: 'POST', body: { commands: [{ op: 'object.material', selector: selectorFrom(a), material }], source: 'mcp', note: 'Set material' },
  });
  return okResult({ appliedVersion: r.appliedVersion, warnings: r.warnings, compact: r.compact });
});

register('studio_apply_commands', `Universal atomic batch for structured modeling & animation commands. Prefer this for modifiers (boolean/bevel/array/mirror/solidify/subsurf/wireframe), custom lathe/curve_tube/mesh, lights, camera, keyframes. Ops: scene.update{patch}, object.add{object}, object.update{id,patch}, object.remove{id|ids|group}, object.duplicate{id,count|placements,offset}, object.transform{selector,set?,translate?,rotate?,scaleBy?}, object.material{selector,material}, object.modifier.add{id,modifier}, object.modifier.remove{id,index?|type?}, keyframes.set{target:"camera"|objectId,keyframes,mode?}, keyframes.clear{target}, animate.preset{preset,params}, light.add{light}, light.update{id,patch}, light.remove{id}, scene.set_script{code,enabled?}, scene.clear_script. Units: Z-up, meters, rotation degrees. Frame range is 1..round(fps*duration).`, {
  projectId: z.string().optional(),
  commands: z.array(z.record(z.any())).min(1).max(200).describe('Array of command objects, applied atomically on one new scene version.'),
  note: z.string().max(300).optional().describe('Short description of this modeling step for version history.'),
}, async ({ projectId, commands, note }) => {
  const r = await callApi(`/api/projects/${encodeURIComponent(projectId || 'active')}/commands`, {
    method: 'POST', body: { commands, source: 'mcp', note },
  });
  return okResult({ appliedVersion: r.appliedVersion, results: r.results, warnings: r.warnings, compact: r.compact });
});

register('studio_animate', `Apply a built-in 3D animation preset (converts to keyframes on scene version). camera.orbit: camera circles target (degrees=360 for turntable feel). camera.dolly: push/pull camera by distance meters. object.spin: rotate objects around X/Y/Z. object.move: translate by offset with optional stagger frames. object.scale: scale to toScale or factor. explode: separate parts along axis (X/Y/Z, anchor bottom/center/top, spacing) or radially (distance), optional returnAt/returnEnd to reassemble.`, {
  projectId: z.string().optional(),
  preset: z.enum(['camera.orbit', 'camera.dolly', 'object.move', 'object.spin', 'object.scale', 'explode']),
  ...selectorFields,
  start: z.number().int().min(1).optional(),
  end: z.number().int().min(2).optional().describe('End frame (must be <= scene frameEnd).'),
  degrees: z.number().optional(),
  axis: z.enum(['X', 'Y', 'Z']).optional(),
  offset: vec3Schema.optional(),
  to: vec3Schema.optional(),
  center: vec3Schema.optional(),
  distance: z.number().optional(),
  spacing: z.number().optional().describe('Explode center-to-center spacing along axis.'),
  anchor: z.enum(['bottom', 'center', 'top']).optional(),
  returnAt: z.number().int().min(1).optional().describe('Frame to start reassembly in explode preset.'),
  returnEnd: z.number().int().min(2).optional(),
  stagger: z.number().min(0).optional(),
  factor: z.number().optional(),
  fromScale: vec3Schema.optional(),
  toScale: vec3Schema.optional(),
  easing: z.enum(['linear', 'smooth']).optional(),
  clockwise: z.boolean().optional(),
}, async (a) => {
  const params = pickDefined(a, [
    'start', 'end', 'degrees', 'axis', 'offset', 'to', 'center', 'distance', 'spacing', 'anchor',
    'returnAt', 'returnEnd', 'stagger', 'factor', 'fromScale', 'toScale', 'easing', 'clockwise',
  ]);
  if (a.preset !== 'camera.orbit' && a.preset !== 'camera.dolly') {
    const sel = pickDefined(a, ['id', 'ids', 'group']);
    if (Object.keys(sel).length) params.selector = sel;
  }
  if (a.preset === 'explode' && a.distance !== undefined && a.axis === undefined) params.distance = a.distance;
  const r = await callApi(`/api/projects/${encodeURIComponent(a.projectId || 'active')}/commands`, {
    method: 'POST',
    body: { commands: [{ op: 'animate.preset', preset: a.preset, params }], source: 'mcp', note: `Animation preset ${a.preset}` },
  });
  return okResult({ appliedVersion: r.appliedVersion, warnings: r.warnings, compact: r.compact });
});

register('studio_set_camera', 'Set product camera position, look-at target, focal length, orthographic mode or depth of field.', {
  projectId: z.string().optional(),
  location: vec3Schema.optional(),
  target: vec3Schema.optional(),
  lens: z.number().min(5).max(300).optional(),
  ortho: z.boolean().optional(),
  orthoScale: z.number().min(0.1).max(200).optional(),
  dof: z.boolean().optional(),
  fstop: z.number().min(0.5).max(64).optional(),
}, async (a) => {
  const patch = pickDefined(a, ['location', 'target', 'lens', 'ortho', 'orthoScale', 'dof', 'fstop']);
  const r = await callApi(`/api/projects/${encodeURIComponent(a.projectId || 'active')}/commands`, {
    method: 'POST', body: { commands: [{ op: 'scene.update', patch: { camera: patch } }], source: 'mcp', note: 'Update camera' },
  });
  return okResult({ appliedVersion: r.appliedVersion, warnings: r.warnings, compact: r.compact });
});

register('studio_set_script', `Set or clear a Python fallback script that runs in Blender after declarative scene construction on preview/video/export. Use ONLY for geometry not expressible via structured commands (bpy, bmesh, mathutils, math, random allowed; filesystem/subprocess/network/eval are blocked). Access by_id["object_id"] or get_obj("object_id") for Studio objects.`, {
  projectId: z.string().optional(),
  code: z.string().max(50000).optional().describe('Python code body. Omit when clear=true.'),
  enabled: z.boolean().optional().describe('Default true.'),
  clear: z.boolean().optional().describe('Clear and disable existing custom script.'),
}, async (a) => {
  const command = a.clear
    ? { op: 'scene.clear_script' }
    : { op: 'scene.set_script', code: a.code || '', enabled: a.enabled !== false };
  if (!a.clear && !command.code.trim()) throw new Error('Provide non-empty code, or pass clear=true.');
  const r = await callApi(`/api/projects/${encodeURIComponent(a.projectId || 'active')}/commands`, {
    method: 'POST', body: { commands: [command], source: 'mcp', note: a.clear ? 'Clear Python fallback script' : 'Set Python fallback script' },
  });
  return okResult({ appliedVersion: r.appliedVersion, warnings: r.warnings, script: r.compact.script, compact: r.compact });
});

register('studio_render_preview', 'Render fast PNG preview stills of a specific scene version (default frames: start, middle, end). Returns inline images (when ready) and local preview page URL. Inspect visually before asking user to confirm.', {
  projectId: z.string().optional(),
  frames: z.array(z.number().int().min(1)).min(1).max(9).optional(),
  width: z.number().int().min(64).max(1920).optional(),
  height: z.number().int().min(64).max(1080).optional(),
  samples: z.number().int().min(1).max(256).optional(),
  engine: z.enum(['eevee', 'cycles']).optional(),
  waitMs: z.number().int().min(0).max(55000).optional().describe('Max ms to wait for job before returning running status (default 45000).'),
  includeImages: z.boolean().optional().describe('Attach rendered PNGs inline for vision inspection. Default true.'),
}, async (a) => {
  const body = { ...pickDefined(a, ['frames', 'width', 'height', 'samples', 'engine']), waitMs: a.waitMs ?? 45000 };
  const r = await callApi(`/api/projects/${encodeURIComponent(a.projectId || 'active')}/preview`, { method: 'POST', body, timeoutMs: 60000 });
  const { data, images } = formatJob(r.job, a.includeImages !== false);
  if (r.job.status === 'succeeded' && r.job.result) {
    data.previewPage = getBaseUrl() + `/?project=${encodeURIComponent(r.job.projectId)}`;
    data.reminder = 'Inspect the images for framing/clipping/materials. Show results to the user and get confirmation before studio_render_video (unless user asked for full auto).';
  }
  return okResult(data, images);
});

register('studio_approve_scene', 'Mark a scene version as approved for final MP4 rendering. Only call after the user explicitly approved the preview or explicitly requested fully automatic rendering.', {
  projectId: z.string().optional(),
  version: z.number().int().min(1).optional(),
}, async ({ projectId, version }) => {
  const r = await callApi(`/api/projects/${encodeURIComponent(projectId || 'active')}/approve`, { method: 'POST', body: { version } });
  return okResult({ compact: r.compact });
});

register('studio_request_changes', 'Record user modification feedback on the current preview, revoke approval for that version, and set review status to changes_requested so you can iterate.', {
  projectId: z.string().optional(),
  note: z.string().min(1).max(1000).describe('Concrete user feedback, e.g. "瓶身再矮一点，镜头拉远 20%"'),
}, async ({ projectId, note }) => {
  const r = await callApi(`/api/projects/${encodeURIComponent(projectId || 'active')}/request-changes`, { method: 'POST', body: { note } });
  return okResult({ compact: r.compact });
});

register('studio_render_video', 'Render 3D animation frames in Blender and encode H.264 MP4 with FFmpeg. Requires approved scene version unless skipApproval=true (only for explicit full-auto requests). Returns jobId quickly; poll with studio_get_job.', {
  projectId: z.string().optional(),
  width: z.number().int().min(64).max(3840).optional(),
  height: z.number().int().min(64).max(2160).optional(),
  fps: z.number().int().min(1).max(120).optional(),
  duration: z.number().min(0.25).max(120).optional().describe('Override video length in seconds (defaults to scene duration).'),
  samples: z.number().int().min(1).max(1024).optional(),
  engine: z.enum(['eevee', 'cycles']).optional(),
  crf: z.number().int().min(10).max(40).optional(),
  skipApproval: z.boolean().optional().describe('Only true if user explicitly asked to render without confirmation.'),
  waitMs: z.number().int().min(0).max(55000).optional().describe('Optional initial wait ms (default 0, returns jobId immediately).'),
}, async (a) => {
  const body = { ...pickDefined(a, ['width', 'height', 'fps', 'duration', 'samples', 'engine', 'crf', 'skipApproval']), waitMs: a.waitMs ?? 0 };
  const r = await callApi(`/api/projects/${encodeURIComponent(a.projectId || 'active')}/video`, { method: 'POST', body, timeoutMs: 60000 });
  const { data } = formatJob(r.job, false);
  data.previewPage = getBaseUrl() + `/?project=${encodeURIComponent(r.job.projectId)}`;
  return okResult(data);
});

register('studio_get_job', 'Get render/export job status. With waitMs it waits until completion or timeout. Completed previews include inline images by default.', {
  jobId: z.string(),
  waitMs: z.number().int().min(0).max(55000).optional().describe('Default 20000 ms.'),
  includeImages: z.boolean().optional().describe('Attach preview images if completed. Default true.'),
}, async ({ jobId, waitMs, includeImages }) => {
  const r = await callApi(`/api/jobs/${encodeURIComponent(jobId)}?waitMs=${aNum(waitMs, 20000)}`, { timeoutMs: 60000 });
  const { data, images } = formatJob(r.job, includeImages !== false);
  return okResult(data, images);
}, { readOnlyHint: true });

function aNum(v, def) { return v === undefined ? def : v; }

register('studio_list_jobs', 'List recent preview/video/export jobs for a project (or all projects).', {
  projectId: z.string().optional(),
  limit: z.number().int().min(1).max(100).optional(),
}, async ({ projectId, limit }) => {
  const qs = new URLSearchParams();
  if (projectId) qs.set('projectId', projectId);
  qs.set('limit', String(limit || 15));
  const r = await callApi(`/api/jobs?${qs}`);
  return okResult({ jobs: r.jobs.map((j) => ({ jobId: j.id, type: j.type, projectId: j.projectId, status: j.status, progress: j.progress, stage: j.stage, error: j.error, result: j.result })) });
}, { readOnlyHint: true });

register('studio_cancel_job', 'Cancel a queued or running render job (terminates its Blender/FFmpeg process tree).', { jobId: z.string() }, async ({ jobId }) => {
  const r = await callApi(`/api/jobs/${encodeURIComponent(jobId)}/cancel`, { method: 'POST', body: {} });
  return okResult({ jobId: r.job.id, status: r.job.status });
});

register('studio_export_scene', 'Export 3D model/scene geometry to GLB, OBJ, STL (model meshes only, excludes studio ground and hidden cutters) or full editable BLEND.', {
  projectId: z.string().optional(),
  format: z.enum(['glb', 'obj', 'stl', 'blend']).optional().describe('Default glb.'),
  version: z.number().int().min(1).optional(),
  waitMs: z.number().int().min(0).max(120000).optional(),
}, async ({ projectId, format, version, waitMs }) => {
  const r = await callApi(`/api/projects/${encodeURIComponent(projectId || 'active')}/export`, {
    method: 'POST',
    body: { format: format || 'glb', version, waitMs: aNum(waitMs, 90000) },
    timeoutMs: 130000,
  });
  const { data } = formatJob(r.job, false);
  return okResult(data);
});

register('studio_undo', 'Undo to the previous scene version (preserves newer versions for redo).', { projectId: z.string().optional() }, async ({ projectId }) => {
  const r = await callApi(`/api/projects/${encodeURIComponent(projectId || 'active')}/undo`, { method: 'POST', body: {} });
  return okResult({ compact: r.compact });
});

register('studio_redo', 'Redo to a newer scene version after undo.', { projectId: z.string().optional() }, async ({ projectId }) => {
  const r = await callApi(`/api/projects/${encodeURIComponent(projectId || 'active')}/redo`, { method: 'POST', body: {} });
  return okResult({ compact: r.compact });
});

const transport = new StdioServerTransport();
await server.connect(transport);
process.stderr.write('[agent-3d-studio] MCP stdio server connected\n');
