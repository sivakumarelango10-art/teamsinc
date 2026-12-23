import express from 'express';
import { getServerEnv } from '../env.js';
import { requireUserAuth } from '../middleware/auth.js';
import { askAi, getAiSettings, hasOwnKeys, removeKey, saveChoice, saveKey, testKey } from '../services/aiKeyService.js';
import { AI_PROVIDERS } from '../services/aiProviders.js';
import { downloadResume, readResume } from '../services/resumeService.js';
import { httpError } from '../utils/httpError.js';

const router = express.Router();

const REQUEST_WINDOW_MS = 60_000;
const MAX_REQUESTS_PER_WINDOW = 20;
const LAST_START_MS = 45_000; // a later attempt could run into the time limit of the server
const requestWindows = new Map();
const MODELS = ['gemini-3.8-flash', 'gemini-flash-lite-latest', 'gemini-3.5-flash-lite', 'gemini-3.7-flash', 'gemini-3.6-flash'];

const usableKey = (key) => (key && !/(placeholder|your[-_].*key)/i.test(key) ? key : null);

function getApiKeyForRole(role) {
  const globalKey = getServerEnv('GEMINI_API_KEY');
  const byRole = {
    FOUNDER: getServerEnv('GEMINI_API_KEY_FOUNDER') || getServerEnv('GEMINI_API_KEY_ADMIN') || globalKey,
    ADMIN: getServerEnv('GEMINI_API_KEY_ADMIN') || globalKey,
    FOUNDING_ADVISOR: getServerEnv('GEMINI_API_KEY_ADVISOR') || getServerEnv('GEMINI_API_KEY_ADMIN') || globalKey,
    MEMBER: getServerEnv('GEMINI_API_KEY_MEMBER') || getServerEnv('GEMINI_API_KEY_ADMIN') || globalKey
  };
  return usableKey(byRole[role]);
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

/** The shared AI: Gemini with the key for the person's role. */
async function askWorkspace(role, request, startedAt) {
  const key = getApiKeyForRole(role);
  if (!key) throw httpError(503, 'AI is not configured for this workspace role.');

  let lastFailure = null;
  for (const model of MODELS) {
    if (Date.now() - startedAt > LAST_START_MS) break;
    try {
      const { text, tokens } = await AI_PROVIDERS.gemini.ask({ ...request, model, key, maxTokens: 2048, timeoutMs: 10_000 });
      if (text) return { text, provider: 'workspace', model, usageMetadata: { totalTokenCount: tokens } };
      lastFailure = 'no text';
    } catch (err) {
      if (!err.kind) throw err;
      if (err.status === 429) {
        throw Object.assign(httpError(429, 'AI provider rate limit reached. Please retry shortly.'), { retryAfter: err.retryAfter });
      }
      lastFailure = err.status || err.reason;
    }
  }
  console.error('[AI] All configured model attempts failed:', lastFailure);
  throw httpError(502, 'The AI service is temporarily unavailable. Please try again.');
}

router.post('/generate', rateLimit, async (req, res) => {
  const prompt = typeof req.body?.prompt === 'string' ? req.body.prompt.trim() : '';
  const system = typeof req.body?.systemInstruction === 'string' ? req.body.systemInstruction.trim() : '';
  const temperature = Number.isFinite(Number(req.body?.temperature)) ? Math.min(2, Math.max(0, Number(req.body.temperature))) : 0.4;
  if (!prompt || prompt.length > 50000 || system.length > 30000) {
    return res.status(400).json({ success: false, error: 'Prompt is required and must be within the supported length limits.' });
  }

  const startedAt = Date.now();
  const request = { prompt, system, temperature, json: req.body?.responseJson === true };
  const answer = await askAi(req.user.id, async ({ provider, model, ask }) => {
    const { text, tokens } = await ask({ ...request, maxTokens: 4096, lightReasoning: true, timeoutMs: 20_000 });
    return { text, provider, model, usageMetadata: { totalTokenCount: tokens } };
  }, () => askWorkspace(req.user.role, request, startedAt));
  return res.status(200).json({ success: true, ...answer });
});

/** Reads the signed-in person's own resume. Nothing is saved: the person reviews the result first. */
router.post('/resume', rateLimit, async (req, res) => {
  const keys = { gemini: getApiKeyForRole(req.user.role), groq: usableKey(getServerEnv('GROQ_API_KEY')) };
  if (!keys.gemini && !keys.groq && !(await hasOwnKeys(req.user.id))) {
    return res.status(503).json({ success: false, error: 'Reading resumes is not set up yet. An administrator has to add a Gemini or Groq key on the server.' });
  }
  const file = await downloadResume(req.user.id, req.supabaseAccessToken);
  return res.status(200).json({ success: true, ...(await readResume(file, keys, req.user.id)) });
});

// ─── Personal keys ──────────────────────────────────────────────────────────
// Always those of the signed-in person: no route takes the id of anyone else.
const sendSettings = async (req, res) => res.status(200).json({ success: true, ...(await getAiSettings(req.user.id)) });

router.get('/keys', sendSettings);

router.put('/keys/:provider', rateLimit, async (req, res) => {
  await saveKey(req.user.id, req.params.provider, req.body);
  return sendSettings(req, res);
});

router.post('/keys/:provider/test', rateLimit, async (req, res) => {
  await testKey(req.user.id, req.params.provider);
  return sendSettings(req, res);
});

router.delete('/keys/:provider', async (req, res) => {
  await removeKey(req.user.id, req.params.provider);
  return sendSettings(req, res);
});

router.put('/preferences', async (req, res) => {
  await saveChoice(req.user.id, req.body);
  return sendSettings(req, res);
});

export default router;
