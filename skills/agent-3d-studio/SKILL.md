---
name: agent-3d-studio
description: Create 3D models, scenes and MP4 animations with local Blender. Use for 3D 建模, product showcase, explode animation or GLB/STL export. Not for text-to-video AI models.
---

# Agent 3D Studio · AI 建模与 3D 动画出片（通用技能）

适用于任何支持 Agent Skills（`SKILL.md`）的客户端（TRAE、Claude Code、Codex、Cursor、Gemini CLI 等）或纯 Shell Agent。用本地 Blender + FFmpeg 做参数化 3D 建模、预览确认与 MP4 渲染。核心原则：**先用结构化命令建模，先出低成本预览图并用视觉能力检查，用户确认后再渲 MP4**。

本文件中 `<SKILL_DIR>` 指**当前这份 SKILL.md 所在的目录**（里面有 `scripts/studio.mjs`）。先读环境变量或工作路径拿到 `<SKILL_DIR>`，不要猜写死的路径。

## 0. 定位建模软件与自动安装

技能本身只是操作说明和包装脚本，真正的建模引擎来自开源软件 **Agent 3D Studio**（默认仓库 `https://github.com/HWZ-ch/agent-3d-studio`）。包装脚本 `scripts/studio.mjs` 会按以下顺序自动查找软件根目录：

1. `--studio-home <目录>` 参数或环境变量 `AGENT_STUDIO_HOME`
2. 用户配置文件 `~/.agent-3d-studio/config.json` 里的 `home` 字段
3. 从当前工作目录或技能目录向上查找 `package.json` 且 `name == "agent-3d-studio"` 的仓库（技能放在仓库的 `skills/` 或 `.trae/skills/` 下时都能直接找到）
4. 常见默认安装目录（如 `~/.agent-3d-studio/repo`、`~/agent-3d-studio`）

**第一步先运行自检**：

```bash
node "<SKILL_DIR>/scripts/studio.mjs" status --json
```

- 返回 JSON 且 `health: true`：软件已就绪（本地服务也会自动拉起）。看 `runtime.blenderReady` 和 `runtime.ffmpegReady` 是否都为 `true`；若为 `false`，运行 `node "<SKILL_DIR>/scripts/studio.mjs" setup` 或提示用户安装系统 Blender/FFmpeg（见下文跨平台说明）。
- **退出码为 `2`（`STUDIO_NOT_FOUND`）**：说明当前机器还没安装建模软件。先征得用户同意（若用户已明确要求“直接装好并用上”则视为同意），执行带自举的安装命令（会自动 git clone 开源仓库到 `~/.agent-3d-studio/repo`、执行 `npm install`、下载/检测 Blender 与 FFmpeg 并写入定位配置）：

```bash
node "<SKILL_DIR>/scripts/studio.mjs" --auto-install status --json
```

跨平台运行环境说明：
- **Windows x64**：`setup` 会把便携版 Blender 4.5 与 FFmpeg 下载解压到软件目录的 `runtime/` 下，不污染系统。
- **macOS / Linux**：`setup` 会检测系统已安装的 `blender`、`ffmpeg`、`ffprobe`（macOS 也会检查 `/Applications/Blender.app/Contents/MacOS/Blender`）并写入 `runtime/runtime-info.json`。未安装时按提示用 Homebrew（`brew install --cask blender && brew install ffmpeg`）或发行版包管理器安装，或设置 `BLENDER_PATH` / `FFMPEG_PATH` 环境变量。
- 技能默认优先调用 CLI（任何客户端都能用 Shell 执行）；**如果当前会话存在 `studio_status`、`studio_apply_commands`、`studio_render_preview` 等 `studio_*` MCP 工具（可能带服务器前缀），优先用 MCP**，因为 MCP 预览可直接内联返回图片。

## 1. 调用速查（MCP 与 CLI 对照）

下文中 `CLI xxx` 均指 `node "<SKILL_DIR>/scripts/studio.mjs" xxx`。CLI 的建模/场景子命令建议加 `--json` 方便解析输出。

| 目的 | MCP 工具 | CLI 子命令 |
| --- | --- | --- |
| 环境自检 / 拉起后台 | `studio_status` | `status --json` |
| 安装便携运行环境 | — | `setup` |
| 新建场景并设为活动 | `studio_create_scene` | `create --name "名称" --template blank_studio` |
| 模板列表 / 场景列表 | `studio_list_templates` / `studio_list_scenes` | `templates` / `list` |
| 读取场景与退回意见 | `studio_get_scene` | `get --project active` |
| 批量结构化建模（原子） | `studio_apply_commands` | `apply --commands '<JSON数组>'` 或 `apply --file cmds.json` |
| 单个加物体/变换/材质 | `studio_add_object` / `studio_transform_objects` / `studio_set_material` | `add` / `transform` / `material` |
| 导入外部模型 | `studio_import_model` | `apply --commands '[{"op":"object.add","object":{"id":"m1","type":"import","fitSize":2,"params":{"path":"/abs/a.glb"}}}]'` |
| 动画预设 | `studio_animate` | `animate --preset camera.orbit --degrees 360` |
| 相机设置 | `studio_set_camera` | `camera --at x,y,z --target x,y,z --lens 50` |
| 渲染预览图并等结果 | `studio_render_preview` | `preview --frames 1,48,96 --width 640 --height 360` |
| 确认当前预览版本 | `studio_approve_scene` | `approve` |
| 记录退回修改意见 | `studio_request_changes` | `changes --note "修改内容"` |
| 渲染正式 MP4 | `studio_render_video` + `studio_get_job` | `video --width 960 --height 540 --samples 24`（同步等待） |
| 查询/取消渲染任务 | `studio_get_job` / `studio_list_jobs` / `studio_cancel_job` | `job --id ID` / `jobs` / `cancel --id ID` |
| 导出模型或工程 | `studio_export_scene` | `export --format glb` |
| 撤销 / 重做 | `studio_undo` / `studio_redo` | `undo` / `redo` |
| Python 受控兜底 | `studio_set_script` | `script --file code.py` 或 `script --clear` |

- `projectId` 省略或传 `"active"` 代表 **Agent 当前活动场景**（网页预览台里用户可以点「设为 Agent 当前场景」切换）。
- 预览台网页地址由 `status` 返回（默认 `http://127.0.0.1:3737`），`create`/`get` 结果里的 `previewUrl` / `previewPage` 可直接发给用户。
- 渲染出的 PNG/MP4/GLB 本地绝对路径：用 Read 工具打开 PNG 做视觉检查；在你的客户端支持文件链接时（如 Markdown 链接）把文件路径或 `http://127.0.0.1:<port>/media/...` 地址一起发给用户。

## 2. 标准工作流（每次建模都遵守）

1. **环境确认**：`CLI status --json` 确认 `blenderReady` 与 `ffmpegReady`（或 MCP `studio_status`）。
2. **需求澄清与建场景**：
   - 需求模糊时最多问 1~2 个关键问题（产品类型与风格、时长/画幅比例、镜头运动方式），其余细节用合理默认值并在回复里说明，不要反复追问卡住进度。
   - 从零建模/导入模型选 `blank_studio`（三点布光摄影棚）；直接演示可选 `product_studio`（圆角音箱+镜头环绕）、`exploded_demo`（五层设备爆炸拆解+镜头联动）。
   - 修改已有场景先 `get` 看 `reviewNote`（用户在预览台填写的退回意见）和当前 `version`。
3. **结构化建模（首选）**：用 `studio_apply_commands` / `CLI apply` 一次原子提交一批命令（1~200 条，任一失败整批不生效）。对象 `id` 用有意义的英文（`bottle_body`、`cap`），用 `group` 归类（`layers`、`front_parts`）方便批量操作。查参数读 [references/commands.md](references/commands.md)，产品造型与配色配方读 [references/product-recipes.md](references/product-recipes.md)。
4. **动画**：
   - 总帧数 `frameEnd = round(fps * duration)`，所有关键帧必须在 `1..frameEnd` 内（超界报错）。先改时长要 `scene.update` 改 `duration` 再重设关键帧范围。
   - 优先用 `animate.preset`（`camera.orbit` 环绕、`explode` 爆炸/合拢、`object.spin` 自转、`object.move` 位移、`object.scale` 缩放、`camera.dolly` 推拉）或 `keyframes.set` 精确打帧。
   - **重摆姿势陷阱**：物体一旦有了 `keyframes`，静态 `object.transform` 的 `location/rotation/scale` 不会覆盖关键帧轨道（只给 warning）。改运动前先 `keyframes.clear` 再重新应用。
5. **渲染快速预览并亲自看图（不可跳过）**：
   - 默认 3 帧（首/中/尾）即可，推荐 `width:640, height:360`（或 `800x450`），**默认用 Cycles CPU `samples: 12` + OIDN 降噪**。无独显机器上 EEVEE 首次编译着色器可能要近 1 分钟甚至失败，不要主动切 EEVEE（软件检测到 EEVEE 失败才会自动回退 Cycles）。
   - MCP `studio_render_preview` 若未在等待期内完成（返回 `running`），用 `studio_get_job(jobId, waitMs: 30000)` 继续等，不要反复短轮询。CLI `preview` 会阻塞到完成并返回 `files`（PNG 路径数组）。
   - **必须用视觉能力查看图片**（MCP 内联图或 Read 工具读 PNG），自检：主体有没有被裁切、爆炸最大态是否出画、文字是否朝向镜头且在标签内、零件有无穿模/悬空、金属玻璃有没有反光、画面明暗是否合适。
6. **向用户展示并等待确认**：
   - 把预览图和预览台链接给用户，未获确认前不渲正式 MP4（后台也会拒绝并返回 `409 APPROVAL_REQUIRED`）。
   - 满足以下任一条件才可 `approve`：用户在对话里明确说“确认/可以/满意/出片/渲染视频吧”；或用户在预览台网页点了「确认当前预览」（`get` 显示 `reviewStatus === "approved"` 且 `approvedVersion === version`）。
   - 用户提修改 -> 按意见执行新一批命令（生成新版本）-> 重新渲染预览 -> 再请用户确认。用户在网页退回时用 `studio_request_changes` / `get` 同步状态。
   - **全自动例外**：仅当用户明确说“不用确认直接出视频 / 全自动生成”时，才可传 `skipApproval: true`（CLI `--skip-approval`）跳过确认。
7. **渲染正式 MP4 并验收**：
   - 建议参数：`engine: "cycles"`、`samples: 24`、`960x540`（或 `640x360` 快速草稿），无独显机器建议场景 `fps: 12` 或 `15`（观感流畅且帧数减半，改 fps 用 `scene.update` 并同步关键帧范围后再预览确认）。
   - MCP `studio_render_video` 立即返回 `jobId`，用 `studio_get_job(jobId, waitMs: 30000)` 循环等待直到完成；CLI `video` 同步等待并在 stderr 打印进度。
   - 完成后核对文件存在、大小合理、`probe` 里 `codec_name === "h264"`、`duration` 符合预期，再把 MP4 文件路径/下载链接、预览台链接发给用户。
   - 失败排查：看 job 的 `error` 和 `recentLogs`（CLI `job --id <jobId>`）；若是 `[STUDIO_SCRIPT_ERROR]` 说明是兜底脚本写错，先修脚本再重试，不要原样盲跑。
8. **导出模型（按需）**：`export --format glb`（通用推荐）、`obj`、`stl`（3D 打印网格）或 `blend`（保留完整 Blender 工程，含材质灯光关键帧）。导出自动排除摄影棚地面与隐藏的布尔切割体。

## 3. 坐标与造型铁律（避免 90% 的低级错误）

- **Z 轴向上**，单位 **米**，旋转单位 **度**（XYZ 欧拉角）。`location` 默认是几何中心；`grounded: true` 表示把包围盒底面放在 `location.z + ground.z`（适合落地摆放与导入模型）。
- **朝向**：相机在 `-Y` 一侧看向原点时，产品正面/标签/文字应朝 **`-Y`**。圆柱默认沿 Z 竖直，横放成正面部件用 `rotation: [90, 0, 0]`。
- **文字 `text`**：默认平躺在局部 XY 平面、正面朝 `+Z`；设 `rotation: [90, 0, 0]` 立起正对 `-Y` 相机。圆柱面贴文字时**起始相机方位角要在正前方 `-90°` 附近**（如 `x=-3, y=-10`），配小角度环绕（`35~50°`），否则字会绕到圆柱侧面看不见。
- **车削 `lathe`**：`params.profile` 为 `[[radius, z], ...]` 自下而上（`z` 是相对物体原点的局部高度），绕 Z 轴旋转，`segments` 默认 64。首尾半径写 `0` 可封口；只写两个点且 `capEnds: false` 就是标签圈/薄环带（半径要比瓶身大 `0.006~0.008` 防闪面）。
- **爆炸 `explode`**：`anchor: "bottom"` 是最底层不动、其余逐层向上抬，`spacing` 是拉开后的相邻层中心间距（薄层板用 `1.0` 左右而不是盲目 `2.0`）。参与 `explode` 的零件**不要设 parent**（小装饰件可 `parent` 到主零件上随它走）。**务必渲染最大展开帧检查整体有没有飞出画面**，并给 `camera` 写 `keyframes.set` 同步抬高 `target`、拉远距离。
- **布尔挖孔**：切割体设 `helper: true`（隐藏不渲染、导出排除），主体加 `modifiers: [{ type: "boolean", operation: "DIFFERENCE", target: "cutter_id" }]`，两者必须有重叠体积。
- **导入模型 `import`**：支持 `.glb/.gltf/.obj/.stl/.ply/.fbx`。`fitSize` 把模型最大边缩放到指定米数，`grounded: true` 落地；文件与关联贴图会自动复制进项目 `assets/`。多网格会合并并把原点移到包围盒中心。朝向不对就调 `rotation` 后看预览确认。

## 4. Python 受控兜底（最后手段）

仅当结构化命令表达不了（如复杂螺旋管、数学曲面、程序化晶格）才用 `scene.set_script`（`studio_set_script` / `CLI script`）。

- **执行时机**：每次预览/视频/导出时，在 Blender 按声明式场景搭好所有物体、材质、修改器、关键帧、灯光相机之后执行。
- **可用环境**：模块 `bpy`、`bmesh`、`mathutils`（及 `Vector`、`Matrix`、`Euler`）、`math`、`random`（固定种子 42）、`itertools`、`functools`、`collections`；变量 `spec`（场景 JSON）、`by_id`（场景 id -> Blender 对象）、`get_obj(id)`；辅助函数 `call_op(op, **kwargs)`（自动按 RNA 过滤无效参数）。
- 新建对象后设 `obj["studio_id"] = "my_proc_obj"`，并手动建 `bpy.data.materials.new` 设置 Principled BSDF 赋给 `obj.data.materials`（声明式 `object.material` 命令只作用于 `spec.objects` 里声明的对象，**管不到脚本新建的网格**）。脚本里可以用 `obj.keyframe_insert` 给 Python 自建对象做动画。
- **严格禁止**：文件读写（`open`/`pathlib`/`bpy.data.libraries`/`bpy.data.images.load`）、进程/系统调用（`subprocess`/`os.system`）、网络（`socket`/`urllib`/`requests`）、`eval`/`exec`/`__import__`、退出 Blender、保存/打开 `.blend` 文件。提交前正则拦截 + 运行时 `__import__` 白名单双重限制。
