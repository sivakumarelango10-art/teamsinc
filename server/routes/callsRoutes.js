import crypto from 'node:crypto';
import express from 'express';
import { getServerEnv } from '../env.js';
import { requireUserAuth } from '../middleware/auth.js';

const router = express.Router();
const RELAY_ACCESS_SECONDS = 6 * 60 * 60;
const SETTINGS = ['TURN_URLS', 'TURN_SECRET', 'TURN_USERNAME', 'TURN_CREDENTIAL'];

/**
 * STUN finds a direct path between two people. Strict firewalls and many mobile networks need a TURN
 * relay as well: set TURN_URLS with either TURN_SECRET (short-lived credentials, as in coturn's
 * use-auth-secret) or TURN_USERNAME and TURN_CREDENTIAL.
 */
export function getIceServers(userId, env, now = Date.now()) {
  const servers = [{ urls: ['stun:stun.l.google.com:19302', 'stun:stun1.l.google.com:19302'] }];
  const urls = (env.TURN_URLS || '').split(',').map((url) => url.trim()).filter(Boolean);
  if (!urls.length) return servers;

  if (env.TURN_SECRET) {
    const username = `${Math.floor(now / 1000) + RELAY_ACCESS_SECONDS}:${userId}`;
    const credential = crypto.createHmac('sha1', env.TURN_SECRET).update(username).digest('base64');
    servers.push({ urls, username, credential });
  } else if (env.TURN_USERNAME && env.TURN_CREDENTIAL) {
    servers.push({ urls, username: env.TURN_USERNAME, credential: env.TURN_CREDENTIAL });
  }
  return servers;
}

router.get('/ice-servers', requireUserAuth, (req, res) => {
  const env = Object.fromEntries(SETTINGS.map((key) => [key, getServerEnv(key)]));
  res.setHeader('Cache-Control', 'no-store');
  res.json({ success: true, iceServers: getIceServers(req.user.id, env) });
});

export default router;
