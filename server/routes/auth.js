const router = require('express').Router();
const crypto = require('node:crypto');
const bcrypt = require('bcryptjs');
const db = require('../db');
const { signToken, assertActive, authenticate } = require('../middleware/auth');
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
    select: 'SELECT * FROM brand_profiles WHERE user_id = ?',
  },
  agent: {
    rules: { city: v.text(60), state: v.optional(v.text(60), 'Uttar Pradesh') },
    insert: 'INSERT INTO agent_profiles (user_id, city, state, referral_code) VALUES (?, ?, ?, ?)',
    extra: async (tx) => [await newReferralCode(tx)],
    select: 'SELECT * FROM agent_profiles WHERE user_id = ?',
  },
};

const TTL_MINUTES = { verify_email: 24 * 60, magic_login: 15 };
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
    await (purpose === 'verify_email' ? mailer.sendVerificationEmail : mailer.sendMagicLinkEmail)(user, token);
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
    const invalid = (message) => new v.HttpError(400, 'Validation failed', { referral_code: message });
    if (role === 'agent') throw invalid('Agents cannot use a referral code');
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
  const account = await db.get('SELECT id, role, is_active, email_verified, password_hash FROM users WHERE email = ?', [email]);
  const matches = await bcrypt.compare(password, account?.password_hash || DUMMY_HASH);
  if (!account || !matches) {
    logger.auth('WARN', 'login failed', { email, ip: req.ip, reason: account ? 'wrong_password' : 'unknown_email' });
    throw new v.HttpError(401, 'Incorrect email or password');
  }
  if (!account.is_active) logger.auth('WARN', 'login blocked: account suspended', { userId: account.id, email, ip: req.ip });
  assertActive(account);
  if (process.env.NODE_ENV === 'production' && account.role === 'admin' && password === DEMO_PASSWORD) {
    logger.auth('WARN', 'login blocked: demo admin password', { userId: account.id, email, ip: req.ip });
    throw new v.HttpError(403, 'The demo admin password is disabled on this server');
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
  const account = await db.get('SELECT id, role, is_active, email_verified FROM users WHERE id = ?', [userId]);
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

router.get('/me', authenticate, async (req, res) => {
  res.json(await session(req.user.id));
});

module.exports = Object.assign(router, { PROFILES, accountRules, createAccount, sendVerification });
