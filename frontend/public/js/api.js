// api.js: the only place pages talk to the server.
// Sends cookies, reads the { ok, data, error } reply, and sends the user to
// the login page when the session is gone (401).
export class ApiError extends Error {
  constructor(message, status) {
    super(message);
    this.status = status;
  }
}

function goToLogin() {
  const next = encodeURIComponent(location.pathname + location.search);
  location.href = `/auth/login.html?next=${next}`;
}

// options.quiet: do not redirect on 401 (used for "am I logged in?").
async function request(method, url, body, options = {}) {
  const init = { method, credentials: 'same-origin', headers: {} };
  if (options.form) {
    init.body = options.form; // browser sets the multipart header
  } else if (body !== undefined) {
    init.headers['Content-Type'] = 'application/json';
    init.body = JSON.stringify(body);
  }

  let res;
  try {
    res = await fetch(url, init);
  } catch {
    throw new ApiError('Cannot reach the server. Check your connection.', 0);
  }
  let payload = null;
  try {
    payload = await res.json();
  } catch {
    payload = null;
  }
  if (res.status === 401 && !options.quiet) {
    goToLogin();
  }
  if (!res.ok || !payload || payload.ok !== true) {
    const message = payload && payload.error ? payload.error : `Request failed (${res.status})`;
    throw new ApiError(message, res.status);
  }
  return payload.data;
}

export const api = {
  ApiError,
  get: (url, options) => request('GET', url, undefined, options),
  post: (url, body, options) => request('POST', url, body, options),
  del: (url, options) => request('DELETE', url, undefined, options),
  upload: (url, formData) => request('POST', url, undefined, { form: formData }),
};
