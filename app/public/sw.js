const CACHE_NAME = 'shengkao-studio-v2';
const IMAGE_CACHE_NAME = 'shengkao-images-v1';
const PACK_ASSET_CACHE_NAME = 'shengkao-pack-assets-v1';
const MAX_IMAGE_CACHE_ENTRIES = 200;

const PRESERVED_CACHES = new Set([CACHE_NAME, IMAGE_CACHE_NAME, PACK_ASSET_CACHE_NAME]);

const CORE_ASSETS = [
  './',
  './index.html',
  './manifest.json',
  './icon.svg',
];

const IMAGE_PATH_RE = /\.(?:png|jpe?g|webp|gif|svg|ico)$/i;

async function trimCache(cacheName, maxEntries) {
  try {
    const cache = await caches.open(cacheName);
    const keys = await cache.keys();
    if (keys.length <= maxEntries) return;
    const excess = keys.length - maxEntries;
    for (let i = 0; i < excess; i++) {
      await cache.delete(keys[i]);
    }
  } catch {
    // 忽略受限环境清理失败
  }
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(CORE_ASSETS)).catch(() => undefined)
  );
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => !PRESERVED_CACHES.has(k)).map((k) => caches.delete(k)))
    )
  );
  self.clients.claim();
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  const isNavigation =
    request.mode === 'navigate' ||
    url.pathname.endsWith('/') ||
    url.pathname.endsWith('/index.html');

  // 1) HTML / 导航请求采用 Network-First，保证网页版发版后第一时间获取新版本
  if (isNavigation) {
    event.respondWith(
      fetch(request)
        .then((response) => {
          if (response && response.ok && response.type === 'basic') {
            const copy = response.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(request, copy)).catch(() => undefined);
          }
          return response;
        })
        .catch(async () => {
          const cache = await caches.open(CACHE_NAME);
          return (await cache.match(request)) || (await cache.match('./index.html'));
        })
    );
    return;
  }

  // 2) 图片资产独立缓存并设数量上限（200 条），防止浏览器缓存无限膨胀
  if (request.destination === 'image' || IMAGE_PATH_RE.test(url.pathname)) {
    event.respondWith(
      caches.open(IMAGE_CACHE_NAME).then(async (cache) => {
        const cached = await cache.match(request);
        if (cached) return cached;
        const response = await fetch(request);
        if (response && response.ok && response.type === 'basic') {
          cache.put(request, response.clone()).then(() => trimCache(IMAGE_CACHE_NAME, MAX_IMAGE_CACHE_ENTRIES));
        }
        return response;
      })
    );
    return;
  }

  // 3) 其余静态脚本、样式与按需 JSON 数据包采用 Stale-While-Revalidate
  event.respondWith(
    caches.open(CACHE_NAME).then(async (cache) => {
      const cached = await cache.match(request);
      const networkPromise = fetch(request)
        .then((response) => {
          if (response && response.ok && response.type === 'basic') {
            cache.put(request, response.clone());
          }
          return response;
        })
        .catch(() => cached);

      return cached || networkPromise;
    })
  );
});
