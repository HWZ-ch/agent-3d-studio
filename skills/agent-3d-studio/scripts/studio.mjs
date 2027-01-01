#!/usr/bin/env node
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn, spawnSync } from 'node:child_process';

const DEFAULT_REPO_URL = process.env.AGENT_STUDIO_REPO_URL || 'https://github.com/HWZ-ch/agent-3d-studio.git';
const scriptDir = path.dirname(fileURLToPath(import.meta.url));

function isStudioRoot(dir) {
  return Boolean(dir) && fs.existsSync(path.join(dir, 'src', 'cli.js'));
}

function findRootFrom(startDir) {
  let cur = path.resolve(startDir);
  for (let i = 0; i < 12; i++) {
    try {
      const pkgFile = path.join(cur, 'package.json');
      if (fs.existsSync(pkgFile)) {
        const pkg = JSON.parse(fs.readFileSync(pkgFile, 'utf8'));
        if (pkg.name === 'agent-3d-studio' && isStudioRoot(cur)) return cur;
      }
    } catch {
      // Keep walking upward.
    }
    const parent = path.dirname(cur);
    if (parent === cur) break;
    cur = parent;
  }
  return null;
}

function configPaths() {
  const dir = process.env.AGENT_STUDIO_CONFIG_DIR || path.join(os.homedir(), '.agent-3d-studio');
  return { dir, file: path.join(dir, 'config.json') };
}

function readConfigHome() {
  try {
    const { file } = configPaths();
    if (fs.existsSync(file)) {
      const cfg = JSON.parse(fs.readFileSync(file, 'utf8'));
      return cfg.home || cfg.studioHome || null;
    }
  } catch {
    // Ignore malformed user config and continue fallback search.
  }
  return null;
}

function writeConfigHome(home) {
  try {
    const { dir, file } = configPaths();
    fs.mkdirSync(dir, { recursive: true });
    const prev = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : {};
    fs.writeFileSync(file, JSON.stringify({ ...prev, home }, null, 2) + '\n', 'utf8');
  } catch (err) {
    process.stderr.write(`Warning: could not save studio home config: ${err.message}\n`);
  }
}

function defaultInstallDir() {
  return process.env.AGENT_STUDIO_INSTALL_DIR || path.join(os.homedir(), '.agent-3d-studio', 'repo');
}

function resolveStudioRoot(explicitHome) {
  const candidates = [explicitHome, process.env.AGENT_STUDIO_HOME, readConfigHome()].filter(Boolean);
  for (const c of candidates) {
    if (isStudioRoot(c)) return path.resolve(c);
  }
  const fromCwd = findRootFrom(process.cwd());
  if (fromCwd) return fromCwd;
  const fromScript = findRootFrom(scriptDir);
  if (fromScript) return fromScript;

  const home = os.homedir();
  const known = [
    path.join(home, '.agent-3d-studio', 'repo'),
    path.join(home, 'agent-3d-studio'),
    path.join(home, '.local', 'share', 'agent-3d-studio'),
  ];
  if (process.env.LOCALAPPDATA) known.push(path.join(process.env.LOCALAPPDATA, 'agent-3d-studio'));
  for (const k of known) if (isStudioRoot(k)) return k;
  return null;
}

function runStep(command, args, cwd, { useShell = false } = {}) {
  const r = spawnSync(command, args, { cwd, stdio: 'inherit', shell: useShell });
  return r.status === 0;
}

function bootstrapStudio() {
  const dest = defaultInstallDir();
  process.stderr.write(`[studio-bootstrap] Installing Agent 3D Studio into ${dest}\n`);
  if (!isStudioRoot(dest)) {
    if (fs.existsSync(dest) && fs.readdirSync(dest).length > 0) {
      throw new Error(`Install directory exists but is not an Agent 3D Studio checkout: ${dest}`);
    }
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    if (!runStep('git', ['clone', '--depth', '1', DEFAULT_REPO_URL, dest], process.cwd())) {
      throw new Error(`git clone failed. Ensure git is installed or clone manually: git clone ${DEFAULT_REPO_URL}`);
    }
  }
  const npmCmd = process.platform === 'win32' ? 'npm.cmd' : 'npm';
  if (!runStep(npmCmd, ['install', '--omit=dev'], dest, { useShell: process.platform === 'win32' })) {
    throw new Error('npm install failed in cloned repository. Run it manually and retry.');
  }
  if (!runStep(npmCmd, ['run', 'setup'], dest, { useShell: process.platform === 'win32' })) {
    process.stderr.write(
      '[studio-bootstrap] Runtime auto-setup did not finish (common on macOS/Linux without system Blender/FFmpeg).\n' +
      'Install Blender 4.5+ and FFmpeg, or set BLENDER_PATH and FFMPEG_PATH env vars, then re-run status.\n'
    );
  }
  writeConfigHome(dest);
  return dest;
}

function main() {
  const rawArgs = process.argv.slice(2);
  let autoInstall = process.env.AGENT_STUDIO_AUTO_INSTALL === '1';
  let explicitHome = null;
  const passthrough = [];
  for (let i = 0; i < rawArgs.length; i++) {
    const a = rawArgs[i];
    if (a === '--auto-install') autoInstall = true;
    else if ((a === '--studio-home' || a === '--home') && rawArgs[i + 1]) { explicitHome = rawArgs[++i]; }
    else passthrough.push(a);
  }

  let root = resolveStudioRoot(explicitHome);
  if (!root && autoInstall) {
    try {
      root = bootstrapStudio();
    } catch (err) {
      process.stderr.write(`Studio bootstrap failed: ${err.message}\n`);
      process.exit(1);
    }
  }

  if (!root || !isStudioRoot(root)) {
    const payload = {
      ok: false,
      code: 'STUDIO_NOT_FOUND',
      message: 'Agent 3D Studio engine is not installed on this machine (or its path is not configured).',
      repoUrl: DEFAULT_REPO_URL.replace(/\.git$/, ''),
      autoInstallCommand: `node "${fileURLToPath(import.meta.url)}" --auto-install status --json`,
      hints: [
        'Re-run with --auto-install to clone and install automatically (needs git, Node.js >= 20).',
        `Or clone ${DEFAULT_REPO_URL} yourself, run "npm install && npm run setup" in it, and set AGENT_STUDIO_HOME to that folder.`,
      ],
    };
    process.stdout.write(JSON.stringify(payload, null, 2) + '\n');
    process.exit(2);
  }

  if (!explicitHome && !readConfigHome() && root.includes(`${path.sep}.trae${path.sep}`) === false) {
    // Remember repo-based installs so a globally installed copy of this skill finds the engine later.
    if (root === findRootFrom(scriptDir)) writeConfigHome(root);
  }

  const cliPath = path.join(root, 'src', 'cli.js');
  const child = spawn(process.execPath, [cliPath, ...passthrough], {
    cwd: root,
    stdio: 'inherit',
    windowsHide: true,
    env: { ...process.env, AGENT_STUDIO_HOME: root },
  });
  child.on('error', (err) => {
    process.stderr.write(`Failed to launch Agent 3D Studio CLI: ${err.message}\n`);
    process.exit(1);
  });
  child.on('close', (code, signal) => {
    process.exit(code === null ? (signal ? 1 : 0) : code);
  });
}

main();
