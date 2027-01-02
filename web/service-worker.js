const CACHE_NAME = "equipment-map-photo-edition-r142-tw";
const TILE_CACHE_NAME = "equipment-map-tiles-v1";
const TILE_CACHE_MAX = 5000;
const TILE_CACHE_TRIM = 4000;
const APP_SHELLS = ["./index.html", "./"];
const STATIC_ASSETS = [
  ...APP_SHELLS,
  "./manifest.json",
  "./icon-192.png",
  "./icon-512.png",
  "./cadastre-config.js",
  "./cadastre.js",
  "./cadastre.css",
  "./address-search.js",
  "./sync.js",
  "./batch-meter.js",
  "./batch-meter.css",
  "./map-markers-hub.js",
  "./panel-mutex.js",
  "./archive-worker.js",
  "./src/modules/inspection-report.js",
  // points.json 不預快取：由 Worker 以 networkFirst 載入，避免舊檔卡住
  "../data/meta.json",
  "./cadastral-dropdowns-tw.json",
];
const REMOTE_ASSETS = [
  "https://unpkg.com/leaflet@1.9.4/dist/leaflet.js",
  "https://unpkg.com/leaflet@1.9.4/dist/leaflet.css",
  "https://unpkg.com/leaflet@1.9.4/dist/images/marker-icon.png",
  "https://unpkg.com/leaflet@1.9.4/dist/images/marker-icon-2x.png",
  "https://unpkg.com/leaflet@1.9.4/dist/images/marker-shadow.png",
  "https://cdn.sheetjs.com/xlsx-0.20.1/package/dist/xlsx.full.min.js",
  "https://cdn.jsdelivr.net/npm/jszip@3.10.1/dist/jszip.min.js",
  "https://cdn.jsdelivr.net/npm/peerjs@1.5.5/dist/peerjs.min.js",
  "https://cdnjs.cloudflare.com/ajax/libs/qrcodejs/1.0.0/qrcode.min.js",
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then(cache => Promise.all(
        [...STATIC_ASSETS, ...REMOTE_ASSETS].map(asset => cache.add(asset).catch(error => {
          console.warn("離線資源快取失敗：", asset, error);
        }))
      ))
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys
        .filter(key => (key.startsWith("equipment-map-v2-photo-") || key.startsWith("equipment-map-photo-edition-")) && key !== CACHE_NAME)
        .map(key => caches.delete(key))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener("message", (event) => {
  if (event.data?.type === "SKIP_WAITING") self.skipWaiting();
});

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET") return;
  const reqUrl = new URL(request.url);
  if (reqUrl.port === "5173" || reqUrl.hostname === "localhost" || reqUrl.hostname === "127.0.0.1") return;
  const url = new URL(request.url);
  const isV2Navigation = request.mode === "navigate"
    && (/\/$|\/index\.html$|\/indexV2\.html$/).test(url.pathname);
  const isMetaData = /\/data\/meta\.json$/.test(url.pathname);
  const isPointsData = /\/data\/points\.json$/.test(url.pathname);
  const isDropdownData = /\/cadastral-dropdowns-tw\.json$/.test(url.pathname);
  const isCadastreAsset = /\/cadastre(-config)?\.(js|css)$/.test(url.pathname);
  const isSyncAsset = /\/sync\.js$/.test(url.pathname);
  const isCoreHelperAsset = /\/(panel-mutex|address-search)\.js$/.test(url.pathname);
  const isBatchAsset = /\/(batch-meter\.(js|css)|batch-photo-db\.js|map-markers-hub\.js)$/.test(url.pathname);
  const isArchiveWorker = /\/archive-worker\.js$/.test(url.pathname);
  const isRemoteAsset = REMOTE_ASSETS.some(asset => asset === request.url);
  const isTileRequest = /^(https:\/\/wmts\.nlsc\.gov\.tw\/|https:\/\/[a-z]\.tile\.openstreetmap\.org\/)/.test(url.href);
  // 本站 src 下的程式檔（main.js / modules / utils / styles）：SWR——有快取直接用、
  // 背景更新供下次載入，離線也能開 App；跨站 JSONP（GAS）不受影響（非同源）
  const isSrcAsset = url.origin === self.location.origin && /\/src\/.+\.(js|css)$/.test(url.pathname);
  if (!isV2Navigation && !isMetaData && !isPointsData && !isDropdownData && !isCadastreAsset && !isSyncAsset && !isCoreHelperAsset && !isBatchAsset && !isArchiveWorker && !isRemoteAsset && !isTileRequest && !isSrcAsset) return;

  // stale-while-revalidate：快取命中立刻回傳 + 背景更新；未命中則等網路並寫入快取
  const staleWhileRevalidate = (req) => caches.open(CACHE_NAME).then(cache => cache.match(req, { ignoreSearch: true }).then(cached => {
    const networkUpdate = fetch(req).then((response) => {
      if (response && response.ok) {
        const copy = response.clone();
        return cache.put(req, copy).catch(() => {}).then(() => response);
      }
      return response;
    }).catch(() => cached);
    if (cached) {
      event.waitUntil(networkUpdate.catch(() => {}));
      return cached;
    }
    return networkUpdate.then(netResp => netResp || new Response("", { status: 503, statusText: "Offline" }));
  }));

  event.respondWith(
    (isV2Navigation
      ? fetch(request, { cache: "no-store" })
          .then((response) => {
            if (response && response.ok) {
              // 必須同步 clone：等 caches.open() 回來後 body 可能已被頁面取用
              const copy = response.clone();
              event.waitUntil(
                caches.open(CACHE_NAME).then(cache => cache.put(request, copy)).catch(() => {})
              );
            }
            return response;
          })
          .catch(() => caches.match(request, { ignoreSearch: true }).then(cached => cached || caches.match("./index.html")))
      : isPointsData
        // points.json：networkFirst + cacheFallback（Worker 載入用，確保拿最新）
        // 8 秒拿不到就用快取：弱網時不用乾等瀏覽器預設超時
        ? fetch(request, { cache: "no-store", signal: AbortSignal.timeout(8000) })
            .then((response) => {
              if (response.ok) {
                const clone = response.clone();
                return caches.open(CACHE_NAME)
                  .then(cache => cache.put(request, clone))
                  .then(() => response)
                  .catch(() => response);
              }
              return response;
            })
            .catch(() => caches.match(request, { ignoreSearch: true }))
        : (isMetaData || isDropdownData || isCadastreAsset || isSyncAsset || isCoreHelperAsset || isBatchAsset || isArchiveWorker)
        ? fetch(request, { cache: "no-store" })
            .then((response) => {
              if (response.ok) {
                const clone = response.clone();
                return caches.open(CACHE_NAME)
                  .then(cache => cache.put(request, clone))
                  .then(() => response)
                  .catch(() => response);
              }
              return response;
            })
            .catch(() => caches.match(request, { ignoreSearch: true }))
        : isTileRequest
          ? caches.open(TILE_CACHE_NAME)
              .then(cache => cache.match(request.url))
              .then(cached => cached || fetch(request).then((response) => {
                  if (response.ok) {
                    const clone = response.clone();
                    caches.open(TILE_CACHE_NAME).then((cache) => {
                      cache.put(request, clone).catch(() => {});
                      trimTileCache(cache);
                    });
                  }
                  return response;
                }))
          : isSrcAsset
          ? staleWhileRevalidate(request)
          : caches.match(request, { ignoreSearch: true }).then(cached => cached || fetch(request).then(response => {
              if (response && response.ok) {
                const copy = response.clone();
                event.waitUntil(
                  caches.open(CACHE_NAME).then(cache => cache.put(request, copy)).catch(() => {})
                );
              }
              return response;
            })))
      .catch(() => new Response("", { status: 503, statusText: "Offline" }))
  );
});

let _lastTrimTime = 0;

function trimTileCache(cache) {
  const now = Date.now();
  if (now - _lastTrimTime < 30000) return;
  _lastTrimTime = now;
  cache.keys().then((keys) => {
    if (keys.length <= TILE_CACHE_MAX) return;
    // keys 依插入順序，前面的最舊；保留最新的 TRIM 個，刪掉其餘舊的
    Promise.all(keys.slice(0, keys.length - TILE_CACHE_TRIM).map(key => cache.delete(key))).catch(() => {});
  }).catch(() => {});
}
