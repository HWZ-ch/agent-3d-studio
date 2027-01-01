import { z } from 'zod';

export const idSchema = z.string().regex(/^[A-Za-z0-9_-]{1,64}$/, 'id must be 1-64 chars of letters, digits, _ or -');
export const vec3Schema = z.tuple([z.number().finite(), z.number().finite(), z.number().finite()]);
export const colorSchema = z.union([
  z.string().regex(/^#[0-9a-fA-F]{6}$/, 'color hex must look like #RRGGBB'),
  z.tuple([
    z.number().min(0).max(1),
    z.number().min(0).max(1),
    z.number().min(0).max(1),
  ]),
]);

export const materialSchema = z.object({
  color: colorSchema.optional(),
  metallic: z.number().min(0).max(1).optional(),
  roughness: z.number().min(0.02).max(1).optional(),
  specular: z.number().min(0).max(1).optional(),
  transmission: z.number().min(0).max(1).optional(),
  ior: z.number().min(1).max(3).optional(),
  alpha: z.number().min(0).max(1).optional(),
  emission: colorSchema.optional(),
  emissionStrength: z.number().min(0).max(100).optional(),
}).strict();

export const modifierSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('bevel'),
    width: z.number().min(0.0001).max(10),
    segments: z.number().int().min(1).max(16).optional(),
  }).strict(),
  z.object({
    type: z.literal('array'),
    count: z.number().int().min(1).max(200),
    offset: vec3Schema,
  }).strict(),
  z.object({
    type: z.literal('mirror'),
    axis: z.tuple([z.boolean(), z.boolean(), z.boolean()]).optional(),
    useClip: z.boolean().optional(),
  }).strict(),
  z.object({
    type: z.literal('boolean'),
    operation: z.enum(['DIFFERENCE', 'UNION', 'INTERSECT']),
    target: idSchema,
  }).strict(),
  z.object({
    type: z.literal('solidify'),
    thickness: z.number().min(0.0001).max(10),
    offset: z.number().min(-1).max(1).optional(),
  }).strict(),
  z.object({
    type: z.literal('subsurf'),
    levels: z.number().int().min(1).max(4).optional(),
  }).strict(),
  z.object({
    type: z.literal('wireframe'),
    thickness: z.number().min(0.001).max(1),
  }).strict(),
]);

export const objectTypeSchema = z.enum([
  'box', 'sphere', 'ico_sphere', 'cylinder', 'cone', 'torus', 'plane',
  'lathe', 'curve_tube', 'text', 'mesh', 'import',
]);

export const keyframeSchema = z.object({
  frame: z.number().int().min(1).max(100000),
  location: vec3Schema.optional(),
  rotation: vec3Schema.optional(),
  scale: vec3Schema.optional(),
  interpolation: z.enum(['BEZIER', 'LINEAR', 'CONSTANT']).optional(),
}).strict();

export const objectSpecSchema = z.object({
  id: idSchema,
  name: z.string().max(120).optional(),
  type: objectTypeSchema,
  group: z.string().max(64).optional(),
  location: vec3Schema.optional(),
  rotation: vec3Schema.optional(),
  scale: vec3Schema.optional(),
  params: z.record(z.any()).optional(),
  material: materialSchema.optional(),
  bevel: z.object({ width: z.number().min(0.0001).max(10), segments: z.number().int().min(1).max(16).optional() }).strict().optional(),
  modifiers: z.array(modifierSchema).max(30).optional(),
  smooth: z.boolean().optional(),
  parent: idSchema.optional(),
  helper: z.boolean().optional(),
  visible: z.boolean().optional(),
  grounded: z.boolean().optional(),
  fitSize: z.number().min(0.001).max(1000).optional(),
  interpolation: z.enum(['BEZIER', 'LINEAR', 'CONSTANT']).optional(),
  keyframes: z.array(keyframeSchema).max(2000).optional(),
}).strict();

export const lightSchema = z.object({
  id: idSchema,
  type: z.enum(['AREA', 'POINT', 'SUN', 'SPOT']).optional(),
  location: vec3Schema.optional(),
  target: vec3Schema.optional(),
  rotation: vec3Schema.optional(),
  energy: z.number().min(0).max(1000000).optional(),
  color: colorSchema.optional(),
  size: z.number().min(0.05).max(100).optional(),
  spotSize: z.number().min(1).max(179).optional(),
  spotBlend: z.number().min(0).max(1).optional(),
}).strict();

export const cameraKeyframeSchema = z.object({
  frame: z.number().int().min(1).max(100000),
  location: vec3Schema.optional(),
  target: vec3Schema.optional(),
  lens: z.number().min(5).max(300).optional(),
  interpolation: z.enum(['BEZIER', 'LINEAR', 'CONSTANT']).optional(),
}).strict();

export const cameraSchema = z.object({
  location: vec3Schema.optional(),
  target: vec3Schema.optional(),
  lens: z.number().min(5).max(300).optional(),
  ortho: z.boolean().optional(),
  orthoScale: z.number().min(0.1).max(200).optional(),
  clipStart: z.number().min(0.001).max(10).optional(),
  clipEnd: z.number().min(10).max(10000).optional(),
  dof: z.boolean().optional(),
  fstop: z.number().min(0.5).max(64).optional(),
  keyframes: z.array(cameraKeyframeSchema).max(2000).optional(),
  interpolation: z.enum(['BEZIER', 'LINEAR', 'CONSTANT']).optional(),
}).strict();

export const sceneSchema = z.object({
  schemaVersion: z.literal(1).optional(),
  name: z.string().min(1).max(120),
  fps: z.number().int().min(1).max(120).optional(),
  duration: z.number().min(0.25).max(120).optional(),
  resolution: z.object({
    width: z.number().int().min(64).max(4096),
    height: z.number().int().min(64).max(4096),
  }).strict().optional(),
  render: z.object({
    engine: z.enum(['eevee', 'cycles']).optional(),
    samples: z.number().int().min(1).max(1024).optional(),
    previewSamples: z.number().int().min(1).max(512).optional(),
    denoise: z.boolean().optional(),
    transparent: z.boolean().optional(),
    exposure: z.number().min(-10).max(10).optional(),
    crf: z.number().int().min(10).max(40).optional(),
  }).strict().optional(),
  world: z.object({
    color: colorSchema.optional(),
    strength: z.number().min(0).max(20).optional(),
  }).strict().optional(),
  ground: z.object({
    enabled: z.boolean().optional(),
    size: z.number().min(1).max(1000).optional(),
    z: z.number().min(-100).max(100).optional(),
    color: colorSchema.optional(),
    roughness: z.number().min(0.02).max(1).optional(),
  }).strict().optional(),
  camera: cameraSchema.optional(),
  lights: z.array(lightSchema).max(50).optional(),
  objects: z.array(objectSpecSchema).max(1000),
  script: z.object({
    enabled: z.boolean(),
    code: z.string().max(50000),
  }).strict().optional(),
  metadata: z.object({
    template: z.string().optional(),
    notes: z.string().max(2000).optional(),
    preset: z.record(z.any()).optional(),
  }).passthrough().optional(),
}).strict();

export const commandSchema = z.discriminatedUnion('op', [
  z.object({
    op: z.literal('scene.update'),
    patch: z.object({
      name: z.string().min(1).max(120).optional(),
      fps: z.number().int().min(1).max(120).optional(),
      duration: z.number().min(0.25).max(120).optional(),
      resolution: z.object({ width: z.number().int().min(64).max(4096), height: z.number().int().min(64).max(4096) }).strict().optional(),
      render: sceneSchema.shape.render.unwrap().optional(),
      world: sceneSchema.shape.world.unwrap().optional(),
      ground: sceneSchema.shape.ground.unwrap().optional(),
      camera: cameraSchema.partial().optional(),
      metadata: sceneSchema.shape.metadata.unwrap().optional(),
    }).strict(),
  }).strict(),
  z.object({ op: z.literal('object.add'), object: objectSpecSchema }).strict(),
  z.object({
    op: z.literal('object.update'),
    id: idSchema,
    patch: objectSpecSchema.omit({ id: true }).partial().strict(),
  }).strict(),
  z.object({
    op: z.literal('object.remove'),
    id: idSchema.optional(),
    ids: z.array(idSchema).optional(),
    group: z.string().optional(),
  }).strict(),
  z.object({
    op: z.literal('object.duplicate'),
    id: idSchema,
    count: z.number().int().min(1).max(100).optional(),
    offset: vec3Schema.optional(),
    placements: z.array(z.object({ id: idSchema.optional(), location: vec3Schema.optional(), rotation: vec3Schema.optional(), scale: vec3Schema.optional() }).strict()).optional(),
  }).strict(),
  z.object({
    op: z.literal('object.transform'),
    selector: selectorSchema(),
    set: z.object({ location: vec3Schema.optional(), rotation: vec3Schema.optional(), scale: vec3Schema.optional() }).strict().optional(),
    translate: vec3Schema.optional(),
    rotate: vec3Schema.optional(),
    scaleBy: vec3Schema.optional(),
  }).strict(),
  z.object({
    op: z.literal('object.material'),
    selector: selectorSchema(),
    material: materialSchema,
  }).strict(),
  z.object({ op: z.literal('object.modifier.add'), id: idSchema, modifier: modifierSchema, index: z.number().int().min(0).optional() }).strict(),
  z.object({ op: z.literal('object.modifier.remove'), id: idSchema, index: z.number().int().min(0).optional(), type: z.string().optional() }).strict(),
  z.object({
    op: z.literal('keyframes.set'),
    target: z.string().min(1),
    keyframes: z.array(z.union([keyframeSchema, cameraKeyframeSchema])).min(1),
    mode: z.enum(['replace', 'merge']).optional(),
  }).strict(),
  z.object({ op: z.literal('keyframes.clear'), target: z.string().min(1) }).strict(),
  z.object({
    op: z.literal('animate.preset'),
    preset: z.enum(['camera.orbit', 'camera.dolly', 'object.move', 'object.spin', 'object.scale', 'explode']),
    params: z.record(z.any()),
  }).strict(),
  z.object({ op: z.literal('light.add'), light: lightSchema }).strict(),
  z.object({ op: z.literal('light.update'), id: idSchema, patch: lightSchema.omit({ id: true }).partial().strict() }).strict(),
  z.object({ op: z.literal('light.remove'), id: idSchema }).strict(),
  z.object({ op: z.literal('scene.set_script'), code: z.string().max(50000), enabled: z.boolean().optional() }).strict(),
  z.object({ op: z.literal('scene.clear_script') }).strict(),
]);

function selectorSchema() {
  return z.object({
    id: idSchema.optional(),
    ids: z.array(idSchema).max(500).optional(),
    group: z.string().max(64).optional(),
  }).strict();
}

export const selectorObjectSchema = selectorSchema();
