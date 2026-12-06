/**
 * 同步构建版本号至 package.json、src-tauri/tauri.conf.json 与 src-tauri/Cargo.toml
 * 用法：APP_VERSION=1.0.0 node scripts/sync-version.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const APP_DIR = path.resolve(__dirname, '..');

const raw = String(process.env.APP_VERSION || process.argv[2] || '').trim().replace(/^v/i, '');
if (!/^\d+\.\d+\.\d+([-.][0-9A-Za-z.]+)?$/.test(raw)) {
  console.error(`[sync-version] 无效版本号: "${raw}"`);
  process.exit(1);
}

for (const rel of ['package.json', 'src-tauri/tauri.conf.json']) {
  const full = path.join(APP_DIR, rel);
  const obj = JSON.parse(fs.readFileSync(full, 'utf8'));
  obj.version = raw;
  fs.writeFileSync(full, JSON.stringify(obj, null, 2) + '\n', 'utf8');
  console.log(`[sync-version] 已更新 ${rel} -> ${raw}`);
}

const cargoPath = path.join(APP_DIR, 'src-tauri/Cargo.toml');
const cargoOld = fs.readFileSync(cargoPath, 'utf8');
const cargoNew = cargoOld.replace(/^version\s*=\s*"[^"]+"/m, `version = "${raw}"`);
fs.writeFileSync(cargoPath, cargoNew, 'utf8');
console.log(`[sync-version] 已更新 src-tauri/Cargo.toml -> ${raw}`);
