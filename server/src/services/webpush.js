import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import webPush from 'web-push';
import { env } from '../config/env.js';

/**
 * Standards-based Web Push (RFC 8291 with VAPID, RFC 8292) — the transport that reaches the devices
 * Firebase's browser channel cannot, above all an iPhone or iPad with the app added to the Home Screen.
 *
 * A subscription is a URL plus two key halves the browser minted; the payload is encrypted for that one
 * device and POSTed to that one URL, signed with the VAPID key so the push service knows which product
 * is speaking and how to reach its operator. The private half stays in this process; the public half is
 * served to browsers by `GET /account/push-public-key`, because subscribing without it is impossible.
 *
 * This is a transport, not a second notification system: `services/pushDelivery.js` still owns who
 * receives what, and every message still lands in the inbox first.
 */

let keys = null;
let blockedReason = 'the web push sender has not been consulted yet';

function readEnvFallbackKeys() {
  if (env.vapidPublicKey && env.vapidPrivateKey) {
    return {
      publicKey: env.vapidPublicKey,
      privateKey: env.vapidPrivateKey,
      subject: env.vapidSubject || `mailto:${env.emailFrom}`,
    };
  }
  const pub = process.env.VAPID_PUBLIC_KEY || '';
  const priv = process.env.VAPID_PRIVATE_KEY || '';
  if (pub && priv) {
    return {
      publicKey: pub,
      privateKey: priv,
      subject: process.env.VAPID_SUBJECT || env.vapidSubject || `mailto:${env.emailFrom}`,
    };
  }
  // If keys were generated into .env while the local API server was already running, pick them up cleanly.
  if (env.nodeEnv !== 'production') {
    for (const rel of ['../../../.env', '../../.env']) {
      try {
        const candidatePath = fileURLToPath(new URL(rel, import.meta.url));
        if (!existsSync(candidatePath)) continue;
        const parsed = dotenv.parse(readFileSync(candidatePath, 'utf8'));
        if (parsed.VAPID_PUBLIC_KEY && parsed.VAPID_PRIVATE_KEY) {
          return {
            publicKey: parsed.VAPID_PUBLIC_KEY.trim(),
            privateKey: parsed.VAPID_PRIVATE_KEY.trim(),
            subject: (parsed.VAPID_SUBJECT || env.vapidSubject || `mailto:${env.emailFrom}`).trim(),
          };
        }
      } catch { /* ignore unreadable .env */ }
    }
  }
  return null;
}

function loadKeys() {
  if (keys) return keys;
  const resolved = readEnvFallbackKeys();
  if (!resolved?.publicKey || !resolved?.privateKey) {
    blockedReason = env.nodeEnv === 'production'
      ? 'VAPID_PUBLIC_KEY and VAPID_PRIVATE_KEY are not set in your server environment variables yet. Import the updated .env.vercel in Vercel Project Settings -> Environment Variables (or add VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY, VAPID_SUBJECT) and redeploy.'
      : 'VAPID_PUBLIC_KEY and VAPID_PRIVATE_KEY are not set — run `npm run push:vapid -w server`';
    return null;
  }
  const { publicKey, privateKey, subject } = resolved;
  if (!/^(mailto|https?):/i.test(subject)) {
    blockedReason = 'VAPID_SUBJECT must be a mailto: address or an https: URL';
    return null;
  }
  try {
    webPush.setVapidDetails(subject, publicKey, privateKey);
  } catch (error) {
    blockedReason = `the VAPID keys were rejected: ${error.message}`;
    return null;
  }
  keys = { subject, publicKey };
  blockedReason = '';
  return keys;
}

/** Public information only: the key a browser needs in order to subscribe, never the private half. */
export function webPushSenderStatus() {
  const ready = Boolean(loadKeys());
  return {
    ready,
    publicKey: ready ? keys.publicKey : null,
    subject: ready ? keys.subject : null,
    reason: ready ? null : blockedReason,
  };
}

/**
 * How loud the OS should be about this message. web-push accepts exactly four levels and throws on any
 * other string, so an "urgent" notice maps onto the loudest one it will take rather than a value from
 * the FCM vocabulary that would cost the message its delivery.
 */
const URGENCY = { urgent: 'high', high: 'high', normal: 'high', low: 'normal' };

/**
 * The body a service worker can turn into a notification without any help from Firebase. `provider`
 * marks it: the same worker also receives FCM payloads, and each half of the worker must only handle
 * its own, or one message becomes two notifications on the recipient's screen.
 */
export function buildWebPushPayload({
  title, body = '', link = '/', tag = 'general', priority = 'normal', category, notificationId,
  icon = '/icon-192.png', badge = null, schoolName = null,
}) {
  const safeIcon = String(icon || '/icon-192.png');
  return JSON.stringify({
    provider: 'webpush',
    title: String(title ?? ''),
    body: String(body ?? ''),
    icon: safeIcon,
    badge: String(badge || '/api/v1/public/site/notification-badge'),
    school_name: schoolName ? String(schoolName) : undefined,
    url: String(link ?? '/'),
    tag: String(tag ?? 'general'),
    priority: String(priority ?? 'normal'),
    category: category ? String(category) : undefined,
    id: notificationId || undefined,
    sent_at: new Date().toISOString(),
  });
}

/**
 * Deliver to one subscription. Returns a result rather than throwing, because one dead browser must not
 * cost the other nine hundred their message.
 */
export async function sendWebPushToDevice(device, parts) {
  if (!loadKeys()) return { ok: false, stale: false, detail: 'SENDER_NOT_CONFIGURED' };
  if (!device.endpoint || !device.p256dh || !device.auth) {
    return { ok: false, stale: true, detail: 'INCOMPLETE_SUBSCRIPTION' };
  }
  const urgency = URGENCY[parts.priority] || 'normal';
  try {
    await webPush.sendNotification(
      { endpoint: device.endpoint, keys: { p256dh: device.p256dh, auth: device.auth } },
      buildWebPushPayload(parts),
      {
        TTL: Math.max(0, Number(env.pushTtlSeconds) || 3600),
        urgency,
      },
    );
    return { ok: true };
  } catch (error) {
    const status = Number(error?.statusCode || 0);
    // 404 and 410 are the push service saying this subscription is gone — uninstalled, or expired
    // without ever telling us. Anything else is transient and the device is worth keeping.
    const stale = status === 404 || status === 410;
    return {
      ok: false, stale,
      detail: status ? `HTTP ${status}` : String(error?.message || 'WEB_PUSH_FAILED').slice(0, 120),
      reason: String(error?.body || error?.message || '').slice(0, 500) || null,
    };
  }
}
