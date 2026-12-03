const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

if (!process.env.TEST_DATABASE_URL) throw new Error('Set TEST_DATABASE_URL to a PostgreSQL connection string to run the tests');
const testSchema = `test_${crypto.randomBytes(6).toString('hex')}`;
const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'campuscash-startup-'));
Object.assign(process.env, {
  NODE_ENV: 'test',
  DATABASE_URL: process.env.TEST_DATABASE_URL,
  DB_SCHEMA: testSchema,
  JWT_SECRET: crypto.randomBytes(32).toString('hex'),
  LOG_DIR: path.join(tempDir, 'logs'),
});

const { seedIfEmpty } = require('../server');
const db = require('../db');
const { ensureAdmin } = require('../middleware/auth');

async function wipe() {
  const tables = await db.all('SELECT table_name FROM information_schema.tables WHERE table_schema = current_schema()');
  await db.exec(`TRUNCATE ${tables.map((t) => t.table_name).join(', ')} RESTART IDENTITY CASCADE`);
}

const users = async () => (await db.get('SELECT COUNT(*) AS count FROM users')).count;

describe('startup seeding', () => {
  before(() => db.init());
  after(async () => {
    await db.exec(`DROP SCHEMA IF EXISTS ${testSchema} CASCADE`).catch(() => {});
    await db.close();
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  it('loads the demo data into an empty database, once', async () => {
    assert.equal(await users(), 0);
    assert.equal(await seedIfEmpty(), true);
    const total = await users();
    assert.ok(total > 0);
    assert.ok((await db.get('SELECT COUNT(*) AS count FROM campaigns')).count > 0);
    assert.equal(await seedIfEmpty(), false);
    assert.equal(await users(), total);
  });

  it('never touches a database that already has data', async () => {
    await db.run("UPDATE users SET name = 'Edited' WHERE id = 1");
    await db.run("DELETE FROM wallet_transactions");
    await seedIfEmpty();
    assert.equal((await db.get('SELECT name FROM users WHERE id = 1')).name, 'Edited');
    assert.equal((await db.get('SELECT COUNT(*) AS count FROM wallet_transactions')).count, 0);
  });

  it('does not seed a database that has only the environment admin', async () => {
    await wipe();
    await ensureAdmin({ ADMIN_EMAIL: 'owner@example.com', ADMIN_PASSWORD: 'a-long-owner-password' });
    assert.equal(await seedIfEmpty(), false);
    assert.equal(await users(), 1);
  });

  it('leaves the database empty if the seed fails, so the next start retries', async () => {
    await wipe();
    await db.exec('ALTER TABLE campaigns ADD CONSTRAINT block_seed CHECK (false) NOT VALID');
    await assert.rejects(seedIfEmpty(), /block_seed/);
    assert.equal(await users(), 0);
    await db.exec('ALTER TABLE campaigns DROP CONSTRAINT block_seed');
    assert.equal(await seedIfEmpty(), true);
  });
});
