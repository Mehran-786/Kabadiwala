// chat.js: messages between the seller and the chosen collector.
// The page polls GET every few seconds with ?after=<last id>.
import express from 'express';
import expressValidator from 'express-validator';
const { body, param, query } = expressValidator;
import { validate } from '../middleware/errorHandler.js';

export default function chatRoutes({ marketplace, mw }) {
  const router = express.Router();
  const idParam = param('id').isUUID().withMessage('Invalid listing id');

  router.get('/listings/:id/messages', mw.requireAuth, idParam,
    query('after').optional().isInt({ min: 0 }).withMessage('after must be a message id').toInt(),
    validate,
    async (req, res) => {
      const rows = await marketplace.getMessages(req.user, req.params.id, req.query.after || 0);
      if (!rows) return res.status(403).json({ ok: false, error: 'Only the seller and the chosen collector can see this chat' });
      return res.json({ ok: true, data: rows });
    });

  router.post('/listings/:id/messages', mw.requireAuth, idParam,
    body('body').isString().trim().isLength({ min: 1, max: 1000 }).withMessage('Message must be 1 to 1000 characters'),
    validate,
    async (req, res) => {
      const id = await marketplace.sendMessage(req.user.id, req.params.id, req.body.body);
      res.status(201).json({ ok: true, data: { id } });
    });

  return router;
}
