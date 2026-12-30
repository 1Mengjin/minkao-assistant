/**
 * 省考小助手 - 按省离线题库包管理引擎
 * - 零新增原生插件，兼容 Web/PWA、Windows Tauri 2、Android Capacitor 7 与 Node.js 单测
 * - JSON 文本与安装元数据存入独立 IndexedDB `fj_exam_packs_db`（`meta` / `files` 表），无 IDB 自动降级内存 Map
 * - 题干/材料/解析配图存入 Cache Storage `shengkao-pack-assets-v1`，无 Cache Storage 自动降级内存 Map
 * - 原生桌面端（Tauri）自动复用 `@tauri-apps/plugin-http` 免 CORS 拉取远端题库包
 */

export const PACK_DB_NAME = 'fj_exam_packs_db';
export const PACK_DB_VERSION = 1;
export const PACK_ASSET_CACHE_NAME = 'shengkao-pack-assets-v1';

const PACK_STORES = Object.freeze(['meta', 'files']);
const ASSET_KEY_PREFIX = '/__pack_asset__/';

let cachedTauriFetch = null;

/**
 * 获取当前构建包形态：'slim'（瘦身客户端）或 'full'（全量网页版）
 * @returns {'slim' | 'full'}
 */
export function getBundleMode() {
  const raw = typeof __APP_BUNDLE_MODE__ !== 'undefined' && __APP_BUNDLE_MODE__ ? String(__APP_BUNDLE_MODE__) : 'full';
  return raw.trim().toLowerCase() === 'slim' ? 'slim' : 'full';
}

/**
 * 当前是否为瘦身客户端构建包
 * @returns {boolean}
 */
export function isSlimClientBundle() {
  return getBundleMode() === 'slim';
}

/**
 * 获取默认远端题库包基址（结尾恒带 `/`）
 * @returns {string}
 */
export function getDefaultPackBaseUrl() {
  const raw =
    typeof __DEFAULT_PACK_BASE_URL__ !== 'undefined' && __DEFAULT_PACK_BASE_URL__
      ? String(__DEFAULT_PACK_BASE_URL__)
      : 'https://1mengjin.github.io/minkao-assistant/';
  return normalizeBaseUrl(raw, 'https://1mengjin.github.io/minkao-assistant/');
}

export const DEFAULT_PACK_BASE_URL = getDefaultPackBaseUrl();

/**
 * 规范化远端源基址，确保以 `/` 结尾
 * @param {string | null | undefined} rawUrl
 * @param {string} [fallback]
 * @returns {string}
 */
export function normalizeBaseUrl(rawUrl, fallback = DEFAULT_PACK_BASE_URL) {
  const cleaned = String(rawUrl || '').trim();
  const base = cleaned || String(fallback || 'https://1mengjin.github.io/minkao-assistant/').trim();
  return base.endsWith('/') ? base : `${base}/`;
}

/**
 * 规范化题库包内相对路径（统一为 `data/...`，去除前导 `./` 与 `/`）
 * @param {string | null | undefined} rawPath
 * @returns {string}
 */
export function normalizePackPath(rawPath) {
  return String(rawPath || '')
    .trim()
    .replace(/\\/g, '/')
    .replace(/^\.\//, '')
    .replace(/^\/+/, '')
    .replace(/\/{2,}/g, '/');
}

/**
 * 解析当前生效的题库包基址：
 * - 显式配置了 customBaseUrl（如镜像或本地测试源）时优先使用；
 * - 瘦身客户端（slim）未配置时默认使用官方托管源 `__DEFAULT_PACK_BASE_URL__`；
 * - 全量网页版（full）未配置时默认同源当前页面目录，保障自托管与本地预览无跨域开箱即用。
 * @param {string | null | undefined} [customBaseUrl]
 * @param {'slim' | 'full'} [bundleMode]
 * @returns {string}
 */
export function resolveEffectivePackBaseUrl(customBaseUrl = '', bundleMode = getBundleMode()) {
  const explicit = String(customBaseUrl || '').trim();
  if (explicit) return normalizeBaseUrl(explicit);

  if (bundleMode !== 'slim' && typeof window !== 'undefined' && window.location?.href) {
    const proto = String(window.location.protocol || '');
    const host = String(window.location.hostname || '');
    const isNativeLocalhost =
      Boolean(window.__TAURI_INTERNALS__) ||
      host === 'tauri.localhost' ||
      Boolean(window.Capacitor?.isNativePlatform?.());
    if ((proto === 'http:' || proto === 'https:') && !isNativeLocalhost) {
      try {
        return normalizeBaseUrl(new URL('./', window.location.href).href);
      } catch {
        // 回退默认远端源
      }
    }
  }
  return DEFAULT_PACK_BASE_URL;
}
/**
 * 格式化字节体积为易读字符串
 * @param {number} bytes
 * @returns {string}
 */
export function formatBytes(bytes) {
  const n = Number(bytes);
  if (!Number.isFinite(n) || n <= 0) return '0 B';
  if (n < 1024) return `${Math.round(n)} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(1)} MB`;
}

function guessMimeType(relPath) {
  const low = String(relPath || '').toLowerCase();
  if (low.endsWith('.png')) return 'image/png';
  if (low.endsWith('.jpg') || low.endsWith('.jpeg')) return 'image/jpeg';
  if (low.endsWith('.webp')) return 'image/webp';
  if (low.endsWith('.gif')) return 'image/gif';
  if (low.endsWith('.svg')) return 'image/svg+xml';
  if (low.endsWith('.json')) return 'application/json; charset=utf-8';
  return 'application/octet-stream';
}

function makeAbortError() {
  const err = new Error('已取消下载');
  err.name = 'AbortError';
  return err;
}

function isAbortError(err) {
  return Boolean(err && (err.name === 'AbortError' || err.code === 'ABORT_ERR'));
}

function sleep(ms, signal) {
  if (!ms || ms <= 0) return Promise.resolve();
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(makeAbortError());
      return;
    }
    const timer = setTimeout(() => {
      if (signal && onAbort) signal.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(makeAbortError());
    };
    if (signal) {
      signal.addEventListener('abort', onAbort, { once: true });
    }
  });
}

/**
 * 解析当前运行环境的最佳 fetch（优先注入值，Tauri 原生桌面端优先 @tauri-apps/plugin-http）
 * @param {typeof fetch} [fetchImpl]
 * @returns {Promise<typeof fetch>}
 */
export async function resolvePackFetch(fetchImpl) {
  if (typeof fetchImpl === 'function') return fetchImpl;
  if (typeof window !== 'undefined' && window.__TAURI_INTERNALS__) {
    if (cachedTauriFetch) return cachedTauriFetch;
    try {
      const mod = await import('@tauri-apps/plugin-http');
      if (typeof mod?.fetch === 'function') {
        cachedTauriFetch = mod.fetch;
        return cachedTauriFetch;
      }
    } catch {
      // 回退全局 fetch
    }
  }
  return globalThis.fetch;
}

// ==================== 1. JSON & Meta 持久化驱动（IDB / 内存降级） ====================

function createMemoryPackDb() {
  const stores = new Map([
    ['meta', new Map()],
    ['files', new Map()],
  ]);

  return {
    backend: 'memory',
    async get(storeName, key) {
      const val = stores.get(storeName)?.get(key);
      return val === undefined ? null : { ...val };
    },
    async getAll(storeName) {
      const map = stores.get(storeName);
      return map ? Array.from(map.values()).map((v) => ({ ...v })) : [];
    },
    async put(storeName, key, record) {
      stores.get(storeName)?.set(key, { ...record });
    },
    async delete(storeName, key) {
      stores.get(storeName)?.delete(key);
    },
    async deleteFilesByProvince(provinceId) {
      const map = stores.get('files');
      let count = 0;
      for (const [k, v] of Array.from(map.entries())) {
        if (v?.provinceId === provinceId) {
          map.delete(k);
          count++;
        }
      }
      return count;
    },
  };
}

function createIndexedDbPackDb(dbName) {
  let dbPromise = null;

  function openDb() {
    if (dbPromise) return dbPromise;
    dbPromise = new Promise((resolve, reject) => {
      try {
        const req = globalThis.indexedDB.open(dbName, PACK_DB_VERSION);
        req.onupgradeneeded = () => {
          const db = req.result;
          if (!db.objectStoreNames.contains('meta')) {
            db.createObjectStore('meta', { keyPath: 'provinceId' });
          }
          if (!db.objectStoreNames.contains('files')) {
            const filesStore = db.createObjectStore('files', { keyPath: 'path' });
            if (!filesStore.indexNames.contains('byProvince')) {
              filesStore.createIndex('byProvince', 'provinceId', { unique: false });
            }
          }
        };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => {
          dbPromise = null;
          reject(req.error || new Error('打开离线题库包 IndexedDB 失败'));
        };
        req.onblocked = () => {
          dbPromise = null;
          reject(new Error('离线题库包数据库被其他标签页占用'));
        };
      } catch (err) {
        dbPromise = null;
        reject(err);
      }
    });
    return dbPromise;
  }

  async function withStore(storeName, mode, runner) {
    const db = await openDb();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(storeName, mode);
      const store = tx.objectStore(storeName);
      let reqResult;
      try {
        const req = runner(store);
        if (req && typeof req === 'object' && 'onsuccess' in req) {
          req.onsuccess = () => {
            reqResult = req.result;
          };
          req.onerror = () => reject(req.error || new Error(`IndexedDB ${storeName} 操作失败`));
        }
      } catch (err) {
        reject(err);
        return;
      }
      tx.oncomplete = () => resolve(reqResult);
      tx.onerror = () => reject(tx.error || new Error(`IndexedDB ${storeName} 事务失败`));
      tx.onabort = () => reject(tx.error || new Error(`IndexedDB ${storeName} 事务中止`));
    });
  }

  return {
    backend: 'indexeddb',
    async get(storeName, key) {
      const rec = await withStore(storeName, 'readonly', (store) => store.get(key));
      return rec || null;
    },
    async getAll(storeName) {
      const recs = await withStore(storeName, 'readonly', (store) => store.getAll());
      return Array.isArray(recs) ? recs : [];
    },
    async put(storeName, _key, record) {
      await withStore(storeName, 'readwrite', (store) => store.put(record));
    },
    async delete(storeName, key) {
      await withStore(storeName, 'readwrite', (store) => store.delete(key));
    },
    async deleteFilesByProvince(provinceId) {
      const allFiles = await this.getAll('files');
      const targets = allFiles.filter((f) => f?.provinceId === provinceId).map((f) => f.path);
      if (targets.length === 0) return 0;
      const db = await openDb();
      await new Promise((resolve, reject) => {
        const tx = db.transaction('files', 'readwrite');
        const store = tx.objectStore('files');
        for (const p of targets) {
          store.delete(p);
        }
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error || new Error('批量删除题库缓存失败'));
        tx.onabort = () => reject(tx.error || new Error('批量删除题库缓存中止'));
      });
      return targets.length;
    },
  };
}

// ==================== 2. 图片资产缓存驱动（Cache Storage / 内存降级） ====================

function buildAssetCacheKey(relPath) {
  const norm = normalizePackPath(relPath);
  const origin =
    typeof globalThis.location?.origin === 'string' && /^https?:\/\//i.test(globalThis.location.origin)
      ? globalThis.location.origin
      : 'https://pack-assets.local';
  return `${origin}${ASSET_KEY_PREFIX}${norm}`;
}

function createMemoryAssetCache() {
  const map = new Map();
  return {
    backend: 'memory',
    async has(relPath) {
      return map.has(normalizePackPath(relPath));
    },
    async getBlob(relPath) {
      return map.get(normalizePackPath(relPath)) || null;
    },
    async putBlob(relPath, blob) {
      map.set(normalizePackPath(relPath), blob);
    },
    async delete(relPath) {
      return map.delete(normalizePackPath(relPath));
    },
  };
}

function createCacheStorageAssetCache(cacheName) {
  return {
    backend: 'cache-storage',
    async has(relPath) {
      const cache = await globalThis.caches.open(cacheName);
      const hit = await cache.match(buildAssetCacheKey(relPath));
      return Boolean(hit);
    },
    async getBlob(relPath) {
      const cache = await globalThis.caches.open(cacheName);
      const res = await cache.match(buildAssetCacheKey(relPath));
      if (!res) return null;
      return res.blob();
    },
    async putBlob(relPath, blob, contentType) {
      const cache = await globalThis.caches.open(cacheName);
      const headers = new Headers();
      headers.set('Content-Type', contentType || blob?.type || guessMimeType(relPath));
      const response = new Response(blob, { status: 200, headers });
      await cache.put(buildAssetCacheKey(relPath), response);
    },
    async delete(relPath) {
      const cache = await globalThis.caches.open(cacheName);
      return cache.delete(buildAssetCacheKey(relPath));
    },
  };
}

// ==================== 3. PackManager 工厂 ====================

/**
 * 创建离线题库包管理器实例
 * @param {{
 *   dbName?: string,
 *   cacheName?: string,
 *   forceMemory?: boolean,
 *   fetchImpl?: typeof fetch,
 *   assetCache?: object,
 * }} [options]
 */
export function createPackManager(options = {}) {
  const dbName = options.dbName || PACK_DB_NAME;
  const cacheName = options.cacheName || PACK_ASSET_CACHE_NAME;

  const canUseIdb =
    !options.forceMemory && typeof globalThis.indexedDB !== 'undefined' && globalThis.indexedDB !== null;
  let db = canUseIdb ? createIndexedDbPackDb(dbName) : createMemoryPackDb();

  const canUseCaches =
    !options.forceMemory &&
    typeof globalThis.caches !== 'undefined' &&
    globalThis.caches !== null &&
    typeof globalThis.Response === 'function';
  let assetCache = options.assetCache || (canUseCaches ? createCacheStorageAssetCache(cacheName) : createMemoryAssetCache());

  const defaultFetchImpl = options.fetchImpl;
  const deletedListeners = new Set();

  async function runDb(fn) {
    try {
      return await fn(db);
    } catch (err) {
      if (db.backend === 'indexeddb') {
        db = createMemoryPackDb();
        return await fn(db);
      }
      throw err;
    }
  }

  async function runAsset(fn) {
    try {
      return await fn(assetCache);
    } catch (err) {
      if (assetCache.backend === 'cache-storage') {
        assetCache = createMemoryAssetCache();
        return await fn(assetCache);
      }
      throw err;
    }
  }

  function emitPackDeleted(provinceId, assetPaths = []) {
    for (const fn of Array.from(deletedListeners)) {
      try {
        fn({ provinceId, assetPaths });
      } catch {
        // 监听器异常不影响清理主流程
      }
    }
  }

  function resolveManifestPath(provinceOrPath) {
    if (typeof provinceOrPath === 'string') {
      return normalizePackPath(provinceOrPath);
    }
    if (provinceOrPath && typeof provinceOrPath === 'object') {
      const explicit = provinceOrPath.dataPaths?.packManifest || provinceOrPath.packManifest;
      if (explicit) return normalizePackPath(explicit);
      const pid = String(provinceOrPath.id || '').trim().toLowerCase();
      if (pid) return `data/provinces/${pid}/pack-manifest.json`;
    }
    return '';
  }

  async function fetchWithRetry(url, { fetchFn, retries = 2, signal, responseType = 'text' }) {
    let lastErr = null;
    const maxAttempts = Math.max(1, Number(retries) + 1);

    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      if (signal?.aborted) throw makeAbortError();
      try {
        const res = await fetchFn(url, signal ? { signal } : undefined);
        if (!res || !res.ok) {
          throw new Error(`HTTP ${res?.status ?? 'ERR'} (${url})`);
        }
        if (responseType === 'json') {
          return await res.json();
        }
        if (responseType === 'blob') {
          const contentType = res.headers?.get?.('content-type') || '';
          const blob =
            typeof res.blob === 'function'
              ? await res.blob()
              : new Blob([await res.arrayBuffer()], { type: contentType || 'application/octet-stream' });
          return { blob, contentType };
        }
        return await res.text();
      } catch (err) {
        if (isAbortError(err) || signal?.aborted) {
          throw makeAbortError();
        }
        lastErr = err;
        if (attempt < maxAttempts) {
          await sleep(150 * attempt, signal);
        }
      }
    }
    throw lastErr || new Error(`请求失败: ${url}`);
  }

  // ---------- 缓存读取 API ----------

  async function getCachedJsonText(relativePath) {
    const norm = normalizePackPath(relativePath);
    if (!norm) return null;
    const rec = await runDb((d) => d.get('files', norm));
    return typeof rec?.text === 'string' ? rec.text : null;
  }

  async function getCachedJson(relativePath) {
    const text = await getCachedJsonText(relativePath);
    if (text === null) return null;
    try {
      return JSON.parse(text);
    } catch {
      return null;
    }
  }

  async function hasCachedAsset(relativePath) {
    const norm = normalizePackPath(relativePath);
    if (!norm) return false;
    return runAsset((c) => c.has(norm));
  }

  async function getCachedAssetBlob(relativePath) {
    const norm = normalizePackPath(relativePath);
    if (!norm) return null;
    return runAsset((c) => c.getBlob(norm));
  }

  // ---------- 元数据查询 API ----------

  async function getInstalledPackMeta(provinceId) {
    const pid = String(provinceId || '').trim().toLowerCase();
    if (!pid) return null;
    return runDb((d) => d.get('meta', pid));
  }

  async function listInstalledPacks() {
    const list = await runDb((d) => d.getAll('meta'));
    return list.sort((a, b) => (b.installedAt || 0) - (a.installedAt || 0));
  }

  // ---------- 远端清单与更新检查 ----------

  async function fetchRemoteManifest(provinceOrManifestPath, opts = {}) {
    const manifestPath = resolveManifestPath(provinceOrManifestPath);
    if (!manifestPath) {
      throw new Error('缺少题库包清单路径 packManifest');
    }
    const baseUrl = resolveEffectivePackBaseUrl(opts.baseUrl, opts.bundleMode);
    const fetchFn = await resolvePackFetch(opts.fetchImpl || defaultFetchImpl);
    if (typeof fetchFn !== 'function') {
      throw new Error('当前环境不支持网络请求');
    }
    const url = `${baseUrl}${manifestPath}`;
    const manifest = await fetchWithRetry(url, {
      fetchFn,
      retries: opts.retries ?? 1,
      signal: opts.signal,
      responseType: 'json',
    });
    if (!manifest || typeof manifest !== 'object' || !Array.isArray(manifest.jsonFiles)) {
      throw new Error('远端题库包清单格式无效');
    }
    return manifest;
  }

  async function checkPackUpdate(province, opts = {}) {
    const pid = String(province?.id || province || '').trim().toLowerCase();
    const installed = await getInstalledPackMeta(pid);
    const manifestPath = resolveManifestPath(province);
    if (!manifestPath) {
      return {
        ok: true,
        provinceId: pid,
        hasManifest: false,
        installed: Boolean(installed),
        installedVersion: installed?.version || null,
        remoteVersion: null,
        hasUpdate: false,
        remoteManifest: null,
        totalBytes: 0,
        totalFiles: 0,
      };
    }

    try {
      const remoteManifest = await fetchRemoteManifest(province, opts);
      const remoteVersion = String(remoteManifest.version || '');
      const installedVersion = installed?.version || null;
      const hasUpdate = Boolean(remoteVersion && installedVersion && remoteVersion !== installedVersion);

      return {
        ok: true,
        provinceId: pid,
        hasManifest: true,
        installed: Boolean(installed),
        installedVersion,
        remoteVersion,
        hasUpdate,
        remoteManifest,
        totalBytes: Number(remoteManifest.totalBytes) || 0,
        totalFiles: Number(remoteManifest.totalFiles) || 0,
      };
    } catch (err) {
      return {
        ok: false,
        provinceId: pid,
        hasManifest: true,
        installed: Boolean(installed),
        installedVersion: installed?.version || null,
        remoteVersion: null,
        hasUpdate: false,
        remoteManifest: null,
        totalBytes: Number(province?.packMeta?.totalBytes) || 0,
        totalFiles: Number(province?.packMeta?.totalFiles) || 0,
        error: err?.message || '检查题库包更新失败',
      };
    }
  }

  // ---------- 并发下载 / 断点续传 / 重试 / 取消 ----------

  async function downloadProvincePack(province, opts = {}) {
    const pid = String(province?.id || '').trim().toLowerCase();
    if (!pid) {
      throw new Error('downloadProvincePack 需要传入包含有效 id 的省份配置');
    }

    const baseUrl = resolveEffectivePackBaseUrl(opts.baseUrl, opts.bundleMode);
    const concurrency = Math.max(1, Math.min(8, Number(opts.concurrency) || 4));
    const retries = Math.max(0, Number.isFinite(Number(opts.retries)) ? Number(opts.retries) : 2);
    const signal = opts.signal || null;
    const onProgress = typeof opts.onProgress === 'function' ? opts.onProgress : null;
    const fetchFn = await resolvePackFetch(opts.fetchImpl || defaultFetchImpl);
    if (typeof fetchFn !== 'function') {
      throw new Error('当前环境不支持网络下载');
    }

    const manifestPath = resolveManifestPath(province);
    if (!manifestPath) {
      return {
        ok: false,
        provinceId: pid,
        error: '该省份暂未提供可下载的离线题库包',
      };
    }

    const emitProgress = (payload) => {
      if (!onProgress) return;
      try {
        onProgress(payload);
      } catch {
        // 进度回调异常不影响下载主流程
      }
    };

    emitProgress({
      provinceId: pid,
      phase: 'manifest',
      completedFiles: 0,
      totalFiles: 0,
      loadedBytes: 0,
      totalBytes: Number(province?.packMeta?.totalBytes) || 0,
      skippedFiles: 0,
      percent: 0,
      currentFile: manifestPath,
    });

    let manifest;
    try {
      manifest = await fetchRemoteManifest(province, { baseUrl, fetchImpl: fetchFn, retries, signal });
    } catch (err) {
      if (isAbortError(err) || signal?.aborted) {
        return { ok: false, cancelled: true, provinceId: pid, error: '已取消下载' };
      }
      return { ok: false, provinceId: pid, error: err?.message || '拉取题库清单失败' };
    }

    const version = String(manifest.version || '1.0');
    const jsonEntries = (Array.isArray(manifest.jsonFiles) ? manifest.jsonFiles : []).map((f) => ({
      kind: 'json',
      path: normalizePackPath(f.path),
      size: Number(f.size) || 0,
    }));
    const assetEntries = (Array.isArray(manifest.assetFiles) ? manifest.assetFiles : []).map((f) => ({
      kind: 'asset',
      path: normalizePackPath(f.path),
      size: Number(f.size) || 0,
    }));

    const tasks = [...jsonEntries, ...assetEntries].filter((t) => Boolean(t.path));
    const totalFiles = tasks.length;
    const totalBytes = tasks.reduce((sum, t) => sum + t.size, 0);

    let completedFiles = 0;
    let downloadedFiles = 0;
    let skippedFiles = 0;
    let loadedBytes = 0;
    let cursor = 0;
    let fatalError = null;

    const reportStep = (currentFile) => {
      const percent =
        totalBytes > 0
          ? Math.min(100, Math.round((loadedBytes / totalBytes) * 100))
          : totalFiles > 0
            ? Math.min(100, Math.round((completedFiles / totalFiles) * 100))
            : 100;
      emitProgress({
        provinceId: pid,
        phase: 'downloading',
        completedFiles,
        totalFiles,
        loadedBytes,
        totalBytes,
        skippedFiles,
        percent,
        currentFile,
      });
    };

    async function processTask(task) {
      if (signal?.aborted) throw makeAbortError();

      if (task.kind === 'json') {
        const existing = await runDb((d) => d.get('files', task.path));
        if (existing && existing.version === version && typeof existing.text === 'string' && existing.text.length > 0) {
          skippedFiles++;
          completedFiles++;
          loadedBytes += task.size || existing.size || 0;
          reportStep(task.path);
          return;
        }
        const text = await fetchWithRetry(`${baseUrl}${task.path}`, {
          fetchFn,
          retries,
          signal,
          responseType: 'text',
        });
        // 校验 JSON 合法性，防止把 HTML 404 错误页写入离线缓存
        JSON.parse(text);
        await runDb((d) =>
          d.put('files', task.path, {
            path: task.path,
            provinceId: pid,
            version,
            text,
            size: task.size || text.length,
            updatedAt: Date.now(),
          })
        );
        downloadedFiles++;
        completedFiles++;
        loadedBytes += task.size || text.length;
        reportStep(task.path);
        return;
      }

      // asset
      const alreadyCached = await runAsset((c) => c.has(task.path));
      if (alreadyCached) {
        skippedFiles++;
        completedFiles++;
        loadedBytes += task.size;
        reportStep(task.path);
        return;
      }
      const { blob, contentType } = await fetchWithRetry(`${baseUrl}${task.path}`, {
        fetchFn,
        retries,
        signal,
        responseType: 'blob',
      });
      await runAsset((c) => c.putBlob(task.path, blob, contentType || guessMimeType(task.path)));
      downloadedFiles++;
      completedFiles++;
      loadedBytes += task.size || blob?.size || 0;
      reportStep(task.path);
    }

    async function worker() {
      while (!fatalError) {
        if (signal?.aborted) {
          fatalError = makeAbortError();
          return;
        }
        const idx = cursor++;
        if (idx >= tasks.length) return;
        try {
          await processTask(tasks[idx]);
        } catch (err) {
          if (!fatalError) fatalError = err;
          return;
        }
      }
    }

    const workers = Array.from({ length: Math.min(concurrency, Math.max(1, tasks.length)) }, () => worker());
    await Promise.all(workers);

    if (fatalError) {
      if (isAbortError(fatalError) || signal?.aborted) {
        return {
          ok: false,
          cancelled: true,
          provinceId: pid,
          version,
          totalFiles,
          totalBytes,
          downloadedFiles,
          skippedFiles,
          error: '已取消下载（已缓存文件已保留，下次将自动续传）',
        };
      }
      return {
        ok: false,
        provinceId: pid,
        version,
        totalFiles,
        totalBytes,
        downloadedFiles,
        skippedFiles,
        error: fatalError?.message || '题库包下载失败',
      };
    }

    // 缓存 manifest 本身并写入安装完成元数据
    const manifestText = JSON.stringify(manifest);
    await runDb((d) =>
      d.put('files', manifestPath, {
        path: manifestPath,
        provinceId: pid,
        version,
        text: manifestText,
        size: manifestText.length,
        updatedAt: Date.now(),
      })
    );

    const meta = {
      provinceId: pid,
      provinceName: province.name || province.shortName || pid,
      version,
      contentHash: manifest.contentHash || '',
      generatedAt: manifest.generatedAt || '',
      paperCount: Number(manifest.paperCount) || 0,
      bankModuleCount: Number(manifest.bankModuleCount) || 0,
      jsonCount: jsonEntries.length,
      assetCount: assetEntries.length,
      totalFiles,
      totalBytes,
      installedAt: Date.now(),
      baseUrl,
      manifestPath,
      filePaths: jsonEntries.map((f) => f.path),
      assetPaths: assetEntries.map((f) => f.path),
    };

    await runDb((d) => d.put('meta', pid, meta));

    emitProgress({
      provinceId: pid,
      phase: 'done',
      completedFiles: totalFiles,
      totalFiles,
      loadedBytes: totalBytes,
      totalBytes,
      skippedFiles,
      percent: 100,
      currentFile: '',
    });

    return {
      ok: true,
      provinceId: pid,
      version,
      totalFiles,
      totalBytes,
      downloadedFiles,
      skippedFiles,
      meta,
    };
  }

  // ---------- 清理指定省份离线包 ----------

  async function deleteProvincePack(provinceId) {
    const pid = String(provinceId || '').trim().toLowerCase();
    if (!pid) return { ok: false, provinceId: '', deletedJsonCount: 0, deletedAssetCount: 0 };

    const meta = await getInstalledPackMeta(pid);
    const assetPaths = Array.isArray(meta?.assetPaths) ? meta.assetPaths : [];

    let deletedAssetCount = 0;
    for (const ap of assetPaths) {
      const removed = await runAsset((c) => c.delete(ap));
      if (removed) deletedAssetCount++;
    }

    const deletedJsonCount = await runDb((d) => d.deleteFilesByProvince(pid));
    await runDb((d) => d.delete('meta', pid));

    emitPackDeleted(pid, assetPaths);

    return {
      ok: true,
      provinceId: pid,
      deletedJsonCount,
      deletedAssetCount,
    };
  }

  // ---------- 本地离线包导入（支持离线旁路导入与单测） ----------

  async function importProvincePackBundle(bundle, opts = {}) {
    if (!bundle || typeof bundle !== 'object' || !bundle.manifest) {
      throw new Error('离线题库包格式无效：缺少 manifest');
    }
    const manifest = bundle.manifest;
    const pid = String(manifest.provinceId || bundle.provinceId || '').trim().toLowerCase();
    if (!pid) throw new Error('离线题库包缺少 provinceId');

    const version = String(manifest.version || '1.0');
    const jsonMap = bundle.jsonFiles && typeof bundle.jsonFiles === 'object' ? bundle.jsonFiles : {};
    const assetsMap = bundle.assets && typeof bundle.assets === 'object' ? bundle.assets : {};

    const filePaths = [];
    const assetPaths = [];
    let totalBytes = 0;

    for (const [rawPath, content] of Object.entries(jsonMap)) {
      const norm = normalizePackPath(rawPath);
      if (!norm) continue;
      const text = typeof content === 'string' ? content : JSON.stringify(content);
      JSON.parse(text);
      await runDb((d) =>
        d.put('files', norm, {
          path: norm,
          provinceId: pid,
          version,
          text,
          size: text.length,
          updatedAt: Date.now(),
        })
      );
      filePaths.push(norm);
      totalBytes += text.length;
    }

    for (const [rawPath, assetVal] of Object.entries(assetsMap)) {
      const norm = normalizePackPath(rawPath);
      if (!norm || !assetVal) continue;
      const blob =
        assetVal instanceof Blob
          ? assetVal
          : new Blob([assetVal], { type: guessMimeType(norm) });
      await runAsset((c) => c.putBlob(norm, blob, blob.type || guessMimeType(norm)));
      assetPaths.push(norm);
      totalBytes += blob.size || 0;
    }

    const meta = {
      provinceId: pid,
      provinceName: manifest.provinceName || bundle.provinceName || pid,
      version,
      contentHash: manifest.contentHash || '',
      generatedAt: manifest.generatedAt || '',
      paperCount: Number(manifest.paperCount) || 0,
      bankModuleCount: Number(manifest.bankModuleCount) || 0,
      jsonCount: filePaths.length,
      assetCount: assetPaths.length,
      totalFiles: filePaths.length + assetPaths.length,
      totalBytes: Number(manifest.totalBytes) || totalBytes,
      installedAt: Date.now(),
      baseUrl: 'local-bundle',
      manifestPath: `data/provinces/${pid}/pack-manifest.json`,
      filePaths,
      assetPaths,
    };

    await runDb((d) => d.put('meta', pid, meta));

    if (typeof opts.onProgress === 'function') {
      opts.onProgress({
        provinceId: pid,
        phase: 'done',
        completedFiles: meta.totalFiles,
        totalFiles: meta.totalFiles,
        loadedBytes: meta.totalBytes,
        totalBytes: meta.totalBytes,
        skippedFiles: 0,
        percent: 100,
        currentFile: '',
      });
    }

    return { ok: true, provinceId: pid, version, meta };
  }

  return {
    get dbBackend() {
      return db.backend;
    },
    get assetBackend() {
      return assetCache.backend;
    },
    onPackDeleted(fn) {
      if (typeof fn !== 'function') return () => {};
      deletedListeners.add(fn);
      return () => deletedListeners.delete(fn);
    },
    getCachedJsonText,
    getCachedJson,
    hasCachedAsset,
    getCachedAssetBlob,
    getInstalledPackMeta,
    listInstalledPacks,
    fetchRemoteManifest,
    checkPackUpdate,
    downloadProvincePack,
    deleteProvincePack,
    importProvincePackBundle,
  };
}

export const packManager = createPackManager();

export const getCachedJsonText = (...args) => packManager.getCachedJsonText(...args);
export const getCachedJson = (...args) => packManager.getCachedJson(...args);
export const hasCachedAsset = (...args) => packManager.hasCachedAsset(...args);
export const getCachedAssetBlob = (...args) => packManager.getCachedAssetBlob(...args);
export const getInstalledPackMeta = (...args) => packManager.getInstalledPackMeta(...args);
export const listInstalledPacks = (...args) => packManager.listInstalledPacks(...args);
export const fetchRemoteManifest = (...args) => packManager.fetchRemoteManifest(...args);
export const checkPackUpdate = (...args) => packManager.checkPackUpdate(...args);
export const downloadProvincePack = (...args) => packManager.downloadProvincePack(...args);
export const deleteProvincePack = (...args) => packManager.deleteProvincePack(...args);
export const importProvincePackBundle = (...args) => packManager.importProvincePackBundle(...args);
