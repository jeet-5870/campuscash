const fs = require('node:fs');
const path = require('node:path');
const sqlite3 = require('sqlite3');

let connection;
let queue = Promise.resolve();

const dbPath = () => path.resolve(__dirname, process.env.DB_PATH || 'campuscash.db');

const call = (method, sql, params = []) => new Promise((resolve, reject) => {
  // A regular function: sqlite3 exposes lastID/changes on `this`.
  connection[method](sql, params, function done(err, result) {
    if (err) return reject(err);
    resolve(method === 'run' ? { lastID: this.lastID, changes: this.changes } : result);
  });
});

const raw = {
  run: (sql, params) => call('run', sql, params),
  get: (sql, params) => call('get', sql, params),
  all: (sql, params) => call('all', sql, params),
};

const rawExec = (sql) => new Promise((resolve, reject) => {
  connection.exec(sql, (err) => (err ? reject(err) : resolve()));
});

// One shared connection, so work is queued: otherwise another request's query
// could run inside an open transaction and be rolled back with it.
function enqueue(task) {
  const result = queue.then(task);
  queue = result.catch(() => {});
  return result;
}

// Inside `work`, use only the `tx` helpers. The exported ones would deadlock.
const transaction = (work) => enqueue(async () => {
  await rawExec('BEGIN IMMEDIATE TRANSACTION');
  try {
    const result = await work(raw);
    await rawExec('COMMIT');
    return result;
  } catch (err) {
    await rawExec('ROLLBACK').catch(() => {});
    throw err;
  }
});

// CREATE TABLE IF NOT EXISTS leaves existing tables untouched, so older databases are upgraded here.
async function upgrade(schema) {
  const columns = await raw.all("SELECT name FROM pragma_table_info('users')");
  if (!columns.length || columns.some((column) => column.name === 'is_active')) return;
  // SQLite cannot alter a CHECK constraint, so users is rebuilt. These pragmas keep child rows
  // and their references to "users" intact; both are ignored inside a transaction.
  await rawExec('PRAGMA foreign_keys = OFF; PRAGMA legacy_alter_table = ON; BEGIN IMMEDIATE;');
  try {
    await rawExec(`ALTER TABLE college_profiles RENAME COLUMN is_verified TO verified;
      ALTER TABLE brand_profiles ADD COLUMN verified INTEGER NOT NULL DEFAULT 0 CHECK (verified IN (0, 1));
      ALTER TABLE users RENAME TO users_old;`);
    await rawExec(schema);
    await rawExec(`INSERT INTO users (id, name, email, phone, password_hash, role, created_at)
        SELECT id, name, email, phone, password_hash, role, created_at FROM users_old;
      DROP TABLE users_old;
      COMMIT;`);
  } catch (err) {
    await rawExec('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    await rawExec('PRAGMA legacy_alter_table = OFF; PRAGMA foreign_keys = ON;');
  }
}

async function init() {
  connection = await new Promise((resolve, reject) => {
    const db = new sqlite3.Database(dbPath(), (err) => (err ? reject(err) : resolve(db)));
  });
  await rawExec('PRAGMA foreign_keys = ON; PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 5000;');
  const schema = fs.readFileSync(path.join(__dirname, 'schema.sql'), 'utf8');
  await upgrade(schema);
  await rawExec(schema);
}

const close = () => enqueue(() => new Promise((resolve, reject) => {
  connection.close((err) => (err ? reject(err) : resolve()));
}));

module.exports = {
  init,
  close,
  dbPath,
  transaction,
  exec: (sql) => enqueue(() => rawExec(sql)),
  run: (sql, params) => enqueue(() => raw.run(sql, params)),
  get: (sql, params) => enqueue(() => raw.get(sql, params)),
  all: (sql, params) => enqueue(() => raw.all(sql, params)),
};
