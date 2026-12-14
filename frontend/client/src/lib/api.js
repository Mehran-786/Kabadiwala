// api.js: the React app's only door to the server. Same { ok, data, error }
// reply as the other pages. VITE_API_URL is empty for same-origin use; set it
// (and CORS_ORIGINS on the server) to call the API from another origin.
const BASE = import.meta.env.VITE_API_URL ?? '';

export class ApiError extends Error {
  constructor(message, status) {
    super(message);
    this.status = status;
  }
}

export async function getJson(url, signal) {
  let res;
  try {
    res = await fetch(`${BASE}${url}`, { credentials: 'include', signal });
  } catch (err) {
    if (err.name === 'AbortError') throw err;
    throw new ApiError('Cannot reach the server. Check your connection.', 0);
  }
  const payload = await res.json().catch(() => null);
  if (!res.ok || !payload || payload.ok !== true) {
    throw new ApiError(payload && payload.error ? payload.error : `Request failed (${res.status})`, res.status);
  }
  return payload.data;
}
