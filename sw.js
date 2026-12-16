/* Freelance OS · hors connexion.
   Réseau d'abord (les mises à jour arrivent tout de suite), copie locale si pas de réseau.
   Seuls les fichiers de l'app sont concernés : Google, Drive et les CDN ne passent jamais par ici. */
'use strict';
var CACHE = 'freelance-os-v3';

/* À l'installation, on garde la page et tous les fichiers qu'elle annonce (scripts, styles, icônes). */
self.addEventListener('install', function (event) {
  self.skipWaiting();
  event.waitUntil(caches.open(CACHE).then(function (cache) {
    return fetch('./', { cache: 'no-cache' }).then(function (res) {
      var copy = res.clone();
      return res.text().then(function (html) {
        var files = [];
        html.replace(/(?:src|href)="([\w.-]+\.(?:js|css|png|webmanifest|svg)(?:\?v=\w+)?)"/g, function (_, f) { files.push(f); });
        return cache.put('./', copy).then(function () { return cache.addAll(files); });
      });
    });
  }).catch(function () {}));
});
self.addEventListener('activate', function (event) {
  event.waitUntil(caches.keys().then(function (keys) {
    return Promise.all(keys.filter(function (k) { return k !== CACHE; }).map(function (k) { return caches.delete(k); }));
  }).then(function () { return self.clients.claim(); }));
});
self.addEventListener('fetch', function (event) {
  var req = event.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== self.location.origin) return;
  /* La page elle-même est toujours redemandée au serveur (sinon le navigateur la garde 10 min
     et une mise à jour n'apparaît pas) ; les scripts, eux, changent de nom (?v=) à chaque version. */
  /* Fichiers versionnés (?v=empreinte) : leur contenu ne change jamais, la copie locale suffit, l'ouverture est immédiate. */
  if (/[?&]v=\w+/.test(req.url)) {
    event.respondWith(caches.match(req).then(function (hit) {
      return hit || fetch(req).then(function (res) {
        if (res.ok && res.type === 'basic') { var c = res.clone(); caches.open(CACHE).then(function (cache) { cache.put(req, c); }); }
        return res;
      });
    }));
    return;
  }
  var fresh = req.mode === 'navigate' ? fetch(req.url, { cache: 'no-cache', credentials: 'same-origin' }) : fetch(req);
  event.respondWith(fresh.then(function (res) {
    if (res.ok && res.type === 'basic') {
      var copy = res.clone();
      caches.open(CACHE).then(function (c) { c.put(req, copy); });
    }
    return res;
  }).catch(function () {
    /* Page d'accueil : on ignore les paramètres (?classique…) pour retrouver la copie. */
    return caches.match(req, { ignoreSearch: req.mode === 'navigate' }).then(function (hit) { return hit || Response.error(); });
  }));
});
