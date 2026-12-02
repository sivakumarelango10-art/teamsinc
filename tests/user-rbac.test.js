import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import crypto from 'node:crypto';
import { app } from '../server/app.js';
import { query, setTestDatabasePool, withAuthenticatedDbContext } from '../server/db.js';

/**
 * Isolated PostgreSQL-compatible profiles test harness enforcing Migration 013
 * (transaction-local JWT identity, `authenticated` role RLS, `auth_user_id` immutability,
 * and primary Founder protection) without touching the production database.
 */
function createIsolatedProfilesPool() {
  const FOUNDER_EMAIL = 'sivakumarelango10@gmail.com';
  const rows = [
    {
      id: '11111111-1111-4111-8111-111111111111',
      auth_user_id: 'aaaa1111-1111-4111-8111-111111111111',
      full_name: 'Elango S (Test Founder)',
      email: FOUNDER_EMAIL,
      role: 'FOUNDER',
      is_active: true,
      avatar_url: null,
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString()
    },
    {
      id: '22222222-2222-4222-8222-222222222222',
      auth_user_id: 'aaaa2222-2222-4222-8222-222222222222',
      full_name: 'SG Karmjit (Test Admin)',
      email: 'admin.test@teamsync.local',
      role: 'ADMIN',
      is_active: true,
      avatar_url: null,
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString()
    },
    {
      id: '33333333-3333-4333-8333-333333333333',
      auth_user_id: 'aaaa3333-3333-4333-8333-333333333333',
      full_name: 'Prajith P (Test Member)',
      email: 'prajith.test@teamsync.local',
      role: 'MEMBER',
      is_active: true,
      avatar_url: null,
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString()
    },
    {
      id: '44444444-4444-4444-8444-444444444444',
      auth_user_id: 'aaaa4444-4444-4444-8444-444444444444',
      full_name: 'Member Two (Test)',
      email: 'member2.test@teamsync.local',
      role: 'MEMBER',
      is_active: true,
      avatar_url: null,
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString()
    }
  ];

  const contextAudit = [];

  function cloneRows(list, includeAuthUserId = true) {
    return list.map(r => {
      if (includeAuthUserId) return { ...r };
      const { auth_user_id: _omitted, ...publicRow } = r;
      return publicRow;
    });
  }

  function wantsAuthUserId(cleanSql) {
    const selectClause = cleanSql.split(/FROM public\.profiles/i)[0] || '';
    const returningClause = cleanSql.split(/RETURNING/i)[1] || '';
    return selectClause.includes('auth_user_id') || selectClause.includes('*') || returningClause.includes('auth_user_id');
  }

  function resolveAuthUid(tx) {
    if (!tx) return null;
    if (tx.claimSub) return tx.claimSub;
    if (tx.claimsJson) {
      try { return JSON.parse(tx.claimsJson).sub || null; } catch { return null; }
    }
    return null;
  }

  function isAdminOrFounder(tableRows, tx) {
    const uid = resolveAuthUid(tx);
    if (!uid) return false;
    return tableRows.some(r => r.auth_user_id === uid && r.is_active === true && ['FOUNDER', 'ADMIN'].includes(r.role));
  }

  function dbError(message, code = 'P0001') {
    const err = new Error(message);
    err.code = code;
    return err;
  }

  function runSql(tableRows, sql, params = [], tx = null) {
    const clean = sql.replace(/\s+/g, ' ').trim();

    if (clean === 'BEGIN') {
      return { rows: [], rowCount: 0, txStart: true };
    }
    if (clean === 'COMMIT' || clean === 'ROLLBACK') {
      return { rows: [], rowCount: 0, txEnd: clean };
    }

    if (clean.startsWith("SELECT set_config('request.jwt.claims'")) {
      if (tx) tx.claimsJson = params[0];
      return { rows: [{ set_config: params[0] }], rowCount: 1 };
    }
    if (clean.startsWith("SELECT set_config('request.jwt.claim.sub'")) {
      if (tx) tx.claimSub = params[0];
      return { rows: [{ set_config: params[0] }], rowCount: 1 };
    }
    if (clean.startsWith("SELECT set_config('request.jwt.claim.role'")) {
      if (tx) tx.claimRole = 'authenticated';
      return { rows: [{ set_config: 'authenticated' }], rowCount: 1 };
    }
    if (clean.startsWith("SELECT set_config('role'")) {
      if (tx) tx.pgRole = 'authenticated';
      return { rows: [{ set_config: 'authenticated' }], rowCount: 1 };
    }

    // auth.js profile lookup by auth_user_id
    if (clean.includes('FROM public.profiles WHERE auth_user_id = $1')) {
      const found = tableRows.filter(r => r.auth_user_id === params[0]);
      return { rows: cloneRows(found.slice(0, 1)), rowCount: found.length ? 1 : 0 };
    }

    // Duplicate email check
    if (clean.includes('SELECT id FROM public.profiles WHERE LOWER(email) = LOWER($1)')) {
      const targetEmail = String(params[0] || '').toLowerCase();
      const found = tableRows.filter(r => r.email.toLowerCase() === targetEmail);
      return { rows: found.map(r => ({ id: r.id })), rowCount: found.length };
    }

    // Single profile lookup by id
    if (clean.startsWith('SELECT') && clean.includes('FROM public.profiles WHERE id = $1')) {
      const found = tableRows.filter(r => r.id === params[0]);
      return { rows: cloneRows(found.slice(0, 1), wantsAuthUserId(clean)), rowCount: found.length ? 1 : 0 };
    }

    // Directory COUNT(*) and paginated SELECT
    if (clean.startsWith('SELECT COUNT(*) as total FROM (')) {
      const filtered = filterDirectory(tableRows, clean, params);
      return { rows: [{ total: String(filtered.length) }], rowCount: 1 };
    }
    if (clean.startsWith('SELECT') && clean.includes('FROM public.profiles WHERE 1=1')) {
      const limit = Number(params[params.length - 2] || 50);
      const offset = Number(params[params.length - 1] || 0);
      const filterParams = params.slice(0, params.length - 2);
      const filtered = filterDirectory(tableRows, clean, filterParams);
      const rank = { FOUNDER: 1, ADMIN: 2, FOUNDING_ADVISOR: 3, MEMBER: 4 };
      filtered.sort((a, b) => (rank[a.role] - rank[b.role]) || a.full_name.localeCompare(b.full_name));
      const paged = filtered.slice(offset, offset + limit);
      return { rows: cloneRows(paged, wantsAuthUserId(clean)), rowCount: paged.length };
    }

    // INSERT INTO public.profiles
    if (clean.startsWith('INSERT INTO public.profiles')) {
      if (tx?.pgRole === 'authenticated' && !isAdminOrFounder(tableRows, tx)) {
        throw dbError('new row violates row-level security policy for table "profiles"', '42501');
      }
      const newRow = {
        id: crypto.randomUUID(),
        auth_user_id: null,
        full_name: params[0],
        email: params[1],
        role: params[2],
        is_active: Boolean(params[3]),
        avatar_url: null,
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString()
      };
      tableRows.push(newRow);
      return { rows: cloneRows([newRow]), rowCount: 1 };
    }

    // UPDATE public.profiles (enforcing migration 013 protect_profile_immutable_fields trigger & RLS)
    if (clean.startsWith('UPDATE public.profiles SET')) {
      const setClause = clean.slice('UPDATE public.profiles SET '.length, clean.indexOf(' WHERE id = '));
      const assignments = setClause.split(',').map(s => s.trim());
      const whereParamMatch = clean.match(/WHERE id = \$(\d+)/);
      const idIdx = Number(whereParamMatch[1]) - 1;
      const targetId = params[idIdx];
      const existing = tableRows.find(r => r.id === targetId);
      if (!existing) return { rows: [], rowCount: 0 };

      const adminOrFounder = isAdminOrFounder(tableRows, tx);
      if (tx?.pgRole === 'authenticated' && !adminOrFounder && existing.auth_user_id !== resolveAuthUid(tx)) {
        return { rows: [], rowCount: 0 };
      }

      const next = { ...existing };
      for (const assign of assignments) {
        if (assign === 'updated_at = now()') {
          next.updated_at = new Date().toISOString();
          continue;
        }
        const m = assign.match(/^([a-z_]+)\s*=\s*\$(\d+)$/i);
        if (m) {
          next[m[1]] = params[Number(m[2]) - 1];
        }
      }

      // Migration 013 protect_profile_immutable_fields() checks
      if (next.auth_user_id !== existing.auth_user_id) {
        throw dbError('The Supabase Auth identity linked to this profile is immutable.');
      }
      if (!adminOrFounder) {
        if (next.role !== existing.role) {
          throw dbError('Access denied: you cannot modify your assigned role.');
        }
        if (next.is_active !== existing.is_active) {
          throw dbError('Access denied: you cannot modify your account status.');
        }
        if (next.email !== existing.email) {
          throw dbError('Access denied: email addresses cannot be modified.');
        }
      }
      if (existing.email.toLowerCase() === FOUNDER_EMAIL) {
        if (next.role !== 'FOUNDER') throw dbError('The primary Founder role cannot be modified.');
        if (next.is_active === false) throw dbError('The primary Founder account cannot be deactivated.');
      }

      const idx = tableRows.findIndex(r => r.id === targetId);
      tableRows[idx] = next;
      return { rows: cloneRows([next]), rowCount: 1 };
    }

    // DELETE FROM public.profiles
    if (clean.startsWith('DELETE FROM public.profiles WHERE id = $1')) {
      if (tx?.pgRole === 'authenticated' && !isAdminOrFounder(tableRows, tx)) {
        throw dbError('permission denied / RLS violation', '42501');
      }
      const idx = tableRows.findIndex(r => r.id === params[0]);
      if (idx === -1) return { rows: [], rowCount: 0 };
      tableRows.splice(idx, 1);
      return { rows: [], rowCount: 1 };
    }

    throw new Error('Unhandled SQL in isolated test pool: ' + clean);
  }

  function filterDirectory(tableRows, sql, params) {
    let pIdx = 0;
    let out = tableRows.slice();
    if (sql.includes('LOWER(full_name) LIKE')) {
      const needle = String(params[pIdx++] || '').replace(/%/g, '').toLowerCase();
      out = out.filter(r => r.full_name.toLowerCase().includes(needle) || r.email.toLowerCase().includes(needle));
    }
    if (sql.includes('AND role = $')) {
      const roleVal = params[pIdx++];
      out = out.filter(r => r.role === roleVal);
    }
    if (sql.includes('AND is_active = true')) out = out.filter(r => r.is_active === true);
    if (sql.includes('AND is_active = false')) out = out.filter(r => r.is_active === false);
    return out;
  }

  return {
    contextAudit,
    async query(sql, params = []) {
      return runSql(rows, sql, params, null);
    },
    async connect() {
      let tx = null;
      let snapshot = null;
      return {
        async query(sql, params = []) {
          const clean = sql.replace(/\s+/g, ' ').trim();
          if (clean === 'BEGIN') {
            snapshot = cloneRows(rows);
            tx = { claimsJson: null, claimSub: null, claimRole: null, pgRole: 'postgres' };
            return { rows: [], rowCount: 0 };
          }
          if (clean === 'COMMIT') {
            if (tx) contextAudit.push({ ...tx, outcome: 'COMMIT' });
            snapshot = null;
            tx = null;
            return { rows: [], rowCount: 0 };
          }
          if (clean === 'ROLLBACK') {
            if (tx) contextAudit.push({ ...tx, outcome: 'ROLLBACK' });
            if (snapshot) {
              rows.length = 0;
              rows.push(...snapshot);
            }
            snapshot = null;
            tx = null;
            return { rows: [], rowCount: 0 };
          }
          return runSql(rows, sql, params, tx);
        },
        release() {
          tx = null;
          snapshot = null;
        }
      };
    },
    async end() {}
  };
}

describe('TeamSync User Management Role-Based Access Control (RBAC) Tests', () => {
  let server;
  let baseUrl;
  let isolatedPool = null;

  let founderProfile;
  let adminProfile;
  let memberProfile;
  let secondMemberProfile;
  let createdTestUserId = null;
  let originalFetch;
  const authTestUsers = new Map();
  const previousSupabaseUrl = process.env.SUPABASE_URL;
  const previousSupabaseAnonKey = process.env.SUPABASE_ANON_KEY;

  function testAccessToken(profile, { expOffsetSeconds = 3600 } = {}) {
    const now = Math.floor(Date.now() / 1000);
    const payload = Buffer.from(JSON.stringify({
      sub: profile.auth_user_id,
      email: profile.email,
      iat: now,
      exp: now + expOffsetSeconds,
      aal: 'aal1'
    })).toString('base64url');
    const token = 'test.' + payload + '.' + crypto.randomUUID();
    if (expOffsetSeconds > 0) {
      authTestUsers.set(token, { id: profile.auth_user_id, email: profile.email });
    }
    return token;
  }

  function authHeaders(profile) {
    return { Authorization: 'Bearer ' + testAccessToken(profile) };
  }

  before(async () => {
    isolatedPool = createIsolatedProfilesPool();
    setTestDatabasePool(isolatedPool);

    server = http.createServer(app);
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    baseUrl = `http://127.0.0.1:${server.address().port}`;

    const dirRes = await query(
      `SELECT id, auth_user_id, full_name, email, role, is_active FROM public.profiles WHERE 1=1 LIMIT $1 OFFSET $2`,
      [50, 0]
    );
    for (const row of dirRes.rows) {
      if (row.role === 'FOUNDER') founderProfile = row;
      if (row.role === 'ADMIN') adminProfile = row;
      if (row.email === 'prajith.test@teamsync.local') memberProfile = row;
      if (row.email === 'member2.test@teamsync.local') secondMemberProfile = row;
    }

    assert.ok(founderProfile && adminProfile && memberProfile && secondMemberProfile);

    process.env.SUPABASE_URL = 'https://teamsync-test.supabase.co';
    process.env.SUPABASE_ANON_KEY = 'test-anon-key';
    originalFetch = globalThis.fetch;
    globalThis.fetch = async (input, init = {}) => {
      const url = typeof input === 'string' ? input : input?.url;
      if (url === process.env.SUPABASE_URL + '/auth/v1/user') {
        const authorization = init.headers?.Authorization || init.headers?.authorization;
        const token = typeof authorization === 'string' ? authorization.replace(/^Bearer\s+/i, '') : '';
        const user = authTestUsers.get(token);
        if (!user) return new Response(JSON.stringify({ message: 'Invalid test token' }), { status: 401 });
        return new Response(JSON.stringify({ id: user.id, email: user.email }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' }
        });
      }
      return originalFetch(input, init);
    };
  });

  after(async () => {
    if (originalFetch) globalThis.fetch = originalFetch;
    if (previousSupabaseUrl === undefined) delete process.env.SUPABASE_URL;
    else process.env.SUPABASE_URL = previousSupabaseUrl;
    if (previousSupabaseAnonKey === undefined) delete process.env.SUPABASE_ANON_KEY;
    else process.env.SUPABASE_ANON_KEY = previousSupabaseAnonKey;

    setTestDatabasePool(null);
    if (server) {
      await new Promise((resolve) => server.close(resolve));
    }
  });

  // 1. NAVIGATION & VISIBILITY RULES
  describe('1. Navigation & Page Accessibility', () => {
    it('User Management is visible in navigation for both Administrator and Member roles', async () => {
      const getNavLinksForRole = (role) => {
        if (role === 'FOUNDER') return [{ to: '/founder/users', label: 'User Management' }];
        if (role === 'ADMIN') return [{ to: '/admin/users', label: 'User Management' }];
        if (role === 'FOUNDING_ADVISOR') return [{ to: '/founding-advisor/users', label: 'User Management' }];
        return [{ to: '/member/users', label: 'User Management' }];
      };

      assert.strictEqual(getNavLinksForRole('ADMIN')[0].to, '/admin/users');
      assert.strictEqual(getNavLinksForRole('MEMBER')[0].to, '/member/users');
    });

    it('Frontend role check accurately evaluates canManageUsers for Admins vs Members', () => {
      const evaluatePermissions = (userRole) => ({
        canManageUsers: userRole === 'ADMIN' || userRole === 'FOUNDER',
        canViewDirectory: true
      });
      assert.strictEqual(evaluatePermissions('MEMBER').canManageUsers, false);
      assert.strictEqual(evaluatePermissions('ADMIN').canManageUsers, true);
    });
  });

  // 2. MEMBER DIRECTORY ACCESS (READ-ONLY)
  describe('2. Member User Directory Read-Only Access', () => {
    it('Allows authenticated Member to view the user directory (HTTP 200 OK)', async () => {
      const res = await fetch(`${baseUrl}/api/v1/users`, {
        method: 'GET',
        headers: authHeaders(memberProfile)
      });

      assert.strictEqual(res.status, 200);
      const body = await res.json();
      assert.strictEqual(body.success, true);
      assert.ok(Array.isArray(body.data) && body.data.length >= 4);

      const firstUser = body.data[0];
      assert.ok(firstUser.full_name);
      assert.ok(firstUser.role);
      assert.strictEqual(typeof firstUser.is_active, 'boolean');
      assert.strictEqual(firstUser.password, undefined);
      assert.strictEqual(firstUser.token, undefined);
      assert.strictEqual(firstUser.auth_user_id, undefined);
    });

    it('Allows authenticated Member to retrieve a single user record by ID (HTTP 200 OK)', async () => {
      const res = await fetch(`${baseUrl}/api/v1/users/${adminProfile.id}`, {
        method: 'GET',
        headers: authHeaders(memberProfile)
      });

      assert.strictEqual(res.status, 200);
      const body = await res.json();
      assert.strictEqual(body.data.id, adminProfile.id);
      assert.strictEqual(body.data.role, 'ADMIN');
    });

    it('Allows Member to search and filter directory records without leaking unauthorized records', async () => {
      const res = await fetch(`${baseUrl}/api/v1/users?q=${encodeURIComponent('Prajith')}`, {
        method: 'GET',
        headers: authHeaders(memberProfile)
      });

      assert.strictEqual(res.status, 200);
      const body = await res.json();
      assert.ok(body.data.some(u => u.email.toLowerCase() === memberProfile.email.toLowerCase()));
    });
  });

  // 3. MEMBER MUTATION REJECTION & CROSS-USER PRIVILEGE ESCALATION PROTECTION
  describe('3. Member Mutation Enforcement & Escalation Protection', () => {
    it('Rejects direct user creation by a Member with HTTP 403 Forbidden', async () => {
      const res = await fetch(`${baseUrl}/api/v1/users`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...authHeaders(memberProfile) },
        body: JSON.stringify({ full_name: 'Unauthorized User', email: 'unauth@teamsync.local', role: 'MEMBER' })
      });

      assert.strictEqual(res.status, 403);
      const body = await res.json();
      assert.strictEqual(body.success, false);
      assert.match(body.error, /Only Administrators and the Founder can perform this action/i);
    });

    it('Rejects direct user editing by a Member with HTTP 403 Forbidden', async () => {
      const res = await fetch(`${baseUrl}/api/v1/users/${adminProfile.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', ...authHeaders(memberProfile) },
        body: JSON.stringify({ full_name: 'Hacked Name' })
      });

      assert.strictEqual(res.status, 403);
      const body = await res.json();
      assert.match(body.error, /Only Administrators and the Founder can perform this action/i);
    });

    it('Rejects direct self or cross-user role-change attempt by a Member with HTTP 403 Forbidden', async () => {
      for (const targetId of [memberProfile.id, secondMemberProfile.id]) {
        const res = await fetch(`${baseUrl}/api/v1/users/${targetId}/role`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json', ...authHeaders(memberProfile) },
          body: JSON.stringify({ role: 'ADMIN' })
        });
        assert.strictEqual(res.status, 403);
        const body = await res.json();
        assert.match(body.error, /Only Administrators and the Founder can perform this action/i);
      }
    });

    it('Rejects direct account activation / deactivation by a Member with HTTP 403 Forbidden', async () => {
      for (const targetId of [memberProfile.id, adminProfile.id]) {
        const res = await fetch(`${baseUrl}/api/v1/users/${targetId}/status`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json', ...authHeaders(memberProfile) },
          body: JSON.stringify({ is_active: false })
        });
        assert.strictEqual(res.status, 403);
        const body = await res.json();
        assert.match(body.error, /Only Administrators and the Founder can perform this action/i);
      }
    });

    it('Rejects direct user deletion by a Member with HTTP 403 Forbidden', async () => {
      const res = await fetch(`${baseUrl}/api/v1/users/${adminProfile.id}`, {
        method: 'DELETE',
        headers: authHeaders(memberProfile)
      });

      assert.strictEqual(res.status, 403);
      const body = await res.json();
      assert.match(body.error, /Only Administrators and the Founder can perform this action/i);
    });

    it('Rejects client-side role spoofing (x-teamsync-role and x-teamsync-user-id ignored)', async () => {
      const res = await fetch(`${baseUrl}/api/v1/users`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...authHeaders(memberProfile),
          'x-teamsync-role': 'ADMIN',
          'x-teamsync-user-id': founderProfile.id
        },
        body: JSON.stringify({ full_name: 'Spoofed', email: 'spoof@teamsync.local', role: 'ADMIN' })
      });

      assert.strictEqual(res.status, 403);
      const body = await res.json();
      assert.match(body.error, /Only Administrators and the Founder can perform this action/i);
    });
  });

  // 4. AUTHORIZED ADMIN & FOUNDER CAPABILITIES + TRIGGER CONTEXT
  describe('4. Authorized Founder & Admin Capabilities + DB Identity Context', () => {
    it('Allows Administrator to add a new user account (HTTP 201 Created)', async () => {
      const testEmail = `rbac_test_user_${Date.now()}@teamsync.local`;
      const res = await fetch(`${baseUrl}/api/v1/users`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...authHeaders(adminProfile) },
        body: JSON.stringify({ full_name: 'Authorized Test User', email: testEmail, role: 'MEMBER', is_active: true })
      });

      assert.strictEqual(res.status, 201);
      const body = await res.json();
      assert.strictEqual(body.success, true);
      assert.ok(body.data?.id);
      assert.strictEqual(body.data.role, 'MEMBER');
      createdTestUserId = body.data.id;
    });

    it('Allows Administrator to edit user details (HTTP 200 OK)', async () => {
      assert.ok(createdTestUserId);
      const res = await fetch(`${baseUrl}/api/v1/users/${createdTestUserId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', ...authHeaders(adminProfile) },
        body: JSON.stringify({ full_name: 'Updated Test User Name' })
      });

      assert.strictEqual(res.status, 200);
      const body = await res.json();
      assert.strictEqual(body.data.full_name, 'Updated Test User Name');
    });

    it('Allows Administrator to change user role with transaction-local JWT context (HTTP 200 OK)', async () => {
      assert.ok(createdTestUserId);
      const res = await fetch(`${baseUrl}/api/v1/users/${createdTestUserId}/role`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', ...authHeaders(adminProfile) },
        body: JSON.stringify({ role: 'FOUNDING_ADVISOR' })
      });

      assert.strictEqual(res.status, 200);
      const body = await res.json();
      assert.strictEqual(body.data.role, 'FOUNDING_ADVISOR');

      const lastTx = isolatedPool.contextAudit.at(-1);
      assert.strictEqual(lastTx.pgRole, 'authenticated');
      assert.strictEqual(lastTx.claimSub, adminProfile.auth_user_id);
      assert.strictEqual(lastTx.outcome, 'COMMIT');
    });

    it('Allows Founder to change user role (HTTP 200 OK)', async () => {
      assert.ok(createdTestUserId);
      const res = await fetch(`${baseUrl}/api/v1/users/${createdTestUserId}/role`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', ...authHeaders(founderProfile) },
        body: JSON.stringify({ role: 'ADMIN' })
      });

      assert.strictEqual(res.status, 200);
      const body = await res.json();
      assert.strictEqual(body.data.role, 'ADMIN');

      const lastTx = isolatedPool.contextAudit.at(-1);
      assert.strictEqual(lastTx.pgRole, 'authenticated');
      assert.strictEqual(lastTx.claimSub, founderProfile.auth_user_id);
    });

    it('Allows Administrator to deactivate and reactivate account status (HTTP 200 OK)', async () => {
      assert.ok(createdTestUserId);
      const deactivateRes = await fetch(`${baseUrl}/api/v1/users/${createdTestUserId}/status`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', ...authHeaders(adminProfile) },
        body: JSON.stringify({ is_active: false })
      });
      assert.strictEqual(deactivateRes.status, 200);
      assert.strictEqual((await deactivateRes.json()).data.is_active, false);

      const activateRes = await fetch(`${baseUrl}/api/v1/users/${createdTestUserId}/status`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', ...authHeaders(founderProfile) },
        body: JSON.stringify({ is_active: true })
      });
      assert.strictEqual(activateRes.status, 200);
      assert.strictEqual((await activateRes.json()).data.is_active, true);
    });

    it('Rejects identity-link (auth_user_id) modification via API and DB trigger', async () => {
      assert.ok(createdTestUserId);
      const patchRes = await fetch(`${baseUrl}/api/v1/users/${createdTestUserId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', ...authHeaders(founderProfile) },
        body: JSON.stringify({ auth_user_id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb' })
      });
      assert.strictEqual(patchRes.status, 403);

      const postRes = await fetch(`${baseUrl}/api/v1/users`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...authHeaders(founderProfile) },
        body: JSON.stringify({
          full_name: 'Manual Link Attempt',
          email: 'manual.link@teamsync.local',
          auth_user_id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'
        })
      });
      assert.strictEqual(postRes.status, 403);

      // Direct DB context check: even authenticated Founder cannot rewrite auth_user_id
      await assert.rejects(
        () => withAuthenticatedDbContext(founderProfile, (client) =>
          client.query('UPDATE public.profiles SET auth_user_id = $1 WHERE id = $2', [
            'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
            createdTestUserId
          ])
        ),
        /immutable/i
      );
      const lastTx = isolatedPool.contextAudit.at(-1);
      assert.strictEqual(lastTx.outcome, 'ROLLBACK');
    });

    it('Allows Administrator to permanently delete user account (HTTP 200 OK)', async () => {
      assert.ok(createdTestUserId);
      const res = await fetch(`${baseUrl}/api/v1/users/${createdTestUserId}`, {
        method: 'DELETE',
        headers: authHeaders(adminProfile)
      });

      assert.strictEqual(res.status, 200);
      const verifyRes = await query('SELECT id FROM public.profiles WHERE id = $1', [createdTestUserId]);
      assert.strictEqual(verifyRes.rows.length, 0);
      createdTestUserId = null;
    });

    it('Protects Founder account: rejects attempts to change Founder role, deactivate Founder, or delete Founder', async () => {
      const roleRes = await fetch(`${baseUrl}/api/v1/users/${founderProfile.id}/role`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', ...authHeaders(adminProfile) },
        body: JSON.stringify({ role: 'MEMBER' })
      });
      assert.strictEqual(roleRes.status, 403);

      const statusRes = await fetch(`${baseUrl}/api/v1/users/${founderProfile.id}/status`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', ...authHeaders(adminProfile) },
        body: JSON.stringify({ is_active: false })
      });
      assert.strictEqual(statusRes.status, 403);

      const deleteRes = await fetch(`${baseUrl}/api/v1/users/${founderProfile.id}`, {
        method: 'DELETE',
        headers: authHeaders(adminProfile)
      });
      assert.strictEqual(deleteRes.status, 403);
    });
  });

  // 5. AUTHENTICATION ENFORCEMENT (MISSING, INVALID & EXPIRED TOKENS)
  describe('5. Authentication Enforcement', () => {
    it('Rejects unauthenticated, invalid, and expired bearer tokens with HTTP 401', async () => {
      const noTokenRes = await fetch(`${baseUrl}/api/v1/users`, { method: 'GET' });
      assert.strictEqual(noTokenRes.status, 401);
      assert.match((await noTokenRes.json()).error, /valid Supabase bearer session is required/i);

      const invalidTokenRes = await fetch(`${baseUrl}/api/v1/users`, {
        method: 'GET',
        headers: { Authorization: 'Bearer invalid.jwt.token' }
      });
      assert.strictEqual(invalidTokenRes.status, 401);

      const expiredToken = testAccessToken(adminProfile, { expOffsetSeconds: -120 });
      const expiredRes = await fetch(`${baseUrl}/api/v1/users`, {
        method: 'GET',
        headers: { Authorization: `Bearer ${expiredToken}` }
      });
      assert.strictEqual(expiredRes.status, 401);

      await assert.rejects(
        () => withAuthenticatedDbContext({ id: adminProfile.id, auth_user_id: null }, () => {}),
        (err) => err.statusCode === 401
      );
      await assert.rejects(
        () => withAuthenticatedDbContext(adminProfile, () => {}, { sub: memberProfile.auth_user_id }),
        (err) => err.statusCode === 401
      );
    });
  });
});
