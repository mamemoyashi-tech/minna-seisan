const scope = new URL(self.registration.scope).pathname;
const prefix = "minna-seisan:" + scope + ":";
const cacheName = prefix + "v1";
self.addEventListener("install", (event) =>
  event.waitUntil(
    caches
      .open(cacheName)
      .then((c) =>
        c.addAll([
          "./",
          "./index.html",
          "./app.js",
          "./style.css",
          "./manifest.webmanifest",
          "./icon-192.png",
          "./icon-512.png",
          "./firebase-config.js",
        ]),
      ),
  ),
);
self.addEventListener("activate", (event) =>
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((k) => k.startsWith(prefix) && k !== cacheName)
            .map((k) => caches.delete(k)),
        ),
      )
      .then(() => self.clients.claim()),
  ),
);
self.addEventListener("fetch", (event) => {
  const url = new URL(event.request.url);
  if (
    event.request.method !== "GET" ||
    url.origin !== location.origin ||
    !url.pathname.startsWith(scope)
  )
    return;
  event.respondWith(
    fetch(event.request)
      .then((response) => {
        if (response.ok) {
          const saved = response.clone();
          event.waitUntil(
            caches.open(cacheName).then((c) => c.put(event.request, saved)),
          );
        }
        return response;
      })
      .catch(
        async () =>
          (await (await caches.open(cacheName)).match(event.request)) ||
          Response.error(),
      ),
  );
});
