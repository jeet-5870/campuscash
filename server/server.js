const fs = require('node:fs');
const path = require('node:path');
const { Readable } = require('node:stream');
const { pipeline } = require('node:stream/promises');
require('dotenv').config({ path: path.join(__dirname, '.env') });
const express = require('express');
const compression = require('compression');
const cors = require('cors');
const rateLimit = require('express-rate-limit');
const db = require('./db');
const { ensureAdmin } = require('./middleware/auth');
const { HttpError } = require('./middleware/validate');
const logger = require('./utils/logger');

const app = express();
// Behind Render's proxy, req.ip is the proxy unless this is set (e.g. TRUST_PROXY=1).
if (process.env.TRUST_PROXY) app.set('trust proxy', /^\d+$/.test(process.env.TRUST_PROXY) ? Number(process.env.TRUST_PROXY) : process.env.TRUST_PROXY);
app.use(compression());
app.use(cors({ origin: (process.env.CLIENT_ORIGIN || 'http://localhost:3000').split(',') }));
app.use(express.json({ limit: '50kb' }));
app.use(logger.access);

// Off under NODE_ENV=test so the suite's many requests share one IP; a test opts in with RATE_LIMIT_TEST=true.
const limiting = () => process.env.NODE_ENV !== 'test' || process.env.RATE_LIMIT_TEST === 'true';
const limiter = (windowMs, limit, extra = {}) => rateLimit({
  windowMs,
  limit,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  skip: (req) => !limiting() || (extra.skip ? extra.skip(req) : false),
  handler: (req, res) => res.status(429).json({ error: 'Too many tries. Please wait a minute and try again.' }),
});
const apiLimiter = limiter(60_000, 120, { skip: (req) => req.path === '/health' });
// One shared budget for everything that sends email or checks a password, so the endpoints cannot be mixed to dodge it.
const authLimiter = limiter(15 * 60_000, 10, { skip: (req) => req.method !== 'POST' });
const AUTH_LIMITED = ['login', 'register', 'magic-link', 'resend-verification', 'forgot-password'];
app.locals.limiters = { apiLimiter, authLimiter };
app.use('/api', apiLimiter);
AUTH_LIMITED.forEach((name) => app.use(`/api/auth/${name}`, authLimiter));

// Read per request so the flag can be flipped by restarting with a new env value, and tests can toggle it.
const maintenance = () => process.env.MAINTENANCE_MODE === 'true';
const maintenanceMessage = () => process.env.MAINTENANCE_MESSAGE
  || "CampusCash is undergoing scheduled maintenance. We'll be back shortly.";

// Stays HTTP 200 in maintenance so the host's health check does not restart a healthy instance.
app.get('/api/health', async (req, res) => {
  await db.get('SELECT 1');
  res.json(maintenance() ? { status: 'maintenance', maintenance: true, message: maintenanceMessage() } : { status: 'ok' });
});

// Public and exempt from maintenance, so an outdated app can still learn it must update.
app.get('/api/version', (req, res) => {
  const env = (name, fallback) => (process.env[name] || '').trim() || fallback;
  res.setHeader('Cache-Control', 'no-cache');
  res.json({
    latestVersion: env('LATEST_APP_VERSION', '1.0.0'),
    minVersion: env('MIN_APP_VERSION', '1.0.0'),
    releaseNotes: env('APP_RELEASE_NOTES', ''),
    downloadUrl: '/api/download/apk',
  });
});

// Admins keep login, session restore and /api/admin/* so they can reach /admin and inspect the system.
const MAINTENANCE_OPEN = /^\/(auth\/(login|me)|admin(\/.*)?)$/;
app.use('/api', (req, res, next) => {
  if (!maintenance() || req.path === '/health' || req.path === '/version' || MAINTENANCE_OPEN.test(req.path)) return next();
  res.setHeader('Retry-After', '300');
  return res.status(503).json({ error: maintenanceMessage(), maintenance: true });
});
const APK_SOURCE = 'https://github.com/jeet-5870/campuscash/releases/latest/download/CampusCash.apk';
const RELEASE_API = '/repos/jeet-5870/campuscash/releases/latest';
const MAX_APK_DOWNLOADS = 5; // Each one holds an upstream connection open, so cap them on a small instance.
let apkDownloads = 0;

// Private repositories need the API: look up the asset, then follow GitHub's signed download link.
// The token goes only to api.github.com, never to the signed URL, and never into a response or log.
async function fetchPrivateApk(token, signal) {
  const headers = { Authorization: `Bearer ${token}`, 'User-Agent': 'campuscash-api' };
  const release = await fetch(`${process.env.GITHUB_API_URL || 'https://api.github.com'}${RELEASE_API}`, {
    headers: { ...headers, Accept: 'application/vnd.github+json' }, signal,
  });
  if (release.status === 404) return null;
  if (!release.ok) throw new Error(`GitHub release lookup returned ${release.status}`);
  const asset = (await release.json()).assets?.find((item) => item.name === 'CampusCash.apk');
  if (!asset) return null;
  const download = await fetch(asset.url, { headers: { ...headers, Accept: 'application/octet-stream' }, redirect: 'manual', signal });
  if (download.status === 200) return download;
  const location = download.headers.get('location');
  if (![301, 302, 303, 307, 308].includes(download.status) || !location) {
    throw new Error(`GitHub asset download returned ${download.status}`);
  }
  const signed = new URL(location, asset.url);
  if (signed.protocol !== 'https:' && !process.env.GITHUB_API_URL) throw new Error('GitHub redirected to a non-HTTPS address');
  return fetch(signed, { signal }); // Deliberately no Authorization header.
}

// Streams the latest release APK through our domain; nothing is buffered or stored.
app.get('/api/download/apk', async (req, res) => {
  if (apkDownloads >= MAX_APK_DOWNLOADS) {
    res.setHeader('Retry-After', '30');
    return res.status(503).json({ error: 'Too many downloads right now. Try again in a moment.' });
  }
  apkDownloads += 1;
  const controller = new AbortController();
  const headerTimeout = setTimeout(() => controller.abort(), 15_000);
  res.on('close', () => controller.abort()); // The visitor left, so stop pulling from GitHub.
  try {
    const token = process.env.GITHUB_TOKEN;
    const upstream = token && !process.env.APK_SOURCE_URL
      ? await fetchPrivateApk(token, controller.signal)
      : await fetch(process.env.APK_SOURCE_URL || APK_SOURCE, { signal: controller.signal });
    clearTimeout(headerTimeout);
    if (!upstream?.ok || !upstream.body) {
      return res.status(!upstream || upstream.status === 404 ? 404 : 502).json({ error: 'The Android app is not available to download right now' });
    }
    // The registered APK type; browsers and Android installers key off this and the .apk name.
    res.setHeader('Content-Type', 'application/vnd.android.package-archive');
    res.setHeader('Content-Disposition', 'attachment; filename="CampusCash.apk"');
    res.setHeader('Cache-Control', 'public, max-age=300');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    const length = upstream.headers.get('content-length');
    if (length) res.setHeader('Content-Length', length);
    await pipeline(Readable.fromWeb(upstream.body), res);
  } catch (err) {
    if (res.headersSent) return res.destroy(); // Mid-download: all that is left is to cut the connection.
    if (!res.destroyed) {
      logger.error('APK download failed', err);
      res.status(err.name === 'AbortError' ? 504 : 502).json({ error: 'The Android app is not available to download right now' });
    }
  } finally {
    clearTimeout(headerTimeout);
    apkDownloads -= 1;
  }
  return undefined;
});
app.use('/api/auth', require('./routes/auth'));
app.use('/api/admissions', require('./routes/admissions'));
app.use('/api/campaigns', require('./routes/campaigns'));
app.use('/api/wallet', require('./routes/wallet'));
app.use('/api/notifications', require('./routes/notifications'));
app.use('/api/agent', require('./routes/agent'));
app.use('/api/admin', require('./routes/admin'));

app.use((req, res) => res.status(404).json({ error: "We couldn't find what you're looking for." }));

const GENERIC_ERROR = 'Something went wrong on our side. Please try again in a moment.';

app.use((err, req, res, next) => {
  if (res.headersSent) return next(err);
  if (err.code === '23505') { // unique_violation
    let error = 'This record already exists';
    if (err.constraint?.startsWith('users_email')) error = 'Email is already registered';
    else if (err.constraint?.endsWith('_student_id_key')) error = 'You have already applied';
    return res.status(409).json({ error });
  }
  const status = err.status || 500;
  const planned = err instanceof HttpError;
  // Technical detail (stack, Postgres code, parser message) goes to error.log only; users get a plain sentence.
  if (status >= 500 || !planned) {
    if (status >= 500) console.error(err);
    logger.error(logger.route(req), err, { status, code: err.code, userId: req.user?.id ?? null, ip: req.ip });
  }
  if (planned) return res.status(status).json({ error: err.message, fields: err.fields });
  if (status === 413) return res.status(413).json({ error: 'That is too large to send. Please shorten it and try again.' });
  return res.status(status >= 500 ? 500 : 400).json({ error: GENERIC_ERROR });
});

// Only a database with no users is filled, so existing data is never touched or wiped.
async function seedIfEmpty() {
  const { count } = await db.get('SELECT COUNT(*) AS count FROM users');
  if (count !== 0) return false;
  try {
    await db.exec(fs.readFileSync(path.join(__dirname, 'seed.sql'), 'utf8'));
  } catch (err) {
    await db.exec('ROLLBACK').catch(() => {}); // seed.sql opens its own transaction; leave nothing half-loaded.
    throw err;
  }
  console.log('Empty database seeded with demo data');
  return true;
}

async function start() {
  if ((process.env.JWT_SECRET || '').length < 32) {
    throw new Error('JWT_SECRET must be set in server/.env (at least 32 characters)');
  }
  process.on('unhandledRejection', (reason) => logger.error('Unhandled rejection', reason instanceof Error ? reason : new Error(String(reason))));
  process.on('uncaughtException', (err) => {
    logger.fatalSync('Uncaught exception', err);
    console.error(err);
    process.exit(1);
  });
  await db.init();
  await seedIfEmpty();
  await ensureAdmin();
  const port = Number(process.env.PORT) || 5000;
  // Express 5 passes listen errors (e.g. EADDRINUSE) to this callback.
  app.listen(port, (err) => {
    if (err) {
      console.error(err.message);
      process.exit(1);
    }
    console.log(`CampusCash API running on http://localhost:${port}`);
  });
}

// Importing the app (as the tests do) must not open a port or the real database.
if (require.main === module) {
  start().catch((err) => {
    console.error(err.message);
    process.exit(1);
  });
}

module.exports = Object.assign(app, { seedIfEmpty });
