const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'campuscash-startup-'));
Object.assign(process.env, {
  NODE_ENV: 'test',
  DB_PATH: path.join(tempDir, 'startup.db'),
  JWT_SECRET: crypto.randomBytes(32).toString('hex'),
  LOG_DIR: path.join(tempDir, 'logs'),
});

const { seedIfEmpty } = require('../server');
const db = require('../db');
const { ensureAdmin } = require('../middleware/auth');

async function wipe() {
  const tables = await db.all("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'");
  await db.exec(`PRAGMA foreign_keys = OFF; ${tables.map((t) => `DELETE FROM ${t.name};`).join(' ')} PRAGMA foreign_keys = ON;`);
}

const users = async () => (await db.get('SELECT COUNT(*) AS count FROM users')).count;

describe('startup seeding', () => {
  before(() => db.init());
  after(async () => {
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
    await db.exec("CREATE TRIGGER block_seed BEFORE INSERT ON campaigns BEGIN SELECT RAISE(ABORT, 'seed blocked'); END;");
    await assert.rejects(seedIfEmpty(), /seed blocked/);
    assert.equal(await users(), 0);
    await db.exec('DROP TRIGGER block_seed');
    assert.equal(await seedIfEmpty(), true);
  });
});
