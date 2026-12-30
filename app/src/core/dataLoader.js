/**
 * 省考小助手 - 统一数据按需加载与配图资产解析引擎
 *
 * 加载策略（loadProvinceJson）：
 * 1. 优先读取本地离线题库包缓存（IndexedDB `fj_exam_packs_db`），命中即零网络返回（断网可用）
 * 2. 未命中时：
 *    - 网页全量模式或轻量文件（provinces.json / kaoqing.json / exam_trends.json / pack-manifest.json）：
 *      通过相对路径 `./` 按需加载；
 *    - 瘦身客户端模式下的重资产（papers/ / banks/）或本地 404 时：
 *      自动透明回退到远端 `baseUrl + path`，保证不下载离线包联网也能刷。
 *
 * 配图策略（resolvePackAssetUrl / hydrateRichHtmlAssets）：
 * - 命中本地离线包 Cache Storage 时转为 ObjectURL（内存池复用，删包自动 revoke）
 * - 未命中时：瘦身客户端模式映射为远端完整 URL；网页全量模式保持相对路径零开销
 */

import {
  getBundleMode,
  normalizePackPath,
  packManager as defaultPackManager,
  resolveEffectivePackBaseUrl,
  resolvePackFetch,
} from './packManager.js';

const HEAVY_PACK_PATH_RE = /^data\/(?:papers|banks|provinces\/[^/]+\/(?:papers|banks))\//i;
const PACK_ASSET_PATH_RE = /^(?:\.\/|\/)?(data\/(?:papers|provinces\/[^/]+\/papers)\/assets\/[^\s"'<>)]+)/i;
const HTML_IMG_SRC_RE = /(\bsrc\s*=\s*)(["'])([^"']+)\2/gi;

// ObjectURL 内存复用池：normalizedPath -> blob:...
const objectUrlPool = new Map();

// 当默认 packManager 清理某省离线包时，自动释放并失效其对应的 ObjectURL
defaultPackManager.onPackDeleted(({ assetPaths }) => {
  if (!Array.isArray(assetPaths) || assetPaths.length === 0) {
    clearPackAssetUrlCache();
    return;
  }
  for (const ap of assetPaths) {
    revokePackAssetUrl(ap);
  }
});

/**
 * 判断路径是否属于瘦身客户端裁剪掉的重资产（papers/ 与 banks/）
 * @param {string | null | undefined} relativePath
 * @returns {boolean}
 */
export function isSlimmedHeavyPath(relativePath) {
  const norm = normalizePackPath(relativePath);
  return HEAVY_PACK_PATH_RE.test(norm);
}

/**
 * 判断图片 src 是否为可由离线题库包托管的本地相对资产路径
 * @param {string | null | undefined} src
 * @returns {boolean}
 */
export function isPackAssetPath(src) {
  if (typeof src !== 'string') return false;
  const trimmed = src.trim();
  if (!trimmed || /^(?:data:|blob:|https?:\/\/)/i.test(trimmed)) return false;
  return PACK_ASSET_PATH_RE.test(trimmed);
}

function getEffectiveBundleMode(explicitMode) {
  if (explicitMode === 'slim' || explicitMode === 'full') return explicitMode;
  return getBundleMode();
}

async function fetchJsonStrict(fetchFn, url, signal) {
  const res = await fetchFn(url, signal ? { signal } : undefined);
  if (!res || !res.ok) {
    const err = new Error(`HTTP ${res?.status ?? 'ERR'}`);
    err.status = res?.status ?? 0;
    throw err;
  }
  const text = await res.text();
  return JSON.parse(text);
}

/**
 * 统一加载省份/题库 JSON，并返回数据及实际命中来源（pack-cache | local | remote）
 * @param {string} relativePath - 相对 public/ 的路径，如 `data/papers/index.json` 或 `./data/fujian/kaoqing.json`
 * @param {{
 *   provinceId?: string,
 *   baseUrl?: string,
 *   fetchImpl?: typeof fetch,
 *   packManagerInstance?: object,
 *   bundleMode?: 'slim' | 'full',
 *   preferNetwork?: boolean,
 *   signal?: AbortSignal,
 * }} [options]
 * @returns {Promise<{ data: any, source: 'pack-cache' | 'local' | 'remote', path: string, url: string }>}
 */
export async function loadProvinceJsonWithMeta(relativePath, options = {}) {
  const normPath = normalizePackPath(relativePath);
  if (!normPath) {
    throw new Error('缺少有效数据路径');
  }

  const pm = options.packManagerInstance || defaultPackManager;
  const bundleMode = getEffectiveBundleMode(options.bundleMode);
  const signal = options.signal || null;

  // 1) 优先命中本地离线题库包缓存（断网可用）
  if (!options.preferNetwork && pm && typeof pm.getCachedJson === 'function') {
    const cached = await pm.getCachedJson(normPath);
    if (cached !== null) {
      return { data: cached, source: 'pack-cache', path: normPath, url: `pack-cache://${normPath}` };
    }
  }

  const localFetchFn = typeof options.fetchImpl === 'function' ? options.fetchImpl : globalThis.fetch;
  const skipLocal = bundleMode === 'slim' && isSlimmedHeavyPath(normPath);
  let localError = null;

  // 2) 非瘦身裁剪文件优先从本地静态站点/应用内 `./` 读取
  if (!skipLocal && typeof localFetchFn === 'function') {
    const localUrl = `./${normPath}`;
    try {
      const data = await fetchJsonStrict(localFetchFn, localUrl, signal);
      return { data, source: 'local', path: normPath, url: localUrl };
    } catch (err) {
      if (err?.name === 'AbortError') throw err;
      localError = err;
    }
  }

  // 3) 瘦身客户端重资产或本地 404 时透明回退远端源
  const shouldFallbackRemote = skipLocal || Boolean(options.baseUrl) || Boolean(localError);
  if (shouldFallbackRemote) {
    const remoteBase = resolveEffectivePackBaseUrl(options.baseUrl, bundleMode);
    const remoteUrl = `${remoteBase}${normPath}`;
    const remoteFetchFn = await resolvePackFetch(options.fetchImpl);
    if (typeof remoteFetchFn === 'function') {
      try {
        const data = await fetchJsonStrict(remoteFetchFn, remoteUrl, signal);
        return { data, source: 'remote', path: normPath, url: remoteUrl };
      } catch (remoteErr) {
        if (remoteErr?.name === 'AbortError') throw remoteErr;
        const detail = localError
          ? `本地(${localError.message})与远端(${remoteErr.message})均加载失败`
          : `远端加载失败(${remoteErr.message})`;
        throw new Error(`无法读取 ${normPath}：${detail}`);
      }
    }
  }

  throw new Error(`无法读取 ${normPath}：${localError?.message || '无可用数据源'}`);
}

/**
 * 统一加载省份/题库 JSON（直接返回解析后的 JSON 对象）
 * @param {string} relativePath
 * @param {{
 *   provinceId?: string,
 *   baseUrl?: string,
 *   fetchImpl?: typeof fetch,
 *   packManagerInstance?: object,
 *   bundleMode?: 'slim' | 'full',
 *   preferNetwork?: boolean,
 *   signal?: AbortSignal,
 * }} [options]
 * @returns {Promise<any>}
 */
export async function loadProvinceJson(relativePath, options = {}) {
  const { data } = await loadProvinceJsonWithMeta(relativePath, options);
  return data;
}

/**
 * 释放单个已缓存配图的 ObjectURL
 * @param {string} src
 */
export function revokePackAssetUrl(src) {
  const norm = normalizePackPath(src);
  if (!norm) return;
  const existing = objectUrlPool.get(norm);
  if (existing) {
    if (typeof globalThis.URL?.revokeObjectURL === 'function') {
      try {
        globalThis.URL.revokeObjectURL(existing);
      } catch {
        // 忽略释放异常
      }
    }
    objectUrlPool.delete(norm);
  }
}

/**
 * 清空并释放全部配图 ObjectURL 复用池
 */
export function clearPackAssetUrlCache() {
  for (const url of objectUrlPool.values()) {
    if (typeof globalThis.URL?.revokeObjectURL === 'function') {
      try {
        globalThis.URL.revokeObjectURL(url);
      } catch {
        // 忽略
      }
    }
  }
  objectUrlPool.clear();
}

/**
 * 解析单张配图 URL：
 * - 优先命中本地离线包 Cache Storage（返回池化 ObjectURL，支持断网展示）
 * - 未命中时：瘦身客户端模式映射至远端 `baseUrl + path`；网页全量模式保持原相对路径零开销
 * @param {string | null | undefined} src
 * @param {{
 *   baseUrl?: string,
 *   bundleMode?: 'slim' | 'full',
 *   packManagerInstance?: object,
 *   createObjectUrl?: (blob: Blob) => string,
 * }} [options]
 * @returns {Promise<string>}
 */
export async function resolvePackAssetUrl(src, options = {}) {
  if (!src || typeof src !== 'string') return '';
  if (!isPackAssetPath(src)) return src;

  const normPath = normalizePackPath(src);
  const bundleMode = getEffectiveBundleMode(options.bundleMode);
  const pm = options.packManagerInstance || defaultPackManager;
  const makeObjectUrl =
    typeof options.createObjectUrl === 'function'
      ? options.createObjectUrl
      : typeof globalThis.URL?.createObjectURL === 'function'
        ? (blob) => globalThis.URL.createObjectURL(blob)
        : null;

  // 仅在使用默认 packManager 时使用全局 ObjectURL 池，避免多实例测试互相干扰
  const useGlobalPool = pm === defaultPackManager && !options.createObjectUrl;
  if (useGlobalPool && objectUrlPool.has(normPath)) {
    return objectUrlPool.get(normPath);
  }

  // 1) 优先从本地离线包图片缓存读取（离线可用）
  if (pm && typeof pm.getCachedAssetBlob === 'function' && makeObjectUrl) {
    try {
      const blob = await pm.getCachedAssetBlob(normPath);
      if (blob) {
        const objUrl = makeObjectUrl(blob);
        if (useGlobalPool) {
          objectUrlPool.set(normPath, objUrl);
        }
        return objUrl;
      }
    } catch {
      // 缓存读取异常时优雅回退
    }
  }

  // 2) 瘦身客户端未缓存时映射为远端完整 URL，保证不下载离线包也能在线看图
  if (bundleMode === 'slim') {
    const remoteBase = resolveEffectivePackBaseUrl(options.baseUrl, bundleMode);
    return `${remoteBase}${normPath}`;
  }

  // 3) 网页全量模式保持原相对路径，零额外开销
  return src;
}

/**
 * 异步替换富文本 HTML（如资料分析材料、含图选项）中的 `./data/papers/assets/...` 配图地址
 * @param {string | null | undefined} html
 * @param {{
 *   baseUrl?: string,
 *   bundleMode?: 'slim' | 'full',
 *   packManagerInstance?: object,
 *   createObjectUrl?: (blob: Blob) => string,
 * }} [options]
 * @returns {Promise<string>}
 */
export async function hydrateRichHtmlAssets(html, options = {}) {
  if (!html || typeof html !== 'string') return '';
  if (!html.includes('assets/')) return html;

  const uniqueRawSrcs = new Set();
  HTML_IMG_SRC_RE.lastIndex = 0;
  let match;
  while ((match = HTML_IMG_SRC_RE.exec(html)) !== null) {
    const rawSrc = match[3];
    if (isPackAssetPath(rawSrc)) {
      uniqueRawSrcs.add(rawSrc);
    }
  }

  if (uniqueRawSrcs.size === 0) return html;

  const resolvedMap = new Map();
  await Promise.all(
    Array.from(uniqueRawSrcs).map(async (rawSrc) => {
      const resolved = await resolvePackAssetUrl(rawSrc, options);
      resolvedMap.set(rawSrc, resolved);
    })
  );

  HTML_IMG_SRC_RE.lastIndex = 0;
  return html.replace(HTML_IMG_SRC_RE, (full, prefix, quote, rawSrc) => {
    if (!resolvedMap.has(rawSrc)) return full;
    return `${prefix}${quote}${resolvedMap.get(rawSrc)}${quote}`;
  });
}
