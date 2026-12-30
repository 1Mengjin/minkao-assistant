/**
 * 省考刷题平台 - 轻量级客户端更新检查模块
 * - 零额外依赖，支持 Windows EXE (Tauri 2)、Android APK (Capacitor 7) 与 Web/PWA
 * - 仅对比 GitHub Releases 最新 tag，提示并直链下载或打开下载中心
 * - 支持注入 fetchImpl 以便 Node 单元测试
 */

export const DEFAULT_REPO = '1Mengjin/minkao-assistant';
export const DISMISSED_UPDATE_KEY = 'minkao_dismissed_update_tag';

let cachedTauriFetch = null;

/**
 * 获取当前构建版本号（去掉前导 v）
 */
export function getAppVersion() {
  const raw = typeof __APP_VERSION__ !== 'undefined' && __APP_VERSION__ ? __APP_VERSION__ : '1.3.0';
  return String(raw).trim().replace(/^v/i, '');
}

/**
 * 获取当前绑定的 GitHub 仓库 slug (owner/repo)
 */
export function getAppRepo() {
  const raw = typeof __APP_REPO__ !== 'undefined' && __APP_REPO__ ? __APP_REPO__ : DEFAULT_REPO;
  return String(raw).trim();
}

/**
 * 识别当前客户端运行环境
 * @returns {'tauri-windows' | 'capacitor-android' | 'web'}
 */
export function getClientRuntime() {
  if (typeof window === 'undefined') return 'web';
  if (window.__TAURI_INTERNALS__ || window.location?.hostname === 'tauri.localhost') {
    return 'tauri-windows';
  }
  if (window.Capacitor?.isNativePlatform?.()) {
    return 'capacitor-android';
  }
  return 'web';
}

export function getClientRuntimeLabel(runtime = getClientRuntime()) {
  if (runtime === 'tauri-windows') return 'Windows 桌面端';
  if (runtime === 'capacitor-android') return 'Android 手机端';
  return '网页版 / PWA';
}

/**
 * 解析 SemVer 版本号
 */
function parseSemver(raw) {
  const cleaned = String(raw || '').trim().replace(/^v/i, '');
  const [corePart = '', prePart = ''] = cleaned.split('-', 2);
  const nums = corePart.split('.').map((n) => {
    const parsed = Number.parseInt(n, 10);
    return Number.isFinite(parsed) && parsed >= 0 ? parsed : 0;
  });
  return {
    major: nums[0] || 0,
    minor: nums[1] || 0,
    patch: nums[2] || 0,
    prerelease: prePart.trim(),
  };
}

/**
 * 比较两个 SemVer 版本号：a > b 返回 1，a < b 返回 -1，相等返回 0
 * 规则：无预发布标识 > 有预发布标识；同号预发布按字典序比较
 */
export function compareSemver(a, b) {
  const pa = parseSemver(a);
  const pb = parseSemver(b);

  if (pa.major !== pb.major) return pa.major > pb.major ? 1 : -1;
  if (pa.minor !== pb.minor) return pa.minor > pb.minor ? 1 : -1;
  if (pa.patch !== pb.patch) return pa.patch > pb.patch ? 1 : -1;

  if (!pa.prerelease && !pb.prerelease) return 0;
  if (!pa.prerelease && pb.prerelease) return 1;
  if (pa.prerelease && !pb.prerelease) return -1;
  if (pa.prerelease === pb.prerelease) return 0;
  return pa.prerelease > pb.prerelease ? 1 : -1;
}

/**
 * 根据 owner/repo 生成 GitHub Pages 下载中心地址
 */
export function buildDownloadPageUrl(repo = getAppRepo()) {
  const cleaned = String(repo || '').trim();
  const parts = cleaned.split('/').filter(Boolean);
  if (parts.length === 2) {
    const [owner, name] = parts;
    return `https://${owner.toLowerCase()}.github.io/${name}/download.html`;
  }
  return `https://github.com/${DEFAULT_REPO}/releases/latest`;
}

function normalizeAsset(asset) {
  if (!asset || typeof asset !== 'object') return null;
  const name = String(asset.name || '').trim();
  const url = String(asset.browser_download_url || asset.url || '').trim();
  if (!name || !url) return null;
  const size = Number.isFinite(Number(asset.size)) ? Number(asset.size) : 0;
  return { name, url, size };
}

/**
 * 根据运行端从 Release 资产列表中挑出推荐安装包
 */
export function pickPlatformAsset(assets, runtime = getClientRuntime()) {
  const list = Array.isArray(assets) ? assets.filter((a) => a && typeof a === 'object') : [];
  if (runtime === 'tauri-windows') {
    const setupRaw =
      list.find((a) => /-setup\.exe$/i.test(String(a.name || ''))) ||
      list.find((a) => /\.exe$/i.test(String(a.name || '')) && !/portable/i.test(String(a.name || '')));
    const portableRaw = list.find((a) => /portable.*\.exe$/i.test(String(a.name || '')));
    return {
      recommendedAsset: normalizeAsset(setupRaw),
      portableAsset: normalizeAsset(portableRaw),
    };
  }
  if (runtime === 'capacitor-android') {
    const apkRaw = list.find((a) => /\.apk$/i.test(String(a.name || '')));
    return {
      recommendedAsset: normalizeAsset(apkRaw),
      portableAsset: null,
    };
  }
  return {
    recommendedAsset: null,
    portableAsset: null,
  };
}

/**
 * 清理 Release body 中的 SHA-256 代码块等噪音，提取精炼更新摘要
 */
export function summarizeReleaseNotes(body, maxLines = 6) {
  const raw = String(body || '').replace(/\r\n?/g, '\n');
  if (!raw.trim()) return '';

  // 去掉 SHA-256 校验区块（标题及随后的代码块）
  let cleaned = raw.replace(/###?\s*SHA-256[^\n]*\n[\s\S]*?(?=\n###?\s|$)/gi, '');
  // 去掉其余多行代码块
  cleaned = cleaned.replace(/```[\s\S]*?```/g, '');

  const lines = cleaned
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => {
      if (!line) return false;
      if (/^#{1,6}\s*(SHA-256|安装包说明|推荐使用方式|闽考小助手|省考小助手)/i.test(line)) return false;
      if (/^[-*]\s*\*\*?(全端下载页|免安装网页版)/i.test(line)) return false;
      if (/^[-*]\s*`?\*-[^`]+`?[:：]/.test(line)) return false;
      return true;
    })
    .map((line) => line.replace(/^#{1,6}\s+/, '').replace(/\*\*/g, ''));

  const limit = Math.max(1, Number(maxLines) || 6);
  return lines.slice(0, limit).join('\n');
}

export function getDismissedUpdateTag() {
  try {
    return typeof globalThis.localStorage !== 'undefined'
      ? globalThis.localStorage.getItem(DISMISSED_UPDATE_KEY) || ''
      : '';
  } catch {
    return '';
  }
}

export function setDismissedUpdateTag(tag) {
  try {
    if (typeof globalThis.localStorage === 'undefined') return;
    const val = String(tag || '').trim();
    if (val) globalThis.localStorage.setItem(DISMISSED_UPDATE_KEY, val);
    else globalThis.localStorage.removeItem(DISMISSED_UPDATE_KEY);
  } catch {
    // 忽略隐私模式或受限存储环境错误
  }
}

/**
 * 解析当前环境最佳网络请求实现（Tauri 原生 HTTP 优先，其余回退全局 fetch）
 */
async function resolveDefaultFetch() {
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

/**
 * 轻量级检查 GitHub Releases 最新版本
 */
export async function checkForAppUpdate(options = {}) {
  const currentVersion = String(options.currentVersion || getAppVersion()).trim().replace(/^v/i, '');
  const repo = String(options.repo || getAppRepo()).trim() || DEFAULT_REPO;
  const runtime = options.runtime || getClientRuntime();
  const timeoutMs = Number(options.timeoutMs) > 0 ? Number(options.timeoutMs) : 8000;
  const downloadPageUrl = buildDownloadPageUrl(repo);
  const releasesUrl = `https://github.com/${repo}/releases`;
  const apiUrl = `https://api.github.com/repos/${repo}/releases/latest`;
  const checkedAt = Date.now();

  const fetchImpl = options.fetchImpl || (await resolveDefaultFetch());
  if (typeof fetchImpl !== 'function') {
    return {
      ok: false,
      errorType: 'network',
      message: '当前环境不支持网络请求，请直接前往下载中心查看版本',
      currentVersion,
      runtime,
      downloadPageUrl,
      releasesUrl,
      checkedAt,
    };
  }

  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;

  try {
    const res = await fetchImpl(apiUrl, {
      method: 'GET',
      headers: {
        Accept: 'application/vnd.github+json',
      },
      ...(controller ? { signal: controller.signal } : {}),
    });

    if (!res.ok) {
      if (res.status === 403 || res.status === 429) {
        return {
          ok: false,
          errorType: 'rate_limit',
          status: res.status,
          message: 'GitHub 接口请求受限，请稍后再试或前往下载中心查看',
          currentVersion,
          runtime,
          downloadPageUrl,
          releasesUrl,
          checkedAt,
        };
      }
      if (res.status === 404) {
        return {
          ok: false,
          errorType: 'not_found',
          status: res.status,
          message: '暂未检测到已发布的客户端版本',
          currentVersion,
          runtime,
          downloadPageUrl,
          releasesUrl,
          checkedAt,
        };
      }
      return {
        ok: false,
        errorType: 'network',
        status: res.status,
        message: `检查更新失败（HTTP ${res.status}），可前往下载中心查看`,
        currentVersion,
        runtime,
        downloadPageUrl,
        releasesUrl,
        checkedAt,
      };
    }

    let data;
    try {
      data = await res.json();
    } catch {
      return {
        ok: false,
        errorType: 'invalid',
        message: '返回的版本信息格式异常，请稍后重试',
        currentVersion,
        runtime,
        downloadPageUrl,
        releasesUrl,
        checkedAt,
      };
    }

    const latestTag = String(data?.tag_name || data?.name || '').trim();
    const latestVersion = latestTag.replace(/^v/i, '');
    if (!latestVersion) {
      return {
        ok: false,
        errorType: 'invalid',
        message: '未找到有效的版本标签，请前往 GitHub Releases 查看',
        currentVersion,
        runtime,
        downloadPageUrl,
        releasesUrl,
        checkedAt,
      };
    }

    const hasUpdate = compareSemver(latestVersion, currentVersion) > 0;
    const { recommendedAsset, portableAsset } = pickPlatformAsset(data?.assets, runtime);

    return {
      ok: true,
      hasUpdate,
      currentVersion,
      latestVersion,
      latestTag: latestTag.startsWith('v') || latestTag.startsWith('V') ? latestTag : `v${latestVersion}`,
      publishedAt: data?.published_at || '',
      releaseName: data?.name || latestTag,
      releaseNotes: summarizeReleaseNotes(data?.body || '', 6),
      releaseUrl: data?.html_url || `${releasesUrl}/latest`,
      downloadPageUrl,
      releasesUrl,
      recommendedAsset,
      portableAsset,
      runtime,
      checkedAt,
    };
  } catch (err) {
    if (err?.name === 'AbortError') {
      return {
        ok: false,
        errorType: 'timeout',
        message: '检查更新超时，请稍后重试或直接打开下载中心',
        currentVersion,
        runtime,
        downloadPageUrl,
        releasesUrl,
        checkedAt,
      };
    }
    return {
      ok: false,
      errorType: 'network',
      message: '网络异常，无法连接 GitHub 检查更新，请稍后重试或前往下载中心查看',
      currentVersion,
      runtime,
      downloadPageUrl,
      releasesUrl,
      checkedAt,
    };
  } finally {
    if (timer) clearTimeout(timer);
  }
}
