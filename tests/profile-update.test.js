import { describe, it, before, after } from 'node:test';
import assert from 'node:assert';
import { query, pool } from '../server/db.js';
import { useTestDatabase } from './helpers/testDatabase.js';
import crypto from 'node:crypto';

describe('TeamSync Profile Update, Avatar Upload, and Database RLS Verification Tests', () => {
  const TEST_USER_ID = crypto.randomUUID();
  const TEST_AUTH_ID = crypto.randomUUID();
  const TEST_EMAIL = `profile.test.${Date.now()}@kalvilearn.test`;

  const ANOTHER_USER_ID = crypto.randomUUID();
  const ANOTHER_AUTH_ID = crypto.randomUUID();
  const ANOTHER_EMAIL = `profile.another.${Date.now()}@kalvilearn.test`;

  before(async () => {
    await useTestDatabase();

    // 1. Create a synthetic test user with role MEMBER
    await query(
      `INSERT INTO public.profiles (id, auth_user_id, email, full_name, role, is_active, created_at, updated_at)
       VALUES ($1, $2, $3, $4, $5, true, NOW(), NOW())
       ON CONFLICT (id) DO NOTHING`,
      [TEST_USER_ID, TEST_AUTH_ID, TEST_EMAIL, 'Original Profile Name', 'MEMBER']
    );

    // 2. Create another synthetic user to test cross-user isolation
    await query(
      `INSERT INTO public.profiles (id, auth_user_id, email, full_name, role, is_active, created_at, updated_at)
       VALUES ($1, $2, $3, $4, $5, true, NOW(), NOW())
       ON CONFLICT (id) DO NOTHING`,
      [ANOTHER_USER_ID, ANOTHER_AUTH_ID, ANOTHER_EMAIL, 'Another User', 'MEMBER']
    );
  });

  after(async () => {
    // Clean up test rows
    try {
      await query(`DELETE FROM public.profiles WHERE id IN ($1, $2)`, [TEST_USER_ID, ANOTHER_USER_ID]);
    } catch (e) {
      console.warn('Cleanup error:', e.message);
    }
  });

  describe('1. Database RLS & Cardinality Error Prevention', () => {
    it('Authenticated user can update their own full_name and avatar_url without subquery cardinality error', async () => {
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        await client.query('SET LOCAL ROLE authenticated');
        await client.query(
          `SELECT set_config('request.jwt.claims', $1, true)`,
          [JSON.stringify({ sub: TEST_AUTH_ID, email: TEST_EMAIL, role: 'authenticated' })]
        );

        const newAvatar = `https://storage.example.test/avatars/${TEST_USER_ID}/avatar_12345.webp`;
        const res = await client.query(
          `UPDATE public.profiles 
           SET full_name = $1, avatar_url = $2, updated_at = NOW() 
           WHERE id = $3 
           RETURNING id, full_name, avatar_url, role`,
          ['Updated Test User Name', newAvatar, TEST_USER_ID]
        );

        assert.strictEqual(res.rowCount, 1, 'Should update exactly 1 row');
        assert.strictEqual(res.rows[0].full_name, 'Updated Test User Name');
        assert.strictEqual(res.rows[0].avatar_url, newAvatar);
        assert.strictEqual(res.rows[0].role, 'MEMBER');

        await client.query('COMMIT');
      } catch (err) {
        await client.query('ROLLBACK');
        throw err;
      } finally {
        client.release();
      }
    });

    it('Cross-user modification is blocked by RLS (updating another user profile updates 0 rows)', async () => {
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        await client.query('SET LOCAL ROLE authenticated');
        // Authenticated as TEST_USER, trying to update ANOTHER_USER
        await client.query(
          `SELECT set_config('request.jwt.claims', $1, true)`,
          [JSON.stringify({ sub: TEST_AUTH_ID, email: TEST_EMAIL, role: 'authenticated' })]
        );

        const res = await client.query(
          `UPDATE public.profiles 
           SET full_name = $1 
           WHERE id = $2 
           RETURNING id`,
          ['Hacked Name', ANOTHER_USER_ID]
        );

        assert.strictEqual(res.rowCount, 0, 'RLS must prevent updating another user profile');
        await client.query('ROLLBACK');
      } finally {
        client.release();
      }
    });

    it('Trigger trg_protect_profile_immutable_fields prevents standard members from changing their role', async () => {
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        await client.query('SET LOCAL ROLE authenticated');
        await client.query(
          `SELECT set_config('request.jwt.claims', $1, true)`,
          [JSON.stringify({ sub: TEST_AUTH_ID, email: TEST_EMAIL, role: 'authenticated' })]
        );

        let threwError = false;
        try {
          await client.query(
            `UPDATE public.profiles 
             SET role = 'ADMIN' 
             WHERE id = $1`,
            [TEST_USER_ID]
          );
        } catch (err) {
          threwError = true;
          assert.match(err.message, /cannot modify your assigned role/i);
        }
        assert.strictEqual(threwError, true, 'Trigger must reject role escalation');
      } finally {
        await client.query('ROLLBACK').catch(() => {});
        client.release();
      }
    });

    it('Trigger trg_protect_profile_immutable_fields prevents changing email address', async () => {
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        await client.query('SET LOCAL ROLE authenticated');
        await client.query(
          `SELECT set_config('request.jwt.claims', $1, true)`,
          [JSON.stringify({ sub: TEST_AUTH_ID, email: TEST_EMAIL, role: 'authenticated' })]
        );

        let threwError = false;
        try {
          await client.query(
            `UPDATE public.profiles 
             SET email = 'hacked@kalvilearn.test' 
             WHERE id = $1`,
            [TEST_USER_ID]
          );
        } catch (err) {
          threwError = true;
          assert.match(err.message, /email addresses cannot be modified/i);
        }
        assert.strictEqual(threwError, true, 'Trigger must reject email modification');
      } finally {
        await client.query('ROLLBACK').catch(() => {});
        client.release();
      }
    });

    it('Trigger trg_protect_profile_immutable_fields prevents changing account status (is_active)', async () => {
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        await client.query('SET LOCAL ROLE authenticated');
        await client.query(
          `SELECT set_config('request.jwt.claims', $1, true)`,
          [JSON.stringify({ sub: TEST_AUTH_ID, email: TEST_EMAIL, role: 'authenticated' })]
        );

        let threwError = false;
        try {
          await client.query(
            `UPDATE public.profiles 
             SET is_active = false 
             WHERE id = $1`,
            [TEST_USER_ID]
          );
        } catch (err) {
          threwError = true;
          assert.match(err.message, /cannot modify your account status/i);
        }
        assert.strictEqual(threwError, true, 'Trigger must reject is_active modification');
      } finally {
        await client.query('ROLLBACK').catch(() => {});
        client.release();
      }
    });
  });
});
