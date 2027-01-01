/*
 * sw.js: lets the VLC remote open, and say so, when VLC cannot be reached.
 *
 * This program is free software; you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation; either version 2 of the License, or
 * (at your option) any later version.
 *
 * Always asks VLC first, so an updated file shows up without a version bump.
 */
'use strict';

const CACHE = 'vlc-remote';
const SHELL = [
    './', 'css/app.css', 'js/app.js', 'js/streams.js', 'manifest.json', 'favicon.ico',
    'images/app-icon-180.png', 'images/app-icon-192.png',
].map((path) => new URL(path, self.registration.scope).href);

self.addEventListener('install', (event) => {
    event.waitUntil(caches.open(CACHE)
        .then((cache) => cache.addAll(SHELL.map((url) => new Request(url, { cache: 'reload' }))))
        .then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()));

async function fromVlc(request, key) {
    const cache = await caches.open(CACHE);
    // A computer that is switched off never answers: do not wait for it
    const timeout = new Promise((resolve, reject) => setTimeout(reject, 3000));
    try {
        const response = await Promise.race([fetch(request), timeout]);
        if (response.ok) {
            await cache.put(key, response.clone());
            return response;
        }
        // Probably the password: show the app, which then asks for it
        return await cache.match(key) || response;
    } catch {
        return await cache.match(key) || Response.error();
    }
}

self.addEventListener('fetch', (event) => {
    const url = new URL(event.request.url);
    url.search = '';
    url.hash = '';
    const key = url.href;
    // Only the app's own files. Commands, status and cover art always go straight to VLC.
    if (event.request.method === 'GET' && SHELL.includes(key)) {
        event.respondWith(fromVlc(event.request, key));
    }
});
