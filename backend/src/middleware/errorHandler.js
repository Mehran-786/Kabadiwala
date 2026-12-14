// errorHandler.js: turns errors into the { ok: false, error } shape.
// Express 5 passes errors from async routes here by itself.
import expressValidator from 'express-validator';
const { validationResult } = expressValidator;

// Use after express-validator rules: replies 400 with the first problem.
function validate(req, res, next) {
  const result = validationResult(req);
  if (!result.isEmpty()) {
    return res.status(400).json({ ok: false, error: result.array()[0].msg });
  }
  return next();
}

// express-validator runs standard checks (isFloat, isIn, isUUID...) on each
// item when it is given an array, so ["x"] or [] could slip through.
// Put .custom(scalar).bail() first on every single-value field.
function scalar(value) {
  if (value !== null && typeof value === 'object') throw new Error('Invalid value');
  return true;
}

// Query strings are always flat text here: no a[b]=c keys, no $operators and
// no repeated parameters (which Express turns into arrays).
function plainQuery(req, res, next) {
  for (const [key, value] of Object.entries(req.query)) {
    if (/[[\]$]/.test(key) || typeof value !== 'string') {
      return res.status(400).json({ ok: false, error: 'Invalid query string' });
    }
  }
  return next();
}

// eslint-disable-next-line no-unused-vars
function errorHandler(err, req, res, next) {
  if (err.type === 'entity.parse.failed') {
    return res.status(400).json({ ok: false, error: 'Request body is not valid JSON' });
  }
  if (err.code === 11000) {
    return res.status(409).json({ ok: false, error: 'This already exists' });
  }
  if (err.name === 'MulterError') {
    return res.status(400).json({ ok: false, error: err.message });
  }
  // Errors raised on purpose (fail(), body-parser 413, ...) carry a 4xx status.
  const status = Number(err.status || err.statusCode);
  if (status >= 400 && status < 500) {
    return res.status(status).json({ ok: false, error: err.expose === false ? 'Bad request' : err.message });
  }
  console.error(err);
  return res.status(500).json({ ok: false, error: 'Something went wrong. Please try again.' });
}

function notFound(req, res) {
  res.status(404).json({ ok: false, error: 'Not found' });
}

export { validate, scalar, plainQuery, errorHandler, notFound };
