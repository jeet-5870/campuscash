const router = require('express').Router();
const crypto = require('node:crypto');
const bcrypt = require('bcryptjs');
const db = require('../db');
const { signToken, signUndoToken, verifyUndoToken, assertActive, authenticate } = require('../middleware/auth');
const v = require('../middleware/validate');
const logger = require('../utils/logger');
const mailer = require('../utils/mailer');

// No 0/O/1/I, so a code read aloud or copied from a poster is not mistyped.
const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

// Callers hold the transaction's writer lock, so the check cannot race another registration.
async function newReferralCode(tx) {
  for (;;) {
    const code = `CC-${Array.from({ length: 6 }, () => CODE_ALPHABET[crypto.randomInt(CODE_ALPHABET.length)]).join('')}`;
    if (!await tx.get('SELECT 1 FROM agent_profiles WHERE referral_code = ?', [code])) return code;
  }
}

// Rule order must match the column order of each INSERT, followed by whatever `extra` returns.
const PROFILES = {
  student: {
    rules: {
      city: v.text(60),
      state: v.optional(v.text(60), 'Uttar Pradesh'),
      education_level: v.optional(v.text(60)),
      instagram_handle: v.optional(v.text(60)),
      youtube_channel: v.optional(v.text(100)),
      followers_count: v.optional(v.int(0, 100_000_000), 0),
    },
    insert: `INSERT INTO student_profiles
      (user_id, city, state, education_level, instagram_handle, youtube_channel, followers_count)
      VALUES (?, ?, ?, ?, ?, ?, ?)`,
    table: 'student_profiles',
    select: 'SELECT * FROM student_profiles WHERE user_id = ?',
  },
  college: {
    rules: {
      college_name: v.text(150),
      city: v.text(60),
      state: v.optional(v.text(60), 'Uttar Pradesh'),
      address: v.optional(v.text(250)),
      website: v.optional(v.url()),
    },
    insert: `INSERT INTO college_profiles (user_id, college_name, city, state, address, website)
      VALUES (?, ?, ?, ?, ?, ?)`,
    table: 'college_profiles',
    select: 'SELECT * FROM college_profiles WHERE user_id = ?',
  },
  brand: {
    rules: {
      company_name: v.text(150),
      industry: v.text(80),
      city: v.optional(v.text(60)),
      website: v.optional(v.url()),
    },
    insert: 'INSERT INTO brand_profiles (user_id, company_name, industry, city, website) VALUES (?, ?, ?, ?, ?)',
    table: 'brand_profiles',
    select: 'SELECT * FROM brand_profiles WHERE user_id = ?',
  },
  agent: {
    rules: { city: v.text(60), state: v.optional(v.text(60), 'Uttar Pradesh') },
    insert: 'INSERT INTO agent_profiles (user_id, city, state, referral_code) VALUES (?, ?, ?, ?)',
    extra: async (tx) => [await newReferralCode(tx)],
    table: 'agent_profiles',
    select: 'SELECT * FROM agent_profiles WHERE user_id = ?',
  },
};

const TTL_MINUTES = { verify_email: 24 * 60, magic_login: 15, reset_password: 30 };
// One email per purpose per minute, so the endpoints cannot be used to flood an inbox.
const COOLDOWN_SECONDS = 60;
const hashToken = (token) => crypto.createHash('sha256').update(token).digest('hex');

// Returns the emailed token, or null while the cooldown is running. Older unused tokens stop working.
async function issueToken(userId, purpose) {
  const token = crypto.randomBytes(32).toString('base64url');
  const issued = await db.transaction(async (tx) => {
    const recent = await tx.get(
      `SELECT 1 FROM auth_tokens WHERE user_id = ? AND purpose = ?
       AND created_at > CURRENT_TIMESTAMP - (?::int * INTERVAL '1 second')`,
      [userId, purpose, COOLDOWN_SECONDS],
    );
    if (recent) return false;
    await tx.run('UPDATE auth_tokens SET used_at = CURRENT_TIMESTAMP WHERE user_id = ? AND purpose = ? AND used_at IS NULL', [userId, purpose]);
    await tx.run("DELETE FROM auth_tokens WHERE expires_at < CURRENT_TIMESTAMP - INTERVAL '7 days'");
    await tx.run(
      `INSERT INTO auth_tokens (user_id, token_hash, purpose, expires_at)
       VALUES (?, ?, ?, CURRENT_TIMESTAMP + (?::int * INTERVAL '1 minute'))`,
      [userId, hashToken(token), purpose, TTL_MINUTES[purpose]],
    );
    return true;
  });
  return issued ? token : null;
}

// Single use is enforced by the UPDATE itself, so two requests with one token cannot both succeed.
const consumeToken = (tx, token, purpose) => tx.get(
  `UPDATE auth_tokens SET used_at = CURRENT_TIMESTAMP
   WHERE token_hash = ? AND purpose = ? AND used_at IS NULL AND expires_at > CURRENT_TIMESTAMP
   RETURNING user_id`,
  [hashToken(token), purpose],
);

// Mail problems never fail the request: the person can ask for another link.
async function sendLink(user, purpose) {
  try {
    const token = await issueToken(user.id, purpose);
    if (!token) return;
    const send = {
      verify_email: mailer.sendVerificationEmail,
      magic_login: mailer.sendMagicLinkEmail,
      reset_password: mailer.sendPasswordResetEmail,
    }[purpose];
    await send(user, token);
  } catch (err) {
    logger.error(`could not send ${purpose} email`, err, { userId: user.id });
  }
}
const sendVerification = (user) => sendLink(user, 'verify_email');

// Compared when the email is unknown, so response time does not reveal which accounts exist.
const DUMMY_HASH = bcrypt.hashSync('unused-password', 10);

// Published in seed.sql, so it must never open an admin account on a live server.
const DEMO_PASSWORD = 'Campus@123';

async function session(userId) {
  const user = await db.get('SELECT id, name, email, phone, role, created_at FROM users WHERE id = ?', [userId]);
  const profile = user.role === 'admin' ? null : await db.get(PROFILES[user.role].select, [userId]);
  return { user, profile };
}

const accountRules = (role) => ({
  name: v.text(100, 2),
  email: v.email,
  password: v.password(8),
  phone: v.optional(v.phone),
  ...PROFILES[role].rules,
});

// Shared by self-registration and agent onboarding; must run inside db.transaction.
async function createAccount(tx, role, data, hash, referredBy = null) {
  const { rules, insert, extra } = PROFILES[role];
  const { lastID } = await tx.run(
    'INSERT INTO users (name, email, phone, password_hash, role, referred_by_agent_id) VALUES (?, ?, ?, ?, ?, ?)',
    [data.name, data.email, data.phone, hash, role, referredBy],
  );
  await tx.run(insert, [lastID, ...Object.keys(rules).map((key) => data[key]), ...(extra ? await extra(tx) : [])]);
  return lastID;
}

router.post('/register', async (req, res) => {
  const { role } = v.validate(req.body, { role: v.oneOf(Object.keys(PROFILES)) });
  const { referral_code: code } = v.validate(req.body, { referral_code: v.optional(v.text(40)) });
  const data = v.validate(req.body, accountRules(role));
  let agent = null;
  if (code) {
    const invalid = (message) => new v.HttpError(400, 'Please check the highlighted fields.', { referral_code: message });
    if (role === 'agent') throw invalid('Partners cannot use a referral code');
    agent = await db.get(
      `SELECT a.user_id FROM agent_profiles a JOIN users u ON u.id = a.user_id
       WHERE a.referral_code = ? AND u.is_active = 1`,
      [code.toUpperCase()],
    );
    if (!agent) throw invalid('This referral code is not valid');
  }
  const hash = await bcrypt.hash(data.password, 10);
  const userId = await db.transaction((tx) => createAccount(tx, role, data, hash, agent?.user_id ?? null));

  logger.auth('INFO', 'register', { userId, email: data.email, role, ip: req.ip });
  sendVerification({ id: userId, name: data.name, email: data.email });
  res.status(201).json({ message: 'Verification link sent to your email.' });
});

router.post('/login', async (req, res) => {
  const { email, password } = v.validate(req.body, { email: v.email, password: v.password() });
  const account = await db.get('SELECT id, role, is_active, deleted_at, email_verified, password_hash FROM users WHERE email = ?', [email]);
  const matches = await bcrypt.compare(password, account?.password_hash || DUMMY_HASH);
  if (!account || !matches) {
    logger.auth('WARN', 'login failed', { email, ip: req.ip, reason: account ? 'wrong_password' : 'unknown_email' });
    throw new v.HttpError(401, 'Incorrect email or password');
  }
  if (account.deleted_at) logger.auth('WARN', 'login blocked: account deleted', { userId: account.id, email, ip: req.ip });
  else if (!account.is_active) logger.auth('WARN', 'login blocked: account suspended', { userId: account.id, email, ip: req.ip });
  assertActive(account);
  if (process.env.NODE_ENV === 'production' && account.role === 'admin' && password === DEMO_PASSWORD) {
    logger.auth('WARN', 'login blocked: demo admin password', { userId: account.id, email, ip: req.ip });
    throw new v.HttpError(403, 'Change the demo admin password before logging in.');
  }
  if (!account.email_verified) {
    logger.auth('WARN', 'login blocked: email not verified', { userId: account.id, email, ip: req.ip });
    return res.status(403).json({ error: 'Please verify your email before logging in.', needsVerification: true });
  }
  logger.auth('INFO', 'login success', { userId: account.id, email, role: account.role, ip: req.ip });
  res.json({ token: signToken(account.id), ...(await session(account.id)) });
});

async function signInWithToken(req, res, purpose, invalidMessage) {
  const { token } = v.validate(req.body, { token: v.text(200) });
  const userId = await db.transaction(async (tx) => {
    const row = await consumeToken(tx, token, purpose);
    if (!row) return null;
    if (purpose === 'verify_email') await tx.run('UPDATE users SET email_verified = TRUE WHERE id = ?', [row.user_id]);
    return row.user_id;
  });
  if (!userId) {
    logger.auth('WARN', `${purpose} failed: invalid or expired token`, { ip: req.ip });
    throw new v.HttpError(400, invalidMessage);
  }
  const account = await db.get('SELECT id, role, is_active, deleted_at, email_verified FROM users WHERE id = ?', [userId]);
  assertActive(account);
  if (!account.email_verified) throw new v.HttpError(403, 'Please verify your email before logging in.');
  logger.auth('INFO', purpose === 'verify_email' ? 'email verified' : 'magic login success', { userId, role: account.role, ip: req.ip });
  res.json({ token: signToken(userId), ...(await session(userId)) });
}

router.post('/verify-email', (req, res) => signInWithToken(
  req, res, 'verify_email', 'This verification link is invalid or has expired. Request a new one.',
));

router.post('/magic-login', (req, res) => signInWithToken(
  req, res, 'magic_login', 'This sign-in link is invalid or has expired. Request a new one.',
));

// Both endpoints answer the same way whether or not the account exists, so they cannot be used to find accounts.
router.post('/resend-verification', async (req, res) => {
  const { email } = v.validate(req.body, { email: v.email });
  const account = await db.get('SELECT id, name, email, is_active, email_verified FROM users WHERE email = ?', [email]);
  if (account?.is_active && !account.email_verified) sendVerification(account);
  res.json({ message: 'If that account still needs verification, a new link is on its way.' });
});

router.post('/magic-link', async (req, res) => {
  const { email } = v.validate(req.body, { email: v.email });
  const account = await db.get('SELECT id, name, email, is_active, email_verified FROM users WHERE email = ?', [email]);
  if (account?.is_active && account.email_verified) sendLink(account, 'magic_login');
  res.json({ message: 'If that email has a CampusCash account, a sign-in link is on its way.' });
});

// Same generic answer for every address, so it cannot be used to find accounts. Only verified, active accounts get mail.
router.post('/forgot-password', async (req, res) => {
  const { email } = v.validate(req.body, { email: v.email });
  const account = await db.get('SELECT id, name, email, is_active, email_verified FROM users WHERE email = ?', [email]);
  const eligible = Boolean(account?.is_active && account.email_verified);
  logger.auth('INFO', 'password reset requested', { userId: account?.id ?? null, email, ip: req.ip, eligible });
  if (eligible) sendLink(account, 'reset_password');
  res.json({ message: 'If that email has a CampusCash account, a password reset link is on its way.' });
});

router.post('/reset-password', async (req, res) => {
  const { token, password } = v.validate(req.body, { token: v.text(200), password: v.password(8) });
  const hash = await bcrypt.hash(password, 10);
  // Token and password change commit together: a failure after the token is spent would lock the person out of their link.
  const userId = await db.transaction(async (tx) => {
    const row = await consumeToken(tx, token, 'reset_password');
    if (!row) return null;
    const updated = await tx.get('UPDATE users SET password_hash = ? WHERE id = ? AND is_active = 1 RETURNING id', [hash, row.user_id]);
    if (!updated) throw new v.HttpError(403, 'This account is suspended');
    await tx.run("UPDATE auth_tokens SET used_at = CURRENT_TIMESTAMP WHERE user_id = ? AND purpose = 'reset_password' AND used_at IS NULL", [row.user_id]);
    return row.user_id;
  });
  if (!userId) {
    logger.auth('WARN', 'password reset failed: invalid or expired token', { ip: req.ip });
    throw new v.HttpError(400, 'This reset link is invalid or has expired. Request a new one.');
  }
  logger.auth('INFO', 'password reset', { userId, ip: req.ip });
  res.json({ message: 'Password updated. Log in with your new password.' });
});

router.patch('/password', authenticate, async (req, res) => {
  const { current_password: current, new_password: next } = v.validate(req.body, {
    current_password: v.password(),
    new_password: v.password(8),
  });
  const account = await db.get('SELECT password_hash FROM users WHERE id = ?', [req.user.id]);
  // 400, not 401: the client treats a 401 as an expired session and signs the person out.
  if (!await bcrypt.compare(current, account.password_hash)) {
    logger.auth('WARN', 'password change failed: wrong current password', { userId: req.user.id, ip: req.ip });
    throw new v.HttpError(400, 'Please check the highlighted fields.', { current_password: 'Incorrect password' });
  }
  if (current === next) throw new v.HttpError(400, 'Please check the highlighted fields.', { new_password: 'Choose a password you are not using now' });
  await db.run('UPDATE users SET password_hash = ? WHERE id = ?', [await bcrypt.hash(next, 10), req.user.id]);
  logger.auth('INFO', 'password changed', { userId: req.user.id, ip: req.ip });
  res.json({ message: 'Password updated.' });
});

// Only fields listed here can change. role, email, is_active and the admin-set verified flag are never read from the body.
router.patch('/profile', authenticate, async (req, res) => {
  const { role, id } = req.user;
  const rules = { name: v.text(100, 2), phone: v.optional(v.phone), ...(PROFILES[role]?.rules) };
  const data = v.validate(req.body, rules, { partial: true });
  if (!Object.keys(data).length) throw new v.HttpError(400, 'Nothing to save yet. Change a field and try again.');
  const accountKeys = Object.keys(data).filter((key) => key === 'name' || key === 'phone');
  const profileKeys = Object.keys(data).filter((key) => !accountKeys.includes(key));
  // Column names come from the rules above, never from the request; values are bound parameters.
  const assign = (keys) => keys.map((key) => `${key} = ?`).join(', ');
  await db.transaction(async (tx) => {
    if (accountKeys.length) await tx.run(`UPDATE users SET ${assign(accountKeys)} WHERE id = ?`, [...accountKeys.map((key) => data[key]), id]);
    if (profileKeys.length) await tx.run(`UPDATE ${PROFILES[role].table} SET ${assign(profileKeys)} WHERE user_id = ?`, [...profileKeys.map((key) => data[key]), id]);
  });
  logger.auth('INFO', 'profile updated', { userId: id, fields: Object.keys(data) });
  res.json(await session(id));
});

// Soft delete: the row stays so the owner can undo within 24 hours. is_active = 0 also hides their listings everywhere.
router.delete('/account', authenticate, async (req, res) => {
  if (req.user.role === 'admin') throw new v.HttpError(403, "Admin accounts can't be deleted here.");
  const row = await db.get('UPDATE users SET deleted_at = NOW(), is_active = 0 WHERE id = ? AND deleted_at IS NULL RETURNING id', [req.user.id]);
  if (!row) throw new v.HttpError(409, 'This account has already been deleted.');
  logger.audit(req, 'account deleted by owner (soft delete)', { targetUserId: req.user.id });
  res.json({ message: 'Your account has been deleted.', undoToken: signUndoToken(req.user.id) });
});

router.post('/account/restore', async (req, res) => {
  const { undoToken } = v.validate(req.body, { undoToken: v.text(1000) });
  const expired = new v.HttpError(400, "The undo period has ended, so this account can't be restored.");
  const claim = verifyUndoToken(undoToken);
  if (!claim) {
    logger.auth('WARN', 'account restore failed: invalid or expired undo token', { ip: req.ip });
    throw expired;
  }
  // A token only undoes the deletion it was issued for, not a later one.
  const row = await db.get(
    `UPDATE users SET deleted_at = NULL, is_active = 1
     WHERE id = ? AND deleted_at IS NOT NULL AND deleted_at <= ? RETURNING id`,
    [claim.userId, new Date(claim.issuedAt + 1000)],
  );
  if (!row) {
    logger.auth('WARN', 'account restore failed: nothing to restore', { userId: claim.userId, ip: req.ip });
    throw expired;
  }
  logger.audit(req, 'account restored by owner', { userId: row.id, targetUserId: row.id });
  res.json({ token: signToken(row.id), ...(await session(row.id)) });
});

router.get('/me', authenticate, async (req, res) => {
  res.json(await session(req.user.id));
});

module.exports = Object.assign(router, { PROFILES, accountRules, createAccount, sendVerification });
