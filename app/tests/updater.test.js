import test from 'node:test';
import assert from 'node:assert/strict';

import {
  buildDownloadPageUrl,
  checkForAppUpdate,
  compareSemver,
  pickPlatformAsset,
  summarizeReleaseNotes,
} from '../src/core/updater.js';

const SAMPLE_ASSETS = [
  {
    name: 'MinKaoAssistant_v1.4.0_Android.apk',
    browser_download_url: 'https://github.com/1Mengjin/minkao-assistant/releases/download/v1.4.0/MinKaoAssistant_v1.4.0_Android.apk',
    size: 8 * 1024 * 1024,
  },
  {
    name: 'MinKaoAssistant_v1.4.0_Windows_x64-portable.exe',
    browser_download_url: 'https://github.com/1Mengjin/minkao-assistant/releases/download/v1.4.0/MinKaoAssistant_v1.4.0_Windows_x64-portable.exe',
    size: 11 * 1024 * 1024,
  },
  {
    name: 'MinKaoAssistant_v1.4.0_Windows_x64-setup.exe',
    browser_download_url: 'https://github.com/1Mengjin/minkao-assistant/releases/download/v1.4.0/MinKaoAssistant_v1.4.0_Windows_x64-setup.exe',
    size: 7 * 1024 * 1024,
  },
  {
    name: 'SHA256SUMS.txt',
    browser_download_url: 'https://github.com/1Mengjin/minkao-assistant/releases/download/v1.4.0/SHA256SUMS.txt',
    size: 512,
  },
];

test('compareSemver 正确比较大小、相等、v 前缀与预发布标识', () => {
  assert.equal(compareSemver('1.4.0', '1.3.0'), 1);
  assert.equal(compareSemver('v1.3.1', '1.3.0'), 1);
  assert.equal(compareSemver('2.0.0', '1.9.9'), 1);
  assert.equal(compareSemver('v1.3.0', '1.3.0'), 0);
  assert.equal(compareSemver('1.2.9', '1.3.0'), -1);
  assert.equal(compareSemver('1.4.0', '1.4.0-beta.1'), 1);
  assert.equal(compareSemver('1.4.0-alpha.1', '1.4.0'), -1);
  assert.equal(compareSemver('1.4.0-beta.1', '1.4.0-alpha.1'), 1);
  assert.equal(compareSemver('1.4.0-rc.1', '1.4.0-rc.1'), 0);
});

test('pickPlatformAsset 按运行端精准匹配安装包并归一化字段', () => {
  const win = pickPlatformAsset(SAMPLE_ASSETS, 'tauri-windows');
  assert.equal(win.recommendedAsset?.name, 'MinKaoAssistant_v1.4.0_Windows_x64-setup.exe');
  assert.equal(win.portableAsset?.name, 'MinKaoAssistant_v1.4.0_Windows_x64-portable.exe');

  const android = pickPlatformAsset(SAMPLE_ASSETS, 'capacitor-android');
  assert.equal(android.recommendedAsset?.name, 'MinKaoAssistant_v1.4.0_Android.apk');
  assert.equal(android.portableAsset, null);

  const web = pickPlatformAsset(SAMPLE_ASSETS, 'web');
  assert.equal(web.recommendedAsset, null);
  assert.equal(web.portableAsset, null);
});

test('buildDownloadPageUrl 生成下载中心地址并支持兜底', () => {
  assert.equal(
    buildDownloadPageUrl('1Mengjin/minkao-assistant'),
    'https://1mengjin.github.io/minkao-assistant/download.html'
  );
  assert.equal(
    buildDownloadPageUrl('invalid'),
    'https://github.com/1Mengjin/minkao-assistant/releases/latest'
  );
});

test('summarizeReleaseNotes 过滤 SHA-256 代码块并保留精炼更新说明', () => {
  const body = `## 闽考小助手 v1.4.0

新增轻量更新提示
优化申论方格纸排版

### 推荐使用方式
- **全端下载页（一键选端下载）**：https://1mengjin.github.io/minkao-assistant/download.html

### SHA-256 校验值
\`\`\`text
abcdef123456 MinKaoAssistant_v1.4.0_Android.apk
\`\`\`
`;
  const summary = summarizeReleaseNotes(body, 6);
  assert.ok(summary.includes('新增轻量更新提示'));
  assert.ok(summary.includes('优化申论方格纸排版'));
  assert.ok(!summary.includes('abcdef123456'));
  assert.ok(!summary.includes('SHA-256'));
  assert.ok(!summary.includes('全端下载页'));

  const renamedBody = `## 省考小助手 v1.5.0\n\n支持按省在线下载离线题库包\n`;
  const renamedSummary = summarizeReleaseNotes(renamedBody, 4);
  assert.equal(renamedSummary, '支持按省在线下载离线题库包');
});

test('checkForAppUpdate 覆盖有新版本、已是最新、HTTP 403 限流与网络异常', async () => {
  // 1) 有新版本（Windows 端）
  const updateRes = await checkForAppUpdate({
    currentVersion: '1.3.0',
    repo: '1Mengjin/minkao-assistant',
    runtime: 'tauri-windows',
    fetchImpl: async () => ({
      ok: true,
      status: 200,
      async json() {
        return {
          tag_name: 'v1.4.0',
          name: '闽考小助手 v1.4.0',
          published_at: '2026-12-27T02:00:00Z',
          html_url: 'https://github.com/1Mengjin/minkao-assistant/releases/tag/v1.4.0',
          body: '新增客户端更新提示',
          assets: SAMPLE_ASSETS,
        };
      },
    }),
  });
  assert.equal(updateRes.ok, true);
  assert.equal(updateRes.hasUpdate, true);
  assert.equal(updateRes.latestTag, 'v1.4.0');
  assert.equal(updateRes.recommendedAsset?.name, 'MinKaoAssistant_v1.4.0_Windows_x64-setup.exe');
  assert.equal(updateRes.portableAsset?.name, 'MinKaoAssistant_v1.4.0_Windows_x64-portable.exe');

  // 2) 已是最新
  const latestRes = await checkForAppUpdate({
    currentVersion: '1.4.0',
    repo: '1Mengjin/minkao-assistant',
    runtime: 'capacitor-android',
    fetchImpl: async () => ({
      ok: true,
      status: 200,
      async json() {
        return {
          tag_name: 'v1.4.0',
          assets: SAMPLE_ASSETS,
        };
      },
    }),
  });
  assert.equal(latestRes.ok, true);
  assert.equal(latestRes.hasUpdate, false);

  // 3) HTTP 403 限流
  const rateLimitRes = await checkForAppUpdate({
    currentVersion: '1.3.0',
    repo: '1Mengjin/minkao-assistant',
    runtime: 'web',
    fetchImpl: async () => ({
      ok: false,
      status: 403,
    }),
  });
  assert.equal(rateLimitRes.ok, false);
  assert.equal(rateLimitRes.errorType, 'rate_limit');

  // 4) 网络异常
  const netErrRes = await checkForAppUpdate({
    currentVersion: '1.3.0',
    repo: '1Mengjin/minkao-assistant',
    runtime: 'web',
    fetchImpl: async () => {
      throw new TypeError('Failed to fetch');
    },
  });
  assert.equal(netErrRes.ok, false);
  assert.equal(netErrRes.errorType, 'network');
});
