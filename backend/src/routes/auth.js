// auth.js: register, login, logout and "who am I".
import express from 'express';
import expressValidator from 'express-validator';
const { body } = expressValidator;
import { validate, scalar } from '../middleware/errorHandler.js';
import { setSessionCookies, clearSessionCookies, REFRESH_COOKIE } from '../middleware/auth.js';

export default function authRoutes({ marketplace, auth, config, mw }) {
  const router = express.Router();
  const text = (field, message) => body(field).isString().withMessage(message).bail();

  router.post('/register',
    text('email', 'Enter a valid email').trim().isEmail().withMessage('Enter a valid email').normalizeEmail({ gmail_remove_dots: false }),
    text('password', 'Password must be at least 8 characters (at most 72)')
      .isLength({ min: 8, max: 72 }).withMessage('Password must be at least 8 characters (at most 72)'),
    text('full_name', 'Enter your full name').trim().isLength({ min: 2, max: 80 }).withMessage('Enter your full name'),
    body('phone').optional({ values: 'falsy' }).isString().withMessage('Enter a valid phone number').bail()
      .trim().matches(/^[0-9+\- ]{7,20}$/).withMessage('Enter a valid phone number'),
    text('role', 'Choose household, business or collector').isIn(['household', 'business', 'collector']).withMessage('Choose household, business or collector'),
    body('business_name').if(body('role').equals('business'))
      .isString().withMessage('Enter the business name').bail()
      .trim().isLength({ min: 2, max: 120 }).withMessage('Enter the business name'),
    body('business_type').optional().custom(scalar).bail().isString().trim().isLength({ max: 60 }),
    validate,
    async (req, res) => {
      const { email, password, full_name, phone, role, business_name, business_type } = req.body;
      let session;
      try {
        session = await auth.signUp(email, password, {
          full_name,
          phone: phone || '',
          role,
          business_name: role === 'business' ? business_name : undefined,
          business_type: role === 'business' ? business_type || '' : undefined,
        });
      } catch (err) {
        // Known problems (duplicate email: 409) keep their status; anything
        // else goes to the error handler so internal messages never leak.
        if (err.status >= 400 && err.status < 500) {
          return res.status(err.status === 409 ? 409 : 400).json({ ok: false, error: err.message });
        }
        throw err;
      }
      setSessionCookies(res, config, session);
      return res.status(201).json({ ok: true, data: await marketplace.getProfile(session.user.id) });
    });

  router.post('/login',
    text('email', 'Enter a valid email').trim().isEmail().withMessage('Enter a valid email').normalizeEmail({ gmail_remove_dots: false }),
    text('password', 'Enter your password').notEmpty().withMessage('Enter your password')
      .isLength({ max: 1024 }).withMessage('Password is too long'),
    validate,
    async (req, res) => {
      let session;
      try {
        session = await auth.signIn(req.body.email, req.body.password);
      } catch {
        return res.status(401).json({ ok: false, error: 'Wrong email or password' });
      }
      setSessionCookies(res, config, session);
      return res.json({ ok: true, data: await marketplace.getProfile(session.user.id) });
    });

  router.post('/logout', async (req, res) => {
    const refreshToken = req.cookies[REFRESH_COOKIE];
    if (typeof refreshToken === 'string') {
      await auth.revokeRefreshToken(refreshToken).catch(() => {});
    }
    clearSessionCookies(res, config);
    res.json({ ok: true, data: null });
  });

  // ?optional=1 answers 200 with null for guests, so public pages can ask
  // "who is logged in?" without an error in the browser console.
  router.get('/me', (req, res, next) => {
    if (!req.user && req.query.optional) return res.json({ ok: true, data: null });
    return mw.requireAuth(req, res, next);
  }, async (req, res) => {
    res.json({ ok: true, data: await marketplace.getProfile(req.user.id) });
  });

  return router;
}
