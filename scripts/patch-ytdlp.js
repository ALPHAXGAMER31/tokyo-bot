// scripts/patch-ytdlp.js
// Patches @distube/yt-dlp to:
// 1. Separate stdout/stderr (prevents stderr mixing into JSON output)
// 2. Remove deprecated --no-call-home flag

import { readFileSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const target = join(__dirname, '..', 'node_modules', '@distube', 'yt-dlp', 'dist', 'index.js');

let code;
try {
    code = readFileSync(target, 'utf8');
} catch {
    process.exit(0); // plugin not installed, skip
}

let patched = false;

// Patch 1: Separate stdout/stderr in json() function
const oldJson = `let output = "";
    process2.stdout?.on("data", (chunk) => {
      output += chunk;
    });
    process2.stderr?.on("data", (chunk) => {
      output += chunk;
    });
    process2.on("close", (code) => {
      if (code === 0) resolve(JSON.parse(output));
      else reject(new Error(output));
    });`;

const newJson = `let stdout = "";
    let stderr = "";
    process2.stdout?.on("data", (chunk) => {
      stdout += chunk;
    });
    process2.stderr?.on("data", (chunk) => {
      stderr += chunk;
    });
    process2.on("close", (code) => {
      if (code === 0) resolve(JSON.parse(stdout));
      else reject(new Error(stderr || stdout));
    });`;

if (code.includes(oldJson)) {
    code = code.replace(oldJson, newJson);
    patched = true;
}

// Patch 2: Remove deprecated noCallHome: true
if (code.includes('noCallHome: true,')) {
    code = code.replace(/noCallHome: true,\n/g, '');
    patched = true;
}

if (patched) {
    writeFileSync(target, code, 'utf8');
    console.log('  ✅ [patch-ytdlp] @distube/yt-dlp patched (stdout/stderr separation + removed --no-call-home)');
} else {
    console.log('  ⏭️  [patch-ytdlp] Already patched or not needed');
}
