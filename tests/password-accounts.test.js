import { after, before, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createTestDatabase } from './helpers/testDatabase.js';

const REFUSED = /Access denied: accounts with a password are created by the Founder/;

describe('Accounts with a password', () => {
  let t;
  let person;

  /** What the sign-in service saves first. Whoever asked for a password account has not confirmed the address yet. */
  const save = async ({ email, password = '', confirmedAt = null }) => {
    const id = crypto.randomUUID();
    await t.query('INSERT INTO auth.users (id, email, encrypted_password, email_confirmed_at) VALUES ($1, $2, $3, $4)', [id, email, password, confirmedAt]);
    return id;
  };
  const accountOf = async (email) => (await t.query('SELECT auth_user_id FROM public.profiles WHERE email = $1', [email])).rows[0].auth_user_id;
  const accounts = async (email) => Number((await t.query('SELECT count(*) AS n FROM auth.users WHERE lower(email) = lower($1)', [email])).rows[0].n);

  before(async () => { t = await createTestDatabase(); });
  after(() => t?.close());
  beforeEach(async () => {
    person = `${crypto.randomUUID()}@example.test`;
    await t.query("INSERT INTO public.profiles (full_name, email, role) VALUES ('New Colleague', $1, 'MEMBER')", [person]);
  });

  it('cannot be requested for somebody who is registered and has not signed in yet', async () => {
    for (const email of [person, person.toUpperCase()]) await assert.rejects(save({ email, password: 'hash of a stranger' }), REFUSED);
    assert.deepEqual([await accounts(person), await accountOf(person)], [0, null]);
  });

  it('cannot be requested for an invited client', async () => {
    const { rows: [client] } = await t.query("INSERT INTO public.clients (name) VALUES ('Blue Print Shop') RETURNING id");
    const { rows: [contact] } = await t.query("INSERT INTO public.client_contacts (client_id, full_name, email) VALUES ($1, 'Kim Lee', 'kim@blue.test') RETURNING id", [client.id]);
    await t.query("INSERT INTO public.client_accounts (client_id, contact_id, email) VALUES ($1, $2, 'kim@blue.test')", [client.id, contact.id]);
    await assert.rejects(save({ email: 'kim@blue.test', password: 'hash of a stranger' }), REFUSED);
    const id = await save({ email: 'kim@blue.test' });
    assert.equal((await t.query("SELECT auth_user_id FROM public.client_accounts WHERE email = 'kim@blue.test'")).rows[0].auth_user_id, id);
  });

  it('do not get in the way of the first sign-in with Google, also after somebody tried', async () => {
    await assert.rejects(save({ email: person, password: 'hash of a stranger' }), REFUSED);
    // Google accounts have no password, and their address is confirmed a moment after they are saved.
    const id = await save({ email: person });
    assert.equal(await accountOf(person), id);
  });

  it('can be created by the owner, whose account is confirmed from the start', async () => {
    const id = await save({ email: person, password: 'hash of the owner', confirmedAt: new Date() });
    assert.equal(await accountOf(person), id);
  });

  it('are refused for everybody who is not registered, whatever they bring', async () => {
    for (const values of [{}, { password: 'hash' }, { password: 'hash', confirmedAt: new Date() }]) await assert.rejects(save({ email: 'nobody@example.test', ...values }), /Access denied/);
  });
});
