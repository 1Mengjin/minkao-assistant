import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const pkg = JSON.parse(fs.readFileSync(path.join(__dirname, 'package.json'), 'utf8'));
const appVersion = String(process.env.APP_VERSION || pkg.version || '1.0.0').trim().replace(/^v/i, '');
const appRepo = String(process.env.APP_REPO || process.env.GITHUB_REPOSITORY || '1Mengjin/minkao-assistant').trim();

function buildDefaultPackBaseUrl(repo) {
  const parts = String(repo || '').split('/').filter(Boolean);
  if (parts.length === 2) {
    return `https://${parts[0].toLowerCase()}.github.io/${parts[1]}/`;
  }
  return 'https://1mengjin.github.io/minkao-assistant/';
}

export default defineConfig(({ mode }) => {
  const envBundleMode = String(process.env.APP_BUNDLE_MODE || '').trim().toLowerCase();
  const bundleMode = envBundleMode === 'slim' || envBundleMode === 'full'
    ? envBundleMode
    : mode === 'client'
      ? 'slim'
      : 'full';
  const defaultPackBaseUrl = String(
    process.env.APP_PACK_BASE_URL || buildDefaultPackBaseUrl(appRepo)
  ).trim();

  return {
    base: './',
    plugins: [react()],
    define: {
      __APP_VERSION__: JSON.stringify(appVersion),
      __APP_REPO__: JSON.stringify(appRepo),
      __APP_BUNDLE_MODE__: JSON.stringify(bundleMode),
      __DEFAULT_PACK_BASE_URL__: JSON.stringify(defaultPackBaseUrl),
    },
    server: {
      host: '127.0.0.1',
      port: 5173,
      strictPort: true,
    },
    preview: {
      host: '127.0.0.1',
      port: 4173,
      strictPort: true,
    },
    build: {
      outDir: 'dist',
      assetsDir: 'assets',
      sourcemap: false,
      target: 'es2020',
    },
  };
});
