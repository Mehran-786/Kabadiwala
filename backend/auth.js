// auth.js (Mehran): passwords, session cookies, roles, register and login.
import crypto from 'node:crypto';
import express from 'express';
import expressValidator from 'express-validator';
import { User, RefreshToken, one, fail, validate, scalar, send } from './db.js';

const { body } = expressValidator;
const ACCESS_SECONDS = 3600;                 // kb_session: 1 hour
const REFRESH_MS = 30 * 24 * 3600 * 1000;    // kb_refresh: 30 days
const TOKEN_FORMAT = /^[0-9a-f]{64}$/i;

// ---------- passwords (scrypt with a random salt) ----------
function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  return `${salt}:${crypto.scryptSync(password, salt, 64).toString('hex')}`;
}

function passwordMatches(password, stored) {
  const [salt, hash] = stored.split(':');
  const expected = Buffer.from(hash, 'hex');
  const given = crypto.scryptSync(password, salt, 64);
  return given.length === expected.length && crypto.timingSafeEqual(given, expected);
}

// ---------- access token: data + HMAC signature ----------
const sign = (text, secret) => crypto.createHmac('sha256', secret).update(text).digest('base64url');

function readAccessToken(token, secret) {
  const [data, signature] = String(token || '').split('.');
  if (!signature) return null;
  const a = Buffer.from(signature);
  const b = Buffer.from(sign(data, secret));
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  const payload = JSON.parse(Buffer.from(data, 'base64url').toString('utf8'));
  return payload.exp > Date.now() / 1000 ? payload : null;
}

// ---------- cookies (httpOnly: page scripts cannot read them) ----------
const cookieOptions = (req) => ({ httpOnly: true, secure: req.app.get('config').cookieSecure, sameSite: 'lax', path: '/' });
const newRefreshToken = () => crypto.randomBytes(32).toString('hex');

async function saveRefreshToken(token, userId, familyId) {
  await RefreshToken.create({ token, user_id: userId, family_id: familyId, expires_at: new Date(Date.now() + REFRESH_MS) });
}

function setCookies(req, res, user, refreshToken) {
  const { authSecret } = req.app.get('config');
  const exp = Math.floor(Date.now() / 1000) + ACCESS_SECONDS;
  const data = Buffer.from(JSON.stringify({ sub: user.id, role: user.role, exp })).toString('base64url');
  res.cookie('kb_session', `${data}.${sign(data, authSecret)}`, { ...cookieOptions(req), maxAge: ACCESS_SECONDS * 1000 });
  res.cookie('kb_refresh', refreshToken, { ...cookieOptions(req), maxAge: REFRESH_MS });
}

function clearCookies(req, res) {
  res.clearCookie('kb_session', cookieOptions(req));
  res.clearCookie('kb_refresh', cookieOptions(req));
}

async function startSession(req, res, user) {
  const token = newRefreshToken();
  await saveRefreshToken(token, user.id, crypto.randomUUID());
  setCookies(req, res, user, token);
}

// A refresh token works once. Using an old one again means it was stolen,
// so the whole "family" of tokens is cancelled.
async function rotateRefreshToken(token) {
  if (!TOKEN_FORMAT.test(token)) return null;
  const saved = await one(RefreshToken, { token });
  if (!saved || saved.revoked_at || saved.expires_at <= new Date()) return null;
  const next = newRefreshToken();
  const claimed = await RefreshToken.findOneAndUpdate(
    { token, used_at: null }, { $set: { used_at: new Date(), replacing_token: next } },
  );
  if (claimed) {
    await saveRefreshToken(next, saved.user_id, saved.family_id);
    return { userId: saved.user_id, token: next };
  }
  // Already used. Two tabs refreshing together get 10 seconds of grace.
  const used = await one(RefreshToken, { token });
  if (Date.now() - used.used_at.getTime() <= 10000) return { userId: used.user_id, token: used.replacing_token };
  await RefreshToken.updateMany({ family_id: used.family_id }, { $set: { revoked_at: new Date() } });
  return null;
}

// ---------- users ----------
export async function createUser(email, password, info) {
  const clean = email.trim().toLowerCase();
  if (await one(User, { email: clean })) throw fail('User already registered', 409);
  const role = ['business', 'collector'].includes(info.role) ? info.role : 'household';
  const user = {
    id: crypto.randomUUID(),
    email: clean,
    password_hash: hashPassword(password),
    full_name: info.full_name || '',
    phone: info.phone || '',
    role,
    // Households can start at once; businesses and collectors wait for an admin.
    verification_status: role === 'household' ? 'approved' : 'pending',
    business_name: role === 'business' ? info.business_name ?? '' : null,
    business_type: role === 'business' ? info.business_type ?? '' : null,
  };
  await User.create(user);
  return user;
}

// Makes sure an admin account exists. A new account gets this password; an existing
// account keeps its own password and is only made an admin. Safe to run many times.
export async function ensureAdmin(email, password, name = 'Administrator') {
  if (!email || String(password || '').length < 12) throw new Error('Admin password must be at least 12 characters');
  const user = await one(User, { email: email.trim().toLowerCase() }) || await createUser(email, password, { full_name: name });
  await User.updateOne({ id: user.id }, { $set: { role: 'admin', verification_status: 'approved' } });
}

export async function profileOf(userId) {
  const user = await one(User, { id: userId });
  if (!user) return null;
  const { password_hash, created_at, ...profile } = user;
  return profile;
}

// ---------- middleware ----------
// Sets req.user from the cookies; never blocks the request.
export async function loadUser(req, res, next) {
  req.user = null;
  let userId = readAccessToken(req.cookies.kb_session, req.app.get('config').authSecret)?.sub;
  const refresh = req.cookies.kb_refresh;
  if (!userId && refresh) {
    const rotated = await rotateRefreshToken(String(refresh));
    if (rotated) {
      userId = rotated.userId;
      setCookies(req, res, await one(User, { id: userId }), rotated.token);
    } else {
      clearCookies(req, res);
    }
  }
  if (userId) req.user = await profileOf(userId);
  next();
}

// requireRole('admin') or requireRole('household', 'business'). No roles = any logged-in user.
export function requireRole(...roles) {
  return (req, res, next) => {
    if (!req.user) return res.status(401).json({ ok: false, error: 'Please log in' });
    if (roles.length && !roles.includes(req.user.role)) {
      return res.status(403).json({ ok: false, error: 'You do not have access to this' });
    }
    return next();
  };
}

// ---------- routes (/api/auth/...) ----------
const router = express.Router();
const text = (field, message) => body(field).isString().withMessage(message).bail();
const emailRule = () => text('email', 'Enter a valid email').trim().isEmail().withMessage('Enter a valid email')
  .normalizeEmail({ gmail_remove_dots: false });
const passwordMessage = 'Password must be at least 8 characters (at most 72)';

router.post('/register',
  emailRule(),
  text('password', passwordMessage).isLength({ min: 8, max: 72 }).withMessage(passwordMessage),
  text('full_name', 'Enter your full name').trim().isLength({ min: 2, max: 80 }).withMessage('Enter your full name'),
  body('phone').optional({ values: 'falsy' }).isString().withMessage('Enter a valid phone number').bail()
    .trim().matches(/^[0-9+\- ]{7,20}$/).withMessage('Enter a valid phone number'),
  text('role', 'Choose household, business or collector')
    .isIn(['household', 'business', 'collector']).withMessage('Choose household, business or collector'),
  body('business_name').if(body('role').equals('business'))
    .isString().withMessage('Enter the business name').bail()
    .trim().isLength({ min: 2, max: 120 }).withMessage('Enter the business name'),
  body('business_type').optional().custom(scalar).bail().isString().trim().isLength({ max: 60 }),
  validate,
  async (req, res) => {
    const user = await createUser(req.body.email, req.body.password, req.body);
    await startSession(req, res, user);
    send(res, await profileOf(user.id), 201);
  });

router.post('/login',
  emailRule(),
  text('password', 'Enter your password').notEmpty().withMessage('Enter your password')
    .isLength({ max: 1024 }).withMessage('Password is too long'),
  validate,
  async (req, res) => {
    const user = await one(User, { email: req.body.email.toLowerCase() });
    // Hash even for unknown emails, so timing does not reveal who is registered.
    const ok = passwordMatches(req.body.password, user?.password_hash || 'dummy:00');
    if (!user || !ok) return res.status(401).json({ ok: false, error: 'Wrong email or password' });
    await startSession(req, res, user);
    return send(res, await profileOf(user.id));
  });

router.post('/logout', async (req, res) => {
  const token = String(req.cookies.kb_refresh || '');
  if (TOKEN_FORMAT.test(token)) await RefreshToken.updateOne({ token }, { $set: { revoked_at: new Date() } });
  clearCookies(req, res);
  send(res, null);
});

// ?optional=1 answers null for guests instead of an error.
router.get('/me',
  (req, res, next) => (!req.user && req.query.optional ? send(res, null) : requireRole()(req, res, next)),
  (req, res) => send(res, req.user));

export default router;
