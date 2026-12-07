// KBO GM 서비스워커 — 파일을 수정해 배포할 때마다 CACHE_VERSION 숫자를 올려 주세요.
const CACHE_VERSION = "kbo-gm-v5.17.12";
const CORE = [
  "./",
  "./index.html",
  "./style.css",
  "./script.js",
  "./manifest.json",
  "./icons/icon-192.png",
  "./icons/icon-512.png",
  "./icons/apple-touch-icon.png",
  "./icons/favicon-32.png",
  "./fonts/HSHyosung-Light.woff2",
  "./fonts/HSHyosung-Medium.woff2",
  "./fonts/HSHyosung-Bold.woff2"
];

self.addEventListener("install", event => {
  event.waitUntil(caches.open(CACHE_VERSION).then(c => c.addAll(CORE)).then(() => self.skipWaiting()));
});

self.addEventListener("activate", event => {
  event.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(k => k !== CACHE_VERSION).map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", event => {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  // 폰트·아이콘: 캐시 우선 (거의 안 바뀜)
  if (/\/(fonts|icons)\//.test(url.pathname)) {
    event.respondWith(
      caches.match(req).then(hit => hit || fetch(req).then(res => {
        if (res.ok) { const copy = res.clone(); caches.open(CACHE_VERSION).then(c => c.put(req, copy)); }
        return res;
      }))
    );
    return;
  }

  // HTML/JS/CSS/manifest: 네트워크 우선 → 온라인이면 항상 최신, 오프라인이면 캐시
  // cache: "no-cache" → GitHub Pages의 브라우저 캐시(10분)도 건너뛰고 항상 서버에 새 버전 확인
  event.respondWith(
    fetch(req, { cache: "no-cache" }).then(res => {
      if (res.ok) { const copy = res.clone(); caches.open(CACHE_VERSION).then(c => c.put(req, copy)); }
      return res;
    }).catch(() =>
      caches.match(req, { ignoreSearch: true }).then(hit =>
        hit || (req.mode === "navigate" ? caches.match("./index.html") : Response.error())
      )
    )
  );
});
