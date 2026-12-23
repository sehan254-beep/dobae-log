/* 반장노트 (도배 현장 정산) — 오프라인 캐시 Service Worker
 * - 앱 껍데기(HTML/CSS/JS/아이콘/배경)를 미리 캐시해 인터넷이 없어도 열린다.
 * - 데이터는 브라우저 localStorage에 저장되며, 파일로는 [백업]/[불러오기]로 옮긴다.
 * - 2단계(로그인·클라우드): config.js / auth-cloud.js 도 같은 껍데기에 포함한다.
 *   단, Supabase API(supabase.co) 요청은 캐시하지 않고 항상 네트워크로 보낸다(회원 상태가 묵으면 안 됨).
 * - 새 버전을 배포할 때는 아래 VERSION만 올리면 예전 캐시가 자동으로 정리된다.
 */
'use strict';

var VERSION = '2.2.20-draft';
var CACHE_PREFIX = 'dobae-pwa-';
var STATIC_CACHE = CACHE_PREFIX + 'static-' + VERSION;
var RUNTIME_CACHE = CACHE_PREFIX + 'runtime-' + VERSION;

var PRECACHE_FILES = [
  './',
  './index.html',
  './legal.html',
  './guide.html',
  './manifest.json',
  './config.js',
  './auth-cloud.js',
  './hero-bg.svg',
  './icon-192.png',
  './icon-512.png',
  './guide/install-top.webp',
  './guide/step-site.webp',
  './guide/step-staff.webp',
  './guide/step-daily-summary.webp',
  './guide/step-daily-work.webp',
  './guide/step-settle-summary.webp',
  './guide/step-settle-staff.webp',
  './landing/feature-rates.webp',
  './landing/feature-daily.webp',
  './landing/feature-staff.webp',
  './landing/feature-expense.webp',
  './landing/feature-summary.webp'
];

self.addEventListener('install', function (event) {
  event.waitUntil(
    caches.open(STATIC_CACHE).then(function (cache) {
      return cache.addAll(PRECACHE_FILES.map(function (url) {
        return new Request(url, { cache: 'reload' });
      }));
    }).then(function () {
      return self.skipWaiting();
    })
  );
});

self.addEventListener('activate', function (event) {
  event.waitUntil(
    caches.keys().then(function (keys) {
      return Promise.all(keys.map(function (key) {
        if (key.indexOf(CACHE_PREFIX) === 0 && key !== STATIC_CACHE && key !== RUNTIME_CACHE) {
          return caches.delete(key);
        }
        return null;
      }));
    }).then(function () {
      return self.clients.claim();
    })
  );
});

self.addEventListener('message', function (event) {
  if (event && event.data === 'SKIP_WAITING') self.skipWaiting();
});

function cacheFirst(req) {
  return caches.match(req).then(function (hit) {
    if (hit) return hit;
    return fetch(req).then(function (res) {
      if (res && (res.ok || res.type === 'opaque')) {
        var copy = res.clone();
        caches.open(RUNTIME_CACHE).then(function (cache) {
          cache.put(req, copy).catch(function () {});
        });
      }
      return res;
    });
  });
}

function isAppShellRequest(req) {
  try {
    var u = new URL(req.url);
    var scope = new URL('./', self.registration.scope);
    var base = scope.pathname;
    return u.origin === scope.origin && (u.pathname === base || u.pathname === base.replace(/\/$/, '') || u.pathname === base + 'index.html');
  } catch (e) {
    return false;
  }
}

function networkFirstPage(req) {
  // 앱 껍데기(index.html) 요청만 './index.html' 캐시 칸을 갱신한다.
  // legal.html 처럼 다른 페이지 이동이 index.html 캐시를 덮어쓰지 않도록 요청 주소별로 보관한다.
  var shell = isAppShellRequest(req);
  var cacheKey = shell ? './index.html' : req;
  var cachePromise = caches.match(cacheKey).then(function (hit) {
    return hit || (shell ? caches.match('./') : null);
  });
  var netPromise = fetch(req).then(function (res) {
    if (res && res.ok) {
      var copy = res.clone();
      caches.open(STATIC_CACHE).then(function (cache) {
        cache.put(cacheKey, copy).catch(function () {});
      });
    }
    return res;
  });
  return new Promise(function (resolve) {
    var settled = false;
    function finish(res) {
      if (!settled && res) {
        settled = true;
        resolve(res);
      }
    }
    var timer = setTimeout(function () {
      cachePromise.then(finish).catch(function () {});
    }, 3500);
    netPromise.then(function (res) {
      clearTimeout(timer);
      if (res && res.ok) {
        finish(res);
      } else {
        cachePromise.then(function (hit) {
          finish(hit || res || Response.error());
        }).catch(function () {
          finish(res || Response.error());
        });
      }
    }).catch(function () {
      clearTimeout(timer);
      cachePromise.then(function (hit) {
        finish(hit || Response.error());
      }).catch(function () {
        finish(Response.error());
      });
    });
  });
}

self.addEventListener('fetch', function (event) {
  var req = event.request;
  if (!req || req.method !== 'GET') return;
  var url;
  try { url = new URL(req.url); } catch (e) { return; }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return;
  if (req.headers && req.headers.has('range')) return;

  // Supabase API·인증 요청은 캐시하지 않는다 (승인/만료/회원 상태가 항상 최신이어야 함)
  if (/(^|\.)supabase\.(co|in)$/i.test(url.hostname)) return;

  if (req.mode === 'navigate') {
    event.respondWith(networkFirstPage(req));
    return;
  }
  event.respondWith(cacheFirst(req).catch(function () {
    return Response.error();
  }));
});
