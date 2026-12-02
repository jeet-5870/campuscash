const fs = require('node:fs');
const path = require('node:path');
require('dotenv').config({ path: path.join(__dirname, '.env') });
const express = require('express');
const cors = require('cors');
const db = require('./db');
const { ensureAdmin } = require('./middleware/auth');
const logger = require('./utils/logger');

const app = express();
// Behind Render's proxy, req.ip is the proxy unless this is set (e.g. TRUST_PROXY=1).
if (process.env.TRUST_PROXY) app.set('trust proxy', /^\d+$/.test(process.env.TRUST_PROXY) ? Number(process.env.TRUST_PROXY) : process.env.TRUST_PROXY);
app.use(cors({ origin: (process.env.CLIENT_ORIGIN || 'http://localhost:3000').split(',') }));
app.use(express.json({ limit: '50kb' }));
app.use(logger.access);

app.get('/api/health', async (req, res) => {
  await db.get('SELECT 1');
  res.json({ status: 'ok' });
});
app.use('/api/auth', require('./routes/auth'));
app.use('/api/admissions', require('./routes/admissions'));
app.use('/api/campaigns', require('./routes/campaigns'));
app.use('/api/wallet', require('./routes/wallet'));
app.use('/api/notifications', require('./routes/notifications'));
app.use('/api/admin', require('./routes/admin'));

app.use((req, res) => res.status(404).json({ error: 'Route not found' }));

app.use((err, req, res, next) => {
  if (res.headersSent) return next(err);
  if (err.code === 'SQLITE_CONSTRAINT' && err.message.includes('UNIQUE')) {
    let error = 'This record already exists';
    if (err.message.includes('users.email')) error = 'Email is already registered';
    else if (err.message.includes('_applications.')) error = 'You have already applied';
    return res.status(409).json({ error });
  }
  const status = err.status || 500;
  if (status >= 500) {
    console.error(err);
    logger.error(logger.route(req), err, { status, userId: req.user?.id ?? null, ip: req.ip });
  }
  const error = err.type === 'entity.parse.failed' ? 'Malformed JSON body' : err.message;
  return res.status(status).json({ error: status >= 500 ? 'Something went wrong' : error, fields: err.fields });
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
