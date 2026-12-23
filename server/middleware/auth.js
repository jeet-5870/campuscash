const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const db = require('../db');
const { HttpError, ...rules } = require('./validate');
const logger = require('../utils/logger');

const signToken = (userId) => jwt.sign({}, process.env.JWT_SECRET, {
  algorithm: 'HS256',
  subject: String(userId),
  expiresIn: process.env.JWT_EXPIRES_IN || '7d',
});

const UNDO_WINDOW = '24h';

// Same secret as sessions, so authenticate() must refuse any token that carries a purpose.
const signUndoToken = (userId) => jwt.sign({ purpose: 'undo_delete' }, process.env.JWT_SECRET, {
  algorithm: 'HS256', subject: String(userId), expiresIn: UNDO_WINDOW,
});

function verifyUndoToken(token) {
  try {
    const payload = jwt.verify(token, process.env.JWT_SECRET, { algorithms: ['HS256'] });
    return payload.purpose === 'undo_delete' ? { userId: Number(payload.sub), issuedAt: payload.iat * 1000 } : null;
  } catch {
    return null;
  }
}

const SESSION_ENDED = 'Your session ended. Please sign in again.';

function assertActive(account) {
  if (account.deleted_at) throw new HttpError(403, 'This account has been deleted.');
  if (!account.is_active) throw new HttpError(403, 'This account is suspended');
}

async function authenticate(req, res, next) {
  const [scheme, token] = (req.headers.authorization || '').split(' ');
  if (scheme !== 'Bearer' || !token) throw new HttpError(401, SESSION_ENDED);

  let payload;
  try {
    payload = jwt.verify(token, process.env.JWT_SECRET, { algorithms: ['HS256'] });
  } catch {
    throw new HttpError(401, SESSION_ENDED);
  }
  if (payload.purpose) throw new HttpError(401, SESSION_ENDED);

  // Read the role from the database so deleted or changed accounts lose access immediately.
  const user = await db.get(
    'SELECT id, name, email, phone, role, is_active, deleted_at, created_at FROM users WHERE id = ?',
    [payload.sub],
  );
  if (!user) throw new HttpError(401, SESSION_ENDED);
  if (user.deleted_at) logger.auth('WARN', 'request blocked: account deleted', { userId: user.id, ip: req.ip });
  else if (!user.is_active) logger.auth('WARN', 'request blocked: account suspended', { userId: user.id, ip: req.ip });
  assertActive(user);
  req.user = user;
  next();
}

// Anonymous requests continue without a user, but a token that is sent must still be valid.
const optionalAuth = (req, res, next) => (req.headers.authorization ? authenticate(req, res, next) : next());

const requireRole = (...roles) => [
  authenticate,
  (req, res, next) => {
    if (!roles.includes(req.user.role)) throw new HttpError(403, "You don't have access to this page.");
    next();
  },
];

// Registration never grants admin, so a deployment creates (or re-keys) its admin from the environment.
async function ensureAdmin({ ADMIN_EMAIL, ADMIN_PASSWORD } = process.env) {
  if (!ADMIN_EMAIL && !ADMIN_PASSWORD) return;
  const email = rules.email.parse(ADMIN_EMAIL);
  const password = rules.password(12).parse(ADMIN_PASSWORD);
  if (!email || !password) throw new Error('Set a valid ADMIN_EMAIL and an ADMIN_PASSWORD of 12 to 72 characters');
  const { changes } = await db.run(
    `INSERT INTO users (name, email, password_hash, role, email_verified) VALUES ('CampusCash Admin', ?, ?, 'admin', TRUE)
     ON CONFLICT (email) DO UPDATE SET password_hash = excluded.password_hash, email_verified = TRUE WHERE users.role = 'admin'`,
    [email, await bcrypt.hash(password, 10)],
  );
  if (!changes) throw new Error('ADMIN_EMAIL belongs to a non-admin account');
}

module.exports = { signToken, signUndoToken, verifyUndoToken, assertActive, authenticate, optionalAuth, requireRole, ensureAdmin };
