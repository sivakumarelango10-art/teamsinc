import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { useTestDatabase } from './helpers/testDatabase.js';
import { startTestApi } from './helpers/testApi.js';

describe('Tickets from other systems', () => {
  const realKey = process.env.TEAMSYNC_API_KEY;
  let api;
  before(async () => {
    process.env.TEAMSYNC_API_KEY = 'test-only-api-key';
    await useTestDatabase();
    api = await startTestApi();
  });
  after(async () => {
    await api.close();
    if (realKey === undefined) delete process.env.TEAMSYNC_API_KEY;
    else process.env.TEAMSYNC_API_KEY = realKey;
  });
  const send = async (method, path, body) => {
    const response = await fetch(`${api.baseUrl}/api/v1/tickets${path}`, {
      method, headers: { 'x-api-key': 'test-only-api-key', ...(body && { 'Content-Type': 'application/json' }) }, body: body && JSON.stringify(body)
    });
    return { status: response.status, body: await response.json() };
  };

  it('answers what is wrong with a request instead of failing', async () => {
    const { body: { ticketNumber } } = await send('POST', '', { type: 'BUG', title: 'Broken button', description: 'It does nothing when I press it.', source: 'PORTAL', reporter: { name: 'Pat', email: 'pat@example.com' } });
    assert.ok(ticketNumber);
    const cases = [
      ['POST', ''], ['PATCH', `/${ticketNumber}/status`], ['PATCH', `/${ticketNumber}/priority`], ['POST', `/${ticketNumber}/comments`],
      ['PATCH', `/${ticketNumber}/priority`, { priority: 5 }], ['GET', '?createdFrom=yesterday'], ['GET', '?createdTo=2026-99-99'], ['GET', '?status=OPEN&status=CLOSED'], ['GET', '?search=a&search=b']
    ];
    for (const [method, path, body] of cases) assert.equal((await send(method, path, body)).status, 400, `${method} ${path} ${JSON.stringify(body)}`);
    assert.equal((await send('GET', '?status=open&search=button')).body.tickets.length, 1);
  });
});
