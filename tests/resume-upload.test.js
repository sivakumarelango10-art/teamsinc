import assert from 'node:assert/strict';
import { test } from 'node:test';

process.env.VITE_SUPABASE_URL = 'http://supabase.test';
process.env.VITE_SUPABASE_ANON_KEY = 'test-anon-key';
const { profileApi, resumeTypeOf } = await import('../src/api/profileApi.js');

const DOCX = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';

test('knows a resume by its type, or by its name when the device does not send one', () => {
  assert.equal(resumeTypeOf({ name: 'cv', type: 'application/pdf' }), 'application/pdf');
  assert.equal(resumeTypeOf({ name: 'My CV.DOCX', type: '' }), DOCX);
  assert.equal(resumeTypeOf({ name: 'cv.pdf', type: 'application/octet-stream' }), 'application/pdf');
  assert.equal(resumeTypeOf({ name: 'cv.pdf', type: 'text/html' }), null);
  assert.equal(resumeTypeOf({ name: 'cv.exe', type: '' }), null);
  assert.equal(resumeTypeOf({ name: 'pdf', type: 'image/png' }), null);
});

test('refuses files that cannot be a resume before uploading anything', async () => {
  const realFetch = globalThis.fetch;
  globalThis.fetch = () => assert.fail('nothing may be uploaded');
  try {
    await assert.rejects(profileApi.saveResume('me', { name: 'a.png', type: 'image/png', size: 5 }), /PDF or Word/);
    await assert.rejects(profileApi.saveResume('me', { name: 'a.pdf', type: 'application/pdf', size: 0 }), /empty/);
    await assert.rejects(profileApi.saveResume('me', { name: 'a.pdf', type: 'application/pdf', size: 11 * 1024 * 1024 }), /10 MB/);
  } finally {
    globalThis.fetch = realFetch;
  }
});
