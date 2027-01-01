# Agent 3D Studio

**English** | [简体中文](README.zh-CN.md)

An **Agent-first local 3D modeling and MP4 animation studio** powered by **Blender** + **FFmpeg**, shipped together with a **universal Agent Skill** (`skills/agent-3d-studio`).

Instead of asking an LLM to write raw Blender scripts from scratch and hope for the best, Agent 3D Studio gives any AI agent **structured modeling commands**, a **sandboxed Python fallback**, **fast Cycles preview stills**, an explicit **human approval gate**, and **one-command H.264 MP4 rendering and GLB/OBJ/STL export** — controlled via **MCP tools**, a **CLI**, or an **HTTP API**, with a clean **web preview console**.

![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)
![Node >= 20](https://img.shields.io/badge/Node.js-%3E%3D20-339933)
![Blender 4.5](https://img.shields.io/badge/Blender-4.5%20LTS-e87d0d)
![MCP](https://img.shields.io/badge/MCP-23%20tools-8b5cf6)

## Showcase (rendered locally by this project)

| Amber perfume showcase (lathe body + gold cap + curved label + text + 50° orbit) | Exploded view (5 layers, auto explode → hold → reassemble with camera lift) |
| --- | --- |
| ![Perfume front preview](docs/media/perfume-front.png) | ![Exploded view max separation](docs/media/exploded-view.png) |

| Orbit angle check | Procedural double-helix sculpture (sandboxed Python fallback, `bmesh`) |
| --- | --- |
| ![Perfume orbit preview](docs/media/perfume-orbit.png) | ![Python fallback helix](docs/media/python-helix.png) |

▶ Sample H.264 MP4 rendered locally (36 frames @ 12 fps, 640×360): [docs/media/perfume-showcase.mp4](docs/media/perfume-showcase.mp4)

## What you can do with it

- **Parametric modeling**: `box`, `sphere`, `ico_sphere`, `cylinder`, `cone`, `torus`, `plane`, `lathe` (bottles/vases from `[radius, z]` profiles), `curve_tube` (handles, pipes, rings), `text`, custom `mesh`.
- **Modifiers**: bevel, array, mirror, boolean (`DIFFERENCE`/`UNION`/`INTERSECT` with hidden cutter helpers), solidify, subdivision surface, wireframe.
- **Import your models**: `.glb`, `.gltf`, `.obj`, `.stl`, `.ply`, `.fbx` (model + textures/MTL are copied into the project for reproducible renders; `fitSize` and `grounded` normalize placement).
- **Materials, lights, camera**: Principled BSDF (color, metallic, roughness, transmission/IOR, alpha, emission), `AREA`/`POINT`/`SUN`/`SPOT` lights, look-at camera with `TRACK_TO`, optional DOF focused on target.
- **Animation presets**: `camera.orbit`, `camera.dolly`, `object.spin`, `object.move` (with stagger), `object.scale`, `explode` (axis-anchored or radial, optional auto-return), plus explicit `keyframes.set` / `keyframes.clear` (`BEZIER`/`LINEAR`/`CONSTANT`).
- **Sandboxed Python fallback** for procedural geometry that structured commands cannot express (`bmesh` spiral tubes, mathematical surfaces), protected by pre-submission static checks and a runtime module whitelist.
- **Preview → Approve → Render MP4**: versioned scene snapshots (`undo`/`redo`), low-cost preview stills at chosen frames, explicit approval state (`draft` / `preview_ready` / `approved` / `changes_requested`), Blender PNG-sequence rendering encoded by FFmpeg (`libx264`, `yuv420p`, `+faststart`) with `ffprobe` verification and `.blend` saving.
- **Export**: `GLB`, `OBJ` (+ `.mtl`), `STL`, `BLEND` (model meshes only for mesh formats; studio ground and helper cutters excluded).

## How it fits together

```text
Your Agent (TRAE / Claude Code / Codex / Cursor / ...)
   ├── Universal Skill  skills/agent-3d-studio      (workflow + CLI wrapper + reference recipes)
   ├── MCP Server       src/mcp-server.js            (23 studio_* tools, inline preview images)
   └── CLI              src/cli.js                   (human or shell scripts, --json)
            │
            ▼  (auto-starts local daemon on demand)
   Local HTTP Server   src/server.js  (127.0.0.1:3737)
            ├── ProjectStore         immutable scene versions, undo/redo, approval state machine
            ├── JobManager           serial render queue, progress, logs, cancellation
            ├── Preview Console UI   web UI to view previews/MP4, inspect objects, approve or request changes
            └── Blender + FFmpeg     worker.py builds & renders; FFmpeg encodes H.264 MP4
```

Data and scene versions are persisted on disk (`data/`), so restarting the daemon or reconnecting MCP never loses modeling progress.

## Quick start

### Requirements

- **Node.js >= 20** (tested on Node 22/26) and **git**.
- **Windows 10/11 x64**: nothing else to install beforehand — `npm run setup` downloads portable **Blender 4.5 LTS** (SHA-256 verified) and **FFmpeg** into `runtime/` inside the project folder.
- **macOS / Linux**: install **Blender 4.5+** and **FFmpeg** yourself first (e.g. `brew install --cask blender && brew install ffmpeg` on macOS; `sudo apt install blender ffmpeg` or official Blender tarball on Linux). `npm run setup` will locate them on `PATH` and record their paths. You can also point `BLENDER_PATH` / `FFMPEG_PATH` at specific binaries.

### Install & run

```bash
git clone https://github.com/HWZ-ch/agent-3d-studio.git
cd agent-3d-studio
npm install
npm run setup
npm test

# Open the preview console (http://127.0.0.1:3737)
npm start
```

You do **not** need `npm start` running permanently: MCP tools, the CLI, and the skill's `studio.mjs` wrapper all auto-start a detached local daemon on first use. Use `npm run cli -- stop` to stop the background daemon gracefully.

## Install the universal skill into your Agent

The skill follows the standard `SKILL.md` layout (`name` + `description` frontmatter, `references/`, `scripts/`) and works with **any client that supports Agent Skills**.

Canonical source folder in this repo: **`skills/agent-3d-studio/`** (you can also copy that whole folder directly into your agent's skills directory).

Using the installer script from this repo:

```bash
# Auto-detect installed clients (TRAE CN / Claude Code / Codex / Gemini) and install globally
npm run install:skill

# Explicit targets
npm run install:skill -- --client trae-cn --global --force
npm run install:skill -- --client trae --global --force          # TRAE International
npm run install:skill -- --client claude --global --force        # Claude Code
npm run install:skill -- --client codex --global --force         # Codex (~/.codex/skills)
npm run install:skill -- --client trae --project --target /path/to/your/project   # <project>/.trae/skills

# Any custom skills root (repeat --dir or comma-separate for multiple)
node skills/agent-3d-studio/scripts/install.mjs --dir /custom/skills/root --force
```

What gets installed where:

| Client | `--client` | Global destination | Project destination (`--project`) |
| --- | --- | --- | --- |
| TRAE CN | `trae-cn` | `~/.trae-cn/skills/agent-3d-studio` | `<project>/.trae/skills/agent-3d-studio` |
| TRAE International | `trae` | `~/.trae/skills/agent-3d-studio` | `<project>/.trae/skills/agent-3d-studio` |
| Claude Code | `claude` | `~/.claude/skills/agent-3d-studio` | `<project>/.claude/skills/agent-3d-studio` |
| Codex | `codex` | `~/.codex/skills/agent-3d-studio` | `<project>/.agents/skills/agent-3d-studio` |
| Gemini CLI | `gemini` | `~/.gemini/skills/agent-3d-studio` | `<project>/.gemini/skills/agent-3d-studio` |
| Cursor | `cursor` | `~/.cursor/skills/agent-3d-studio` | `<project>/.cursor/skills/agent-3d-studio` |
| Generic agents dir | `agents` | `~/.agents/skills/agent-3d-studio` | `<project>/.agents/skills/agent-3d-studio` |

Start a **new agent conversation** (or restart the client) after installing so it rescans skills.

### Using the skill on another machine (auto-bootstrap engine)

If the skill is installed globally (outside this repo) and the skill's CLI wrapper cannot find an `agent-3d-studio` checkout, `scripts/studio.mjs` exits with code `2` and a `STUDIO_NOT_FOUND` JSON message. The skill knows to ask your permission (or proceed if you already asked for hands-free setup) and run:

```bash
node "<SKILL_DIR>/scripts/studio.mjs" --auto-install status --json
```

This clones `https://github.com/HWZ-ch/agent-3d-studio.git` into `~/.agent-3d-studio/repo`, runs `npm install --omit=dev` and `npm run setup`, and writes `~/.agent-3d-studio/config.json` so future skill calls find the engine automatically. You can also set `AGENT_STUDIO_HOME=/path/to/agent-3d-studio` or pass `--studio-home /path/to/agent-3d-studio` explicitly. (`AGENT_STUDIO_REPO_URL` overrides the git URL if you forked the repo.)

## Configure MCP (recommended for inline preview images)

Without MCP, the skill uses its built-in CLI wrapper and reads rendered PNGs from disk. **With MCP**, preview renders come back **inline as images** so the model sees them immediately.

Run:

```bash
npm run mcp:config
```

Copy the printed `mcpServers` block into your client's MCP config (`mcp.json` or equivalent settings UI) and restart/rescan MCP servers. Example shape (see also [mcp.example.json](mcp.example.json)):

```json
{
  "mcpServers": {
    "agent-3d-studio": {
      "command": "/path/to/node",
      "args": ["/absolute/path/to/agent-3d-studio/src/mcp-server.js"],
      "env": {
        "AGENT_STUDIO_HOME": "/absolute/path/to/agent-3d-studio"
      }
    }
  }
}
```

`npm run mcp:config` fills in your exact `node` binary path and repository path automatically, so prefer it over hand-editing paths. The web UI also has a **MCP / 技能** button that displays and copies the exact config for your machine.

## Workflow & example prompts

The skill enforces a safe default loop:

1. `studio_status` → check Blender/FFmpeg readiness (or bootstrap).
2. `studio_create_scene` (`blank_studio`, `product_studio`, or `exploded_demo`) or `studio_get_scene` on an existing scene (reads `reviewNote` if the user rejected a preview in the web UI).
3. `studio_apply_commands` (1–200 atomic structured commands) and/or `studio_animate` presets.
4. `studio_render_preview` at key frames (start / middle / end, Cycles CPU, ~12 samples) → **agent visually inspects images**.
5. Show previews to the user → wait for confirmation (`studio_approve_scene` or user clicks **确认当前预览** in the web UI). If user requests changes (`studio_request_changes` or web UI button), iterate and preview again.
6. `studio_render_video` → poll `studio_get_job(jobId, waitMs=30000)` until `succeeded` → verify MP4 (`ffprobe` codec `h264`, duration) → return MP4 path / URL to user. Optionally `studio_export_scene` (`glb`/`obj`/`stl`/`blend`).

**Video rendering is gated by approval.** Calling `studio_render_video` on an unapproved version returns HTTP `409 APPROVAL_REQUIRED`. Only when the user explicitly asks for fully automatic rendering (`"render the video directly without asking me to confirm"`) does the agent pass `skipApproval: true` (`--skip-approval` in CLI).

Example prompts you can paste into your agent:

- `Use agent-3d-studio to build an amber skincare bottle with a gold cap and cream label. Do a gentle 50-degree camera sway for 3 seconds. Render 3 preview stills first and let me confirm before rendering the MP4.`
- `Import my product.glb from ~/Desktop, put it on a round dark pedestal, make a 3-second turntable MP4, preview first.`
- `Create a 5-layer smart hardware stack that explodes along Z, holds, and reassembles in 5 seconds. Check that the fully exploded state is not cropped.`
- `Fully automatic mode: build a matte white smart speaker with an orange ring and render a 2s MP4 without asking me to confirm.`

## CLI quick reference

Run via `npm run cli -- <command>` or `node src/cli.js <command>` (or through the skill wrapper `node skills/agent-3d-studio/scripts/studio.mjs <command>`):

```bash
node src/cli.js status --json
node src/cli.js create --name "Perfume Demo" --template blank_studio
node src/cli.js add --type cylinder --id cap --radius 0.48 --depth 0.78 --at 0,0,2.98 --color "#D7B57A" --metallic 1 --roughness 0.2
node src/cli.js apply --file commands.json          # or --commands '<JSON>' / --file - (stdin)
node src/cli.js animate --preset camera.orbit --degrees 50 --start 1 --end 36
node src/cli.js preview --frames 1,18,36 --width 640 --height 360 --samples 12
node src/cli.js approve
node src/cli.js video --width 640 --height 360 --samples 12
node src/cli.js export --format glb
node src/cli.js undo                                 # or redo
node src/cli.js stop
```

Run `node src/cli.js --help` for all flags. Structured command schemas and parameter details for agents live in [skills/agent-3d-studio/references/commands.md](skills/agent-3d-studio/references/commands.md), and product recipes/palettes in [skills/agent-3d-studio/references/product-recipes.md](skills/agent-3d-studio/references/product-recipes.md).

## Coordinate conventions & render performance

- **Coordinates**: Blender Z-up, **meters**, **degrees** (XYZ Euler). When camera sits on the `-Y` side looking toward `+Y`, product fronts, labels, and text face **`-Y`**; text objects lie flat in XY by default, so use `rotation: [90, 0, 0]` to stand them up facing `-Y`.
- **Engine default is Cycles CPU** (`denoise: true`, OpenImageDenoise, `AgX` color management). On integrated GPUs (tested on Intel Iris Xe / i5-1340P), EEVEE first-frame shader compilation can take ~60 s or fail headlessly, whereas a 640×360 12-sample Cycles preview frame with denoising takes ~4–7 s. If EEVEE is explicitly requested and fails without a user-script error, the job automatically falls back to Cycles.
- **Rough timings on an Iris Xe iGPU (CPU Cycles)**:
  - 3 preview stills at 640×360 / 12 spp: ~20–35 s.
  - 3 s MP4 at 640×360 / 12 fps (36 frames) / 12 spp: ~4.5 minutes.
  - For smoother-looking CPU renders use `fps: 12` or `15` with linear camera orbit easing; increasing resolution or using heavy glass `transmission` increases render time proportionally.
- If you have a dedicated GPU and a preconfigured Blender scene, you can edit `src/blender/worker.py` (`scene.cycles.device = 'CPU'`) or use `--engine eevee` where your driver supports headless EEVEE.

## Configuration & environment variables

| Variable | Default | Purpose |
| --- | --- | --- |
| `AGENT_STUDIO_HOME` | repo root (or config lookup) | Path to this repository's root directory |
| `AGENT_STUDIO_PORT` | `3737` | Local HTTP preview server port |
| `AGENT_STUDIO_HOST` | `127.0.0.1` | Bind address (localhost only by default) |
| `AGENT_STUDIO_URL` | `http://127.0.0.1:<port>` | Base URL used by MCP/CLI to reach the daemon |
| `AGENT_STUDIO_DATA_DIR` | `./data` | Directory for scene versions, renders, videos, job DB |
| `BLENDER_PATH` | portable from `runtime/runtime-info.json` | Explicit path to `blender` executable |
| `FFMPEG_PATH` / `FFPROBE_PATH` | from `runtime-info.json` / `ffmpeg` | Explicit paths to FFmpeg binaries |
| `AGENT_STUDIO_NO_AUTOSTART` | unset | Set to `1` to forbid MCP/CLI from auto-starting `src/server.js` |
| `AGENT_STUDIO_AUTO_INSTALL` | unset | Set to `1` so the skill wrapper auto-bootstraps a missing engine checkout |
| `AGENT_STUDIO_CONFIG_DIR` | `~/.agent-3d-studio` | Where the skill installer/wrapper stores its `config.json` |

## Python fallback sandbox (what it blocks)

- **Static check before saving**: regex rules reject `open(`, `eval(`, `exec(`, `__import__(`, `subprocess`, `shutil`, `socket`, `urllib`, `requests`, `ctypes`, `pathlib`, dangerous `os.*` calls, `bpy.ops.wm.save_as_mainfile` / `open_mainfile` / `read_factory_settings`, `bpy.data.libraries`, and `bpy.data.images.load`.
- **Runtime guard inside Blender**: restricted `__builtins__` (no `open`, `exec`, `eval`, `__import__` of non-whitelisted modules) with an import whitelist of `bpy`, `bmesh`, `mathutils`, `math`, `random`, `itertools`, `functools`, `collections`. Scripts get `Vector`/`Matrix`/`Euler`, `spec`, `by_id`, `get_obj`, and `call_op`.
- **Scope note**: this is a practical guardrail to keep modeling scripts honest and reproducible, not a hardened VM boundary against a determined adversary. Always review scripts on untrusted inputs and bind the HTTP server to `127.0.0.1` (default) rather than a public interface.

## Project layout

```text
agent-3d-studio/
├── skills/agent-3d-studio/     # Canonical universal Agent Skill (copy or install anywhere)
│   ├── SKILL.md
│   ├── references/             # Full command reference & product showcase recipes
│   └── scripts/                # studio.mjs (universal wrapper + bootstrap), install.mjs (multi-client installer)
├── src/
│   ├── core/                   # schemas, commands, templates, store, jobs, blender runner, assets
│   ├── blender/worker.py       # Blender background worker (geometry, materials, modifiers, render, export)
│   ├── ui/                     # Web preview console (HTML/CSS/vanilla JS)
│   ├── server.js               # HTTP server & REST API (with Range support for MP4)
│   ├── mcp-server.js           # MCP stdio server (23 studio_* tools)
│   ├── cli.js / client.js      # CLI and HTTP client (with daemon auto-start)
├── scripts/
│   ├── setup-runtime.mjs       # Portable Blender/FFmpeg download (Windows) or system detection (macOS/Linux)
│   ├── mcp-config.mjs          # Prints exact MCP JSON for your machine
│   ├── sync-skill.mjs          # Syncs skills/ -> .trae/skills/ for local TRAE development
│   └── smoke-test.mjs          # Full real-Blender E2E smoke test
├── tests/                      # Unit tests + MCP stdio integration tests (fast, no Blender needed)
└── docs/media/                 # Sample renders & MP4 used in this README
```

## Tests

```bash
npm test           # Fast unit + MCP stdio tests (~15s, no Blender launch)
npm run test:e2e   # Full real Blender + FFmpeg E2E via MCP (renders previews, tests sandbox, exports & re-imports GLB, renders MP4; takes ~7-10 min on integrated GPU)
```

## License & third-party notices

- This project's own code and skill are licensed under the **MIT License** — see [LICENSE](LICENSE).
- **Blender** is licensed under **GPL-3.0-or-later**. Blender is not bundled in this repository; `npm run setup` downloads official builds from `download.blender.org` (or uses your system Blender) at install time, and Studio communicates with it as a separate subprocess.
- **FFmpeg** is licensed under **LGPL-2.1+ / GPL** depending on build options. Official/community builds are downloaded at runtime setup time (on Windows from `gyan.dev`) and invoked as an external command-line program; none of FFmpeg's binaries are redistributed inside this Git repository.
- Dependencies: `@modelcontextprotocol/sdk` (MIT) and `zod` (MIT).

[![by HWZ](src/ui/hwz-icon.png)](https://github.com/HWZ-ch) by **HWZ**
