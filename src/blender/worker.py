import bpy
import bmesh
import mathutils
import math
import json
import os
import sys
import traceback
import random
import itertools
import functools
import collections
from mathutils import Vector, Matrix, Euler


class UserInputError(Exception):
    pass


def call_op(op, **kwargs):
    try:
        keys = set(op.get_rna_type().properties.keys()) - {'rna_type'}
        filtered = {k: v for k, v in kwargs.items() if k in keys}
    except Exception:
        filtered = kwargs
    return op(**filtered)


def srgb_to_linear(c):
    return c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4


def to_linear_rgba(color, alpha=1.0):
    if color is None:
        return (0.72, 0.74, 0.78, alpha)
    if isinstance(color, str):
        h = color.lstrip('#')
        rgb = [int(h[i:i + 2], 16) / 255.0 for i in (0, 2, 4)]
        return (srgb_to_linear(rgb[0]), srgb_to_linear(rgb[1]), srgb_to_linear(rgb[2]), alpha)
    vals = list(color)[:3] + [0.0] * (3 - len(color))
    return (float(vals[0]), float(vals[1]), float(vals[2]), alpha)


def set_input(node, names, value):
    for name in names:
        if name in node.inputs:
            node.inputs[name].default_value = value
            return True
    return False


_material_cache = {}


def get_material(mat_spec):
    mat_spec = mat_spec or {}
    key = json.dumps(mat_spec, sort_keys=True)
    if key in _material_cache:
        return _material_cache[key]
    name = 'StudioMat_' + str(abs(hash(key)))[:8]
    mat = bpy.data.materials.new(name=name)
    mat.use_nodes = True
    bsdf = mat.node_tree.nodes.get('Principled BSDF')
    if bsdf is None:
        bsdf = mat.node_tree.nodes.new('ShaderNodeBsdfPrincipled')
    alpha = float(mat_spec.get('alpha', 1.0))
    set_input(bsdf, ['Base Color'], to_linear_rgba(mat_spec.get('color', '#B8BCC4'), alpha))
    set_input(bsdf, ['Metallic'], float(mat_spec.get('metallic', 0.0)))
    set_input(bsdf, ['Roughness'], float(mat_spec.get('roughness', 0.4)))
    set_input(bsdf, ['Specular IOR Level', 'Specular'], float(mat_spec.get('specular', 0.5)))
    set_input(bsdf, ['Transmission Weight', 'Transmission'], float(mat_spec.get('transmission', 0.0)))
    set_input(bsdf, ['IOR'], float(mat_spec.get('ior', 1.45)))
    set_input(bsdf, ['Alpha'], alpha)
    if mat_spec.get('emission') is not None:
        set_input(bsdf, ['Emission Color', 'Emission'], to_linear_rgba(mat_spec['emission']))
        set_input(bsdf, ['Emission Strength'], float(mat_spec.get('emissionStrength', 1.0)))
    else:
        set_input(bsdf, ['Emission Strength'], 0.0)
    if alpha < 1.0:
        try:
            mat.surface_render_method = 'DITHERED'
        except Exception:
            try:
                mat.blend_method = 'BLEND'
            except Exception:
                pass
    _material_cache[key] = mat
    return mat


def assign_material(obj, mat):
    if obj.type != 'MESH':
        return
    if len(obj.data.materials) == 0:
        obj.data.materials.append(mat)
    else:
        for i in range(len(obj.data.materials)):
            obj.data.materials[i] = mat


def new_mesh_object(name, bm):
    bm.normal_update()
    mesh = bpy.data.meshes.new(name + '_mesh')
    bm.to_mesh(mesh)
    bm.free()
    obj = bpy.data.objects.new(name, mesh)
    bpy.context.scene.collection.objects.link(obj)
    return obj


def deg_euler(deg):
    r = [math.radians(float(a)) for a in (deg or [0, 0, 0])]
    return Euler(r, 'XYZ')


def make_box(params):
    size = params.get('size', [1.0, 1.0, 1.0])
    if isinstance(size, (int, float)):
        size = [size, size, size]
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=1.0)
    bm.transform(Matrix.Diagonal((float(size[0]), float(size[1]), float(size[2]), 1.0)))
    return bm


def make_torus(params):
    R = float(params.get('majorRadius', 1.0))
    r = float(params.get('minorRadius', 0.25))
    nu = int(params.get('majorSegments', 64))
    nv = int(params.get('minorSegments', 20))
    verts = []
    faces = []
    for i in range(nu):
        u = 2.0 * math.pi * i / nu
        cu, su = math.cos(u), math.sin(u)
        for j in range(nv):
            v = 2.0 * math.pi * j / nv
            ring = R + r * math.cos(v)
            verts.append((ring * cu, ring * su, r * math.sin(v)))
    for i in range(nu):
        ni = (i + 1) % nu
        for j in range(nv):
            nj = (j + 1) % nv
            faces.append((i * nv + j, ni * nv + j, ni * nv + nj, i * nv + nj))
    return verts, faces


def make_lathe(params):
    profile = params.get('profile', [])
    segs = max(8, min(256, int(params.get('segments', 64))))
    verts = []
    rings = []
    for r, z in profile:
        if abs(float(r)) < 1e-6:
            rings.append([len(verts)])
            verts.append((0.0, 0.0, float(z)))
        else:
            ring = []
            for i in range(segs):
                a = 2.0 * math.pi * i / segs
                ring.append(len(verts))
                verts.append((float(r) * math.cos(a), float(r) * math.sin(a), float(z)))
            rings.append(ring)
    faces = []
    for k in range(len(rings) - 1):
        a, b = rings[k], rings[k + 1]
        if len(a) == 1 and len(b) == 1:
            continue
        for i in range(segs):
            ni = (i + 1) % segs
            if len(a) == 1:
                faces.append((a[0], b[ni], b[i]))
            elif len(b) == 1:
                faces.append((a[i], a[ni], b[0]))
            else:
                faces.append((a[i], a[ni], b[ni], b[i]))
    if params.get('capEnds', True):
        first, last = rings[0], rings[-1]
        if len(first) > 1:
            faces.append(tuple(reversed(first)))
        if len(last) > 1:
            faces.append(tuple(last))
    return verts, faces


def catmull_rom(points, samples_per_seg=8):
    pts = [Vector(p) for p in points]
    if len(pts) < 2:
        return pts
    out = []
    for i in range(len(pts) - 1):
        p0 = pts[max(0, i - 1)]
        p1 = pts[i]
        p2 = pts[i + 1]
        p3 = pts[min(len(pts) - 1, i + 2)]
        steps = samples_per_seg if i < len(pts) - 2 else samples_per_seg + 1
        for s in range(steps):
            t = s / samples_per_seg
            t2, t3 = t * t, t * t * t
            v = 0.5 * ((2 * p1) + (-p0 + p2) * t + (2 * p0 - 5 * p1 + 4 * p2 - p3) * t2 + (-p0 + 3 * p1 - 3 * p2 + p3) * t3)
            out.append(v)
    return out


def make_curve_tube(params):
    raw_points = [Vector(p) for p in params.get('points', [])]
    radius = float(params.get('radius', 0.05))
    cyclic = bool(params.get('cyclic', False))
    smooth = params.get('smoothPath', True)
    pts = catmull_rom(raw_points, int(params.get('smoothness', 8))) if smooth and len(raw_points) > 2 else raw_points
    if cyclic and len(pts) > 2:
        pts = pts[:-1]
    sides = max(6, int(params.get('sides', 16)))
    n = len(pts)
    if n < 2:
        raise UserInputError('curve_tube requires at least 2 distinct points')
    tangents = []
    for i in range(n):
        if cyclic:
            t = (pts[(i + 1) % n] - pts[(i - 1) % n])
        else:
            t = (pts[min(n - 1, i + 1)] - pts[max(0, i - 1)])
        tangents.append(t.normalized() if t.length > 1e-8 else Vector((0, 0, 1)))
    up = Vector((0, 0, 1)) if abs(tangents[0].z) < 0.9 else Vector((1, 0, 0))
    normal = tangents[0].cross(up).normalized()
    verts = []
    for i in range(n):
        if i > 0:
            rot = tangents[i - 1].rotation_difference(tangents[i])
            normal = (rot @ normal).normalized()
        binormal = tangents[i].cross(normal).normalized()
        for j in range(sides):
            a = 2.0 * math.pi * j / sides
            offset = radius * (math.cos(a) * normal + math.sin(a) * binormal)
            verts.append(tuple(pts[i] + offset))
    faces = []
    seg_count = n if cyclic else n - 1
    for i in range(seg_count):
        ni = (i + 1) % n
        for j in range(sides):
            nj = (j + 1) % sides
            faces.append((i * sides + j, ni * sides + j, ni * sides + nj, i * sides + nj))
    if not cyclic:
        faces.append(tuple(reversed(range(sides))))
        faces.append(tuple((n - 1) * sides + j for j in range(sides)))
    return verts, faces


def mesh_from_data(name, verts, faces):
    mesh = bpy.data.meshes.new(name + '_mesh')
    mesh.from_pydata(verts, [], faces)
    mesh.validate()
    mesh.update()
    obj = bpy.data.objects.new(name, mesh)
    bpy.context.scene.collection.objects.link(obj)
    return obj


def import_model_object(spec_obj, project_dir):
    params = spec_obj.get('params', {})
    raw_path = params['path']
    full_path = raw_path if os.path.isabs(raw_path) else os.path.abspath(os.path.join(project_dir, raw_path))
    if not os.path.isfile(full_path):
        raise UserInputError('Import file does not exist: ' + full_path)
    ext = os.path.splitext(full_path)[1].lower()
    before = set(bpy.data.objects)
    if ext in ('.glb', '.gltf'):
        call_op(bpy.ops.import_scene.gltf, filepath=full_path)
    elif ext == '.obj':
        op = getattr(bpy.ops.wm, 'obj_import', None) or getattr(bpy.ops.import_scene, 'obj', None)
        if not op:
            raise UserInputError('No OBJ importer available in this Blender build')
        call_op(op, filepath=full_path)
    elif ext == '.stl':
        op = getattr(bpy.ops.wm, 'stl_import', None) or getattr(bpy.ops.import_mesh, 'stl', None)
        if not op:
            raise UserInputError('No STL importer available in this Blender build')
        call_op(op, filepath=full_path)
    elif ext == '.ply':
        op = getattr(bpy.ops.wm, 'ply_import', None) or getattr(bpy.ops.import_mesh, 'ply', None)
        call_op(op, filepath=full_path)
    elif ext == '.fbx':
        call_op(bpy.ops.import_scene.fbx, filepath=full_path)
    else:
        raise UserInputError('Unsupported import extension: ' + ext)

    created = [o for o in bpy.data.objects if o not in before]
    created_names = [o.name for o in created]
    meshes = [o for o in created if o.type == 'MESH']
    if not meshes:
        for o in created:
            bpy.data.objects.remove(o, do_unlink=True)
        raise UserInputError('Imported file contains no mesh objects: ' + full_path)

    bpy.context.view_layer.update()
    bpy.ops.object.select_all(action='DESELECT')
    for m in meshes:
        m.hide_set(False)
        m.select_set(True)
    bpy.context.view_layer.objects.active = meshes[0]
    if len(meshes) > 1:
        with bpy.context.temp_override(object=meshes[0], active_object=meshes[0], selected_editable_objects=meshes, selected_objects=meshes):
            call_op(bpy.ops.object.join)

    merged = bpy.context.view_layer.objects.active
    if merged is None or merged.type != 'MESH':
        merged = meshes[0]
    merged_name = spec_obj['id'] + '_mesh'
    merged.name = merged_name
    merged.data.name = merged_name + '_data'

    # Bake world transform into vertices and center geometry at local origin.
    view_layer = bpy.context.view_layer
    view_layer.update()
    bm = bmesh.new()
    bm.from_mesh(merged.data)
    bm.transform(merged.matrix_world.copy())
    coords = [v.co.copy() for v in bm.verts]
    mins = Vector((min(v.x for v in coords), min(v.y for v in coords), min(v.z for v in coords)))
    maxs = Vector((max(v.x for v in coords), max(v.y for v in coords), max(v.z for v in coords)))
    center = (mins + maxs) * 0.5
    bm.transform(Matrix.Translation(-center))
    bm.to_mesh(merged.data)
    bm.free()
    merged.parent = None
    merged.matrix_world = Matrix.Identity(4)

    for old_name in created_names:
        other = bpy.data.objects.get(old_name)
        if other is None:
            continue
        try:
            is_same = other.as_pointer() == merged.as_pointer()
        except Exception:
            is_same = False
        if not is_same:
            try:
                bpy.data.objects.remove(other, do_unlink=True)
            except Exception:
                pass
    return merged


def build_primitive(spec_obj, project_dir):
    t = spec_obj['type']
    p = spec_obj.get('params', {}) or {}
    name = spec_obj['id']
    if t == 'import':
        return import_model_object(spec_obj, project_dir)
    if t in ('box', 'sphere', 'ico_sphere', 'cylinder', 'cone', 'plane'):
        bm = bmesh.new()
        if t == 'box':
            bm = make_box(p)
        elif t == 'sphere':
            bmesh.ops.create_uvsphere(bm, u_segments=int(p.get('segments', 48)), v_segments=int(p.get('rings', 24)), radius=float(p.get('radius', 1.0)))
        elif t == 'ico_sphere':
            bmesh.ops.create_icosphere(bm, subdivisions=int(p.get('subdivisions', 3)), radius=float(p.get('radius', 1.0)))
        elif t == 'cylinder':
            bmesh.ops.create_cone(bm, cap_ends=True, cap_tris=False, segments=int(p.get('vertices', 64)), radius1=float(p.get('radius', 1.0)), radius2=float(p.get('radius', 1.0)), depth=float(p.get('depth', 2.0)))
        elif t == 'cone':
            bmesh.ops.create_cone(bm, cap_ends=True, cap_tris=False, segments=int(p.get('vertices', 64)), radius1=float(p.get('radius1', 1.0)), radius2=float(p.get('radius2', 0.0)), depth=float(p.get('depth', 2.0)))
        elif t == 'plane':
            size = p.get('size', [2.0, 2.0])
            if isinstance(size, (int, float)):
                size = [size, size]
            verts = [(-size[0] / 2, -size[1] / 2, 0), (size[0] / 2, -size[1] / 2, 0), (size[0] / 2, size[1] / 2, 0), (-size[0] / 2, size[1] / 2, 0)]
            faces = [(0, 1, 2, 3)]
            bm.free()
            return mesh_from_data(name, verts, faces)
        return new_mesh_object(name, bm)
    if t == 'torus':
        verts, faces = make_torus(p)
        return mesh_from_data(name, verts, faces)
    if t == 'lathe':
        verts, faces = make_lathe(p)
        return mesh_from_data(name, verts, faces)
    if t == 'curve_tube':
        verts, faces = make_curve_tube(p)
        return mesh_from_data(name, verts, faces)
    if t == 'mesh':
        return mesh_from_data(name, p['vertices'], p['faces'])
    if t == 'text':
        cu = bpy.data.curves.new(name + '_font', type='FONT')
        cu.body = str(p.get('text', 'TEXT'))
        cu.size = float(p.get('size', 1.0))
        cu.extrude = float(p.get('extrude', 0.04))
        cu.bevel_depth = float(p.get('bevelDepth', p.get('textBevel', 0.004)))
        cu.bevel_resolution = 2
        cu.align_x = p.get('alignX', 'CENTER')
        cu.align_y = p.get('alignY', 'CENTER')
        cu.resolution_u = 8
        tmp_obj = bpy.data.objects.new(name + '_tmp_font', cu)
        bpy.context.scene.collection.objects.link(tmp_obj)
        bpy.context.view_layer.update()
        deps = bpy.context.evaluated_depsgraph_get()
        eval_obj = tmp_obj.evaluated_get(deps)
        mesh = bpy.data.meshes.new_from_object(eval_obj, preserve_all_data_layers=True, depsgraph=deps)
        obj = bpy.data.objects.new(name, mesh)
        bpy.context.scene.collection.objects.link(obj)
        bpy.data.objects.remove(tmp_obj, do_unlink=True)
        bpy.data.curves.remove(cu)
        return obj
    raise UserInputError('Unsupported object type: ' + t)


def apply_sharp_edges_by_angle(mesh, angle_deg=38.0):
    for poly in mesh.polygons:
        poly.use_smooth = True
    bm = bmesh.new()
    bm.from_mesh(mesh)
    threshold = math.radians(angle_deg)
    for e in bm.edges:
        if len(e.link_faces) == 2:
            try:
                e.smooth = e.calc_face_angle(0.0) < threshold
            except Exception:
                pass
    bm.to_mesh(mesh)
    bm.free()


def add_modifiers(obj, spec_obj, by_id):
    mods = []
    if spec_obj.get('bevel'):
        b = spec_obj['bevel']
        mods.append({'type': 'bevel', 'width': b['width'], 'segments': b.get('segments', 3)})
    mods.extend(spec_obj.get('modifiers') or [])
    for idx, m in enumerate(mods):
        mt = m['type']
        if mt == 'bevel':
            mod = obj.modifiers.new(name=f'StudioBevel_{idx}', type='BEVEL')
            mod.width = m['width']
            mod.segments = int(m.get('segments', 3))
            mod.limit_method = 'ANGLE'
            mod.angle_limit = math.radians(30)
        elif mt == 'array':
            mod = obj.modifiers.new(name=f'StudioArray_{idx}', type='ARRAY')
            mod.count = int(m['count'])
            mod.use_relative_offset = False
            mod.use_constant_offset = True
            mod.constant_offset_displace = tuple(float(x) for x in m['offset'])
        elif mt == 'mirror':
            mod = obj.modifiers.new(name=f'StudioMirror_{idx}', type='MIRROR')
            axis = m.get('axis', [True, False, False])
            mod.use_axis = (bool(axis[0]), bool(axis[1]), bool(axis[2]))
            mod.use_clip = bool(m.get('useClip', True))
            mod.merge_threshold = 0.001
        elif mt == 'boolean':
            target = by_id.get(m['target'])
            if target is None:
                raise UserInputError(f"Boolean target missing: {m['target']} on {obj.name}")
            mod = obj.modifiers.new(name=f'StudioBoolean_{idx}', type='BOOLEAN')
            mod.operation = m.get('operation', 'DIFFERENCE')
            mod.target = target
            try:
                mod.solver = 'EXACT'
            except Exception:
                pass
        elif mt == 'solidify':
            mod = obj.modifiers.new(name=f'StudioSolidify_{idx}', type='SOLIDIFY')
            mod.thickness = float(m['thickness'])
            mod.offset = float(m.get('offset', 0.0))
        elif mt == 'subsurf':
            mod = obj.modifiers.new(name=f'StudioSubsurf_{idx}', type='SUBSURF')
            mod.levels = int(m.get('levels', 2))
            mod.render_levels = int(m.get('levels', 2))
        elif mt == 'wireframe':
            mod = obj.modifiers.new(name=f'StudioWireframe_{idx}', type='WIREFRAME')
            mod.thickness = float(m['thickness'])
            mod.use_replace = False


def local_bbox_min_z(obj):
    mw = obj.matrix_world
    zs = [(mw @ Vector(corner)).z for corner in obj.bound_box]
    return min(zs)


def all_fcurves(owner):
    ad = getattr(owner, 'animation_data', None)
    if not ad or not ad.action:
        return []
    act = ad.action
    result = []
    fcs = getattr(act, 'fcurves', None)
    if fcs is not None:
        try:
            result.extend(list(fcs))
        except Exception:
            pass
    if result:
        return result
    for layer in getattr(act, 'layers', []):
        for strip in getattr(layer, 'strips', []):
            bags = getattr(strip, 'channelbags', None)
            if bags is None and hasattr(strip, 'channelbag'):
                try:
                    cb = strip.channelbag(ad.action_slot)
                    bags = [cb] if cb else []
                except Exception:
                    bags = []
            for cb in bags or []:
                result.extend(list(getattr(cb, 'fcurves', [])))
    return result


def apply_interpolation(owner, keyframes, default_interp='BEZIER'):
    frame_interp = {int(k['frame']): k.get('interpolation', default_interp) for k in keyframes}
    for fc in all_fcurves(owner):
        for kp in fc.keyframe_points:
            f = int(round(kp.co.x))
            interp = frame_interp.get(f, default_interp)
            kp.interpolation = interp
            if interp == 'BEZIER':
                kp.handle_left_type = 'AUTO_CLAMPED'
                kp.handle_right_type = 'AUTO_CLAMPED'


def build_lights(spec):
    created = []
    for l in spec.get('lights', []):
        ltype = l.get('type', 'AREA')
        data = bpy.data.lights.new(name=l['id'] + '_data', type=ltype)
        data.energy = float(l.get('energy', 800))
        data.color = to_linear_rgba(l.get('color', '#FFFFFF'))[:3]
        if ltype == 'AREA':
            data.size = float(l.get('size', 4.0))
        elif ltype == 'SPOT':
            data.spot_size = math.radians(float(l.get('spotSize', 45)))
            data.spot_blend = float(l.get('spotBlend', 0.35))
            if hasattr(data, 'shadow_soft_size'):
                data.shadow_soft_size = float(l.get('size', 0.3))
        elif ltype == 'POINT' and hasattr(data, 'shadow_soft_size'):
            data.shadow_soft_size = float(l.get('size', 0.25))
        obj = bpy.data.objects.new(l['id'], data)
        obj['studio_light_id'] = l['id']
        bpy.context.scene.collection.objects.link(obj)
        loc = l.get('location', [4, -4, 6])
        obj.location = tuple(loc)
        if l.get('target') is not None:
            direction = Vector(l['target']) - Vector(loc)
            if direction.length > 1e-5:
                obj.rotation_euler = direction.to_track_quat('-Z', 'Y').to_euler()
            else:
                obj.rotation_euler = deg_euler(l.get('rotation', [0, 0, 0]))
        else:
            obj.rotation_euler = deg_euler(l.get('rotation', [0, 0, 0]))
        created.append(obj)
    return created


def choose_render_engine(logical):
    scene = bpy.context.scene
    candidates = ['CYCLES'] if logical == 'cycles' else ['BLENDER_EEVEE', 'BLENDER_EEVEE_NEXT', 'CYCLES']
    for c in candidates:
        try:
            scene.render.engine = c
            return c
        except Exception:
            continue
    return scene.render.engine


def configure_render(payload):
    scene = bpy.context.scene
    spec = payload['spec']
    width = int(payload.get('width') or spec.get('resolution', {}).get('width', 960))
    height = int(payload.get('height') or spec.get('resolution', {}).get('height', 540))
    fps = int(payload.get('fps') or spec.get('fps', 24))
    engine = choose_render_engine(payload.get('engine', 'eevee'))
    scene.render.resolution_x = width + (width % 2)
    scene.render.resolution_y = height + (height % 2)
    scene.render.resolution_percentage = 100
    scene.render.fps = fps
    scene.render.fps_base = 1.0
    scene.render.use_persistent_data = True
    scene.render.image_settings.file_format = 'PNG'
    scene.render.image_settings.color_mode = 'RGBA' if payload.get('transparent') else 'RGB'
    scene.render.image_settings.color_depth = '8'
    scene.render.image_settings.compression = 15
    scene.render.film_transparent = bool(payload.get('transparent'))
    scene.render.use_file_extension = True
    scene.render.use_overwrite = True
    scene.render.use_placeholder = False

    if engine == 'CYCLES':
        scene.cycles.device = 'CPU'
        scene.cycles.samples = int(payload.get('samples', 24))
        scene.cycles.use_denoising = bool(payload.get('denoise', True))
        try:
            scene.cycles.denoiser = 'OPENIMAGEDENOISE'
        except Exception:
            pass
        scene.cycles.use_adaptive_sampling = True
        scene.cycles.adaptive_threshold = 0.06
        scene.cycles.max_bounces = 6
        scene.cycles.diffuse_bounces = 3
        scene.cycles.glossy_bounces = 3
        scene.cycles.transmission_bounces = 4
        scene.cycles.transparent_max_bounces = 4
    else:
        eevee = getattr(scene, 'eevee', None)
        if eevee is not None:
            samples = int(payload.get('samples', 48))
            for attr in ('taa_render_samples', 'taa_samples'):
                if hasattr(eevee, attr):
                    try:
                        setattr(eevee, attr, samples)
                    except Exception:
                        pass
    try:
        scene.view_settings.view_transform = 'AgX'
    except Exception:
        pass
    for look in ('AgX - Medium High Contrast', 'Medium High Contrast'):
        try:
            scene.view_settings.look = look
            break
        except Exception:
            pass
    scene.view_settings.exposure = float(payload.get('exposure', 0.0))
    scene.view_settings.gamma = 1.0
    return engine, scene.render.resolution_x, scene.render.resolution_y


def run_custom_script(payload, by_id):
    script = payload['spec'].get('script') or {}
    if not script.get('enabled') or not script.get('code'):
        return
    allowed_modules = {'bpy', 'bmesh', 'mathutils', 'math', 'random', 'itertools', 'functools', 'collections'}

    def safe_import(name, globals=None, locals=None, fromlist=(), level=0):
        root = name.split('.')[0]
        if root not in allowed_modules:
            raise ImportError(f"Module '{name}' is not allowed in Studio Python fallback.")
        return __import__(name, globals, locals, fromlist, level)

    safe_builtins = {
        '__import__': safe_import,
        'abs': abs, 'min': min, 'max': max, 'sum': sum, 'len': len, 'range': range,
        'enumerate': enumerate, 'zip': zip, 'map': map, 'filter': filter, 'sorted': sorted,
        'reversed': reversed, 'round': round, 'int': int, 'float': float, 'str': str, 'bool': bool,
        'list': list, 'tuple': tuple, 'dict': dict, 'set': set, 'print': print, 'pow': pow,
        'all': all, 'any': any, 'isinstance': isinstance, 'hasattr': hasattr, 'getattr': getattr, 'setattr': setattr,
        'Exception': Exception, 'ValueError': ValueError, 'TypeError': TypeError, 'RuntimeError': RuntimeError,
    }

    def get_obj(oid):
        if oid not in by_id:
            raise KeyError(f'No scene object with studio id {oid}')
        return by_id[oid]

    random.seed(42)
    ns = {
        '__builtins__': safe_builtins,
        'bpy': bpy, 'bmesh': bmesh, 'mathutils': sys.modules['mathutils'],
        'Vector': Vector, 'Matrix': Matrix, 'Euler': Euler, 'math': math, 'random': random,
        'spec': payload['spec'], 'payload': payload, 'by_id': by_id, 'get_obj': get_obj,
        'call_op': call_op,
    }
    try:
        exec(compile(script['code'], '<studio-python-fallback>', 'exec'), ns, ns)
    except Exception as exc:
        print('[STUDIO_SCRIPT_ERROR] ' + str(exc), flush=True)
        traceback.print_exc()
        raise


def write_manifest(path, data):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    tmp = path + '.tmp'
    with open(tmp, 'w', encoding='utf-8') as f:
        json.dump(data, f, indent=2)
    os.replace(tmp, path)


def select_export_objects():
    bpy.ops.object.select_all(action='DESELECT')
    selected = []
    for obj in bpy.context.scene.objects:
        if obj.type != 'MESH':
            continue
        if obj.get('studio_helper') or obj.get('studio_ground'):
            continue
        obj.hide_set(False)
        obj.select_set(True)
        selected.append(obj)
    if selected:
        bpy.context.view_layer.objects.active = selected[0]
    return selected


def export_scene(payload):
    fmt = payload['exportFormat'].lower()
    path = payload['exportPath']
    os.makedirs(os.path.dirname(path), exist_ok=True)
    if fmt == 'blend':
        bpy.ops.wm.save_as_mainfile(filepath=path)
        return [path]
    select_export_objects()
    if fmt == 'glb':
        call_op(
            bpy.ops.export_scene.gltf,
            filepath=path, export_format='GLB',
            use_selection=True, use_selected_objects=True, export_selected_objects=True,
            export_apply=True, export_cameras=False, export_lights=False,
        )
    elif fmt == 'obj':
        op = getattr(bpy.ops.wm, 'obj_export', None) or getattr(bpy.ops.export_scene, 'obj')
        call_op(
            op, filepath=path, export_selected_objects=True, use_selection=True, use_selected_objects=True,
            apply_modifiers=True, export_materials=True,
        )
    elif fmt == 'stl':
        op = getattr(bpy.ops.wm, 'stl_export', None) or getattr(bpy.ops.export_mesh, 'stl')
        call_op(op, filepath=path, export_selected_objects=True, use_selection=True, ascii_format=False)
    else:
        raise UserInputError('Unsupported export format: ' + fmt)
    return [path]


def main():
    argv = sys.argv
    idx = argv.index('--')
    payload_path = argv[idx + 1]
    with open(payload_path, 'r', encoding='utf-8') as f:
        payload = json.load(f)
    manifest_path = payload['manifestPath']
    if os.path.exists(manifest_path):
        os.remove(manifest_path)

    try:
        bpy.ops.wm.read_factory_settings(use_empty=True)
        scene = bpy.context.scene
        spec = payload['spec']
        project_dir = payload['projectDir']
        mode = payload['mode']

        scene.unit_settings.system = 'METRIC'
        scene.unit_settings.scale_length = 1.0
        scene.render.fps = int(payload.get('fps') or spec.get('fps', 24))
        duration = float(spec.get('duration', 4))
        scene.frame_start = 1
        scene.frame_end = max(1, int(round(scene.render.fps * duration)))

        # World background.
        world = bpy.data.worlds.new('StudioWorld')
        world.use_nodes = True
        bg = world.node_tree.nodes.get('Background')
        if bg:
            bg.inputs['Color'].default_value = to_linear_rgba(spec.get('world', {}).get('color', '#20242B'))
            bg.inputs['Strength'].default_value = float(spec.get('world', {}).get('strength', 0.35))
        scene.world = world

        # Ground plane.
        ground_spec = spec.get('ground', {})
        if ground_spec.get('enabled', True):
            size = float(ground_spec.get('size', 40))
            gz = float(ground_spec.get('z', 0))
            verts = [(-size / 2, -size / 2, gz), (size / 2, -size / 2, gz), (size / 2, size / 2, gz), (-size / 2, size / 2, gz)]
            ground_obj = mesh_from_data('__studio_ground', verts, [(0, 1, 2, 3)])
            ground_obj['studio_ground'] = True
            assign_material(ground_obj, get_material({'color': ground_spec.get('color', '#2B3038'), 'roughness': ground_spec.get('roughness', 0.6)}))

        # Build all modeled objects first so modifiers can reference any target.
        by_id = {}
        raw_objects = spec.get('objects', [])
        for so in raw_objects:
            obj = build_primitive(so, project_dir)
            obj.name = so['id']
            obj['studio_id'] = so['id']
            obj['studio_helper'] = bool(so.get('helper', False)) or not so.get('visible', True)
            if so.get('helper') or not so.get('visible', True):
                obj.hide_render = True
                obj.display_type = 'WIRE'
            by_id[so['id']] = obj

        # Transforms, materials, parenting, fit/grounding, modifiers.
        for so in raw_objects:
            obj = by_id[so['id']]
            obj.rotation_mode = 'XYZ'
            obj.location = tuple(so.get('location', [0, 0, 0]))
            obj.rotation_euler = deg_euler(so.get('rotation', [0, 0, 0]))
            obj.scale = tuple(so.get('scale', [1, 1, 1]))
            if so.get('material'):
                assign_material(obj, get_material(so['material']))
            elif obj.type == 'MESH' and len(obj.data.materials) == 0:
                assign_material(obj, get_material({}))

        for so in raw_objects:
            obj = by_id[so['id']]
            if so.get('parent'):
                parent = by_id.get(so['parent'])
                if parent is None:
                    raise UserInputError(f"Parent '{so['parent']}' not found for '{so['id']}'")
                obj.parent = parent

        bpy.context.view_layer.update()
        for so in raw_objects:
            obj = by_id[so['id']]
            if obj.type == 'MESH' and so.get('fitSize'):
                coords = [v.co for v in obj.data.vertices]
                if coords:
                    dims = [max(c[i] for c in coords) - min(c[i] for c in coords) for i in range(3)]
                    max_dim = max(dims)
                    if max_dim > 1e-8:
                        factor = float(so['fitSize']) / max_dim
                        obj.data.transform(Matrix.Diagonal((factor, factor, factor, 1.0)))
            if obj.type == 'MESH' and so.get('smooth', so['type'] not in ('box', 'plane', 'text')):
                apply_sharp_edges_by_angle(obj.data)
            if not so.get('parent') and so.get('grounded'):
                bpy.context.view_layer.update()
                target_z = float(so.get('location', [0, 0, 0])[2]) + float(spec.get('ground', {}).get('z', 0))
                dz = target_z - local_bbox_min_z(obj)
                obj.location.z += dz

        for so in raw_objects:
            obj = by_id[so['id']]
            if obj.type == 'MESH':
                add_modifiers(obj, so, by_id)

        # Object keyframes.
        for so in raw_objects:
            obj = by_id[so['id']]
            kfs = so.get('keyframes') or []
            for kf in kfs:
                frame = int(kf['frame'])
                if 'location' in kf and kf['location'] is not None:
                    obj.location = tuple(kf['location'])
                    obj.keyframe_insert(data_path='location', frame=frame)
                if 'rotation' in kf and kf['rotation'] is not None:
                    obj.rotation_euler = deg_euler(kf['rotation'])
                    obj.keyframe_insert(data_path='rotation_euler', frame=frame)
                if 'scale' in kf and kf['scale'] is not None:
                    obj.scale = tuple(kf['scale'])
                    obj.keyframe_insert(data_path='scale', frame=frame)
            if kfs:
                apply_interpolation(obj, kfs, so.get('interpolation', 'BEZIER'))

        # Lights and camera (with a target Empty for stable framing and DOF).
        build_lights(spec)
        cam_spec = spec.get('camera', {})
        cam_data = bpy.data.cameras.new('StudioCamera')
        cam_obj = bpy.data.objects.new('StudioCamera', cam_data)
        scene.collection.objects.link(cam_obj)
        scene.camera = cam_obj
        target_empty = bpy.data.objects.new('__camera_target', None)
        target_empty.empty_display_size = 0.2
        scene.collection.objects.link(target_empty)
        target_empty.location = tuple(cam_spec.get('target', [0, 0, 1]))

        constraint = cam_obj.constraints.new(type='TRACK_TO')
        constraint.target = target_empty
        constraint.track_axis = 'TRACK_NEGATIVE_Z'
        constraint.up_axis = 'UP_Y'

        cam_obj.location = tuple(cam_spec.get('location', [6, -6.5, 4.2]))
        cam_data.lens = float(cam_spec.get('lens', 50))
        cam_data.sensor_width = 36
        cam_data.clip_start = float(cam_spec.get('clipStart', 0.05))
        cam_data.clip_end = float(cam_spec.get('clipEnd', 300))
        if cam_spec.get('ortho'):
            cam_data.type = 'ORTHO'
            cam_data.ortho_scale = float(cam_spec.get('orthoScale', 6))
        if cam_spec.get('dof'):
            cam_data.dof.use_dof = True
            cam_data.dof.aperture_fstop = float(cam_spec.get('fstop', 3.2))
            cam_data.dof.focus_object = target_empty

        cam_kfs = cam_spec.get('keyframes') or []
        for kf in cam_kfs:
            f = int(kf['frame'])
            if 'location' in kf and kf['location'] is not None:
                cam_obj.location = tuple(kf['location'])
                cam_obj.keyframe_insert(data_path='location', frame=f)
            if 'target' in kf and kf['target'] is not None:
                target_empty.location = tuple(kf['target'])
                target_empty.keyframe_insert(data_path='location', frame=f)
            if 'lens' in kf and kf['lens'] is not None:
                cam_data.lens = float(kf['lens'])
                cam_data.keyframe_insert(data_path='lens', frame=f)
        if cam_kfs:
            default_interp = cam_spec.get('interpolation', 'BEZIER')
            apply_interpolation(cam_obj, cam_kfs, default_interp)
            apply_interpolation(target_empty, cam_kfs, default_interp)
            apply_interpolation(cam_data, cam_kfs, default_interp)

        used_engine, out_w, out_h = configure_render(payload)
        scene.frame_set(1)
        bpy.context.view_layer.update()
        run_custom_script(payload, by_id)

        blend_file = None
        if payload.get('saveBlendPath'):
            os.makedirs(os.path.dirname(payload['saveBlendPath']), exist_ok=True)
            bpy.ops.wm.save_as_mainfile(filepath=payload['saveBlendPath'])
            blend_file = payload['saveBlendPath']

        outputs = []
        if mode == 'preview':
            out_dir = payload['outputDir']
            os.makedirs(out_dir, exist_ok=True)
            for frame in payload.get('frames', [1]):
                f = int(frame)
                scene.frame_set(f)
                out_path = os.path.join(out_dir, f"preview_v{payload.get('version', 1)}_f{f:04d}.png")
                scene.render.filepath = out_path
                bpy.ops.render.render(write_still=True)
                outputs.append(out_path)
                print('[STUDIO_FRAME] ' + json.dumps({'frame': f, 'file': out_path}), flush=True)
        elif mode == 'video':
            out_dir = payload['outputDir']
            os.makedirs(out_dir, exist_ok=True)
            scene.frame_start = int(payload.get('frameStart', 1))
            scene.frame_end = int(payload.get('frameEnd', scene.frame_end))
            scene.render.filepath = os.path.join(out_dir, 'frame_')

            def on_frame_written(s, *args):
                out_file = os.path.join(out_dir, f'frame_{s.frame_current:04d}.png')
                print('[STUDIO_FRAME] ' + json.dumps({'frame': int(s.frame_current), 'file': out_file}), flush=True)

            handler_list = bpy.app.handlers.render_write if hasattr(bpy.app.handlers, 'render_write') else bpy.app.handlers.render_post
            handler_list.append(on_frame_written)
            bpy.ops.render.render(animation=True)
            outputs = sorted(
                os.path.join(out_dir, fn)
                for fn in os.listdir(out_dir)
                if fn.startswith('frame_') and fn.endswith('.png')
            )
        elif mode == 'export':
            outputs = export_scene(payload)
        else:
            raise UserInputError('Unknown worker mode: ' + str(mode))

        write_manifest(manifest_path, {
            'ok': True, 'mode': mode, 'engine': used_engine, 'samples': payload.get('samples'),
            'width': out_w, 'height': out_h, 'outputs': outputs, 'blendFile': blend_file,
        })
        print('[STUDIO_DONE] ' + json.dumps({'mode': mode, 'count': len(outputs)}), flush=True)
    except UserInputError as exc:
        print('[STUDIO_USER_ERROR] ' + str(exc), file=sys.stderr, flush=True)
        write_manifest(manifest_path, {'ok': False, 'kind': 'user_error', 'error': str(exc)})
        sys.exit(2)
    except Exception as exc:
        tb = traceback.format_exc()
        if '[STUDIO_SCRIPT_ERROR]' not in tb:
            print('[STUDIO_ERROR] ' + str(exc), file=sys.stderr, flush=True)
        print(tb, file=sys.stderr, flush=True)
        write_manifest(manifest_path, {'ok': False, 'error': str(exc), 'traceback': tb[-4000:]})
        sys.exit(1)


if __name__ == '__main__':
    main()
