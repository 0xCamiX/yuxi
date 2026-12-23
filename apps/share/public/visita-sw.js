// Opens the visit form without signal: the page from the network when there is
// any, else the last copy; its scripts and styles, whose names change with
// their content, from the copy first.
const CACHE = 'yuxi-visita'

self.addEventListener('install', () => self.skipWaiting())
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()))

const keep = async (request, response) => {
  if (response.ok) await (await caches.open(CACHE)).put(request, response.clone())
  return response
}

self.addEventListener('fetch', (event) => {
  const { request } = event
  const url = new URL(request.url)
  if (request.method !== 'GET' || url.origin !== self.location.origin) return
  if (request.mode === 'navigate') {
    event.respondWith(fetch(request).then((r) => keep('/visita', r)).catch(async () => (await caches.match('/visita')) ?? Response.error()))
  } else if (url.pathname.startsWith('/_astro/')) {
    event.respondWith(caches.match(request).then((copy) => copy ?? fetch(request).then((r) => keep(request, r))))
  }
})
