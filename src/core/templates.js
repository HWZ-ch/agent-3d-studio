function studioBase(name) {
  return {
    schemaVersion: 1,
    name,
    fps: 24,
    duration: 4,
    resolution: { width: 960, height: 540 },
    render: {
      engine: 'cycles',
      samples: 24,
      previewSamples: 12,
      denoise: true,
      transparent: false,
      exposure: 0,
      crf: 20,
    },
    world: { color: '#20242B', strength: 0.35 },
    ground: { enabled: true, size: 40, z: 0, color: '#2B3038', roughness: 0.6 },
    camera: {
      location: [6.2, -6.8, 4.4],
      target: [0, 0, 1.1],
      lens: 52,
      ortho: false,
      clipStart: 0.05,
      clipEnd: 300,
      dof: false,
      fstop: 3.2,
      keyframes: [],
    },
    lights: [
      { id: 'key_light', type: 'AREA', location: [4.5, -4.5, 6.5], target: [0, 0, 1], energy: 1100, color: '#FFF4E6', size: 4.5 },
      { id: 'fill_light', type: 'AREA', location: [-4.5, -2.5, 4], target: [0, 0, 1], energy: 650, color: '#E4EEFF', size: 5 },
      { id: 'rim_light', type: 'AREA', location: [1.5, 4.5, 5.5], target: [0, 0, 1.2], energy: 1300, color: '#FFFFFF', size: 3.5 },
    ],
    objects: [],
    metadata: { notes: 'Coordinates: Blender Z-up, meters, rotation in degrees.' },
  };
}

export function getTemplateSummaries() {
  return [
    { id: 'blank_studio', name: '空白摄影棚', description: '三点布光、地面、相机已就绪，适合从零建模或导入产品模型。', objects: 0 },
    { id: 'product_studio', name: '产品展示示例', description: '带圆角机身、金属装饰环、发光灯带和底座的示例产品，可直接改参数或替换。', objects: 5 },
    { id: 'exploded_demo', name: '分层爆炸拆解示例', description: '五层设备组件 + 前段悬停、爆炸展开、后段合拢与镜头环绕动画。', objects: 9 },
  ];
}

export function createTemplateScene(template = 'product_studio') {
  if (template === 'blank_studio') {
    const scene = studioBase('空白摄影棚');
    scene.metadata.template = 'blank_studio';
    return scene;
  }

  if (template === 'exploded_demo') {
    const scene = studioBase('分层爆炸拆解示例');
    scene.duration = 5;
    scene.camera.location = [7.6, -8.2, 5.4];
    scene.camera.target = [0, 0, 1.5];
    scene.metadata.template = 'exploded_demo';
    scene.objects = [
      {
        id: 'layer_base', name: '底壳', type: 'box', group: 'layers',
        location: [0, 0, 0.18], params: { size: [3.4, 2.4, 0.3] },
        bevel: { width: 0.08, segments: 4 }, material: { color: '#26303B', metallic: 0.65, roughness: 0.3 },
      },
      {
        id: 'layer_battery', name: '电池模组', type: 'box', group: 'layers',
        location: [0, 0, 0.58], params: { size: [2.7, 1.8, 0.42] },
        bevel: { width: 0.06, segments: 3 }, material: { color: '#3A8D7D', metallic: 0.15, roughness: 0.42 },
      },
      {
        id: 'layer_board', name: '主板', type: 'box', group: 'layers',
        location: [0, 0, 1.02], params: { size: [3.0, 2.0, 0.14] },
        bevel: { width: 0.03, segments: 2 }, material: { color: '#1F5B43', metallic: 0.25, roughness: 0.45 },
      },
      {
        id: 'chip_a', name: '主芯片', type: 'box', parent: 'layer_board',
        location: [-0.55, 0.15, 0.17], params: { size: [0.65, 0.65, 0.2] },
        bevel: { width: 0.02, segments: 2 }, material: { color: '#181B20', metallic: 0.4, roughness: 0.35 },
      },
      {
        id: 'layer_frame', name: '中框', type: 'box', group: 'layers',
        location: [0, 0, 1.45], params: { size: [3.5, 2.5, 0.26] },
        bevel: { width: 0.08, segments: 4 }, material: { color: '#B8C2CC', metallic: 0.9, roughness: 0.25 },
      },
      {
        id: 'layer_cover', name: '上盖', type: 'box', group: 'layers',
        location: [0, 0, 1.88], params: { size: [3.4, 2.4, 0.28] },
        bevel: { width: 0.1, segments: 5 }, material: { color: '#D97745', metallic: 0.25, roughness: 0.3 },
      },
    ];
    // Pre-build a clean exploded animation using the same engine as presets.
    return scene;
  }

  if (template !== 'product_studio') throw new Error(`Unknown template: ${template}`);

  const scene = studioBase('产品展示示例');
  scene.metadata.template = 'product_studio';
  scene.objects = [
    {
      id: 'pedestal', name: '展示台', type: 'cylinder',
      location: [0, 0, 0.12], params: { radius: 2.25, depth: 0.24, vertices: 96 },
      bevel: { width: 0.04, segments: 3 }, smooth: true,
      material: { color: '#1D2128', metallic: 0.2, roughness: 0.35 },
    },
    {
      id: 'speaker_body', name: '圆角机身', type: 'box', group: 'hero',
      location: [0, 0, 1.74], params: { size: [2.2, 1.25, 3.0] },
      bevel: { width: 0.24, segments: 8 }, smooth: true,
      material: { color: '#D97745', metallic: 0.08, roughness: 0.32 },
    },
    {
      id: 'grille', name: '扬声器网罩', type: 'cylinder', group: 'front_parts',
      location: [0, -0.63, 1.84], rotation: [90, 0, 0], params: { radius: 0.82, depth: 0.1, vertices: 96 },
      bevel: { width: 0.025, segments: 3 }, smooth: true,
      material: { color: '#232830', metallic: 0.55, roughness: 0.38 },
    },
    {
      id: 'accent_ring', name: '金属装饰环', type: 'torus', group: 'front_parts',
      location: [0, -0.7, 1.84], rotation: [90, 0, 0], params: { majorRadius: 0.86, minorRadius: 0.045 },
      smooth: true, material: { color: '#D7B57A', metallic: 1, roughness: 0.22 },
    },
    {
      id: 'led_bar', name: '状态灯带', type: 'box', group: 'front_parts',
      location: [0, -0.635, 0.77], params: { size: [0.62, 0.04, 0.055] },
      bevel: { width: 0.02, segments: 4 }, material: { color: '#7BE0D6', emission: '#5EEAD4', emissionStrength: 3.5, roughness: 0.2 },
    },
  ];
  scene.camera.target = [0, 0, 1.5];
  scene.camera.location = [5.8, -7.2, 4.3];
  return scene;
}
