// auth.js: works out who is calling from the session cookies.
// kb_session holds the signed access token, kb_refresh the refresh token.
// Both are httpOnly so page scripts can never read them.

const SESSION_COOKIE = 'kb_session';
const REFRESH_COOKIE = 'kb_refresh';

function cookieOptions(config, maxAgeMs) {
  return { httpOnly: true, secure: config.cookieSecure, sameSite: 'lax', path: '/', maxAge: maxAgeMs };
}

function setSessionCookies(res, config, session) {
  const accessMs = (session.expires_in || 3600) * 1000;
  res.cookie(SESSION_COOKIE, session.access_token, cookieOptions(config, accessMs));
  res.cookie(REFRESH_COOKIE, session.refresh_token, cookieOptions(config, 30 * 24 * 3600 * 1000));
}

function clearSessionCookies(res, config) {
  const opts = { httpOnly: true, secure: config.cookieSecure, sameSite: 'lax', path: '/' };
  res.clearCookie(SESSION_COOKIE, opts);
  res.clearCookie(REFRESH_COOKIE, opts);
}

function createAuthMiddleware({ auth, marketplace, config }) {
  // Sets req.user when the cookies are valid; never fails the request.
  async function loadUser(req, res, next) {
    req.user = null;
    let token = req.cookies[SESSION_COOKIE];
    const refreshToken = req.cookies[REFRESH_COOKIE];
    let userId = null;

    if (typeof token === 'string') {
      const u = await auth.getUser(token).catch(() => null);
      if (u) userId = u.id;
    }
    // Access token missing or expired: try a silent refresh.
    if (!userId && refreshToken) {
      try {
        const session = await auth.refresh(refreshToken);
        setSessionCookies(res, config, session);
        token = session.access_token;
        userId = session.user ? session.user.id : (await auth.getUser(token)).id;
      } catch (err) {
        if (err.status === 400 || err.status === 401) {
          clearSessionCookies(res, config);
        }
      }
    }
    if (userId) {
      req.user = await marketplace.getProfile(userId);
    }
    next();
  }

  function requireAuth(req, res, next) {
    if (!req.user) {
      return res.status(401).json({ ok: false, error: 'Please log in' });
    }
    return next();
  }

  // requireRole('admin') or requireRole('household', 'business').
  function requireRole(...roles) {
    return (req, res, next) => {
      if (!req.user) {
        return res.status(401).json({ ok: false, error: 'Please log in' });
      }
      if (!roles.includes(req.user.role)) {
        return res.status(403).json({ ok: false, error: 'You do not have access to this' });
      }
      return next();
    };
  }

  return { loadUser, requireAuth, requireRole };
}

export { createAuthMiddleware, setSessionCookies, clearSessionCookies, SESSION_COOKIE, REFRESH_COOKIE };
