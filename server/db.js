const fs = require('node:fs');
const path = require('node:path');
const { Pool, types } = require('pg');

// Hand back the shapes SQLite used to, so routes and the client need no changes.
types.setTypeParser(20, Number); // bigint: COUNT(*), SUM(integer)
types.setTypeParser(1700, Number); // numeric
types.setTypeParser(1082, (value) => value); // date stays "YYYY-MM-DD"
const parseTimestamptz = types.getTypeParser(1184);
types.setTypeParser(1184, (value) => parseTimestamptz(value).toISOString().slice(0, 19).replace('T', ' ')); // UTC "YYYY-MM-DD HH:MM:SS"

// Every transaction takes this lock first, which keeps the one-writer-at-a-time behaviour that
// check-then-write code (seat and slot limits) relies on. Released automatically at commit or rollback.
const WRITER_LOCK = 727274;
const SCHEMA_LOCK = 727275;

let pool;
let tablesWithId = new Set();

// "?" and "?1" placeholders become "$1"; quoted strings are left alone.
const toPg = (sql) => {
  let next = 0;
  return sql.replace(/'(?:[^']|'')*'|\?(\d+)?/g, (match, index) => {
    if (match[0] === "'") return match;
    return index ? `$${index}` : `$${(next += 1)}`;
  });
};

// Postgres returns nothing for INSERT unless asked, so single-row inserts get RETURNING id for lastID.
function withReturning(sql) {
  const table = /^\s*INSERT\s+INTO\s+"?(\w+)"?/i.exec(sql)?.[1];
  if (!table || !tablesWithId.has(table) || !/\bVALUES\b/i.test(sql) || /\bRETURNING\b/i.test(sql)) return sql;
  return `${sql.trim().replace(/;$/, '')} RETURNING id`;
}

const helpers = (runner) => ({
  all: async (sql, params = []) => (await runner.query(toPg(sql), params)).rows,
  get: async (sql, params = []) => (await runner.query(toPg(sql), params)).rows[0],
  run: async (sql, params = []) => {
    const result = await runner.query(withReturning(toPg(sql)), params);
    return { lastID: result.rows[0]?.id ?? null, changes: result.rowCount };
  },
});

function connectionConfig() {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error('DATABASE_URL is not set');
  const schema = process.env.DB_SCHEMA;
  if (schema && !/^[a-z_][a-z0-9_]*$/.test(schema)) throw new Error('DB_SCHEMA must be a lowercase identifier');
  // Neon requires TLS; a local development server usually has none.
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(new URL(url).hostname);
  return {
    connectionString: url,
    ssl: local ? false : { rejectUnauthorized: false },
    max: Number(process.env.DB_POOL_MAX) || 20,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 5000,
    // Tests run in their own schema so they never touch real tables.
    ...(schema && { options: `-c search_path=${schema},public` }),
  };
}

// Concurrent instances (a rolling deploy) must not run CREATE TABLE at the same moment.
async function init() {
  pool = new Pool(connectionConfig());
  pool.on('error', (err) => console.error(`Idle database client error: ${err.message}`));
  const schema = process.env.DB_SCHEMA;
  if (schema) await pool.query(`CREATE SCHEMA IF NOT EXISTS ${schema}`);
  const client = await pool.connect();
  try {
    await client.query('SELECT pg_advisory_lock($1)', [SCHEMA_LOCK]);
    await client.query(fs.readFileSync(path.join(__dirname, 'schema.sql'), 'utf8'));
    await client.query('SELECT pg_advisory_unlock($1)', [SCHEMA_LOCK]);
  } finally {
    client.release();
  }
  const { rows } = await pool.query(
    "SELECT table_name FROM information_schema.columns WHERE table_schema = current_schema() AND column_name = 'id'",
  );
  tablesWithId = new Set(rows.map((row) => row.table_name));
}

// A failed statement inside a script's own BEGIN would leave that connection in an aborted transaction.
async function exec(sql) {
  const client = await pool.connect();
  try {
    await client.query(sql);
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

// Inside `work`, use only the `tx` helpers: the exported ones run on other connections, outside the transaction.
async function transaction(work) {
  const client = await pool.connect();
  let broken = false;
  try {
    await client.query('BEGIN');
    await client.query('SELECT pg_advisory_xact_lock($1)', [WRITER_LOCK]);
    const result = await work(helpers(client));
    await client.query('COMMIT');
    return result;
  } catch (err) {
    await client.query('ROLLBACK').catch(() => { broken = true; });
    throw err;
  } finally {
    client.release(broken); // A connection that cannot roll back is discarded, not reused.
  }
}

module.exports = {
  init,
  close: () => pool.end(),
  transaction,
  exec,
  ...helpers({ query: (sql, params) => pool.query(sql, params) }),
};
