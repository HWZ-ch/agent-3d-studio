import { reviewStatusOf, toMediaUrl } from './store.js';
import { frameEndOf } from './commands.js';

export function nextStepAdvice(meta) {
  const status = reviewStatusOf(meta);
  if (status === 'changes_requested') {
    return `User requested changes: "${meta.reviewNote || 'no note'}". Apply structured commands, render a fresh preview, and ask for confirmation again.`;
  }
  if (status === 'approved') {
    return `Version v${meta.approvedVersion} is approved. You can now call studio_render_video.`;
  }
  if (status === 'preview_ready') {
    return `Preview images for v${meta.currentVersion} are ready. Inspect them for framing, clipping and material issues, show them to the user, then call studio_approve_scene after confirmation.`;
  }
  return 'Scene was edited (draft). Render low-cost preview images with studio_render_preview, inspect them visually, and show them to the user before final MP4 rendering.';
}

export function compactProject(detail, { detailLevel = 'normal' } = {}) {
  const { meta, scene, projectId, frameEnd } = detail;
  const objects = scene.objects.map((o) => {
    let params = o.params || {};
    if (detailLevel !== 'full' && (params.vertices || params.faces)) {
      params = { ...params };
      if (params.vertices) { params.vertexCount = params.vertices.length; delete params.vertices; }
      if (params.faces) { params.faceCount = params.faces.length; delete params.faces; }
    }
    const out = {
      id: o.id, name: o.name, type: o.type, group: o.group,
      location: o.location, rotation: o.rotation, scale: o.scale,
      visible: o.visible, helper: o.helper || undefined, parent: o.parent,
      material: o.material, bevel: o.bevel, modifiers: o.modifiers,
      params: detailLevel === 'minimal' ? undefined : params,
      keyframeCount: (o.keyframes || []).length,
      keyframes: detailLevel === 'full' ? o.keyframes : undefined,
    };
    return JSON.parse(JSON.stringify(out, (_, v) => (v === undefined ? undefined : v)));
  });
  const lastPreview = meta.lastPreview ? {
    version: meta.lastPreview.version,
    frames: meta.lastPreview.settings?.frames || [],
    urls: meta.lastPreview.urls || (meta.lastPreview.files || []).map((f) => toMediaUrl(projectId, f)),
    files: meta.lastPreview.files || [],
    settings: meta.lastPreview.settings || {},
    createdAt: meta.lastPreview.createdAt,
  } : null;
  const lastVideo = meta.lastVideo ? {
    version: meta.lastVideo.version,
    url: meta.lastVideo.url || toMediaUrl(projectId, meta.lastVideo.file),
    file: meta.lastVideo.file || null,
    settings: meta.lastVideo.settings || {},
    createdAt: meta.lastVideo.createdAt,
  } : null;

  return {
    projectId,
    name: scene.name,
    version: meta.currentVersion,
    latestVersion: meta.latestVersion,
    approvedVersion: meta.approvedVersion,
    reviewStatus: reviewStatusOf({ ...meta, currentVersion: meta.currentVersion }),
    reviewNote: meta.reviewNote || '',
    previewUrl: `/?project=${encodeURIComponent(projectId)}`,
    fps: scene.fps,
    duration: scene.duration,
    frameEnd: frameEnd || frameEndOf(scene),
    resolution: scene.resolution,
    render: scene.render,
    world: scene.world,
    ground: scene.ground,
    camera: detailLevel === 'full' ? scene.camera : { ...scene.camera, keyframes: undefined, keyframeCount: (scene.camera.keyframes || []).length },
    lights: scene.lights,
    objectCount: scene.objects.length,
    objects,
    script: scene.script ? { enabled: scene.script.enabled, length: (scene.script.code || '').length, code: detailLevel === 'full' ? scene.script.code : undefined } : null,
    lastPreview,
    lastVideo,
    exports: (meta.exports || []).slice(-5).map((e) => ({ version: e.version, format: e.format, url: toMediaUrl(projectId, e.file), file: e.file, createdAt: e.createdAt })),
    commandLog: detailLevel === 'minimal' ? undefined : (meta.commandLog || []).slice(-8),
    nextStep: nextStepAdvice(meta),
  };
}
