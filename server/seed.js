const fs = require('node:fs');
const path = require('node:path');
require('dotenv').config({ path: path.join(__dirname, '.env') });
const db = require('./db');

// Never deletes anything: a database that already has users is left exactly as it is.
async function seed() {
  if (process.env.NODE_ENV === 'production') throw new Error('Refusing to load demo data into a production database');
  await db.init();
  const { count } = await db.get('SELECT COUNT(*) AS count FROM users');
  if (count === 0) await db.exec(fs.readFileSync(path.join(__dirname, 'seed.sql'), 'utf8'));
  await db.close();
  console.log(count === 0 ? 'Demo data loaded' : 'Database already has users; nothing was changed');
}

seed().catch((err) => {
  console.error(err.message);
  process.exit(1);
});
