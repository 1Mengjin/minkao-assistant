import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  createPackManager,
  normalizeBaseUrl,
  normalizePackPath,
  resolveEffectivePackBaseUrl,
  formatBytes,
} from '../src/core/packManager.js';
import {
  loadProvinceJson,
  loadProvinceJsonWithMeta,
  resolvePackAssetUrl,
  hydrateRichHtmlAssets,
  isSlimmedHeavyPath,
  isPackAssetPath,
} from '../src/core/dataLoader.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.resolve(__dirname, '../public');

function createMockRemoteServer(routes, { failOncePaths = new Set() } = {}) {
  const hits = new Map();
  const fetchImpl = async (url, init = {}) => {
    if (init?.signal?.aborted) {
      const err = new Error('aborted');
      err.name = 'AbortError';
      throw err;
    }
    const count = (hits.get(url) || 0) + 1;
    hits.set(url, count);

    if (failOncePaths.has(url) && count === 1) {
      return { ok: false, status: 503, async text() { return 'temporary error'; } };
    }

    if (!(url in routes)) {
      return { ok: false, status: 404, async text() { return 'not found'; } };
    }
    const payload = routes[url];
    if (payload instanceof Uint8Array || payload instanceof Blob) {
      const blob = payload instanceof Blob ? payload : new Blob([payload], { type: 'image/png' });
      return {
        ok: true,
        status: 200,
        headers: { get: (k) => (k.toLowerCase() === 'content-type' ? 'image/png' : null) },
        async blob() {
          return blob;
        },
        async arrayBuffer() {
          return blob.arrayBuffer();
        },
      };
    }
    const text = typeof payload === 'string' ? payload : JSON.stringify(payload);
    return {
      ok: true,
      status: 200,
      headers: { get: (k) => (k.toLowerCase() === 'content-type' ? 'application/json' : null) },
      async text() {
        return text;
      },
      async json() {
        return JSON.parse(text);
      },
    };
  };
  return { fetchImpl, hits };
}

test('工具函数：normalizeBaseUrl / normalizePackPath / formatBytes / 路径识别', () => {
  assert.equal(normalizeBaseUrl('https://cdn.example.com/app'), 'https://cdn.example.com/app/');
  assert.equal(normalizeBaseUrl('https://cdn.example.com/app/'), 'https://cdn.example.com/app/');
  assert.equal(normalizePackPath('./data/papers/index.json'), 'data/papers/index.json');
  assert.equal(normalizePackPath('/data//papers/a.json'), 'data/papers/a.json');
  assert.equal(resolveEffectivePackBaseUrl('http://127.0.0.1:4175', 'slim'), 'http://127.0.0.1:4175/');
  assert.equal(formatBytes(0), '0 B');
  assert.equal(formatBytes(2048), '2.0 KB');
  assert.equal(formatBytes(5 * 1024 * 1024), '5.0 MB');

  assert.equal(isSlimmedHeavyPath('data/papers/index.json'), true);
  assert.equal(isSlimmedHeavyPath('./data/banks/sec6.json'), true);
  assert.equal(isSlimmedHeavyPath('data/provinces/zhejiang/papers/index.json'), true);
  assert.equal(isSlimmedHeavyPath('data/provinces.json'), false);
  assert.equal(isSlimmedHeavyPath('data/fujian/kaoqing.json'), false);
  assert.equal(isSlimmedHeavyPath('data/provinces/fujian/pack-manifest.json'), false);

  assert.equal(isPackAssetPath('./data/papers/assets/fj-2026-xingce/a.png'), true);
  assert.equal(isPackAssetPath('data:image/png;base64,AAA'), false);
  assert.equal(isPackAssetPath('https://cdn.example.com/a.png'), false);
});

test('downloadProvincePack 支持并发下载、单文件失败重试、断点续传跳过、更新检查与清理缓存', async () => {
  const baseUrl = 'https://cdn.test/app/';
  const manifestPath = 'data/provinces/fujian/pack-manifest.json';
  const manifestV1 = {
    schemaVersion: '1.0',
    provinceId: 'fujian',
    version: '20261230-v1',
    contentHash: 'hash-v1',
    generatedAt: '2026-12-30T00:00:00Z',
    paperCount: 1,
    bankModuleCount: 1,
    assetCount: 1,
    totalFiles: 3,
    totalBytes: 300,
    jsonFiles: [
      { path: 'data/papers/index.json', size: 100 },
      { path: 'data/banks/index.json', size: 100 },
    ],
    assetFiles: [{ path: 'data/papers/assets/fj-2026-xingce/q1.png', size: 100 }],
  };

  const pngBytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2, 3, 4]);
  const routes = {
    [`${baseUrl}${manifestPath}`]: manifestV1,
    [`${baseUrl}data/papers/index.json`]: { version: '1.0', papers: [{ id: 'fj-2026-xingce' }] },
    [`${baseUrl}data/banks/index.json`]: { version: '1.0', modules: [{ id: 'sec1' }] },
    [`${baseUrl}data/papers/assets/fj-2026-xingce/q1.png`]: pngBytes,
  };

  const failOnce = new Set([`${baseUrl}data/banks/index.json`]);
  const { fetchImpl, hits } = createMockRemoteServer(routes, { failOncePaths: failOnce });

  const pm = createPackManager({ forceMemory: true, fetchImpl });
  const province = {
    id: 'fujian',
    name: '福建省',
    dataPaths: { packManifest: manifestPath },
    capabilities: { hasPapers: true, hasBanks: true },
  };

  const progressEvents = [];
  const res1 = await pm.downloadProvincePack(province, {
    baseUrl,
    concurrency: 2,
    retries: 2,
    onProgress: (p) => progressEvents.push(p),
  });

  assert.equal(res1.ok, true, res1.error);
  assert.equal(res1.downloadedFiles, 3);
  assert.equal(res1.skippedFiles, 0);
  assert.equal(hits.get(`${baseUrl}data/banks/index.json`), 2, '失败文件应自动重试一次并成功');
  assert.ok(progressEvents.some((e) => e.phase === 'manifest'));
  assert.ok(progressEvents.some((e) => e.phase === 'done' && e.percent === 100));

  // 已安装元数据 & 缓存读取校验
  const meta = await pm.getInstalledPackMeta('fujian');
  assert.equal(meta.version, '20261230-v1');
  assert.equal(meta.jsonCount, 2);
  assert.equal(meta.assetCount, 1);
  assert.equal((await pm.listInstalledPacks()).length, 1);
  assert.deepEqual(await pm.getCachedJson('data/papers/index.json'), {
    version: '1.0',
    papers: [{ id: 'fj-2026-xingce' }],
  });
  assert.equal(await pm.hasCachedAsset('data/papers/assets/fj-2026-xingce/q1.png'), true);

  // 同版本重复下载应全部断点跳过（0 新增文件下载）
  const res2 = await pm.downloadProvincePack(province, { baseUrl, concurrency: 2 });
  assert.equal(res2.ok, true);
  assert.equal(res2.downloadedFiles, 0);
  assert.equal(res2.skippedFiles, 3);

  // 远端版本升级后 checkPackUpdate 检出更新
  routes[`${baseUrl}${manifestPath}`] = { ...manifestV1, version: '20261231-v2', contentHash: 'hash-v2' };
  const upd = await pm.checkPackUpdate(province, { baseUrl });
  assert.equal(upd.ok, true);
  assert.equal(upd.hasUpdate, true);
  assert.equal(upd.installedVersion, '20261230-v1');
  assert.equal(upd.remoteVersion, '20261231-v2');

  // 删除离线包彻底释放 JSON、图片与元数据
  const deletedEvents = [];
  pm.onPackDeleted((e) => deletedEvents.push(e));
  const delRes = await pm.deleteProvincePack('fujian');
  assert.equal(delRes.ok, true);
  assert.ok(delRes.deletedJsonCount >= 2);
  assert.equal(delRes.deletedAssetCount, 1);
  assert.equal(await pm.getInstalledPackMeta('fujian'), null);
  assert.equal(await pm.getCachedJson('data/papers/index.json'), null);
  assert.equal(await pm.hasCachedAsset('data/papers/assets/fj-2026-xingce/q1.png'), false);
  assert.equal(deletedEvents.length, 1);
});

test('downloadProvincePack 支持 AbortSignal 取消并保留断点缓存，下次续传跳过已完成项', async () => {
  const baseUrl = 'https://cdn.test/abort/';
  const manifestPath = 'data/provinces/fujian/pack-manifest.json';
  const manifest = {
    schemaVersion: '1.0',
    provinceId: 'fujian',
    version: '20261230-abort',
    jsonFiles: [
      { path: 'data/papers/p1.json', size: 50 },
      { path: 'data/papers/p2.json', size: 50 },
    ],
    assetFiles: [],
  };

  const controller = new AbortController();
  const routes = {
    [`${baseUrl}${manifestPath}`]: manifest,
    [`${baseUrl}data/papers/p1.json`]: { id: 'p1' },
    [`${baseUrl}data/papers/p2.json`]: { id: 'p2' },
  };
  const { fetchImpl } = createMockRemoteServer(routes);
  const pm = createPackManager({ forceMemory: true, fetchImpl });
  const province = { id: 'fujian', name: '福建省', dataPaths: { packManifest: manifestPath } };

  const cancelled = await pm.downloadProvincePack(province, {
    baseUrl,
    concurrency: 1,
    signal: controller.signal,
    onProgress: (p) => {
      if (p.completedFiles === 1) controller.abort();
    },
  });
  assert.equal(cancelled.ok, false);
  assert.equal(cancelled.cancelled, true);
  assert.equal(await pm.getInstalledPackMeta('fujian'), null, '未完成下载不应写入已安装 meta');
  assert.deepEqual(await pm.getCachedJson('data/papers/p1.json'), { id: 'p1' }, '已完成文件应保留用于断点续传');

  // 二次续传应跳过 p1，只补下 p2
  const resumed = await pm.downloadProvincePack(province, { baseUrl, concurrency: 1 });
  assert.equal(resumed.ok, true);
  assert.equal(resumed.skippedFiles, 1);
  assert.equal(resumed.downloadedFiles, 1);
});

test('dataLoader：离线包优先 → 网页按需 ./ → 瘦身客户端远端透明回退 + 配图与富文本 HTML 替换', async () => {
  const pm = createPackManager({ forceMemory: true });
  const baseUrl = 'http://127.0.0.1:4175/';

  const mockFetch = async (url) => {
    if (url === './data/provinces.json') {
      return { ok: true, status: 200, async text() { return JSON.stringify({ version: '1.0', provinces: [] }); } };
    }
    if (url === './data/papers/index.json') {
      // 模拟本地无重资产（404）
      return { ok: false, status: 404, async text() { return 'not found'; } };
    }
    if (url === `${baseUrl}data/papers/index.json`) {
      return { ok: true, status: 200, async text() { return JSON.stringify({ version: '1.0', papers: [{ id: 'remote-p1' }] }); } };
    }
    return { ok: false, status: 404, async text() { return 'not found'; } };
  };

  // 1) 轻量文件在 slim 模式下依然优先走本地 ./
  const provRes = await loadProvinceJsonWithMeta('data/provinces.json', {
    bundleMode: 'slim',
    baseUrl,
    fetchImpl: mockFetch,
    packManagerInstance: pm,
  });
  assert.equal(provRes.source, 'local');

  // 2) 重资产未安装离线包时：slim 模式自动走远端流式加载；full 模式本地 404 亦回退远端
  const slimRemote = await loadProvinceJsonWithMeta('data/papers/index.json', {
    bundleMode: 'slim',
    baseUrl,
    fetchImpl: mockFetch,
    packManagerInstance: pm,
  });
  assert.equal(slimRemote.source, 'remote');
  assert.equal(slimRemote.data.papers[0].id, 'remote-p1');

  // 3) 配图未缓存时：网页 full 保持相对路径零开销，瘦身 slim 映射远端完整 URL
  const assetSrc = './data/papers/assets/fj-2026-xingce/pie.png';
  assert.equal(
    await resolvePackAssetUrl(assetSrc, { bundleMode: 'full', baseUrl, packManagerInstance: pm }),
    assetSrc
  );
  assert.equal(
    await resolvePackAssetUrl(assetSrc, { bundleMode: 'slim', baseUrl, packManagerInstance: pm }),
    `${baseUrl}data/papers/assets/fj-2026-xingce/pie.png`
  );

  // 4) 导入离线包后：完全断网（fetch 全报错）仍能从本地离线包读取 JSON 与配图 ObjectURL
  await pm.importProvincePackBundle({
    manifest: { provinceId: 'fujian', version: 'offline-1', paperCount: 1 },
    jsonFiles: {
      'data/papers/index.json': { version: '1.0', papers: [{ id: 'offline-p1' }] },
    },
    assets: {
      'data/papers/assets/fj-2026-xingce/pie.png': new Blob([new Uint8Array([1, 2, 3])], { type: 'image/png' }),
    },
  });

  const offlineFetch = async () => {
    throw new Error('offline');
  };
  const offlineJson = await loadProvinceJson('data/papers/index.json', {
    bundleMode: 'slim',
    baseUrl,
    fetchImpl: offlineFetch,
    packManagerInstance: pm,
  });
  assert.equal(offlineJson.papers[0].id, 'offline-p1');

  const fakeCreateObjUrl = () => 'blob:mock-offline-pie';
  const resolvedOfflineImg = await resolvePackAssetUrl(assetSrc, {
    bundleMode: 'slim',
    baseUrl,
    packManagerInstance: pm,
    createObjectUrl: fakeCreateObjUrl,
  });
  assert.equal(resolvedOfflineImg, 'blob:mock-offline-pie');

  const rawHtml = `<figure><img src="./data/papers/assets/fj-2026-xingce/pie.png" alt="饼图"><img src="data:image/png;base64,AAA"></figure>`;
  const hydrated = await hydrateRichHtmlAssets(rawHtml, {
    bundleMode: 'slim',
    baseUrl,
    packManagerInstance: pm,
    createObjectUrl: fakeCreateObjUrl,
  });
  assert.ok(hydrated.includes('src="blob:mock-offline-pie"'));
  assert.ok(hydrated.includes('src="data:image/png;base64,AAA"'));
});

test('集成校验：真实 fujian/pack-manifest.json 与 provinces.json 清单字段一致', () => {
  const manifestPath = path.join(PUBLIC_DIR, 'data/provinces/fujian/pack-manifest.json');
  const provincesPath = path.join(PUBLIC_DIR, 'data/provinces.json');
  assert.ok(fs.existsSync(manifestPath), '缺少 fujian/pack-manifest.json');

  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf-8'));
  const provinces = JSON.parse(fs.readFileSync(provincesPath, 'utf-8'));
  const fj = provinces.provinces.find((p) => p.id === 'fujian');
  const ln = provinces.provinces.find((p) => p.id === 'liaoning');

  assert.equal(manifest.schemaVersion, '1.0');
  assert.equal(manifest.provinceId, 'fujian');
  assert.equal(manifest.totalFiles, manifest.jsonFiles.length + manifest.assetFiles.length);
  assert.equal(fj.dataPaths.packManifest, 'data/provinces/fujian/pack-manifest.json');
  assert.equal(fj.packMeta.version, manifest.version);
  assert.equal(fj.packMeta.totalBytes, manifest.totalBytes);

  const lnManifestPath = path.join(PUBLIC_DIR, 'data/provinces/liaoning/pack-manifest.json');
  assert.ok(fs.existsSync(lnManifestPath), '缺少 liaoning/pack-manifest.json');
  const lnManifest = JSON.parse(fs.readFileSync(lnManifestPath, 'utf-8'));
  assert.equal(lnManifest.schemaVersion, '1.0');
  assert.equal(lnManifest.provinceId, 'liaoning');
  assert.equal(lnManifest.totalFiles, lnManifest.jsonFiles.length + lnManifest.assetFiles.length);
  assert.equal(ln.dataPaths.packManifest, 'data/provinces/liaoning/pack-manifest.json');
  assert.equal(ln.packMeta.version, lnManifest.version);
  assert.equal(ln.packMeta.totalBytes, lnManifest.totalBytes);
});
