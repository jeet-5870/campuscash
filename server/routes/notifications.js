const router = require('express').Router();
const db = require('../db');
const { authenticate } = require('../middleware/auth');
const v = require('../middleware/validate');
const logger = require('../utils/logger');

const INSERT = 'INSERT INTO notifications (user_id, type, title, message, link) VALUES (?, ?, ?, ?, ?)';
const inr = (amount) => `₹${Number(amount).toLocaleString('en-IN')}`;
const clip = (text, max) => (text.length > max ? `${text.slice(0, max - 1)}…` : text);
const fields = ({ type, title, message, link = null }) => [type, clip(title, 100), clip(message, 300), link];

// `store` is `db`, or the `tx` of a running transaction so the notice commits with the change it reports.
const notify = (store, userId, notice) => store.run(INSERT, [userId, ...fields(notice)]);

// Best effort: the listing already exists, so a failed fan-out is logged instead of failing the request.
async function notifyCity(city, notice) {
  if (!city) return;
  try {
    await db.run(
      `INSERT INTO notifications (user_id, type, title, message, link)
       SELECT s.user_id, ?, ?, ?, ? FROM student_profiles s JOIN users u ON u.id = s.user_id
       WHERE s.city = ? COLLATE NOCASE AND u.is_active = 1`,
      [...fields(notice), city],
    );
  } catch (err) {
    logger.error('notification fan-out failed', err, { city });
  }
}

router.use(authenticate);

router.get('/', async (req, res) => {
  const [notifications, { unread_count: unread }] = await Promise.all([
    db.all(
      `SELECT id, type, title, message, link, is_read, created_at FROM notifications
       WHERE user_id = ? ORDER BY id DESC LIMIT 30`,
      [req.user.id],
    ),
    db.get('SELECT COUNT(*) AS unread_count FROM notifications WHERE user_id = ? AND is_read = 0', [req.user.id]),
  ]);
  res.json({ notifications, unread_count: unread });
});

// { id } marks one notification, { all: true } marks every unread one.
router.patch('/read', async (req, res) => {
  if (req.body?.all === true) {
    await db.run('UPDATE notifications SET is_read = 1 WHERE user_id = ? AND is_read = 0', [req.user.id]);
  } else {
    const { id } = v.validate(req.body, { id: v.int(1, Number.MAX_SAFE_INTEGER) });
    const { changes } = await db.run('UPDATE notifications SET is_read = 1 WHERE id = ? AND user_id = ?', [id, req.user.id]);
    if (!changes) throw new v.HttpError(404, 'Notification not found');
  }
  const { unread_count: unread } = await db.get(
    'SELECT COUNT(*) AS unread_count FROM notifications WHERE user_id = ? AND is_read = 0',
    [req.user.id],
  );
  res.json({ unread_count: unread });
});

module.exports = Object.assign(router, { notify, notifyCity, inr });
