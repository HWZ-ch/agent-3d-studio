#!/usr/bin/env node
// Universal installer for the agent-3d-studio Agent Skill.
// Works with TRAE (CN & International), Claude Code, Codex, Cursor, Gemini CLI,
// generic ~/.agents/skills, or any custom skills directory.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const SKILL_NAME = 'agent-3d-studio';
const SRC_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const CLIENTS = {
  'trae-cn': { homeRoot: ['.trae-cn', 'skills'], projRoot: ['.trae', 'skills'], detectDir: ['.trae-cn'] },
  trae: { homeRoot: ['.trae', 'skills'], projRoot: ['.trae', 'skills'], detectDir: ['.trae'] },
  claude: { homeRoot: ['.claude', 'skills'], projRoot: ['.claude', 'skills'], detectDir: ['.claude'] },
  codex: { homeRoot: ['.codex', 'skills'], projRoot: ['.agents', 'skills'], detectDir: ['.codex'] },
  gemini: { homeRoot: ['.gemini', 'skills'], projRoot: ['.gemini', 'skills'], detectDir: ['.gemini'] },
  cursor: { homeRoot: ['.cursor', 'skills'], projRoot: ['.cursor', 'skills'], detectDir: ['.cursor'] },
  agents: { homeRoot: ['.agents', 'skills'], projRoot: ['.agents', 'skills'], detectDir: ['.agents'] },
};

function printHelp() {
  console.log(`Install the ${SKILL_NAME} skill into AI Agent clients

Usage:
  node install.mjs [--client <name[,name...]>] [--global | --project] [--target DIR] [--dir SKILLS_ROOT] [--force] [--studio-home DIR]

Options:
  --client NAMES   Comma-separated clients: trae-cn, trae, claude, codex, gemini, cursor, agents
                   (default with no target flags: auto-detect installed clients and install globally)
  --global, -g     Install into the user's global skills directory (default when --client is given without --target/--dir)
  --project        Install into a project skills directory (defaults to current working directory)
  --target DIR     Project root for project-level installation (implies --project)
  --dir ROOT       Explicit skills root directory; copies to <ROOT>/${SKILL_NAME} (repeatable or comma-separated)
  --studio-home D  Record Agent 3D Studio software location in ~/.agent-3d-studio/config.json
                   (auto-detected when running from inside a cloned agent-3d-studio repository)
  --force          Overwrite an existing skill folder at the destination
`);
}

function parseArgs(argv) {
  const out = { clients: [], dirs: [], global: false, project: false, target: null, force: false, studioHome: null, help: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--force') out.force = true;
    else if (a === '--global' || a === '-g') out.global = true;
    else if (a === '--project') out.project = true;
    else if (a === '--help' || a === '-h') out.help = true;
    else if (a === '--target') { out.target = argv[++i]; out.project = true; }
    else if (a === '--studio-home') out.studioHome = argv[++i];
    else if (a === '--client') out.clients.push(...String(argv[++i] || '').split(',').map((s) => s.trim()).filter(Boolean));
    else if (a === '--dir') out.dirs.push(...String(argv[++i] || '').split(',').map((s) => s.trim()).filter(Boolean));
    else throw new Error(`Unknown argument: ${a}. Run with --help for usage.`);
  }
  for (const c of out.clients) {
    if (!CLIENTS[c]) throw new Error(`Unknown client "${c}". Supported: ${Object.keys(CLIENTS).join(', ')}`);
  }
  return out;
}

function detectInstalledClients() {
  const found = [];
  for (const [name, spec] of Object.entries(CLIENTS)) {
    if (name === 'trae') continue; // Avoid double-counting with trae-cn or ambiguous .trae dir; handled explicitly.
    const d = path.join(os.homedir(), ...spec.detectDir);
    if (fs.existsSync(d)) found.push(name);
  }
  if (fs.existsSync(path.join(os.homedir(), '.trae-cn'))) found.push('trae-cn');
  else if (fs.existsSync(path.join(os.homedir(), '.trae'))) found.push('trae');
  return [...new Set(found)];
}

function copyDir(src, dest) {
  fs.mkdirSync(dest, { recursive: true });
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    const s = path.join(src, entry.name);
    const d = path.join(dest, entry.name);
    if (entry.isDirectory()) copyDir(s, d);
    else fs.copyFileSync(s, d);
  }
}

function findStudioRepoUpward(startDir) {
  let cur = path.resolve(startDir);
  for (let i = 0; i < 10; i++) {
    try {
      const pkg = path.join(cur, 'package.json');
      if (fs.existsSync(pkg) && JSON.parse(fs.readFileSync(pkg, 'utf8')).name === 'agent-3d-studio') return cur;
    } catch {
      // Continue upward.
    }
    const parent = path.dirname(cur);
    if (parent === cur) break;
    cur = parent;
  }
  return null;
}

function writeStudioHomeConfig(home) {
  const cfgDir = process.env.AGENT_STUDIO_CONFIG_DIR || path.join(os.homedir(), '.agent-3d-studio');
  const cfgFile = path.join(cfgDir, 'config.json');
  try {
    fs.mkdirSync(cfgDir, { recursive: true });
    const prev = fs.existsSync(cfgFile) ? JSON.parse(fs.readFileSync(cfgFile, 'utf8')) : {};
    fs.writeFileSync(cfgFile, JSON.stringify({ ...prev, home }, null, 2) + '\n', 'utf8');
    console.log(`Wrote studio home config: ${cfgFile} (home=${home})`);
  } catch (err) {
    console.warn(`Warning: could not write ${cfgFile} (${err.message}). Set AGENT_STUDIO_HOME=${home} if using a globally installed skill.`);
  }
}

function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.help) { printHelp(); return; }
  if (!fs.existsSync(path.join(SRC_DIR, 'SKILL.md'))) {
    throw new Error(`SKILL.md not found next to installer: ${SRC_DIR}`);
  }

  const roots = [];
  for (const d of opts.dirs) roots.push(path.resolve(d));
  for (const c of opts.clients) {
    const spec = CLIENTS[c];
    if (opts.project || opts.target) {
      roots.push(path.resolve(opts.target || process.cwd(), ...spec.projRoot));
    } else {
      roots.push(path.join(os.homedir(), ...spec.homeRoot));
    }
  }
  if (!roots.length) {
    const detected = detectInstalledClients();
    const list = detected.length ? detected : ['trae', 'agents'];
    console.log(`Auto-detected target clients: ${list.join(', ')} (installing globally; use --client/--dir/--project to customize)`);
    for (const c of list) roots.push(path.join(os.homedir(), ...CLIENTS[c].homeRoot));
  }

  const uniqueRoots = [...new Set(roots.map((r) => path.resolve(r)))];
  for (const root of uniqueRoots) {
    const dest = path.join(root, SKILL_NAME);
    if (fs.existsSync(dest) && !opts.force) {
      throw new Error(`Destination already exists: ${dest}\nRe-run with --force to overwrite it.`);
    }
    if (fs.existsSync(dest)) fs.rmSync(dest, { recursive: true, force: true });
    copyDir(SRC_DIR, dest);
    console.log(`Installed ${SKILL_NAME} skill -> ${dest}`);
  }

  const repoHome = opts.studioHome ? path.resolve(opts.studioHome) : findStudioRepoUpward(SRC_DIR);
  if (repoHome) writeStudioHomeConfig(repoHome);
  else console.log('Tip: when the skill is used outside the software repo, set AGENT_STUDIO_HOME or run scripts/studio.mjs --auto-install once.');

  console.log('\nDone. Restart or open a new Agent conversation so the client rescans its skills directory.');
}

try {
  main();
} catch (err) {
  process.stderr.write(`Error: ${err.message}\n`);
  process.exit(1);
}
