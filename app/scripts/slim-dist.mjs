/**
 * 客户端瘦身裁剪脚本（app/scripts/slim-dist.mjs）
 * 裁剪 dist/data 中体量庞大的真题卷与专项题库（papers/、banks/），
 * 仅保留轻量级 provinces.json、各省 kaoqing.json、exam_trends.json 与 pack-manifest.json，
 * 让客户端安装包体积大幅瘦身，重资产改由 dataLoader 按需拉取或 packManager 一键离线下载。
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const APP_DIR = path.resolve(__dirname, '..');
const DIST_DATA_DIR = path.join(APP_DIR, 'dist', 'data');

function getDirSize(targetPath) {
  if (!fs.existsSync(targetPath)) return 0;
  const stat = fs.statSync(targetPath);
  if (stat.isFile()) return stat.size;
  if (!stat.isDirectory()) return 0;
  let total = 0;
  for (const entry of fs.readdirSync(targetPath, { withFileTypes: true })) {
    total += getDirSize(path.join(targetPath, entry.name));
  }
  return total;
}

function formatMB(bytes) {
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function removeIfExists(targetPath) {
  if (!fs.existsSync(targetPath)) return 0;
  const bytes = getDirSize(targetPath);
  fs.rmSync(targetPath, { recursive: true, force: true });
  return bytes;
}

function main() {
  if (!fs.existsSync(DIST_DATA_DIR)) {
    console.error(`[slim-dist] 未找到 ${DIST_DATA_DIR}，请先执行 vite build`);
    process.exit(1);
  }

  const beforeBytes = getDirSize(DIST_DATA_DIR);
  const removedTargets = [];

  // 1) 移除顶层重资产目录（默认福建历年真题、配图与跨年专项题库）
  for (const dirName of ['papers', 'banks']) {
    const target = path.join(DIST_DATA_DIR, dirName);
    const freed = removeIfExists(target);
    if (freed > 0) {
      removedTargets.push({ rel: `dist/data/${dirName}`, bytes: freed });
    }
  }

  // 2) 移除各扩展省份目录下的重资产目录（保留 kaoqing.json / exam_trends.json / pack-manifest.json）
  const provincesDir = path.join(DIST_DATA_DIR, 'provinces');
  if (fs.existsSync(provincesDir) && fs.statSync(provincesDir).isDirectory()) {
    for (const provEntry of fs.readdirSync(provincesDir, { withFileTypes: true })) {
      if (!provEntry.isDirectory()) continue;
      for (const dirName of ['papers', 'banks']) {
        const target = path.join(provincesDir, provEntry.name, dirName);
        const freed = removeIfExists(target);
        if (freed > 0) {
          removedTargets.push({ rel: `dist/data/provinces/${provEntry.name}/${dirName}`, bytes: freed });
        }
      }
    }
  }

  // 3) 校验关键轻量数据完好保留
  const requiredKept = [
    path.join(DIST_DATA_DIR, 'provinces.json'),
    path.join(DIST_DATA_DIR, 'fujian', 'kaoqing.json'),
    path.join(DIST_DATA_DIR, 'provinces', 'fujian', 'pack-manifest.json'),
  ];
  for (const p of requiredKept) {
    if (!fs.existsSync(p)) {
      console.error(`[slim-dist] 校验失败，关键轻量文件缺失: ${p}`);
      process.exit(1);
    }
  }

  const afterBytes = getDirSize(DIST_DATA_DIR);
  const savedBytes = Math.max(0, beforeBytes - afterBytes);

  console.log(
    `[slim-dist] OK: dist/data ${formatMB(beforeBytes)} -> ${formatMB(afterBytes)} (已裁剪 ${formatMB(savedBytes)})`
  );
  for (const item of removedTargets) {
    console.log(`  - removed ${item.rel} (${formatMB(item.bytes)})`);
  }
}

main();
