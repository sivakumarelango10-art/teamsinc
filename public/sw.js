// TeamSync — Production Service Worker
// Handles: Web Push events, notification clicks, call cancellation cleanup, foreground coordination, offline page

// ─── Install & Activate ────────────────────────────────────────────────────────
// The only files that are stored. Raise the number when one of them changes. Nothing that needs a sign-in may be
// added, and no answer of the API: everybody who uses this browser could read it. The program itself is not needed
// here, because the browser keeps its files anyway.
const OFFLINE_CACHE = 'teamsinc-offline-v1';
const OFFLINE_FILES = ['/offline.html', '/favicon.png'];

self.addEventListener('install', (event) => {
  self.skipWaiting();
  event.waitUntil(caches.open(OFFLINE_CACHE).then((cache) => cache.addAll(OFFLINE_FILES)));
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const old = (await caches.keys()).filter((name) => name.startsWith('teamsinc-offline-') && name !== OFFLINE_CACHE);
    await Promise.all(old.map((name) => caches.delete(name)));
    // Pages are requested while this program is still starting, so that it slows nothing down.
    await self.registration.navigationPreload?.enable();
    await self.clients.claim();
  })());
});

// ─── Offline page ──────────────────────────────────────────────────────────────
// Only for opening a page, and for the picture of the offline page. Data, sign-in and all other files go to the
// network as if this program did not exist.
self.addEventListener('fetch', (event) => {
  if (event.request.mode === 'navigate') event.respondWith(loadOr('/offline.html', event));
  else if (event.request.url === `${self.location.origin}/favicon.png`) event.respondWith(loadOr('/favicon.png', event));
});

async function loadOr(offlineFile, event) {
  try {
    return (await event.preloadResponse) || (await fetch(event.request));
  } catch (error) {
    const stored = await caches.match(offlineFile);
    if (!stored) throw error;
    return stored;
  }
}

// ─── Foreground page coordination ─────────────────────────────────────────────
// The open page posts messages to the SW to let it know what's visible.
// We store state so the SW can decide whether to show a notification.
let isChatVisible = false;

self.addEventListener('message', (event) => {
  if (event.data?.type === 'SET_FOREGROUND_STATE') isChatVisible = Boolean(event.data.payload?.isChatVisible);
});

// ─── Push Event ────────────────────────────────────────────────────────────────
self.addEventListener('push', (event) => {
  let data;
  try {
    data = event.data ? event.data.json() : {};
  } catch {
    data = { type: 'chat_message', title: 'TeamSinc', body: event.data?.text() || 'New update' };
  }

  const notifType = data.type || 'chat_message';

  event.waitUntil(handlePushEvent(notifType, data));
});

async function handlePushEvent(notifType, data) {
  // Check if any window already has focus and is showing the relevant content
  const windowClients = await self.clients.matchAll({
    type: 'window',
    includeUncontrolled: true
  });

  const hasVisibleChatWindow = windowClients.some((c) => {
    // If window is focused AND we know chat is visible, skip push
    return c.focused && isChatVisible && notifType === 'chat_message';
  });

  // The open page shows new notifications itself
  if (notifType === 'notification' && windowClients.some((c) => c.focused)) return;

  // Always show call notifications regardless of focus (user needs to act)
  if (hasVisibleChatWindow && notifType === 'chat_message') {
    return; // Active chat window — skip OS notification
  }

  switch (notifType) {
    case 'chat_message':
      await showChatNotification(data);
      break;
    case 'incoming_call':
      await showCallNotification(data);
      break;
    case 'missed_call':
      await showMissedCallNotification(data);
      break;
    case 'call_cancelled':
      // Close the ringing notification if it's showing
      if (data.callId) {
        const existing = await self.registration.getNotifications({ tag: `call-${data.callId}` });
        existing.forEach((n) => n.close());
      }
      break;
    default:
      await showGenericNotification(data);
  }
}

// ─── Notification Builders ────────────────────────────────────────────────────

function getRoomUrl(roomId) {
  if (roomId.startsWith('group_')) return `/chat?group=${roomId.slice(6)}`;
  return roomId === 'leadership' ? '/chat?channel=leadership' : '/chat';
}

async function showChatNotification(data) {
  const {
    senderName = 'Team Member',
    preview = 'Sent a message',
    messageId,
    roomId = 'general'
  } = data;

  const options = {
    body: preview,
    icon: '/logo.png',
    badge: '/logo.png',
    // Use messageId tag to prevent duplicate notifications for same message
    tag: `chat-${messageId || 'latest'}`,
    renotify: Boolean(messageId), // Ring again if it's a genuinely new message
    silent: false,
    vibrate: [200, 100, 200],
    data: {
      type: 'chat_message',
      url: getRoomUrl(roomId)
    },
    actions: [
      { action: 'open', title: 'Open Chat' },
      { action: 'dismiss', title: 'Dismiss' }
    ]
  };

  return self.registration.showNotification(`${senderName} · TeamSinc`, options);
}

async function showCallNotification(data) {
  const {
    callerName = 'Team Member',
    callType = 'video',
    callId
  } = data;

  const callLabel = callType === 'voice' ? 'Voice' : 'Video';

  const options = {
    body: `${callerName} is calling you`,
    icon: '/logo.png',
    badge: '/logo.png',
    tag: `call-${callId}`,
    renotify: true,
    requireInteraction: true, // Stay visible until user acts
    silent: false,
    vibrate: [300, 200, 300, 200, 300],
    data: {
      type: 'incoming_call',
      url: '/chat',
      callId,
      callType,
      callerName
    },
    actions: [
      { action: 'join', title: '✅ Join' },
      { action: 'decline', title: '❌ Decline' }
    ]
  };

  return self.registration.showNotification(`📞 Incoming ${callLabel} Call`, options);
}

async function showMissedCallNotification(data) {
  const { callerName = 'Team Member', callId, callType = 'video' } = data;
  const callLabel = callType === 'voice' ? 'Voice' : 'Video';

  const options = {
    body: `${callerName} called you`,
    icon: '/logo.png',
    badge: '/logo.png',
    tag: `missed-${callId}`,
    renotify: false, // Don't re-ring for same missed call
    silent: true,
    data: {
      type: 'missed_call',
      url: '/chat',
      callId
    }
  };

  return self.registration.showNotification(`Missed ${callLabel} Call`, options);
}

async function showGenericNotification(data) {
  return self.registration.showNotification(data.title || 'TeamSinc', {
    body: data.body || 'You have a new update',
    icon: '/logo.png',
    badge: '/logo.png',
    tag: data.tag || 'teamsync-general',
    data: { type: 'generic', url: data.url || '/chat' }
  });
}

// ─── Notification Click ────────────────────────────────────────────────────────
self.addEventListener('notificationclick', (event) => {
  const notification = event.notification;
  const action = event.action;
  const data = notification.data || {};

  notification.close();

  // Dismiss action — just close
  if (action === 'dismiss' || action === 'decline') {
    return;
  }

  const isCall = data.type === 'incoming_call';
  const targetUrl = isCall ? `/chat?call=${data.callId}` : data.url || '/chat';

  event.waitUntil(
    (async () => {
      // Find existing open windows for this origin
      const windowClients = await self.clients.matchAll({
        type: 'window',
        includeUncontrolled: true
      });

      // An open window stays as it is, because reloading it would drop a call in progress.
      const client = windowClients.find((c) => new URL(c.url).origin === self.location.origin);
      if (client) {
        client.postMessage({ type: 'NOTIFICATION_CLICK', url: targetUrl, callId: isCall ? data.callId : null });
        return client.focus();
      }

      // No window found — open a new one
      if (self.clients.openWindow) {
        return self.clients.openWindow(targetUrl);
      }
    })()
  );
});
