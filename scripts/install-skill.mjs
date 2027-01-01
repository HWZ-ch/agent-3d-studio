#!/usr/bin/env node
// Backwards-compatible wrapper around the universal skill installer.
// New code can call skills/agent-3d-studio/scripts/install.mjs directly (supports Claude, Codex, Cursor, etc.).
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const universal = path.join(ROOT, 'skills', 'agent-3d-studio', 'scripts', 'install.mjs');

const mapped = [];
const raw = process.argv.slice(2);
for (let i = 0; i < raw.length; i++) {
  const a = raw[i];
  if (a === '--global' || a === '-g') {
    mapped.push('--client', 'trae-cn,trae', '--global');
  } else if (a === '--target' && raw[i + 1]) {
    mapped.push('--client', 'trae', '--target', raw[++i]);
  } else {
    mapped.push(a);
  }
}

const r = spawnSync(process.execPath, [universal, ...mapped], { stdio: 'inherit' });
process.exit(r.status === null ? 1 : r.status);
