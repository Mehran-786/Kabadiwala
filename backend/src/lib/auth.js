// auth.js: self-contained password hashing (scrypt) and HMAC-signed session tokens.
import crypto from 'node:crypto';

const ACCESS_TTL_SEC = 3600;
const REFRESH_TTL_MS = 30 * 24 * 3600 * 1000;
const ALLOWED_SIGNUP_ROLES = new Set(['household', 'business', 'collector']);
const REFRESH_CHARSET = /^[0-9a-f]{64}$/i;

function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${hash}`;
}

function verifyPassword(password, stored) {
  if (!stored || !stored.includes(':')) return false;
  const [salt, expectedHex] = stored.split(':');
  const derived = crypto.scryptSync(password, salt, 64);
  const expected = Buffer.from(expectedHex, 'hex');
  return derived.length === expected.length && crypto.timingSafeEqual(derived, expected);
}

function signToken(payload, secret) {
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const sig = crypto.createHmac('sha256', secret).update(body).digest('base64url');
  return `${body}.${sig}`;
}

function verifyToken(token, secret) {
  if (!token || typeof token !== 'string') return null;
  const dot = token.indexOf('.');
  if (dot === -1) return null;
  const body = token.slice(0, dot);
  const sig = token.slice(dot + 1);
  const expected = crypto.createHmac('sha256', secret).update(body).digest('base64url');
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  try {
    const data = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
    if (!data.exp || data.exp <= Math.floor(Date.now() / 1000)) return null;
    return data;
  } catch {
    return null;
  }
}

function authError(message, status = 400) {
  return Object.assign(new Error(message), { status });
}

function createAuthClient(repos, secret) {
  const expiredTokens = new Set();

  async function createSession(user, refreshTokenOverride = null, familyId = null) {
    const exp = Math.floor(Date.now() / 1000) + ACCESS_TTL_SEC;
    const access_token = signToken({ sub: user.id, role: user.role, exp, jti: crypto.randomBytes(8).toString('hex') }, secret);
    const refresh_token = refreshTokenOverride || crypto.randomBytes(32).toString('hex');
    const family = familyId || crypto.randomUUID();
    if (!refreshTokenOverride) {
    await repos.refreshTokens.create({
      token: refresh_token,
      user_id: user.id,
      family_id: family,
      expires_at: new Date(Date.now() + REFRESH_TTL_MS),
    });
    }
    return {
      access_token,
      refresh_token,
      token_type: 'bearer',
      expires_in: ACCESS_TTL_SEC,
      user: { id: user.id, email: user.email, role: user.role },
    };
  }

  async function insertUser(email, password, metadata = {}) {
    const cleanEmail = String(email || '').trim().toLowerCase();
    if (!cleanEmail || !password || String(password).length < 6) {
      throw authError('Password should be at least 6 characters', 422);
    }
    const existing = await repos.users.findByEmail(cleanEmail);
    if (existing) throw authError('User already registered', 409);

    const requestedRole = metadata.role;
    const role = ALLOWED_SIGNUP_ROLES.has(requestedRole) ? requestedRole : 'household';
    const verification_status = role === 'household' ? 'approved' : 'pending';

    return repos.users.create({
      id: crypto.randomUUID(),
      email: cleanEmail,
      password_hash: hashPassword(password),
      full_name: metadata.full_name || '',
      phone: metadata.phone || '',
      role,
      verification_status,
      business_name: role === 'business' ? (metadata.business_name ?? '') : null,
      business_type: role === 'business' ? (metadata.business_type ?? '') : null,
      min_pickup_kg: 0,
      created_at: new Date(),
    });
  }

  return {
    async signUp(email, password, metadata = {}) {
      const user = await insertUser(email, password, metadata);
      return createSession(user);
    },

    async signIn(email, password) {
      const cleanEmail = String(email || '').trim().toLowerCase();
      const user = await repos.users.findByEmail(cleanEmail);
      let passwordMatches = false;
      if (user) {
        passwordMatches = verifyPassword(String(password || ''), user.password_hash);
      } else {
        crypto.scryptSync(String(password || ''), 'timing-dummy-salt', 64);
      }
      if (!user || !passwordMatches) {
        throw authError('Invalid login credentials', 400);
      }
      return createSession(user);
    },

    async refresh(refreshToken) {
      if (typeof refreshToken !== 'string' || !REFRESH_CHARSET.test(refreshToken)) {
        throw authError('Invalid Refresh Token', 400);
      }
      const replacementToken = crypto.randomBytes(32).toString('hex');
      const hit = await repos.refreshTokens.consume(refreshToken, replacementToken);
      if (!hit) throw authError('Invalid Refresh Token', 400);
      if (hit.reused) throw authError('Refresh token reuse detected', 401);
      const effectiveRefresh = hit.rotating ? hit.replacement_token : replacementToken;
      const user = await repos.users.findById(hit.user_id);
      if (!user) throw authError('Invalid Refresh Token', 400);
      return createSession(user, effectiveRefresh, hit.family_id);
    },

    async getUser(accessToken) {
      if (expiredTokens.has(accessToken)) throw authError('Invalid JWT', 401);
      const data = verifyToken(accessToken, secret);
      if (!data || !data.sub) throw authError('Invalid JWT', 401);
      const user = await repos.users.findById(data.sub);
      if (!user) throw authError('Invalid JWT', 401);
      return { id: user.id, email: user.email, role: user.role };
    },

    async revokeRefreshToken(refreshToken) {
      if (typeof refreshToken !== 'string' || !REFRESH_CHARSET.test(refreshToken)) return false;
      return repos.refreshTokens.revokeToken(refreshToken);
    },

    async adminCreateUser(email, password, metadata = {}) {
      const user = await insertUser(email, password, metadata);
      return { id: user.id, email: user.email, role: user.role };
    },

    // Used by tests to simulate an expired access token.
    expireToken(token) {
      expiredTokens.add(token);
    },
  };
}

export { createAuthClient };
