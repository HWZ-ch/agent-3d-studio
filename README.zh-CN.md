# Agent 3D Studio

[English](README.md) | **简体中文**

一个为 AI Agent 设计的**本地 3D 建模与动画出片工作台**，由 **Blender + FFmpeg** 驱动，并配套一个**通用 Agent 技能包**（位于 `skills/agent-3d-studio/`）。

不是让大模型每次从零手写一堆 Blender Python 代码去碰运气，而是给 AI 一套**结构化建模命令** + **受控 Python 兜底** + **低成本 Cycles 预览图** + **人工确认门槛** + **一键渲染 H.264 MP4 / 导出 GLB/OBJ/STL**。AI 可以通过 **MCP 工具（23 个）**、**命令行 CLI** 或 **HTTP 接口**调用它，还配有一个干净的**网页预览确认台**。

## 真实渲染效果（全部由本项目本地渲染生成）

| 琥珀香水瓶展示（车削瓶身 + 金属盖 + 标签环 + 3D 文字 + 50° 镜头环绕） | 分层爆炸拆解（5 层零件自动展开、悬停、合拢 + 镜头联动） |
| --- | --- |
| ![香水瓶正面预览](docs/media/perfume-front.png) | ![爆炸最大展开预览](docs/media/exploded-view.png) |

| 镜头环绕侧面角度检查 | 程序化双螺旋雕塑（受控 Python 兜底 `bmesh` 建模） |
| --- | --- |
| ![香水瓶环绕预览](docs/media/perfume-orbit.png) | ![Python 兜底双螺旋](docs/media/python-helix.png) |

▶ 本地实际渲染的 H.264 MP4 示例（12 fps，36 帧，3 秒，640×360）：[docs/media/perfume-showcase.mp4](docs/media/perfume-showcase.mp4)

## 核心能力

- **参数化建模**：立方体、球、二十面体球、圆柱、圆锥/圆台、圆环、平面、车削体 `lathe`（用 `[半径, z]` 轮廓点旋转出瓶身/花瓶/瓶盖）、平滑曲线圆管 `curve_tube`（把手/管线/圆环装饰）、3D 文字、自定义顶点面网格。
- **修改器**：倒角、阵列、镜像、布尔（差/并/交，切割体用 `helper:true` 自动隐藏且导出排除）、实体化加厚、表面细分、线框骨架。
- **导入外部模型**：支持 `.glb / .gltf / .obj / .stl / .ply / .fbx`；自动把模型文件及引用的贴图/MTL 复制进项目 `assets/` 保证可复现，`fitSize` 归一化尺寸、`grounded` 自动落地。
- **材质、灯光、相机**：Principled BSDF（颜色、金属度、粗糙度、透射/IOR、透明度、自发光），`AREA`/`POINT`/`SUN`/`SPOT` 灯光，相机自动注视目标点（`TRACK_TO`）并支持对焦景深。
- **动画预设**：镜头环绕 `camera.orbit`、推拉 `camera.dolly`、自转 `object.spin`、位移 `object.move`（支持错峰）、缩放 `object.scale`、爆炸拆解 `explode`（按轴锚点/径向，支持自动合拢回位），以及精确 `keyframes.set` / `keyframes.clear`。
- **Python 受控兜底**：只在结构化命令表达不了时写 `bmesh`/`mathutils` 几何代码；提交前有静态规则拦截，运行时有模块白名单和受限内置函数。
- **预览确认与版本管理**：每次修改存独立版本快照，支持撤销/重做；状态机区分「草稿 / 预览已出待确认 / 已确认 / 退回修改」；Blender 逐帧渲染 PNG 后由 FFmpeg 编码 H.264 MP4（`yuv420p`、`+faststart`），用 `ffprobe` 校验并保存 `.blend` 工程。
- **导出格式**：`GLB`、`OBJ`（含 `.mtl`）、`STL`、`BLEND`（网格格式自动排除地面和切割体）。

## 整体结构

```text
你的 Agent（TRAE / Claude Code / Codex / Cursor / ...）
   ├── 通用技能  skills/agent-3d-studio    （标准工作流 + CLI 包装脚本 + 命令参考 + 产品配方）
   ├── MCP 服务  src/mcp-server.js         （23 个 studio_* 工具，预览图可直接内联给 AI 看）
   └── CLI      src/cli.js                 （Shell 或人用，支持 --json）
            │
            ▼  （首次调用自动拉起本地后台服务）
   本地 HTTP 服务  src/server.js  （默认 http://127.0.0.1:3737）
            ├── ProjectStore   不可变版本快照、撤销/重做、确认状态机
            ├── JobManager     串行渲染队列、进度、日志、取消任务
            ├── 网页预览台 UI  看预览图/MP4、查物体列表、点「确认当前预览」或填意见「退回修改」
            └── Blender + FFmpeg  worker.py 建模与渲染，FFmpeg 合成 MP4
```

所有场景版本和渲染产物都落盘保存在 `data/` 里，后台重启或 MCP 断连重开都不会丢模型进度。

## 快速开始

### 环境要求

- **Node.js >= 20** 和 **git**。
- **Windows 10/11 x64**：不需要提前装任何东西——运行 `npm run setup` 会自动把便携版 **Blender 4.5 LTS**（带 SHA-256 校验）和 **FFmpeg** 下载解压到项目自己的 `runtime/` 目录，不污染系统环境。
- **macOS / Linux**：请先自行安装 **Blender 4.5+** 和 **FFmpeg**（macOS 可用 `brew install --cask blender && brew install ffmpeg`；Ubuntu/Debian 可用 `sudo apt install blender ffmpeg`，或从 Blender 官网下载压缩包加入 PATH）。再运行 `npm run setup` 会自动在 PATH 里找到它们并把绝对路径写进 `runtime/runtime-info.json`。也可以直接设置环境变量 `BLENDER_PATH`、`FFMPEG_PATH` 指定可执行文件位置。

### 安装与启动

```bash
git clone https://github.com/HWZ-ch/agent-3d-studio.git
cd agent-3d-studio
npm install
npm run setup
npm test

# 打开网页预览确认台 http://127.0.0.1:3737
npm start
```

平时**不需要一直开着 `npm start`**：MCP 工具、CLI 和技能里的 `studio.mjs` 在首次调用时都会自动拉起本地后台服务。需要停止后台时运行 `npm run cli -- stop`。

## 把通用技能装进你的 Agent

本技能遵循标准 Agent Skills 目录规范（`SKILL.md` 里只有 `name` 和 `description` 前置字段，外加 `references/` 和 `scripts/`），**凡是支持技能目录的 Agent 客户端都能用**。

仓库里的标准源目录就是 **`skills/agent-3d-studio/`**——你也可以手动把整个文件夹拷进任何客户端的技能目录。用脚本安装更省事：

```bash
# 自动检测本机已装的客户端（TRAE 中文版 / Claude Code / Codex / Gemini）并安装到各自全局目录
npm run install:skill

# 指定客户端安装
npm run install:skill -- --client trae-cn --global --force
npm run install:skill -- --client trae --global --force          # TRAE 国际版
npm run install:skill -- --client claude --global --force        # Claude Code
npm run install:skill -- --client codex --global --force         # Codex（~/.codex/skills）
npm run install:skill -- --client trae --project --target /你的项目路径   # 装到 <项目>/.trae/skills

# 任意自定义技能根目录（<目录>/agent-3d-studio）
node skills/agent-3d-studio/scripts/install.mjs --dir /自定义/skills目录 --force
```

各客户端默认安装位置对照：

| 客户端 | `--client` 参数 | 全局目录 | 项目级目录（加 `--project`） |
| --- | --- | --- | --- |
| TRAE 中文版 | `trae-cn` | `~/.trae-cn/skills/agent-3d-studio` | `<项目>/.trae/skills/agent-3d-studio` |
| TRAE 国际版 | `trae` | `~/.trae/skills/agent-3d-studio` | `<项目>/.trae/skills/agent-3d-studio` |
| Claude Code | `claude` | `~/.claude/skills/agent-3d-studio` | `<项目>/.claude/skills/agent-3d-studio` |
| Codex | `codex` | `~/.codex/skills/agent-3d-studio` | `<项目>/.agents/skills/agent-3d-studio` |
| Gemini CLI | `gemini` | `~/.gemini/skills/agent-3d-studio` | `<项目>/.gemini/skills/agent-3d-studio` |
| Cursor | `cursor` | `~/.cursor/skills/agent-3d-studio` | `<项目>/.cursor/skills/agent-3d-studio` |
| 通用技能目录 | `agents` | `~/.agents/skills/agent-3d-studio` | `<项目>/.agents/skills/agent-3d-studio` |

安装后请**新开一个 Agent 对话（或重启客户端）**，让它重新扫描技能目录。

### 把技能单独拷到别的机器（自动拉取建模引擎）

如果全局安装的技能不在本仓库里，也找不到本地引擎，`scripts/studio.mjs` 会返回退出码 `2` 和 `STUDIO_NOT_FOUND` JSON。技能里的说明会引导 AI 先征得你同意（或你已经要求一键装好时），执行：

```bash
node "<SKILL_DIR>/scripts/studio.mjs" --auto-install status --json
```

它会自动把 `https://github.com/HWZ-ch/agent-3d-studio.git` 克隆到 `~/.agent-3d-studio/repo`，执行 `npm install --omit=dev` 和 `npm run setup`，并把路径写入 `~/.agent-3d-studio/config.json`，之后就能自动找到引擎了。你也可以手动设置 `AGENT_STUDIO_HOME=/路径/agent-3d-studio` 或传 `--studio-home`。如果你 fork 了仓库，可用 `AGENT_STUDIO_REPO_URL` 指定你自己的仓库地址。

## 配置 MCP（推荐，AI 能在对话里直接内联看到预览图）

不配 MCP 时技能也能正常工作（自动用 CLI 跑 Blender，再用读文件工具看 PNG）。**配上 MCP 后**，预览渲染结果会直接以图片形式内联返回给模型，看图更及时。

在仓库目录运行：

```bash
npm run mcp:config
```

把打印出来的 JSON 合并进你客户端的 MCP 配置（`mcp.json`）的 `mcpServers` 中，然后让客户端重载 MCP 即可。格式参考（也可看 [mcp.example.json](mcp.example.json)）：

```json
{
  "mcpServers": {
    "agent-3d-studio": {
      "command": "/你的/node绝对路径",
      "args": ["/你的仓库绝对路径/src/mcp-server.js"],
      "env": {
        "AGENT_STUDIO_HOME": "/你的仓库绝对路径"
      }
    }
  }
}
```

`npm run mcp:config` 会自动填好你机器上的 `node.exe` 准确路径和仓库绝对路径，省去手动改路径出错。网页预览台右上角的 **「MCP / 技能」** 按钮也会显示当前机器可直接复制的配置。

## 标准工作流程与示例提示词

技能规定了一套稳妥默认流程：

1. `studio_status`：检查后台和 Blender/FFmpeg 是否就绪。
2. `studio_create_scene`（可选 `blank_studio` 空白摄影棚、`product_studio` 音箱示例、`exploded_demo` 爆炸示例）新建场景，或对已有场景 `studio_get_scene`（若你在网页写过退回意见，这里能读到 `reviewNote`）。
3. `studio_apply_commands` 一次原子提交 1~200 条结构化命令，配合 `studio_animate` 加动画预设。
4. `studio_render_preview` 渲染首/中/尾关键帧预览图（Cycles CPU，约 12 采样），**AI 先自己看图检查构图、材质和朝向**。
5. 把预览图发给你确认：你回复“确认/出片”，或者在网页预览台点 **「确认当前预览」**，AI 才执行 `studio_approve_scene` 并渲染 MP4。不满意就提修改意见（或点网页的 **「退回修改」**），AI 改完重新出预览。
6. `studio_render_video` 提交渲染任务，AI 用 `studio_get_job`（`waitMs=30000`）等待完成并核对 `ffprobe`（编码为 `h264`、时长正确），把 MP4 路径/链接发给你；需要的话再用 `studio_export_scene` 导出 GLB/STL 等模型文件。

**出正式视频默认有确认拦截**：未经确认直接调用 `studio_render_video` 会被后台拒绝（HTTP `409 APPROVAL_REQUIRED`）。只有你明确说“不用确认直接出片 / 全自动生成”，AI 才会传 `skipApproval: true`（CLI `--skip-approval`）跳过这一步。

可以直接复制给 AI 的提示词：

- `用 agent-3d-studio 技能帮我做一个琥珀色护肤品瓶子：金色瓶盖、米白标签，镜头做 50° 左右环绕 3 秒。先出 3 张预览图让我确认，不要直接出视频。`
- `导入我桌面上的 product.glb 放到深色圆形展台上，做一个 3 秒转台 MP4，先预览确认。`
- `帮我搭一个五层智能硬件结构，沿 Z 轴爆炸展开停住再合拢，一共 5 秒，注意检查最大展开态不要裁切出画。`
- `全自动模式：做一个白色哑光智能音箱配橙色装饰环，直接渲染 2 秒 MP4，不用等我确认。`

## CLI 命令速查

可用 `npm run cli -- <命令>` 或 `node src/cli.js <命令>`，也可以走技能包装脚本 `node skills/agent-3d-studio/scripts/studio.mjs <命令>`：

```bash
node src/cli.js status --json
node src/cli.js create --name "香水瓶演示" --template blank_studio
node src/cli.js add --type cylinder --id cap --radius 0.48 --depth 0.78 --at 0,0,2.98 --color "#D7B57A" --metallic 1 --roughness 0.2
node src/cli.js apply --file commands.json          # 或 --commands '<JSON>' / --file -（标准输入）
node src/cli.js animate --preset camera.orbit --degrees 50 --start 1 --end 36
node src/cli.js preview --frames 1,18,36 --width 640 --height 360 --samples 12
node src/cli.js approve
node src/cli.js video --width 640 --height 360 --samples 12
node src/cli.js export --format glb
node src/cli.js undo                                 # 或 redo
node src/cli.js stop
```

运行 `node src/cli.js --help` 查看全部参数。给 AI 查阅的完整命令参数文档见 [skills/agent-3d-studio/references/commands.md](skills/agent-3d-studio/references/commands.md)，造型配方与配色见 [skills/agent-3d-studio/references/product-recipes.md](skills/agent-3d-studio/references/product-recipes.md)。

## 坐标约定与渲染速度预期

- **坐标系**：Blender 右手系 Z 向上，单位**米**，旋转单位**度**（XYZ 欧拉角）。相机在 `-Y` 看向 `+Y` 时，产品正面、标签和文字朝 **`-Y`**；文字默认平躺在 XY 平面，要立起来正对 `-Y` 相机需设 `rotation: [90, 0, 0]`。
- **默认引擎为 Cycles CPU**（开启 OpenImageDenoise 降噪和 AgX 色彩管理）。在核显机器（实测 Intel Iris Xe / i5-1340P）上，EEVEE 首次编译着色器可能耗时约 60 秒甚至无头失败，而 640×360 / 12 采样的 Cycles 单帧降噪预览只要约 4~7 秒。若显式指定了 EEVEE 且因驱动/环境失败（非用户脚本错误），系统会自动回退到 Cycles 重试。
- **核显上的大致耗时参考**：
  - 640×360 / 12 spp 的 3 张预览图：约 20~35 秒。
  - 3 秒 MP4（640×360、12 fps 共 36 帧、12 spp）：约 4.5 分钟。
  - CPU 渲染建议 `fps` 设为 `12` 或 `15` 配合匀速镜头运动；分辨率升高或使用大面积玻璃透射材质会成比例拉长渲染时间。
- 有独显的用户可以在自己的驱动环境正常支持无头 EEVEE 时显式传 `--engine eevee` 使用 GPU 渲染。

## 配置项与环境变量

| 环境变量 | 默认值 | 作用 |
| --- | --- | --- |
| `AGENT_STUDIO_HOME` | 仓库根目录（或按技能查找规则） | 本软件仓库根目录 |
| `AGENT_STUDIO_PORT` | `3737` | 本地 HTTP 预览服务端口 |
| `AGENT_STUDIO_HOST` | `127.0.0.1` | 监听地址（默认仅本机回环） |
| `AGENT_STUDIO_URL` | `http://127.0.0.1:<port>` | MCP/CLI 访问后台的基础 URL |
| `AGENT_STUDIO_DATA_DIR` | `./data` | 场景版本、渲染图、视频与任务记录的存放目录 |
| `BLENDER_PATH` | 便携包路径（读自 `runtime-info.json`） | 指定 Blender 可执行文件路径 |
| `FFMPEG_PATH` / `FFPROBE_PATH` | 读自 `runtime-info.json` / `ffmpeg` | 指定 FFmpeg / ffprobe 可执行文件路径 |
| `AGENT_STUDIO_NO_AUTOSTART` | 未设置 | 设为 `1` 时禁止 MCP/CLI 自动后台拉起服务 |
| `AGENT_STUDIO_AUTO_INSTALL` | 未设置 | 设为 `1` 时技能包装脚本在找不到引擎时自动克隆安装 |
| `AGENT_STUDIO_CONFIG_DIR` | `~/.agent-3d-studio` | 技能安装/定位配置文件 `config.json` 所在目录 |

## Python 兜底沙箱拦截了什么

- **入库前静态检查**：拦截 `open(`、`eval(`、`exec(`、`__import__(`、`subprocess`、`shutil`、`socket`、`urllib`、`requests`、`ctypes`、`pathlib`、危险 `os.*` 方法，以及 `bpy.ops.wm.save_as_mainfile` / `open_mainfile` / `read_factory_settings`、`bpy.data.libraries`、`bpy.data.images.load` 等文件读写入口。
- **Blender 运行时限制**：脚本在受限 `__builtins__` 下执行（不提供内置 `open`/`exec`/`eval`，`__import__` 只放行 `bpy`、`bmesh`、`mathutils`、`math`、`random`、`itertools`、`functools`、`collections`），并提供 `Vector`/`Matrix`/`Euler`、`spec`、`by_id`、`get_obj`、`call_op` 辅助建模。
- **边界说明**：这是一套防止误写文件/联网/留脏工程文件的实用护栏，不是抵御蓄意攻击的虚拟机沙箱。处理不可信输入时请自行审查脚本，服务地址保持默认 `127.0.0.1`，不要暴露到公网。

## 目录结构

```text
agent-3d-studio/
├── skills/agent-3d-studio/     # 通用 Agent 技能唯一源（可拷到任意客户端）
│   ├── SKILL.md
│   ├── references/             # 完整命令参数说明 + 产品展示造型配方
│   └── scripts/                # studio.mjs（跨平台包装与自举安装）、install.mjs（多客户端安装器）
├── src/
│   ├── core/                   # schemas、commands、templates、store、jobs、blender 执行器、资源打包
│   ├── blender/worker.py       # Blender 后台工作脚本（建模、材质、修改器、动画、渲染、导出）
│   ├── ui/                     # 网页预览确认台（HTML/CSS/原生 JS）
│   ├── server.js               # HTTP 服务与 REST API（支持 MP4 Range 播放）
│   ├── mcp-server.js           # MCP stdio 服务（23 个 studio_* 工具）
│   ├── cli.js / client.js      # 命令行工具与带自动拉起功能的 HTTP 客户端
├── scripts/
│   ├── setup-runtime.mjs       # Windows 便携包下载 / macOS & Linux 系统环境检测
│   ├── mcp-config.mjs          # 打印本机准确可用的 MCP 配置 JSON
│   ├── sync-skill.mjs          # 把 skills/ 同步到本地开发用 .trae/skills/
│   └── smoke-test.mjs          # 真实 Blender 全流程端到端冒烟测试
├── tests/                      # 单元测试 + MCP stdio 集成测试（不需要 Blender，秒级完成）
└── docs/media/                 # README 中展示的真实渲染图片与 MP4
```

## 测试

```bash
npm test           # 快速单元 + MCP 协议测试（约 15 秒，不启动 Blender）
npm run test:e2e   # 真实 Blender + FFmpeg 全流程 E2E（通过 MCP 建模渲染、测沙箱、导出并重导 GLB、渲染 MP4；核显上约 7~10 分钟）
```

## 开源协议与第三方说明

- 本项目自有代码与技能采用 **MIT License**，详见 [LICENSE](LICENSE)。
- **Blender** 遵循 **GPL-3.0-or-later**。本仓库不分发 Blender 二进制：`npm run setup` 在安装阶段从 Blender 官网 `download.blender.org` 下载官方构建包（或调用你系统已装的 Blender），运行时作为独立子进程调用。
- **FFmpeg** 按构建配置遵循 **LGPL-2.1+ / GPL**。运行环境安装时从第三方发布页（Windows 为 `gyan.dev`）下载并以独立命令行程序调用；GitHub 仓库内不包含任何 FFmpeg 二进制文件。
- 运行时依赖：`@modelcontextprotocol/sdk`（MIT）与 `zod`（MIT）。

[![by HWZ](src/ui/hwz-icon.png)](https://github.com/HWZ-ch) by **HWZ**
