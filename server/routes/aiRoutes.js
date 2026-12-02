import express from 'express';
import fs from 'node:fs';
import { requireUserAuth } from '../middleware/auth.js';

const router = express.Router();

function getServerEnv(key) {
  if (process.env[key]) return process.env[key];
  try {
    const line = fs.readFileSync('.env', 'utf8').split(/\r?\n/).find((entry) => entry.trim().startsWith(key + '='));
    if (!line) return '';
    return line.trim().slice(key.length + 1).replace(/^"/, '').replace(/"$/, '');
  } catch { return ''; }
}
const REQUEST_WINDOW_MS = 60_000;
const MAX_REQUESTS_PER_WINDOW = 20;
const requestWindows = new Map();
const MODELS = ['gemini-3.8-flash', 'gemini-flash-lite-latest', 'gemini-3.5-flash-lite', 'gemini-3.7-flash', 'gemini-3.6-flash'];

function getApiKeyForRole(role) {
  const globalKey = getServerEnv('GEMINI_API_KEY');
  const byRole = {
    FOUNDER: getServerEnv('GEMINI_API_KEY_FOUNDER') || getServerEnv('GEMINI_API_KEY_ADMIN') || globalKey,
    ADMIN: getServerEnv('GEMINI_API_KEY_ADMIN') || globalKey,
    FOUNDING_ADVISOR: getServerEnv('GEMINI_API_KEY_ADVISOR') || getServerEnv('GEMINI_API_KEY_ADMIN') || globalKey,
    MEMBER: getServerEnv('GEMINI_API_KEY_MEMBER') || getServerEnv('GEMINI_API_KEY_ADMIN') || globalKey
  };
  const key = byRole[role] || null;
  return key && !/(placeholder|your[-_].*key)/i.test(key) ? key : null;
}

function rateLimit(req, res, next) {
  const now = Date.now();
  const key = String(req.user.id);
  const recent = (requestWindows.get(key) || []).filter((timestamp) => now - timestamp < REQUEST_WINDOW_MS);
  if (recent.length >= MAX_REQUESTS_PER_WINDOW) {
    const retryAfter = Math.max(1, Math.ceil((recent[0] + REQUEST_WINDOW_MS - now) / 1000));
    res.setHeader('Retry-After', String(retryAfter));
    return res.status(429).json({ success: false, error: 'AI request limit reached. Please try again shortly.' });
  }
  recent.push(now);
  requestWindows.set(key, recent);
  if (requestWindows.size > 5000) {
    for (const [userId, timestamps] of requestWindows) {
      if (!timestamps.some((timestamp) => now - timestamp < REQUEST_WINDOW_MS)) requestWindows.delete(userId);
    }
  }
  return next();
}

router.use(requireUserAuth);
router.use((req, res, next) => {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Vary', 'Authorization');
  return next();
});

router.get('/health', (req, res) => {
  const roles = ['FOUNDER', 'ADMIN', 'FOUNDING_ADVISOR', 'MEMBER'];
  const configuredRoles = Object.fromEntries(roles.map((role) => [role, Boolean(getApiKeyForRole(role))]));
  return res.status(200).json({ success: true, configuredRoles });
});

router.post('/generate', rateLimit, async (req, res) => {
  const prompt = typeof req.body?.prompt === 'string' ? req.body.prompt.trim() : '';
  const systemInstruction = typeof req.body?.systemInstruction === 'string' ? req.body.systemInstruction.trim() : '';
  const temperature = Number.isFinite(Number(req.body?.temperature)) ? Math.min(2, Math.max(0, Number(req.body.temperature))) : 0.4;
  const responseJson = req.body?.responseJson === true;
  if (!prompt || prompt.length > 50000 || systemInstruction.length > 30000) {
    return res.status(400).json({ success: false, error: 'Prompt is required and must be within the supported length limits.' });
  }

  const apiKey = getApiKeyForRole(req.user.role);
  if (!apiKey) return res.status(503).json({ success: false, error: 'AI is not configured for this workspace role.' });

  let lastError = null;
  for (const model of MODELS) {
    try {
      const endpoint = 'https://generativelanguage.googleapis.com/v1beta/models/' + model + ':generateContent?key=' + encodeURIComponent(apiKey);
      const body = {
        contents: [{ role: 'user', parts: [{ text: prompt }] }],
        generationConfig: { temperature, maxOutputTokens: 2048, responseMimeType: responseJson ? 'application/json' : 'text/plain' }
      };
      if (systemInstruction) body.systemInstruction = { parts: [{ text: systemInstruction }] };
      const response = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(10000)
      });
      if (!response.ok) {
        const data = await response.json().catch(() => ({}));
        const error = new Error(data?.error?.message || 'AI provider request failed.');
        error.status = response.status;
        error.retryAfter = response.headers.get('Retry-After');
        if (response.status === 429) {
          if (error.retryAfter) res.setHeader('Retry-After', error.retryAfter);
          return res.status(429).json({ success: false, error: 'AI provider rate limit reached. Please retry shortly.' });
        }
        lastError = error;
        continue;
      }
      const data = await response.json();
      const text = data?.candidates?.[0]?.content?.parts?.map((part) => part.text || '').join('') || '';
      if (!text) { lastError = new Error('AI provider returned no text.'); continue; }
      return res.status(200).json({
        success: true,
        text,
        model,
        usageMetadata: { totalTokenCount: Number(data?.usageMetadata?.totalTokenCount) || 0 }
      });
    } catch (error) {
      lastError = error;
    }
  }

  console.error('[AI] All configured model attempts failed:', lastError?.name || 'ProviderError');
  return res.status(502).json({ success: false, error: 'The AI service is temporarily unavailable. Please try again.' });
});

export default router;