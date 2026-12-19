/// <reference lib="webworker" />
import { precacheAndRoute, cleanupOutdatedCaches, createHandlerBoundToURL } from 'workbox-precaching';
import { registerRoute, NavigationRoute } from 'workbox-routing';
import { fireNotifications } from './logic/notify';

declare const self: any;
const sw = self;
precacheAndRoute(self.__WB_MANIFEST);
cleanupOutdatedCaches();
registerRoute(new NavigationRoute(createHandlerBoundToURL('index.html')));

sw.addEventListener('install', () => sw.skipWaiting());
// la versión nueva toma control enseguida (la app se recarga sola una vez)
sw.addEventListener('activate', (e: any) => e.waitUntil((sw as any).clients.claim()));
sw.addEventListener('activate', (e: any) => e.waitUntil(sw.clients.claim()));

// Revisión periódica en segundo plano (Chrome Android con la app instalada).
sw.addEventListener('periodicsync', (e: any) => {
  if (e.tag === 'alarmas') e.waitUntil(fireNotifications(sw.registration));
});
sw.addEventListener('message', (e: any) => {
  if (e.data === 'check-alarms') e.waitUntil(fireNotifications(sw.registration));
});

sw.addEventListener('notificationclick', (e: any) => {
  e.notification.close();
  const url = e.notification.data?.url || '#/';
  e.waitUntil((async () => {
    const all = await sw.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const base = sw.registration.scope;
    if (all.length) { await all[0].focus(); all[0].navigate(base + url); }
    else await sw.clients.openWindow(base + url);
  })());
});
