# 结构化命令与场景参数参考

所有命令通过 `studio_apply_commands({ projectId?, commands: [...], note? })` 或 CLI `apply --commands '<JSON>'` / `apply --file cmds.json` 提交。
- 一批 1~200 条命令**原子执行**：任意一条失败整批不生效，当前版本不变；成功则生成一个新版本 `version + 1`。
- `projectId` 省略或 `"active"` 表示 Agent 当前活动场景（注意：不是用户在网页里正在浏览的场景，网页可点「设为 Agent 当前场景」切换）。
- 单位：米；角度：度（XYZ 欧拉角）；Z 向上；帧号从 1 开始，最大 `frameEnd = round(fps * duration)`。

## 场景通用结构（`scene.update` 的 `patch` 可用字段）

```json
{
  "name": "香水瓶展示",
  "fps": 12,
  "duration": 4,
  "resolution": { "width": 960, "height": 540 },
  "render": {
    "engine": "cycles",
    "samples": 24,
    "previewSamples": 12,
    "denoise": true,
    "transparent": false,
    "exposure": 0,
    "crf": 20
  },
  "world": { "color": "#20242B", "strength": 0.35 },
  "ground": { "enabled": true, "size": 40, "z": 0, "color": "#2B3038", "roughness": 0.6 },
  "camera": {
    "location": [5.5, -6.5, 3.8],
    "target": [0, 0, 1.5],
    "lens": 50,
    "ortho": false,
    "orthoScale": 6,
    "clipStart": 0.05,
    "clipEnd": 300,
    "dof": false,
    "fstop": 3.2,
    "interpolation": "BEZIER"
  }
}
```

- `patch.camera` 是深合并，只写要改的键即可（如只改 `location` 与 `target`）。
- 相机自动通过 `TRACK_TO` 始终看向 `target`（内部目标 Empty 随 `target` 关键帧移动）。`dof:true` 时焦点自动在 `target` 上，`fstop` 常用 `2.0~5.6`。
- `ground.enabled:false` 可去掉地面（漂浮产品感），配 `world.color` 或 `render.transparent:true`（透明背景 PNG 预览可用，MP4 不支持透明会合成背景色）。
- 灯光能量参考（物体尺度 1.5~3.5m，距离 4~7m）：`AREA` 主光 `900~1500`、补光 `400~800`、轮廓光 `1000~1800`；`SUN` 平行光 `2~5`；`POINT` 点光 `100~600`。若画面太暗，优先把 `world.strength` 提到 `0.5~0.8` 或把 `AREA` 能量乘 1.5，而不是盲目调材质自发光。

## 对象通用字段（`object.add` 的 `object`）

| 字段 | 说明 |
| --- | --- |
| `id`（必填） | `1-64` 位字母/数字/`_`/`-`，场景内唯一（也不能与灯光 id 冲突） |
| `type`（必填） | 见下方类型列表 |
| `name` | 中文显示名，可省略 |
| `group` | 分组标签，用于按组变换/改材质/做动画，如 `"shell"`、`"layers"` |
| `location` | `[x,y,z]` 中心位置，默认 `[0,0,0]` |
| `rotation` | `[x,y,z]` 角度，默认 `[0,0,0]` |
| `scale` | `[sx,sy,sz]`，默认 `[1,1,1]` |
| `params` | 各类型专有参数（见下） |
| `material` | 材质对象（见下） |
| `bevel` | 便捷倒角 `{ "width": 0.04, "segments": 3 }`（在 `modifiers` 之前执行） |
| `modifiers` | 修改器数组（最多 30 个，按顺序执行） |
| `smooth` | 平滑着色 + 按角度锐化边（默认非 box/plane/text 为 true） |
| `grounded` | `true` 时把物体包围盒底面放到 `location.z + ground.z`（只对无父级物体生效） |
| `fitSize` | 把原始顶点最大边缩放到指定尺寸（不改 `scale` 属性，直接缩放网格数据，用于导入模型很方便） |
| `parent` | 父物体 `id`；设置后 `location` 等为父物体局部坐标 |
| `helper` | `true` 时隐藏渲染、线框显示、导出模型排除（布尔切割体专用） |
| `visible` | `false` 同样隐藏渲染且导出排除 |
| `keyframes` | 直接写关键帧数组（也可以用 `keyframes.set` 命令后补） |

## 12 种物体 `type` 与 `params`

1. `box` 立方体：`size` `[x,y,z]` 或单个数字（默认 `[1,1,1]`）。加 `bevel` 立刻变高级圆角产品外壳。
2. `sphere` 球：`radius`（默认 1）、`segments`（默认 48）、`rings`（默认 24）。
3. `ico_sphere` 二十面体球：`radius`、`subdivisions`（1~6，默认 3；1 是低多边形宝石/晶体感）。
4. `cylinder` 圆柱：`radius`（默认 1）、`depth`（高度，默认 2）、`vertices`（默认 64，低多边形可设 6/8 得六/八棱柱）。沿 Z 轴，横放用 `rotation`。
5. `cone` 圆锥/圆台：`radius1`（底半径，默认 1）、`radius2`（顶半径，默认 0 尖顶）、`depth`（默认 2）、`vertices`。
6. `torus` 圆环：`majorRadius`（主半径 R，默认 1）、`minorRadius`（管半径 r，需 `0 < r < R`，默认 0.25）、`majorSegments`、`minorSegments`。平放在 XY 平面（孔朝 Z），立起来用 `rotation:[90,0,0]`。
7. `plane` 平面：`size` 数字或 `[x,y]`（默认 `[2,2]`），无厚度，配 `solidify` 修改器可变薄板。
8. `lathe` 车削回转体（瓶/罐/盖/花瓶神器）：`profile` 为 `[[r, z], ...]`（至少 2 个点，`r >= 0`，按 z 从下到上写），`segments`（默认 64），`capEnds`（默认 `true` 给非零首尾半径加平端盖）。注意 `profile` 是相对物体原点的局部 z，因此物体 `location.z` 直接控制瓶子底部离地高度。例：
   - 香水瓶身（高 2.2m，半径 0.75m 圆肩方感圆柱瓶）：`profile: [[0,0],[0.72,0],[0.75,0.06],[0.75,1.85],[0.62,2.08],[0.28,2.18],[0.26,2.26]]`（顶部开口半径 0.26，配合瓶盖遮盖，瓶盖也做车削件）。
9. `curve_tube` 平滑圆管（把手、管线、支架、环形装饰）：`points` `[[x,y,z], ...]`（至少 2 点，Catmull-Rom 平滑插值）、`radius`（管半径，默认 0.05）、`sides`（截面边数，默认 16）、`smoothPath`（默认 true，false 则折线硬管）、`smoothness`（每段采样数，默认 8）、`cyclic`（闭合环，默认 false）。点坐标为局部坐标，默认平移物体 `location` 放置。
10. `text` 3D 文字：`text`（1~300 字符，中英文均可，默认用系统字体；复杂中文若缺字形可换简单英文/数字）、`size`（字号，默认 1.0）、`extrude`（挤出厚度，默认 0.04）、`bevelDepth`（默认 0.004）、`alignX`（默认 `"CENTER"`）、`alignY`（默认 `"CENTER"`）。立起朝 `-Y`：`rotation:[90,0,0]`，位置放在正面外侧一点点（如机身前面 `y=-0.63`，文字放 `y=-0.66`）。
11. `mesh` 自定义网格：`vertices` `[[x,y,z], ...]`、`faces` `[[i0,i1,...], ...]`（索引从 0 开始且必须 `< vertices.length`）。顶点数适中（几百到几千面），复杂大批次可拆物体。
12. `import` 导入外部模型：`path`（绝对路径、工作区相对路径或软件根目录相对路径；支持 `.glb/.gltf/.obj/.stl/.ply/.fbx`）。首次 `object.add` 时系统自动把模型与 OBJ/GLTF 引用的贴图/MTL 复制到项目 `assets/pkg_<hash>/`。多网格导入会合并为一个网格、烘培世界变换并把原点移到包围盒中心，因此 `location` 就是这个模型的几何中心（配 `grounded:true` 最省心）。导入的灯光和相机会被剥离。

## 材质 `material`

```json
{
  "color": "#D97745",
  "metallic": 0.0,
  "roughness": 0.35,
  "specular": 0.5,
  "transmission": 0.0,
  "ior": 1.45,
  "alpha": 1.0,
  "emission": "#5EEAD4",
  "emissionStrength": 3.0
}
```

- `color`：`"#RRGGBB"`（按 sRGB 自动转线性）或 `[r,g,b]` 线性数组（0~1）。
- 金属：`metallic: 1`，`roughness` 抛光金 `0.12~0.2`、拉丝铝 `0.28~0.38`。金属需要环境反射才好看，别配纯黑 `world.color`（可用 `#2A2E36` + `strength: 0.4`）。
- 磨砂塑料/橡胶：`metallic: 0`，`roughness: 0.4~0.6`。
- 玻璃/透明瓶：`transmission: 1.0`，`roughness: 0.03~0.08`，`ior: 1.45~1.52`，`color` 用很浅的色（如 `#E8F1EC`）。透明材质渲染较慢，视频里若只是普通有色瓶子可用较低 `transmission` 或纯色高光材质替代。
- 自发光：同时给 `emission`（颜色）和 `emissionStrength`（1~8 明显发光）。

## 修改器 `modifiers`（也可 `object.modifier.add` / `object.modifier.remove`）

- `{ "type": "bevel", "width": 0.03, "segments": 3 }` 圆角（`limit_method=ANGLE`，30° 以上折角倒角）。
- `{ "type": "array", "count": 6, "offset": [1.2, 0, 0] }` 阵列复制（绝对偏移米数，沿自身轴向，不旋转）。
- `{ "type": "mirror", "axis": [true, false, false], "useClip": true }` 镜像（对称产品建一半即可；注意模型原点要落在对称面上，box/cylinder 原点在几何中心可直接用，半边需先偏移）。
- `{ "type": "boolean", "operation": "DIFFERENCE" | "UNION" | "INTERSECT", "target": "cutter_id" }` 布尔（solver `EXACT`）。target 必须存在、不能是自己。切割体设 `helper: true`。
- `{ "type": "solidify", "thickness": 0.03, "offset": 0 }` 平面/开放曲面加厚。`offset` 范围 `-1..1`。
- `{ "type": "subsurf", "levels": 2 }` 表面细分（1~4，levels 越高面数平方增长，视频建议 ≤2）。
- `{ "type": "wireframe", "thickness": 0.015 }` 线框化（`use_replace: false`，保留原表面叠加骨架线条，科技风外壳好用）。

修改器顺序：先执行顶层 `bevel` 字段，再按 `modifiers` 数组顺序执行。圆角再放 `subsurf` 容易过软，硬表面推荐只用 `bevel`。

## 灯光命令

- `light.add`：`{ "op": "light.add", "light": { "id": "spot_top", "type": "SPOT", "location": [0, -1, 7], "target": [0, 0, 1], "energy": 600, "color": "#FFFFFF", "size": 0.3, "spotSize": 45, "spotBlend": 0.4 } }`
  - `type`：`AREA`（矩形/方形柔光箱，`size` 控制柔光尺寸）、`POINT`（`size` 半径）、`SUN`（平行光，`location` 仅影响方向，用 `target` 或 `rotation` 控制方向，`energy` 2~5）、`SPOT`（聚光，`spotSize` 角度 1~179，`spotBlend` 0~1）。
  - 给了 `target` 就自动朝向目标点，不用手算欧拉角。
- `light.update`：`{ "op": "light.update", "id": "key_light", "patch": { "energy": 1400, "location": [5, -3, 7] } }`
- `light.remove`：`{ "op": "light.remove", "id": "fill_light" }`

## 关键帧命令

- `keyframes.set`：
  ```json
  { "op": "keyframes.set", "target": "camera", "mode": "replace", "keyframes": [
    { "frame": 1, "location": [5, -6, 3.5], "target": [0, 0, 1.4], "interpolation": "BEZIER" },
    { "frame": 96, "location": [-5, -6, 3.5], "target": [0, 0, 1.4], "interpolation": "BEZIER" }
  ] }
  ```
  - `target`：`"camera"` 或物体 `id`。
  - 物体关键帧可含 `location`、`rotation`（度）、`scale`；相机可含 `location`、`target`、`lens`。
  - `interpolation`：`"BEZIER"`（平滑缓动，默认 AUTO_CLAMPED 手柄）、`"LINEAR"`（匀速转台首选）、`"CONSTANT"`（阶梯跳变）。
  - `mode`：`"replace"`（默认，清空该目标旧关键帧后写入）或 `"merge"`（按帧号合并同字段）。
- `keyframes.clear`：`{ "op": "keyframes.clear", "target": "speaker_body" }` 或 `target: "camera"`。

## 动画预设 `animate.preset`

统一结构：`{ "op": "animate.preset", "preset": "<名称>", "params": { ... } }`。
选择器：除相机预设外，`params` 里放 `"selector": {"id":"a"}` 或 `"selector": {"ids":["a","b"]}` 或 `"selector": {"group":"layers"}`（也兼容直接写顶层 `id`/`ids`/`group`，MCP `studio_animate` 会自动包装成 `selector`）。

1. `camera.orbit`（镜头环绕，环绕中心默认取当前 `camera.target`，起点默认当前 `camera.location`）：
   - `degrees`：默认 90（整圈转台 360，左右展示 60~120 更有质感）。默认 `clockwise: true`，逆时针设 `clockwise: false`。
   - `start`（默认 1）、`end`（默认 frameEnd）、`center`（可选环绕中心）、`from`（可选起始相机位置覆盖）、`radius`（可选半径覆盖）、`elevationDelta`（可选高度变化量微调）、`easing`：`"linear"`（默认，匀速环绕推荐）或 `"smooth"`（首尾缓动，只打首尾两帧 BEZIER）。
2. `camera.dolly`（推近/拉远）：
   - `distance`：沿当前视线朝目标移动的距离（正数推近、负数拉远，默认 1.5）。
   - `to`：直接指定结束相机位置（覆盖 distance 计算）；`from`：起始位置；`toTarget`：结束注视点。
   - `start`、`end`、`easing`（`"smooth"` 默认 BEZIER，`"linear"` 匀速）。
3. `object.spin`（绕自身轴旋转）：
   - 必填 `selector`。`axis`：`"X"|"Y"|"Z"`（默认 Z）。`degrees`：默认 360。`start`、`end`、`easing`（默认 `LINEAR`）。
   - 注意：旋转是绕物体自身局部原点，若多个物体一起公转请用空父级或 `camera.orbit`。
4. `object.move`（平移动画，支持错峰）：
   - 必填 `selector`。`offset` `[dx,dy,dz]`（默认 `[0,0,1]`）或 `to`（目标绝对位置，仅单物体可用）。
   - `start`（默认 1）、`end`（默认 frameEnd）、`stagger`（多个物体依次延迟的帧数，默认 0）、`easing`（默认 BEZIER）。
5. `object.scale`（缩放/出现/消失动画）：
   - 必填 `selector`。`factor`（默认 1.5，按当前 `scale` 倍数放大到目标）或显式 `fromScale` `[1,1,1]`、`toScale` `[0,0,0]`。
   - `start`、`end`、`easing`。
6. `explode`（爆炸拆解 / 合拢）：
   - 方式 A 沿轴分层拉开：`selector`（通常 `group`）+ `axis: "Z"` + `spacing`（拉开后相邻层的中心间距，默认 2.0，**要大于零件厚度加间隙**）+ `anchor`：`"bottom"`（默认，最底层不动往上拉开，最符合直觉）、`"center"`（以平均位置为中心向上下对称拉开）、`"top"`（顶层不动往下拉开）。
   - 方式 B 径向散开：不传 `axis`，给 `distance`（默认 2.2，沿各自离群方向散开）。
   - 方式 C 精确指定每个零件位移（最可控）：`items: [{ "id": "cap", "offset": [0, 0, 2.2] }, { "id": "label", "offset": [0, -1.5, 0] }]`（`offset` 是叠加在原位置上的位移增量）。
   - 帧控制：`start`（开始展开帧）、`end`（展开到位帧）、`returnAt` 与 `returnEnd`（可选合拢：在 `returnAt` 帧仍保持展开态开始合拢，到 `returnEnd` 帧回到原位；不传则不自动合拢，保持展开到片尾）。约束：`1 <= start < end <= returnAt < returnEnd <= frameEnd`。
   - **爆炸配合镜头**：零件展开后中心上移时，用 `keyframes.set` 给 `camera` 的 `target` 和 `location` 打几个关键帧同步抬高并略微拉远，防止顶部飞出画面。

## 其他场景/对象维护命令

- `object.update`：`{ "op": "object.update", "id": "bottle_body", "patch": { "location": [0,0,1.2], "params": { "size": [1.6,1.6,2.4] }, "material": { "roughness": 0.2 } } }`（`params`、`material` 深合并；`rotation`/`location` 整体替换；也可改 `name/group/bevel/smooth/parent/visible/grounded/fitSize/keyframe` 等）。
- `object.remove`：`{ "op": "object.remove", "id": "old_part" }` 或 `"ids": [...]` 或 `"group": "temp"`。删除父物体时子物体会解除父子关系并给出 warning；引用它的布尔修改器自动移除。
- `object.duplicate`：`{ "op": "object.duplicate", "id": "petal", "count": 5, "offset": [0.8, 0, 0] }` 或用 `placements: [{ "id": "p_left", "location": [...], "rotation": [...] }]` 精确放置多份（复制时自动清除原物体关键帧避免跳变）。
- `object.transform`：`{ "op": "object.transform", "selector": { "group": "shell" }, "set": { "rotation": [0,0,0] }, "translate": [0,0,0.2], "rotate": [0,0,15], "scaleBy": [1.05,1.05,1.05] }`（`set` 覆盖，`translate/rotate/scaleBy` 为增量）。
- `object.material`：`{ "op": "object.material", "selector": { "ids": ["a","b"] }, "material": { "color": "#C8A25A", "metallic": 1, "roughness": 0.2 } }`（深合并）。
- `object.modifier.add`：`{ "op": "object.modifier.add", "id": "body", "modifier": { "type": "boolean", "operation": "DIFFERENCE", "target": "hole" }, "index": 0 }`（`index` 省略追加末尾）。
- `object.modifier.remove`：传 `index` 或 `type`（按类型删除所有该类型修改器）。
- `scene.set_script` / `scene.clear_script`：设置或清除受控 Python 兜底脚本（详见 SKILL.md 第 3 节）。

## 本机（i5-1340P + Iris Xe，无独显）性能与画质建议

实测本机 EEVEE 首次着色器编译约 60 秒且不稳定，Cycles CPU 单帧 640×360 / 12spp / OIDN 降噪约 **4~6 秒**（随面数、透明材质、修改器复杂度上升）。

| 用途 | 引擎 | 分辨率 | 采样 | 帧率建议 | 预期耗时 |
| --- | --- | --- | --- | --- | --- |
| 快速看构图预览 | `cycles` | 640×360（或 800×450） | 12 | — | 每帧约 4~8s，3 帧约 15~25s |
| 高质量确认图 | `cycles` | 960×540 | 24 | — | 每帧约 10~18s |
| 日常展示 MP4 | `cycles` | 960×540 | 24 | 12（3s = 36 帧） | 约 3~6 分钟 |
| 快速短视频草稿 | `cycles` | 640×360 | 16 | 12（2s = 24 帧） | 约 1.5~3 分钟 |
| 高清 MP4 | `cycles` | 1280×720 | 32 | 15 | 10 分钟以上，先征得用户同意 |

- 场景默认 `fps: 24, duration: 4`（96 帧）。**正式渲染前主动建议把 `fps` 设为 12 或 15**（12fps 配平滑运镜观感足够好，渲染量直接减半），并在 `scene.update` 里改好、同步重设动画关键帧范围后再预览确认。
- 玻璃 `transmission` 会显著增加 Cycles 耗时和噪点，非必要少用大面积全玻璃，改用工整高光材质 + 浅 `roughness`。
- 渲染任务串行队列执行（并发 1），一次只跑一个渲染，避免 CPU 抢占导致超时；预览超时默认 240 秒（3 帧足够）。
