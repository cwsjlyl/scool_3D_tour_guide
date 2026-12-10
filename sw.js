/**
 * ============================================================================
 * sw.js — 彩雲聖若瑟小學 3D 虛擬校園導覽 PWA 離線快取服務（Service Worker）
 * ============================================================================
 * 策略：
 * 1. App Shell（HTML / CSS / JS / campusData.json）：Stale-While-Revalidate，
 *    確保開放日多人共用學校 Wi-Fi 時依然秒開，並在背景靜默更新至最新版本。
 * 2. Three.js 固定版號 CDN 與用室 WebP 實景相片：Cache-First，離線也可順暢瀏覽。
 */

const CACHE_VERSION = 'cwsj-3d-tour-v6';
const SHELL_CACHE = `${CACHE_VERSION}-shell`;
const MEDIA_CACHE = `${CACHE_VERSION}-media`;

const CORE_ASSETS = [
  './',
  './index.html',
  './manifest.webmanifest',
  './css/style.css',
  './data/campusData.json',
  './js/main.js',
  './js/assetsPool.js',
  './js/models.js',
  './js/scene.js',
  './js/ui.js',
  './assets/photos/cwsj-logo.png',
  './assets/photos/student-avatar.webp',
  './assets/icons/icon-192.png',
  './assets/icons/icon-512.png',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(SHELL_CACHE)
      .then((cache) => cache.addAll(CORE_ASSETS))
      .then(() => self.skipWaiting())
      .catch(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((key) => !key.startsWith(CACHE_VERSION))
            .map((key) => caches.delete(key))
        )
      )
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);

  // 1. 不可變資源（Three.js CDN 與實景相片）：Cache-First
  const isImmutableCdn =
    url.hostname === 'cdn.jsdelivr.net' && url.pathname.includes('/three@0.170.0/');
  const isLocalPhoto =
    url.origin === self.location.origin && url.pathname.includes('/assets/photos/');

  if (isImmutableCdn || isLocalPhoto) {
    event.respondWith(
      caches.open(MEDIA_CACHE).then(async (cache) => {
        const cached = await cache.match(request);
        if (cached) return cached;
        const response = await fetch(request);
        if (response && (response.ok || response.type === 'opaque')) {
          cache.put(request, response.clone()).catch(() => {});
        }
        return response;
      })
    );
    return;
  }

  // 2. 同源核心檔案（HTML / CSS / JS / JSON）：Stale-While-Revalidate
  if (url.origin === self.location.origin) {
    event.respondWith(
      caches.open(SHELL_CACHE).then(async (cache) => {
        const cached = await cache.match(request);
        const networkPromise = fetch(request)
          .then((response) => {
            if (response && response.ok) {
              cache.put(request, response.clone()).catch(() => {});
            }
            return response;
          })
          .catch(() => null);

        if (cached) {
          return cached;
        }
        const networkRes = await networkPromise;
        if (networkRes) return networkRes;
        if (request.mode === 'navigate') {
          return cache.match('./index.html');
        }
        return Response.error();
      })
    );
  }
});
