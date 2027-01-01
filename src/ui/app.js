const $ = (id) => document.getElementById(id);

const state = {
  health: null,
  templates: [],
  scenes: [],
  viewingId: null,
  activeId: null,
  compact: null,
  sceneRaw: null,
  assets: [],
  jobs: [],
  tab: 'preview',
  selectedPreviewIdx: 0,
  selectedObjectId: null,
  filter: '',
  integration: null,
  prevJobStatus: new Map(),
  notifiedJobs: new Set(),
};

let pollTimer = null;
let toastTimer = null;

function esc(v) {
  return String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

async function api(path, options = {}) {
  const init = { method: options.method || 'GET', headers: {} };
  if (options.body !== undefined) {
    if (options.body instanceof Blob || options.body instanceof ArrayBuffer) {
      init.body = options.body;
    } else {
      init.headers['Content-Type'] = 'application/json';
      init.body = JSON.stringify(options.body);
    }
  }
  const res = await fetch(path, init);
  const text = await res.text();
  let data = {};
  try { data = text ? JSON.parse(text) : {}; } catch { data = { error: text }; }
  if (!res.ok || data.error) {
    const err = new Error(data.error || `HTTP ${res.status}`);
    err.code = data.code;
    err.details = data.details;
    throw err;
  }
  return data;
}

function toast(message, ms = 3400) {
  const el = $('toast');
  el.textContent = message;
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), ms);
}

function setHtml(el, html) {
  if (el._lastHtml === html) return false;
  el._lastHtml = html;
  el.innerHTML = html;
  return true;
}

function reviewLabel(status) {
  return ({
    draft: ['草稿 · 待渲染预览', 'neutral'],
    preview_ready: ['预览已出 · 待确认', 'warn'],
    approved: ['已确认 · 可渲染视频', 'ok'],
    changes_requested: ['退回修改 · 需调整后重审', 'danger'],
  })[status] || [status, 'neutral'];
}

function statusName(status) {
  return ({ queued: '排队中', running: '运行中', succeeded: '已完成', failed: '失败', canceled: '已取消' })[status] || status;
}

function colorCss(c) {
  if (typeof c === 'string' && c.startsWith('#')) return c;
  if (Array.isArray(c)) return `rgb(${c.slice(0, 3).map((x) => Math.round(Math.max(0, Math.min(1, x)) * 255)).join(',')})`;
  return '#B8BCC4';
}

function currentFrameEnd() {
  if (!state.compact) return 96;
  return state.compact.frameEnd || Math.round(state.compact.fps * state.compact.duration);
}

async function bootstrap() {
  try {
    const templates = await api('/api/templates');
    state.templates = templates.templates;
  } catch (err) {
    toast(`连接本地服务失败：${err.message}`, 8000);
  }
  const urlProject = new URLSearchParams(location.search).get('project');
  if (urlProject) state.viewingId = urlProject;
  await poll(true);
  setInterval(() => poll(false), 1800);
}

async function poll(initial = false) {
  try {
    const [health, projectsRes] = await Promise.all([api('/api/health'), api('/api/projects')]);
    state.health = health;
    state.scenes = projectsRes.projects;
    state.activeId = projectsRes.activeProjectId;

    if (!state.scenes.length && initial) {
      const created = await api('/api/projects', { method: 'POST', body: { name: '产品展示示例', template: 'product_studio' } });
      state.viewingId = created.compact.projectId;
      state.activeId = created.compact.projectId;
      const listAgain = await api('/api/projects');
      state.scenes = listAgain.projects;
    }

    if (!state.viewingId || !state.scenes.some((s) => s.id === state.viewingId)) {
      state.viewingId = state.activeId || state.scenes[0]?.id || null;
    }

    const prevStatus = new Map(state.jobs.map((j) => [j.id, j.status]));
    if (state.viewingId) {
      const [detailRes, jobsRes] = await Promise.all([
        api(`/api/projects/${encodeURIComponent(state.viewingId)}?detail=normal`),
        api(`/api/jobs?projectId=${encodeURIComponent(state.viewingId)}&limit=15`),
      ]);
      state.compact = detailRes.compact;
      state.sceneRaw = detailRes.detail.scene;
      state.assets = detailRes.assets || [];
      state.jobs = jobsRes.jobs;
    } else {
      state.compact = null;
      state.sceneRaw = null;
      state.jobs = [];
    }

    for (const j of state.jobs) {
      const before = prevStatus.get(j.id) || state.prevJobStatus.get(j.id);
      if (before && before !== j.status && ['succeeded', 'failed', 'canceled'].includes(j.status) && !state.notifiedJobs.has(j.id)) {
        state.notifiedJobs.add(j.id);
        if (j.status === 'succeeded') {
          if (j.type === 'preview') { state.tab = 'preview'; state.selectedPreviewIdx = 0; }
          if (j.type === 'video') state.tab = 'video';
          toast(`${j.title} 完成`);
          if (j.projectId === state.viewingId) {
            const fresh = await api(`/api/projects/${encodeURIComponent(state.viewingId)}?detail=normal`);
            state.compact = fresh.compact;
            state.sceneRaw = fresh.detail.scene;
          }
        } else if (j.status === 'failed') {
          toast(`${j.title} 失败：${(j.error || '').slice(0, 120)}`, 6500);
        }
      }
      state.prevJobStatus.set(j.id, j.status);
    }

    render();
  } catch (err) {
    $('runtime-pill').className = 'pill danger';
    $('runtime-pill').textContent = '本地服务连接中断';
    if (initial) console.error(err);
  }
}

function render() {
  renderRuntime();
  renderSceneList();
  renderTemplates();
  renderStage();
  renderReview();
  renderJobs();
  renderInspector();
  renderObjects();
}

function renderRuntime() {
  const rt = state.health?.runtime;
  const pill = $('runtime-pill');
  if (!rt) return;
  if (rt.blenderReady && rt.ffmpegReady) {
    pill.className = 'pill ok';
    pill.textContent = `Blender ${rt.blenderVersion || ''} · FFmpeg 就绪`;
  } else {
    pill.className = 'pill warn';
    pill.textContent = '运行环境未就绪（运行 npm run setup）';
  }
  const activeJobs = state.jobs.filter((j) => j.status === 'running' || j.status === 'queued');
  const q = $('queue-pill');
  q.className = activeJobs.length ? 'pill warn' : 'pill neutral';
  q.textContent = activeJobs.length ? `任务进行中 ${activeJobs.length} 个` : '队列空闲';
  $('footer-info').textContent = state.compact
    ? `当前查看：${state.compact.name} · v${state.compact.version} · ${state.compact.objectCount} 个物体`
    : '本地运行 · 数据保存在项目 data/ 目录';
}

function renderSceneList() {
  $('scene-count').textContent = `${state.scenes.length} 个`;
  const html = state.scenes.map((s) => {
    const selected = s.id === state.viewingId;
    const isAgent = s.id === state.activeId;
    return `<div class="scene-item ${selected ? 'selected' : ''}" data-scene-id="${esc(s.id)}" tabindex="0" role="button">
      <div class="scene-item-top">
        <span class="scene-dot ${esc(s.reviewStatus)}"></span>
        <span class="scene-name">${esc(s.name)}</span>
        ${isAgent ? '<span class="agent-tag">Agent</span>' : ''}
      </div>
      <div class="scene-item-meta"><span>v${s.currentVersion} · ${s.objectCount} 物体</span><span>${s.id.slice(-4)}</span></div>
    </div>`;
  }).join('') || '<div class="empty-small">暂无场景</div>';
  setHtml($('scene-list'), html);
}

function renderTemplates() {
  const html = state.templates.map((t) => `<div class="template-card">
    <div class="template-card-top">
      <strong>${esc(t.name)}</strong>
      <button class="btn text small-btn" data-template="${esc(t.id)}" type="button">创建</button>
    </div>
    <p>${esc(t.description)}</p>
  </div>`).join('');
  setHtml($('template-list'), html);
}

function setTab(tab) {
  state.tab = tab;
  document.querySelectorAll('.tab').forEach((b) => {
    const active = b.dataset.tab === tab;
    b.classList.toggle('active', active);
    b.setAttribute('aria-selected', active ? 'true' : 'false');
  });
  renderStage();
}

function renderStage() {
  const c = state.compact;
  const img = $('preview-image');
  const video = $('preview-video');
  const empty = $('viewport-empty');
  const files = $('files-view');
  const framePills = $('frame-pills');
  const meta = $('stage-meta');

  if (!c) {
    img.hidden = true; video.hidden = true; files.hidden = true; empty.hidden = false;
    $('empty-title').textContent = '暂无场景';
    $('empty-desc').textContent = '点击右上角「新建场景」开始。';
    return;
  }

  const previews = c.lastPreview && c.lastPreview.version === c.version ? c.lastPreview : null;
  const frames = previews?.frames || [];
  if (state.selectedPreviewIdx >= Math.max(1, frames.length)) state.selectedPreviewIdx = 0;

  if (state.tab === 'preview') {
    setHtml(framePills, previews ? frames.map((f, i) => `<button class="frame-pill ${i === state.selectedPreviewIdx ? 'active' : ''}" data-frame-idx="${i}" type="button">F${f}</button>`).join('') : '');
    meta.textContent = previews ? `v${c.lastPreview.version} · ${c.lastPreview.settings.width}×${c.lastPreview.settings.height} · ${c.lastPreview.settings.engine} ${c.lastPreview.settings.samples} samples` : `当前 v${c.version} · 尚未渲染此版本预览`;
    video.hidden = true;
    files.hidden = true;
    if (previews && previews.urls.length) {
      const url = previews.urls[Math.min(state.selectedPreviewIdx, previews.urls.length - 1)];
      img.hidden = false;
      if (img.getAttribute('src') !== url) img.src = url;
      empty.hidden = true;
    } else {
      img.hidden = true;
      empty.hidden = false;
      $('empty-title').textContent = c.lastPreview ? `场景已修改到 v${c.version}，旧预览是 v${c.lastPreview.version}` : '还没有当前版本的预览图';
      $('empty-desc').textContent = '渲染 3 个关键帧预览图，检查构图、材质与动画姿态后再确认出片。';
      $('btn-empty-preview').hidden = false;
    }
  } else if (state.tab === 'video') {
    setHtml(framePills, '');
    img.hidden = true; files.hidden = true;
    if (c.lastVideo) {
      video.hidden = false;
      const url = c.lastVideo.url;
      if (video.getAttribute('src') !== url) video.src = url;
      empty.hidden = true;
      meta.textContent = `v${c.lastVideo.version} · ${c.lastVideo.settings?.width || ''}×${c.lastVideo.settings?.height || ''} · ${c.lastVideo.settings?.engine || ''}`;
    } else {
      video.hidden = true;
      empty.hidden = false;
      $('empty-title').textContent = '还没有渲染 MP4';
      $('empty-desc').textContent = c.approvedVersion === c.version ? '当前版本已确认，点击「渲染正式 MP4」开始出片。' : '先出预览图并确认当前版本，再渲染正式 MP4。';
      $('btn-empty-preview').hidden = true;
    }
  } else {
    setHtml(framePills, '');
    img.hidden = true; video.hidden = true; empty.hidden = true; files.hidden = false;
    meta.textContent = '模型与工程导出';
    const items = [];
    for (const e of (c.exports || []).slice().reverse()) {
      items.push(`<div class="file-row"><div><strong>${esc(e.format.toUpperCase())}</strong> <span class="muted small mono">v${e.version} · ${new Date(e.createdAt).toLocaleString()}</span></div><a class="btn secondary" href="${esc(e.url)}" download>下载</a></div>`);
    }
    if (c.lastVideo?.file) items.push(`<div class="file-row"><div><strong>MP4 视频</strong> <span class="muted small">已生成成片</span></div><a class="btn secondary" href="${esc(c.lastVideo.url)}" download>下载</a></div>`);
    const html = items.join('') || '<div class="empty-small">还没有导出文件。使用右侧「导出模型」按钮导出 GLB / OBJ / STL / BLEND。</div>';
    setHtml(files, html);
  }
}

function renderReview() {
  const c = state.compact;
  const approveBtn = $('btn-approve');
  const setActiveBtn = $('btn-set-active');
  if (!c) {
    $('review-badge').textContent = '无场景';
    approveBtn.disabled = true;
    $('btn-request-changes').disabled = true;
    return;
  }
  const [label, tone] = reviewLabel(c.reviewStatus);
  const badge = $('review-badge');
  badge.className = `badge ${tone}`;
  badge.textContent = label;
  $('review-detail').textContent = `当前 v${c.version} · 最新 v${c.latestVersion} · 已确认版本 ${c.approvedVersion ? 'v' + c.approvedVersion : '无'}`;

  const noteBanner = $('review-note-banner');
  if (c.reviewStatus === 'changes_requested' && c.reviewNote) {
    noteBanner.hidden = false;
    noteBanner.textContent = `退回原因：${c.reviewNote}（Agent 调用 studio_get_scene 可读取）`;
  } else {
    noteBanner.hidden = true;
  }

  const hasCurrentPreview = c.lastPreview?.version === c.version;
  const alreadyApproved = c.approvedVersion === c.version;
  approveBtn.disabled = !hasCurrentPreview || alreadyApproved;
  approveBtn.textContent = alreadyApproved ? `已确认 v${c.version}` : '确认当前预览';
  approveBtn.title = !hasCurrentPreview ? '请先渲染当前版本的预览图' : alreadyApproved ? '当前版本已确认' : '确认后允许渲染正式 MP4';
  $('btn-request-changes').disabled = false;
  setActiveBtn.hidden = c.projectId === state.activeId;
}

function renderJobs() {
  const list = $('jobs-list');
  if (!state.jobs.length) {
    setHtml(list, '<div class="empty-small">暂无任务。点击「渲染预览图」开始。</div>');
    return;
  }
  const html = state.jobs.slice(0, 8).map((j) => {
    const pct = Math.round((j.progress || 0) * 100);
    const canCancel = j.status === 'running' || j.status === 'queued';
    const viewBtn = j.status === 'succeeded' && (j.type === 'video' || j.type === 'preview')
      ? `<button class="btn text small-btn" data-view-result="${j.type}" type="button">查看结果</button>` : '';
    return `<div class="job-item ${esc(j.status)}">
      <div class="job-top">
        <span class="job-title">${esc(j.title)}</span>
        <span class="job-stage">${statusName(j.status)} · ${pct}% · ${esc(j.stage)}</span>
        <span class="spacer"></span>
        ${viewBtn}
        ${canCancel ? `<button class="btn text small-btn" data-cancel-job="${esc(j.id)}" type="button">取消</button>` : ''}
      </div>
      <div class="progress-track"><div class="progress-bar" style="width:${Math.max(0, Math.min(100, pct))}%"></div></div>
      ${j.error ? `<div class="job-error">${esc(j.error.slice(0, 900))}</div>` : ''}
    </div>`;
  }).join('');
  setHtml(list, html);
}

function renderInspector() {
  const c = state.compact;
  const disabled = !c;
  for (const id of ['btn-render-preview', 'btn-render-video', 'btn-render-video-force', 'btn-apply-timing']) $(id).disabled = disabled;
  document.querySelectorAll('[data-export]').forEach((b) => { b.disabled = disabled; });
  if (!c) return;

  const engineSel = $('opt-engine');
  if (document.activeElement !== engineSel) engineSel.value = c.render?.engine || 'cycles';
  $('render-engine-tag').textContent = `${c.render?.engine || 'cycles'} · ${c.render?.samples || 24}spp`;
  const inputs = [
    ['opt-preview-samples', c.render?.previewSamples ?? 12],
    ['opt-video-samples', c.render?.samples ?? 24],
    ['opt-fps', c.fps],
    ['opt-duration', c.duration],
  ];
  for (const [id, val] of inputs) if (document.activeElement !== $(id)) $(id).value = val;

  const isApproved = c.approvedVersion === c.version;
  $('btn-render-video').disabled = !isApproved;
  $('video-hint').textContent = isApproved
    ? `已确认 v${c.version}，将渲染 ${Math.round(c.fps * c.duration)} 帧并编码 MP4。`
    : `预览确认按钮处于${c.lastPreview?.version === c.version ? '可点击' : '待出预览'}状态；确认 v${c.version} 后解锁正式 MP4。`;
  $('frame-count-hint').textContent = `预计 ${Math.max(1, Math.round(Number($('opt-fps').value || c.fps) * Number($('opt-duration').value || c.duration)))} 帧（场景当前 ${c.frameEnd} 帧）`;
}

function renderObjects() {
  const objs = state.compact?.objects || [];
  $('object-count').textContent = `${objs.length} 个`;
  const q = state.filter.trim().toLowerCase();
  const filtered = objs.filter((o) => !q || `${o.name || ''} ${o.id} ${o.type} ${o.group || ''}`.toLowerCase().includes(q));
  const html = filtered.map((o) => `<div class="object-row ${o.id === state.selectedObjectId ? 'selected' : ''}" data-obj-id="${esc(o.id)}" tabindex="0" role="button">
    <span class="obj-swatch" style="background:${esc(colorCss(o.material?.color))}"></span>
    <div class="obj-main">
      <div class="obj-name">${esc(o.name || o.id)}</div>
      <div class="obj-sub">${esc(o.type)} · ${esc(o.id)}${o.keyframeCount ? ` · ${o.keyframeCount}kf` : ''}</div>
    </div>
    <button class="obj-vis" data-toggle-vis="${esc(o.id)}" title="切换渲染可见性（生成新版本）" type="button">${o.visible === false ? '隐藏' : '显示'}</button>
  </div>`).join('') || '<div class="empty-small">无匹配物体</div>';
  setHtml($('object-list'), html);

  const detail = $('object-detail');
  const selected = objs.find((o) => o.id === state.selectedObjectId);
  if (!selected) { detail.hidden = true; detail._lastHtml = ''; return; }
  detail.hidden = false;
  const pos = selected.location.map((v) => Number(v.toFixed(2))).join(', ');
  const rot = selected.rotation.map((v) => Number(v.toFixed(1))).join(', ');
  setHtml(detail, `<div class="mono muted">位置 [${esc(pos)}] · 旋转 [${esc(rot)}]°</div>
    <pre>${esc(JSON.stringify({ id: selected.id, type: selected.type, params: selected.params, material: selected.material, modifiers: selected.modifiers }, null, 2))}</pre>`);
}

async function selectScene(id) {
  state.viewingId = id;
  state.selectedObjectId = null;
  state.selectedPreviewIdx = 0;
  const u = new URL(location.href);
  u.searchParams.set('project', id);
  history.replaceState({}, '', u);
  const r = await api(`/api/projects/${encodeURIComponent(id)}?detail=normal`);
  state.compact = r.compact;
  state.sceneRaw = r.detail.scene;
  state.jobs = (await api(`/api/jobs?projectId=${encodeURIComponent(id)}&limit=15`)).jobs;
  render();
}

async function createScene(name, template) {
  const r = await api('/api/projects', { method: 'POST', body: { name, template } });
  toast(`已创建「${r.compact.name}」并设为 Agent 当前场景`);
  await selectScene(r.compact.projectId);
  const list = await api('/api/projects');
  state.scenes = list.projects;
  state.activeId = list.activeProjectId;
  render();
}

async function submitPreview() {
  if (!state.compact) return toast('请先选择或创建场景');
  const end = currentFrameEnd();
  const frames = [...new Set([1, Math.max(1, Math.round(end / 2)), end])];
  const [width, height] = $('opt-preset').value.split('x').map(Number);
  try {
    const r = await api(`/api/projects/${encodeURIComponent(state.viewingId)}/preview`, {
      method: 'POST',
      body: {
        frames,
        width: Math.min(960, width),
        height: Math.min(540, height),
        samples: Number($('opt-preview-samples').value || 12),
        engine: $('opt-engine').value,
      },
    });
    state.jobs = (await api(`/api/jobs?projectId=${encodeURIComponent(state.viewingId)}&limit=15`)).jobs;
    state.tab = 'preview';
    toast(`已开始渲染预览 v${r.job.payload.version}（任务 ${r.job.id.slice(-4)}）`);
    render();
  } catch (err) {
    toast(`无法启动预览：${err.message}`, 6000);
  }
}

async function submitVideo(skipApproval = false) {
  const c = state.compact;
  if (!c) return toast('请先选择或创建场景');
  if (skipApproval && !window.confirm('确定跳过预览确认，直接按当前场景渲染完整 MP4 吗？')) return;
  const [width, height] = $('opt-preset').value.split('x').map(Number);
  try {
    const r = await api(`/api/projects/${encodeURIComponent(c.projectId)}/video`, {
      method: 'POST',
      body: {
        width, height,
        samples: Number($('opt-video-samples').value || 24),
        engine: $('opt-engine').value,
        skipApproval,
      },
    });
    state.jobs = (await api(`/api/jobs?projectId=${encodeURIComponent(c.projectId)}&limit=15`)).jobs;
    toast(`已开始渲染 MP4：共约 ${Math.round(c.fps * c.duration)} 帧，进度见下方任务列表`, 4500);
    render();
  } catch (err) {
    toast(err.message, 7000);
  }
}

async function uploadFiles(fileList) {
  const files = [...(fileList || [])];
  if (!files.length) return;
  if (!state.viewingId) return toast('请先创建场景再导入模型');
  const fit = Number($('import-fit-size').value || 2);
  for (const file of files) {
    $('upload-status').textContent = `正在上传 ${file.name}…`;
    try {
      const qs = new URLSearchParams({ name: file.name, fitSize: String(fit), grounded: 'true', add: 'true' });
      await api(`/api/projects/${encodeURIComponent(state.viewingId)}/assets?${qs}`, { method: 'PUT', body: file });
      $('upload-status').textContent = `已导入 ${file.name}，正在生成新版本预览…`;
      toast(`已导入模型 ${file.name}（v${state.compact?.version + 1 || '新版本'}），建议渲染预览图查看`);
      await poll(false);
    } catch (err) {
      $('upload-status').textContent = `导入失败：${err.message}`;
      toast(`导入失败：${err.message}`, 6000);
    }
  }
}

function openInfo(title, html) {
  $('info-title').textContent = title;
  $('info-dialog-content').innerHTML = html;
  $('info-dialog').showModal();
}

function showGuide() {
  openInfo('使用指南 · 让 AI 建模并出动画', `
    <div class="guide-steps">
      <div class="guide-step"><span class="step-num">1</span><div><h3>在 TRAE 对话里提需求，技能自动接管</h3><p>本目录已包含项目技能 <span class="mono">.trae/skills/agent-3d-studio</span>。在 TRAE 里打开本目录，直接说建模需求即可。若跨目录使用，点击右上角「MCP / 技能」粘贴 MCP 配置。</p></div></div>
      <div class="guide-step"><span class="step-num">2</span><div><h3>AI 用结构化命令建模，先出快速预览图</h3><p>AI 通过参数化几何体、车削轮廓、曲线管、布尔/阵列/倒角、导入 GLB/OBJ/STL、材质灯光来建模，并渲染 3 个关键帧。你可以直接看 AI 发的图，也可以在本页看。</p></div></div>
      <div class="guide-step"><span class="step-num">3</span><div><h3>你确认，或写下修改意见</h3><p>满意就点下方/上方「确认当前预览」；不满意就填修改意见点「退回修改」。意见会保存在场景里，AI 调用 <span class="mono">studio_get_scene</span> 即可读到并迭代。</p></div></div>
      <div class="guide-step"><span class="step-num">4</span><div><h3>渲染 3D 动画 MP4 并导出模型</h3><p>确认后解锁正式 MP4。Blender 逐帧渲染 PNG，FFmpeg 合成 H.264 MP4。模型可导出 GLB/OBJ/STL/BLEND。</p></div></div>
    </div>
    <h3 style="font-size:13px;margin:14px 0 6px;">可以直接复制给 TRAE 的示例指令</h3>
    <pre class="code-block">用 3D 建模技能帮我做一个护肤品瓶子产品展示：磨砂琥珀瓶身、金色瓶盖、白色标签，镜头环绕 180° 展示。先渲染 3 张预览图让我确认，不要直接出视频。</pre>
    <pre class="code-block">导入我桌面上的 product.glb，放到圆形展台上，做一个 4 秒的转台视频，先给我预览确认。</pre>
    <h3 style="font-size:13px;margin:14px 0 6px;">空间约定（避免 AI 摆错方向）</h3>
    <p class="hint" style="font-size:12.5px;">Blender 坐标系：<strong>Z 轴向上</strong>，单位米，旋转角度为<strong>度</strong>（XYZ 欧拉角）。相机位于 -Y 方向看向 +Y 时，物体正面朝 -Y；文字默认平躺在 XY 平面，设旋转 <span class="mono">[90,0,0]</span> 可立起面向 -Y。默认 Cycles CPU + OIDN 降噪（本机实测比 EEVEE 启动快得多）。</p>
  `);
}

async function showIntegration() {
  if (!state.integration) state.integration = await api('/api/integration');
  const info = state.integration;
  const jsonText = JSON.stringify(info.mcpConfig, null, 2);
  openInfo('接入 TRAE / 通用 Agent', `
    <h3 style="font-size:14px;margin:0 0 6px;">方式 A：MCP 工具（推荐，AI 可直接看到预览图）</h3>
    <p class="hint" style="font-size:12.5px;margin-top:0;">在 TRAE 设置里找到 MCP 配置（编辑 <span class="mono">mcp.json</span>），把下面这段合并到 <span class="mono">mcpServers</span> 中并保存。保存后会出现 <span class="mono">studio_*</span> 工具；无需手动先启动网页服务，MCP 会自动拉起本地后台。</p>
    <pre class="code-block" id="mcp-json-pre">${esc(jsonText)}</pre>
    <button class="btn secondary" id="btn-copy-mcp" type="button">复制 MCP 配置</button>
    <hr style="border:0;border-top:1px solid var(--line);margin:18px 0;">
    <h3 style="font-size:14px;margin:0 0 6px;">方式 B：通用技能包（TRAE / Claude Code / Codex 等通用）</h3>
    <p class="hint" style="font-size:12.5px;">通用技能源目录：<span class="mono">skills/agent-3d-studio</span>（当前工作区已同步到 <span class="mono">${esc(info.skillPath)}</span>）。<br>
    若要在其他项目或全局使用，在软件目录的终端运行（<span class="mono">trae-cn</span> 也可换成 <span class="mono">trae</span>、<span class="mono">claude</span>、<span class="mono">codex</span>、<span class="mono">cursor</span>）：</p>
    <pre class="code-block">cd "${esc(info.home)}"
npm run install:skill -- --client trae-cn --global --force</pre>
    <p class="hint" style="font-size:12.5px;">技能内置跨平台 CLI 包装脚本（scripts/studio.mjs），即使没有配置 MCP，也能通过命令行驱动建模、渲染、确认与导出。</p>
  `);
  $('btn-copy-mcp')?.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(jsonText);
      toast('MCP 配置已复制到剪贴板');
    } catch {
      toast('复制失败，请手动选中代码块复制');
    }
  });
}

// Event delegation
document.addEventListener('click', async (e) => {
  const target = e.target.closest('button, [data-scene-id], [data-obj-id]');
  if (!target) return;

  if (target.dataset.tab) return setTab(target.dataset.tab);
  if (target.dataset.frameIdx !== undefined) { state.selectedPreviewIdx = Number(target.dataset.frameIdx); return renderStage(); }
  if (target.dataset.template) {
    const t = state.templates.find((x) => x.id === target.dataset.template);
    await createScene(t ? t.name : target.dataset.template, target.dataset.template);
    return;
  }
  if (target.dataset.sceneId) { await selectScene(target.dataset.sceneId); return; }
  if (target.dataset.cancelJob) {
    await api(`/api/jobs/${encodeURIComponent(target.dataset.cancelJob)}/cancel`, { method: 'POST', body: {} });
    toast('已请求取消任务');
    await poll(false);
    return;
  }
  if (target.dataset.viewResult) {
    setTab(target.dataset.viewResult === 'video' ? 'video' : 'preview');
    return;
  }
  if (target.dataset.export) {
    try {
      toast(`正在导出 ${target.dataset.export.toUpperCase()}…`);
      const r = await api(`/api/projects/${encodeURIComponent(state.viewingId)}/export`, { method: 'POST', body: { format: target.dataset.export, waitMs: 120000 } });
      if (r.job.status === 'succeeded') {
        state.tab = 'files';
        await poll(false);
        toast(`${target.dataset.export.toUpperCase()} 导出成功`);
      } else {
        toast(`导出未完成：${r.job.error || r.job.status}`, 6000);
      }
    } catch (err) { toast(`导出失败：${err.message}`, 6000); }
    return;
  }
  if (target.dataset.toggleVis) {
    e.stopPropagation();
    const obj = state.compact.objects.find((o) => o.id === target.dataset.toggleVis);
    if (!obj) return;
    await api(`/api/projects/${encodeURIComponent(state.viewingId)}/commands`, {
      method: 'POST',
      body: { commands: [{ op: 'object.update', id: obj.id, patch: { visible: obj.visible === false } }], source: 'ui', note: `${obj.id} 可见性切换` },
    });
    toast('已切换物体可见性并生成新版本，重新渲染预览即可看到变化');
    await poll(false);
    return;
  }
  if (target.dataset.objId) {
    state.selectedObjectId = state.selectedObjectId === target.dataset.objId ? null : target.dataset.objId;
    renderObjects();
  }
});

$('scene-list').addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && e.target.dataset?.sceneId) selectScene(e.target.dataset.sceneId);
});
$('object-list').addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && e.target.dataset?.objId) { state.selectedObjectId = e.target.dataset.objId; renderObjects(); }
});

$('btn-new-top').addEventListener('click', () => {
  const c = state.compact;
  $('new-name').value = c ? `${c.name} 副本` : '我的产品展示';
  $('new-dialog').showModal();
});
$('new-form').addEventListener('submit', async (e) => {
  if (e.submitter?.value === 'cancel') return;
  e.preventDefault();
  const name = $('new-name').value.trim();
  if (!name) return;
  $('new-dialog').close();
  await createScene(name, $('new-template').value);
});

$('btn-guide').addEventListener('click', showGuide);
$('btn-mcp').addEventListener('click', () => showIntegration().catch((e) => toast(e.message)));
$('btn-close-info').addEventListener('click', () => $('info-dialog').close());
$('btn-refresh-jobs').addEventListener('click', () => poll(false));
$('btn-render-preview').addEventListener('click', submitPreview);
$('btn-empty-preview').addEventListener('click', submitPreview);
$('btn-render-video').addEventListener('click', () => submitVideo(false));
$('btn-render-video-force').addEventListener('click', () => submitVideo(true));

$('btn-approve').addEventListener('click', async () => {
  try {
    await api(`/api/projects/${encodeURIComponent(state.viewingId)}/approve`, { method: 'POST', body: {} });
    toast(`已确认 v${state.compact.version}，现在可以渲染正式 MP4`);
    await poll(false);
  } catch (err) { toast(err.message, 6000); }
});

$('btn-request-changes').addEventListener('click', async () => {
  const note = $('feedback-input').value.trim();
  if (!note) return toast('请先在输入框写下具体修改意见');
  try {
    await api(`/api/projects/${encodeURIComponent(state.viewingId)}/request-changes`, { method: 'POST', body: { note } });
    $('feedback-input').value = '';
    toast('已退回并记录修改意见。在 TRAE 里告诉 Agent「看一下预览台的修改意见并修改」即可继续。', 5500);
    await poll(false);
  } catch (err) { toast(err.message, 6000); }
});

$('btn-set-active').addEventListener('click', async () => {
  await api(`/api/projects/${encodeURIComponent(state.viewingId)}/activate`, { method: 'POST', body: {} });
  toast('已设为 Agent 当前场景');
  await poll(false);
});

$('btn-apply-timing').addEventListener('click', async () => {
  const fps = Number($('opt-fps').value);
  const duration = Number($('opt-duration').value);
  if (!(fps >= 1 && fps <= 120 && duration >= 0.25 && duration <= 60)) return toast('帧率或时长超出允许范围');
  await api(`/api/projects/${encodeURIComponent(state.viewingId)}/commands`, {
    method: 'POST', body: { commands: [{ op: 'scene.update', patch: { fps, duration } }], source: 'ui', note: `调整帧率 ${fps} / 时长 ${duration}s` },
  });
  toast('已保存为新版本。注意：已有关键帧的帧号不变，请检查动画范围或重新应用动画预设。', 5000);
  await poll(false);
});

$('opt-fps').addEventListener('input', renderInspector);
$('opt-duration').addEventListener('input', renderInspector);
$('object-filter').addEventListener('input', (e) => { state.filter = e.target.value; renderObjects(); });

const dz = $('dropzone');
dz.addEventListener('click', () => $('file-input').click());
dz.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); $('file-input').click(); } });
$('file-input').addEventListener('change', (e) => { uploadFiles(e.target.files); e.target.value = ''; });
dz.addEventListener('dragover', (e) => { e.preventDefault(); dz.classList.add('dragover'); });
dz.addEventListener('dragleave', () => dz.classList.remove('dragover'));
dz.addEventListener('drop', (e) => { e.preventDefault(); dz.classList.remove('dragover'); uploadFiles(e.dataTransfer.files); });

bootstrap();
