import express from 'express';
import { requireUserAuth } from '../middleware/auth.js';
import { limitAi } from '../middleware/rateLimiter.js';
import { addKey, askAi, changeKey, getAiSettings, hasOwnKeys, listModels, removeKey, saveChoice, testKey } from '../services/aiKeyService.js';
import { getUsage } from '../services/aiUsageService.js';
import { answerQuestion, research } from '../services/copilotService.js';
import { downloadResume, readResume } from '../services/resumeService.js';
import { workspaceKeys } from '../services/workspaceAi.js';
import { httpError } from '../utils/httpError.js';

const router = express.Router();

router.use(requireUserAuth);
router.use((req, res, next) => {
  res.setHeader('Cache-Control', 'no-store');
  res.vary('Authorization');
  return next();
});

router.post('/generate', limitAi, async (req, res) => {
  const prompt = typeof req.body?.prompt === 'string' ? req.body.prompt.trim() : '';
  const system = typeof req.body?.systemInstruction === 'string' ? req.body.systemInstruction.trim() : '';
  const temperature = Number.isFinite(Number(req.body?.temperature)) ? Math.min(2, Math.max(0, Number(req.body.temperature))) : 0.4;
  if (!prompt || prompt.length > 50000 || system.length > 30000) throw httpError(400, 'Prompt is required and must be within the supported length limits.');

  const request = { prompt, system, temperature, json: req.body?.responseJson === true, maxTokens: 4096, timeoutMs: 20_000 };
  const answer = await askAi(req.user, 'text', async ({ provider, ask }) => {
    const { text, model } = await ask(request);
    return { text, provider, model };
  });
  return res.status(200).json({ success: true, ...answer });
});

/** Reads the signed-in person's own resume. Nothing is saved: the person reviews the result first. */
router.post('/resume', limitAi, async (req, res) => {
  const { gemini, groq } = workspaceKeys(req.user.role);
  if (!gemini && !groq && !(await hasOwnKeys(req.user.id))) {
    throw httpError(503, 'Reading resumes is not set up yet. An administrator has to add a Gemini or Groq key on the server.');
  }
  const file = await downloadResume(req.user.id, req.supabaseAccessToken);
  return res.status(200).json({ success: true, ...(await readResume(file, req.user)) });
});

// ─── Copilot ────────────────────────────────────────────────────────────────
router.post('/copilot', limitAi, async (req, res) => res.status(200).json({ success: true, ...(await answerQuestion(req.user, req.body)) }));
router.post('/research', limitAi, async (req, res) => res.status(200).json({ success: true, ...(await research(req.user, req.body)) }));

// ─── Personal keys ──────────────────────────────────────────────────────────
// Always those of the signed-in person: no route takes the id of anyone else.
const sendSettings = async (req, res, more) => res.status(200).json({ success: true, ...(await getAiSettings(req.user)), ...more });

router.get('/keys', (req, res) => sendSettings(req, res));

router.post('/keys', limitAi, async (req, res) => {
  const savedKey = await addKey(req.user.id, req.body);
  return sendSettings(req, res, { savedKey });
});

router.patch('/keys/:id', limitAi, async (req, res) => {
  await changeKey(req.user.id, req.params.id, req.body);
  return sendSettings(req, res);
});

router.post('/keys/:id/test', limitAi, async (req, res) => {
  await testKey(req.user.id, req.params.id);
  return sendSettings(req, res);
});

router.delete('/keys/:id', async (req, res) => {
  await removeKey(req.user.id, req.params.id);
  return sendSettings(req, res);
});

router.post('/models', limitAi, async (req, res) => res.status(200).json({ success: true, models: await listModels(req.user.id, req.body) }));

router.put('/preferences', async (req, res) => {
  await saveChoice(req.user.id, req.body);
  return sendSettings(req, res);
});

router.get('/usage', async (req, res) => {
  const timeZone = typeof req.query.timeZone === 'string' ? req.query.timeZone.slice(0, 64) : 'UTC';
  return res.status(200).json({ success: true, ...(await getUsage(req.user.id, timeZone)) });
});

export default router;
