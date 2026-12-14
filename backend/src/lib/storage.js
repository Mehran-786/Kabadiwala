// storage.js: stores listing photos in MongoDB (or memory in dev/tests)
// and generates HMAC-signed URLs served by GET /api/photos.
import crypto from 'node:crypto';

function createStorage(repos, secret) {
  function sign(path, exp) {
    return crypto.createHmac('sha256', secret).update(`${path}:${exp}`).digest('base64url');
  }

  async function uploadPhoto(path, buffer, contentType) {
    await repos.photos.save({
      path,
      data: buffer,
      content_type: contentType,
      created_at: new Date(),
    });
    return path;
  }

  async function signedUrl(path, expiresIn = 3600, baseUrl = '') {
    try {
      const photo = await repos.photos.findByPath(path);
      if (!photo) return null;
      const exp = Math.floor(Date.now() / 1000) + expiresIn;
      const sig = sign(path, exp);
      const qs = `path=${encodeURIComponent(path)}&exp=${exp}&sig=${encodeURIComponent(sig)}`;
      return `${baseUrl}/api/photos?${qs}`;
    } catch {
      return null;
    }
  }

  function verifySignedParams(path, exp, sig) {
    if (!path || !exp || !sig) return false;
    const expNum = Number(exp);
    if (!Number.isFinite(expNum) || expNum <= Math.floor(Date.now() / 1000)) return false;
    const expected = sign(path, expNum);
    const a = Buffer.from(String(sig));
    const b = Buffer.from(expected);
    return a.length === b.length && crypto.timingSafeEqual(a, b);
  }

  async function readPhoto(path) {
    return repos.photos.findByPath(path);
  }

  async function deletePhoto(path) {
    await repos.photos.deleteByPath(path);
  }

  return { uploadPhoto, signedUrl, verifySignedParams, readPhoto, deletePhoto };
}

export { createStorage };
