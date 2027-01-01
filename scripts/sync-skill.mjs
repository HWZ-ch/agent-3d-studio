import fs from 'node:fs';
import path from 'node:path';
import { ROOT } from '../src/config.js';

const src = path.join(ROOT, 'skills', 'agent-3d-studio');
const dest = path.join(ROOT, '.trae', 'skills', 'agent-3d-studio');

function copyDir(s, d) {
  fs.mkdirSync(d, { recursive: true });
  for (const e of fs.readdirSync(s, { withFileTypes: true })) {
    if (e.name === '.DS_Store') continue;
    const sp = path.join(s, e.name);
    const dp = path.join(d, e.name);
    if (e.isDirectory()) copyDir(sp, dp);
    else fs.copyFileSync(sp, dp);
  }
}

if (fs.existsSync(dest)) fs.rmSync(dest, { recursive: true, force: true });
copyDir(src, dest);
console.log(`Synced universal skill to TRAE project folder: ${dest}`);
