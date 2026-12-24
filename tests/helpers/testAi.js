/** Answers instead of Google, so tests of AI features cost nothing and always give the same result. */
const ENV = ['GEMINI_API_KEY_FOUNDER', 'GEMINI_API_KEY_ADMIN', 'GEMINI_API_KEY_ADVISOR', 'GEMINI_API_KEY_MEMBER', 'GEMINI_API_KEY', 'GROQ_API_KEY'];

/** script: functions that return the text of each answer. seen: what was asked. */
export function useTestAi() {
  const [script, seen] = [[], []];
  const saved = ENV.map((name) => process.env[name]);
  for (const name of ENV) process.env[name] = 'test-key';
  delete process.env.GROQ_API_KEY;
  const inner = globalThis.fetch;
  globalThis.fetch = async (input, init) => {
    if (!String(input).startsWith('https://generativelanguage.googleapis.com')) return inner(input, init);
    seen.push(JSON.parse(init.body));
    const text = script.shift();
    if (text === undefined) return Response.json({ error: { code: 500, message: 'No answer was prepared for this test.' } }, { status: 500 });
    return Response.json({ candidates: [{ content: { role: 'model', parts: [{ text: typeof text === 'string' ? text : JSON.stringify(text) }] } }] });
  };
  return {
    script, seen, lastPrompt: () => JSON.stringify(seen.at(-1)),
    close() {
      globalThis.fetch = inner;
      ENV.forEach((name, index) => (saved[index] === undefined ? delete process.env[name] : (process.env[name] = saved[index])));
    }
  };
}
