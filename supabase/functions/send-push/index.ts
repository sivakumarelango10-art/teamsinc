// TeamSync — Supabase Edge Function: send-push
// Deno runtime (supabase functions serve / supabase functions deploy)
//
// Triggered by Supabase Database Webhooks on:
//   - public.messages INSERT → sends chat push notification
//   - public.call_history INSERT/UPDATE → sends call push notification
//   - public.collaboration_notifications INSERT → sends what the bell shows (trigger from migration 046)

// Ambient Deno declaration for IDE TypeScript language servers
declare const Deno: {
  env: {
    get(key: string): string | undefined;
  };
  serve(handler: (req: Request) => Promise<Response> | Response): void;
};

interface ProfileRecord {
  id: string;
  email?: string;
  role?: string;
}

interface PushSubscriptionRecord {
  id: string;
  endpoint: string;
  p256dh: string;
  auth: string;
  user_id: string;
}

// @ts-ignore npm specifier is resolved by Deno runtime
import { createClient } from 'npm:@supabase/supabase-js@2';
// @ts-ignore npm specifier is resolved by Deno runtime
import webpush from 'npm:web-push@3.6.7';

// ─── Environment variables (set via: supabase secrets set KEY=value) ──────────
const SUPABASE_URL = Deno.env.get('SUPABASE_URL') ?? '';
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
const SEND_PUSH_SECRET = Deno.env.get('SEND_PUSH_SECRET') ?? '';
const VAPID_PUBLIC_KEY = Deno.env.get('VAPID_PUBLIC_KEY') ?? '';
const VAPID_PRIVATE_KEY = Deno.env.get('VAPID_PRIVATE_KEY') ?? '';
const VAPID_SUBJECT = Deno.env.get('VAPID_SUBJECT') ?? 'mailto:sivakumarelango10@gmail.com';

// Validate env at cold start
if (!VAPID_PUBLIC_KEY || !VAPID_PRIVATE_KEY) {
  console.error('[send-push] VAPID keys not configured! Set VAPID_PUBLIC_KEY and VAPID_PRIVATE_KEY secrets.');
}

if (VAPID_PUBLIC_KEY && VAPID_PRIVATE_KEY) {
  webpush.setVapidDetails(VAPID_SUBJECT, VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY);
}

// Admin Supabase client (bypasses RLS for reading push_subscriptions)
const adminSupabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY);

// ─── Main handler ─────────────────────────────────────────────────────────────
Deno.serve(async (req: Request) => {
  // Only accept POST
  if (req.method !== 'POST') {
    return new Response(JSON.stringify({ error: 'Method Not Allowed' }), {
      status: 405,
      headers: { 'Content-Type': 'application/json' }
    });
  }

  // 1. Authenticate Request: Verify Bearer token / Webhook secret
  const authHeader = req.headers.get('Authorization') || '';
  const customSecret = req.headers.get('X-Webhook-Secret') || '';
  const token = authHeader.startsWith('Bearer ') ? authHeader.substring(7).trim() : authHeader.trim();

  const expectedSecret = SEND_PUSH_SECRET || SUPABASE_SERVICE_ROLE_KEY;
  const isAuthorized = Boolean(
    expectedSecret && (token === expectedSecret || customSecret === expectedSecret)
  );

  if (!isAuthorized) {
    console.warn('[send-push] Unauthorized invocation attempt blocked.');
    return new Response(JSON.stringify({ error: 'Unauthorized: Invalid or missing webhook secret' }), {
      status: 401,
      headers: { 'Content-Type': 'application/json' }
    });
  }

  // 2. Parse & Validate Payload
  let body: Record<string, unknown>;
  try {
    body = await req.json();
  } catch {
    return new Response(JSON.stringify({ error: 'Bad Request: Invalid JSON payload' }), {
      status: 400,
      headers: { 'Content-Type': 'application/json' }
    });
  }

  // Supabase Database Webhooks send the row in `record` and event type in `type`
  const eventType = typeof body.type === 'string' ? body.type.trim() : '';
  const record = (body.record && typeof body.record === 'object') ? (body.record as Record<string, unknown>) : null;
  const oldRecord = (body.old_record && typeof body.old_record === 'object') ? (body.old_record as Record<string, unknown>) : {};
  const table = typeof body.table === 'string' ? body.table.trim() : '';

  if (!record || !table || !eventType) {
    return new Response(JSON.stringify({ error: 'Bad Request: Missing required webhook fields' }), {
      status: 400,
      headers: { 'Content-Type': 'application/json' }
    });
  }

  // Whitelist permitted tables and events
  const ALLOWED_TABLES = ['messages', 'call_history', 'collaboration_notifications'];
  const ALLOWED_EVENTS = ['INSERT', 'UPDATE'];

  if (!ALLOWED_TABLES.includes(table) || !ALLOWED_EVENTS.includes(eventType)) {
    return new Response(JSON.stringify({ ok: true, skipped: true, reason: 'Unsupported table/event' }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' }
    });
  }

  console.info(`[send-push] Authorized Event: ${eventType} on ${table}`, { id: record.id });

  try {
    if (table === 'messages' && eventType === 'INSERT') {
      await handleChatMessage(record);
    } else if (table === 'collaboration_notifications' && eventType === 'INSERT') {
      await handleNotification(record);
    } else if (table === 'call_history') {
      if (eventType === 'INSERT' && record.status === 'ongoing') {
        await handleIncomingCall(record);
      } else if (eventType === 'UPDATE') {
        if (record.status === 'ended' && oldRecord.status === 'ongoing') {
          await handleCallCancelled(record);
        }
      }
    } else {
      return new Response(JSON.stringify({ ok: true, skipped: true }), {
        headers: { 'Content-Type': 'application/json' }
      });
    }
  } catch (err) {
    console.error('[send-push] Handler error:', err);
    return new Response(JSON.stringify({ ok: false, error: String(err) }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' }
    });
  }

  return new Response(JSON.stringify({ ok: true }), {
    headers: { 'Content-Type': 'application/json' }
  });
});

// ─── Recipients ──────────────────────────────────────────────────────────────
// Who may be notified about a room. Returns nobody for a room it does not recognise, so a new kind
// of private chat can never be announced to the whole workspace by accident.
async function getRoomRecipients(roomId: string): Promise<ProfileRecord[]> {
  const profiles = () => adminSupabase.from('profiles').select('id, email, role').eq('is_active', true);

  if (roomId === 'general' || roomId === 'leadership') {
    const roles = roomId === 'leadership'
      ? ['FOUNDER', 'ADMIN', 'FOUNDING_ADVISOR']
      : ['FOUNDER', 'ADMIN', 'MEMBER'];
    const { data } = await profiles().in('role', roles);
    return (data as ProfileRecord[]) || [];
  }

  const match = /^(dm|group)_([0-9a-f-]{36})$/i.exec(roomId);
  if (!match) return [];
  let ids: string[] = [];
  if (match[1].toLowerCase() === 'group') {
    const { data } = await adminSupabase.from('chat_group_members').select('user_id').eq('group_id', match[2]);
    ids = (data || []).map((row: { user_id: string }) => row.user_id);
  } else {
    const { data } = await adminSupabase.from('direct_conversations')
      .select('participant_one_id, participant_two_id').eq('id', match[2]).maybeSingle();
    ids = data ? [data.participant_one_id, data.participant_two_id] : [];
  }
  if (!ids.length) return [];
  const { data } = await profiles().in('id', ids);
  return (data as ProfileRecord[]) || [];
}

// ─── Chat Message Push ────────────────────────────────────────────────────────
async function handleChatMessage(record: Record<string, unknown>) {
  const senderEmail = String(record.sender_email || '').toLowerCase();
  const senderName = String(record.sender_name || 'Team Member');
  const messageId = String(record.id || '');
  const content = String(record.content || '');
  const channel = String(record.channel || 'general');
  const fileType = record.file_type as string | null;

  // Craft preview text
  let preview = content;
  if (fileType === 'audio') {
    preview = '🎤 Voice message';
  } else if (fileType === 'image') {
    preview = '🖼️ Image';
  } else if (fileType === 'document') {
    preview = `📎 ${record.file_name || 'File'}`;
  }
  if (preview.length > 100) {
    preview = preview.substring(0, 97) + '...';
  }

  const roomId = record.group_id ? `group_${record.group_id}` : channel;
  const profilesList = await getRoomRecipients(roomId);
  const allowedUserIds = new Set(profilesList.map((p: ProfileRecord) => p.id));

  // Find sender profile id to exclude
  let senderProfileId: string | null = null;
  if (senderEmail) {
    const sender = profilesList.find(
      (p: ProfileRecord) => p.email?.toLowerCase() === senderEmail
    );
    senderProfileId = sender?.id ?? null;
  }

  // Get ALL push subscriptions matching allowed users except sender
  const { data: subscriptions, error } = await adminSupabase
    .from('push_subscriptions')
    .select('id, endpoint, p256dh, auth, user_id')
    .neq('endpoint', '')
    .in('user_id', [...allowedUserIds])
    .limit(1000);

  if (error || !subscriptions?.length) {
    console.info('[send-push] No subscriptions found for chat push.');
    return;
  }

  const subList = (subscriptions as PushSubscriptionRecord[]) || [];
  const targetSubscriptions = subList.filter(
    (sub: PushSubscriptionRecord) => allowedUserIds.has(sub.user_id) && sub.user_id !== senderProfileId
  );

  const payload = JSON.stringify({
    type: 'chat_message',
    senderName: channel === 'leadership' ? `[Leadership] ${senderName}` : senderName,
    preview,
    messageId,
    roomId,
    url: record.group_id ? `/chat?group=${record.group_id}` : channel === 'leadership' ? '/leadership-chat' : '/chat'
  });

  await sendPushToSubscriptions(targetSubscriptions, payload);
}

// ─── Notification of the bell ─────────────────────────────────────────────────
// Goes only to the person it was written for. People who turned a kind off have no row at all.
async function handleNotification(record: Record<string, unknown>) {
  const recipientId = String(record.recipient_id || '');
  if (!recipientId) return;
  const { data: recipient } = await adminSupabase.from('profiles').select('id').eq('id', recipientId).eq('is_active', true).maybeSingle();
  if (!recipient) return;
  const { data: subscriptions, error } = await adminSupabase
    .from('push_subscriptions')
    .select('id, endpoint, p256dh, auth, user_id')
    .eq('user_id', recipientId)
    .neq('endpoint', '');
  if (error || !subscriptions?.length) return;

  // Only pages of the app. Older kinds have no link: they are about a task or a handover.
  const link = (record.metadata as { link?: unknown } | null)?.link;
  const isTransfer = String(record.type || '').startsWith('TASK_TRANSFER');
  const url = typeof link === 'string' && /^\/(?!\/)/.test(link) ? link : record.reference_id && !isTransfer ? `/tasks/${record.reference_id}` : '/';
  const body = String(record.message || '');
  await sendPushToSubscriptions(subscriptions as PushSubscriptionRecord[], JSON.stringify({
    type: 'notification',
    title: String(record.title || 'TeamSinc'),
    body: body.length > 160 ? `${body.slice(0, 157)}...` : body,
    url,
    tag: `notification-${record.id}`
  }));
}

// ─── Incoming Call Push ───────────────────────────────────────────────────────
async function handleIncomingCall(record: Record<string, unknown>) {
  const callerEmail = String(record.caller_email || '').toLowerCase();
  const callerName = String(record.caller_name || 'Team Member');
  const callType = String(record.call_type || 'video');
  const callId = String(record.id || '');
  const roomId = String(record.room_id || 'general');

  const profilesList = await getRoomRecipients(roomId);
  const allowedUserIds = new Set(profilesList.map((p: ProfileRecord) => p.id));

  // Get caller profile ID to exclude
  let callerProfileId: string | null = null;
  if (callerEmail) {
    const caller = profilesList.find((p: ProfileRecord) => p.email?.toLowerCase() === callerEmail);
    callerProfileId = caller?.id ?? null;
  }

  // Query push subscriptions matching allowed users
  const { data: subscriptions, error } = await adminSupabase
    .from('push_subscriptions')
    .select('id, endpoint, p256dh, auth, user_id')
    .in('user_id', [...allowedUserIds])
    .limit(1000);

  if (error || !subscriptions?.length) return;

  const subList = (subscriptions as PushSubscriptionRecord[]) || [];
  const targetSubscriptions = subList.filter(
    (sub: PushSubscriptionRecord) => allowedUserIds.has(sub.user_id) && sub.user_id !== callerProfileId
  );

  const payload = JSON.stringify({
    type: 'incoming_call',
    callerName: roomId === 'leadership' ? `[Leadership] ${callerName}` : callerName,
    callType,
    callId,
    roomId
  });

  await sendPushToSubscriptions(targetSubscriptions, payload);
}

// ─── Call Cancelled / Ended Push ─────────────────────────────────────────────
async function handleCallCancelled(record: Record<string, unknown>) {
  const callId = String(record.id || '');
  const roomId = String(record.room_id || 'general');

  const profilesList = await getRoomRecipients(roomId);
  const allowedUserIds = new Set(profilesList.map((p: ProfileRecord) => p.id));

  const { data: subscriptions } = await adminSupabase
    .from('push_subscriptions')
    .select('id, endpoint, p256dh, auth, user_id')
    .in('user_id', [...allowedUserIds])
    .limit(1000);

  if (!subscriptions?.length) return;

  const subList = (subscriptions as PushSubscriptionRecord[]) || [];
  const targetSubscriptions = subList.filter(
    (sub: PushSubscriptionRecord) => allowedUserIds.has(sub.user_id)
  );

  const payload = JSON.stringify({
    type: 'call_cancelled',
    callId,
    roomId
  });

  await sendPushToSubscriptions(targetSubscriptions, payload);
}

// ─── Send push to a batch of subscriptions ───────────────────────────────────
async function sendPushToSubscriptions(
  subscriptions: Array<{ id: string; endpoint: string; p256dh: string; auth: string }>,
  payload: string
) {
  if (!VAPID_PUBLIC_KEY || !VAPID_PRIVATE_KEY) {
    console.warn('[send-push] VAPID not configured, skipping push delivery.');
    return;
  }

  const invalidIds: string[] = [];

  const results = await Promise.allSettled(
    subscriptions.map(async (sub) => {
      try {
        await webpush.sendNotification(
          {
            endpoint: sub.endpoint,
            keys: {
              p256dh: sub.p256dh,
              auth: sub.auth
            }
          },
          payload,
          {
            TTL: 60 * 60, // 1 hour max delivery window
            urgency: 'high'
          }
        );
        console.info('[send-push] Push sent to subscription:', sub.id);
      } catch (err: unknown) {
        const status = (err as { statusCode?: number }).statusCode;

        if (status === 410 || status === 404) {
          // Subscription expired or unregistered — mark for deletion
          invalidIds.push(sub.id);
          console.info('[send-push] Subscription gone (410/404), removing:', sub.id);
        } else {
          // Transient error (5xx) — log but don't delete
          console.warn('[send-push] Push delivery failed (transient):', sub.id, status);
        }
      }
    })
  );

  // Clean up invalid subscriptions
  if (invalidIds.length > 0) {
    const { error } = await adminSupabase
      .from('push_subscriptions')
      .delete()
      .in('id', invalidIds);

    if (error) {
      console.warn('[send-push] Failed to remove expired subscriptions:', error.message);
    } else {
      console.info('[send-push] Removed', invalidIds.length, 'expired subscription(s).');
    }
  }

  return results;
}
