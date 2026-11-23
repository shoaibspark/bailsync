// Service Worker for Bailsync (production only, disabled in dev).
//
// Caching rules:
//  - Same-origin http(s) GET requests only.
//  - App shell: precached with resilient per-file installs.
//  - Static assets: CacheFirst with versioned cache.
//  - Navigations: NetworkFirst with offline fallback.
//  - APIs/SSE/streams/auth/mutations: never intercepted or cached.
//
// This keeps realtime state authoritative from the network while still giving
// the app a reliable offline shell.

const SHELL_CACHE_NAME = "bailsync-shell-v4"
const ASSET_CACHE_NAME = "bailsync-assets-v4"
const CURRENT_CACHES = new Set([SHELL_CACHE_NAME, ASSET_CACHE_NAME])

const SHELL_URLS = [
  "/",
  "/login",
  "/register",
  "/offline",
  "/manifest.webmanifest",
  "/favicon.png",
  "/icons/icon.svg",
  "/icons/icon-192x192.png",
  "/icons/icon-512x512.png",
  "/icons/icon-maskable-512x512.png",
  "/icons/apple-touch-icon.png",
]

// Protected pages must never be cached; a signed-out redirect could otherwise
// be stored under an authenticated route key.
const PROTECTED_PATHS = [
  "/clubs",
  "/tournaments",
  "/players",
  "/admin",
  "/matches/new",
]

const STATIC_ASSET_PATTERN = /\/_next\/static\/|\.(?:png|jpe?g|webp|avif|gif|svg|ico|woff2?|ttf|otf|css|js)$/i

function isProtectedPath(pathname) {
  return PROTECTED_PATHS.some(
    (path) => pathname === path || pathname.startsWith(`${path}/`),
  )
}

function isBypassed(request, url) {
  if (request.method !== "GET") return true
  if (url.origin !== self.location.origin) return true
  if (url.protocol !== "http:" && url.protocol !== "https:") return true
  if (url.pathname.startsWith("/api/")) return true
  if (url.pathname.startsWith("/auth/")) return true
  if (url.pathname.includes("/stream")) return true
  if (url.pathname.endsWith("/state")) return true
  if (url.pathname.startsWith("/_next/webpack-hmr")) return true
  if (request.headers.has("authorization")) return true
  if (request.headers.get("cache-control")?.includes("no-store")) return true
  if (request.headers.has("range")) return true
  return false
}

function isCacheableResponse(response) {
  return Boolean(
    response &&
      response.ok &&
      response.type === "basic" &&
      !response.redirected &&
      !response.headers.has("set-cookie"),
  )
}

async function safePut(cache, request, response) {
  try {
    await cache.put(request, response.clone())
  } catch {
    // Cache storage can fail for opaque/cross-origin/quota reasons. The live
    // response is still returned to the page.
  }
}

async function precacheShell() {
  const cache = await caches.open(SHELL_CACHE_NAME)
  await Promise.all(
    SHELL_URLS.map(async (url) => {
      try {
        const existing = await cache.match(url)
        if (existing) return
        const response = await fetch(url, { cache: "no-store" })
        if (isCacheableResponse(response)) await safePut(cache, url, response)
      } catch {
        // One missing icon or offline install must not break SW installation.
      }
    }),
  )
}

self.addEventListener("install", (event) => {
  event.waitUntil(precacheShell().then(() => self.skipWaiting()))
})

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((key) => key.startsWith("bailsync-") && !CURRENT_CACHES.has(key))
            .map((key) => caches.delete(key)),
        ),
      )
      .then(() => self.clients.claim()),
  )
})

self.addEventListener("fetch", (event) => {
  const { request } = event

  let url
  try {
    url = new URL(request.url)
  } catch {
    return
  }

  if (isBypassed(request, url)) return

  // App navigation: network first, then cached shell/offline fallback.
  if (request.mode === "navigate" || request.destination === "document") {
    event.respondWith(
      (async () => {
        const cache = await caches.open(SHELL_CACHE_NAME)
        try {
          const response = await fetch(request)
          if (
            isCacheableResponse(response) &&
            !isProtectedPath(url.pathname) &&
            !url.pathname.startsWith("/api/")
          ) {
            event.waitUntil(safePut(cache, request, response))
          }
          return response
        } catch {
          const cached = await cache.match(request)
          if (cached) return cached
          const offline = await cache.match("/offline")
          if (offline) return offline
          return new Response("Offline", {
            status: 503,
            headers: { "Content-Type": "text/plain; charset=utf-8" },
          })
        }
      })(),
    )
    return
  }

  // Static assets: cache first for fast repeat loads.
  if (STATIC_ASSET_PATTERN.test(url.pathname)) {
    event.respondWith(
      (async () => {
        const cache = await caches.open(ASSET_CACHE_NAME)
        const cached = await cache.match(request)
        if (cached) return cached
        const response = await fetch(request)
        if (isCacheableResponse(response)) {
          event.waitUntil(safePut(cache, request, response))
        }
        return response
      })(),
    )
  }
})
