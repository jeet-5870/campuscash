const { describe, it, before, beforeEach, after } = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

// Set before the app loads: dotenv never overrides these, so server/.env cannot point tests at real data.
// Each run uses its own schema inside TEST_DATABASE_URL and drops it afterwards.
if (!process.env.TEST_DATABASE_URL) throw new Error('Set TEST_DATABASE_URL to a PostgreSQL connection string to run the tests');
const testSchema = `test_${crypto.randomBytes(6).toString('hex')}`;
const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'campuscash-test-'));
Object.assign(process.env, {
  NODE_ENV: 'test',
  DATABASE_URL: process.env.TEST_DATABASE_URL,
  DB_SCHEMA: testSchema,
  JWT_SECRET: crypto.randomBytes(32).toString('hex'),
  JWT_EXPIRES_IN: '1h',
  LOG_DIR: path.join(tempDir, 'logs'),
});

const request = require('supertest');
const jwt = require('jsonwebtoken');
const app = require('../server');
const db = require('../db');
const logger = require('../utils/logger');
const { ensureAdmin } = require('../middleware/auth');

const PASSWORD = 'Campus@123';
const INJECTION = "' OR 1=1 --";
const FUTURE = new Date(Date.now() + 30 * 86_400_000).toISOString().slice(0, 10);
const SUBMISSION = { content_url: 'https://www.instagram.com/reel/test/', disclosure_confirmed: true };
const ACCOUNTS = {
  student: 'student@campuscash.test',
  college: 'college@campuscash.test',
  otherCollege: 'lucknow.college@campuscash.test',
  brand: 'brand@campuscash.test',
  otherBrand: 'studynest@campuscash.test',
  admin: 'admin@campuscash.test',
};
const tokens = {};

const postInput = (changes) => ({
  title: 'GNM Admissions', course_name: 'GNM', course_category: 'Nursing/Paramedical',
  eligibility: '10+2 pass', annual_fee: 60000, seats: 10, benefit_amount: 1000,
  benefit_terms: 'Adjusted against tuition fee.', last_date: FUTURE, ...changes,
});
const campaignInput = (changes) => ({
  title: 'Test Reel', brief: 'Show the product', content_type: 'Instagram Reel',
  deliverables: 'One Reel with #Ad', payout: 900, creator_slots: 2, deadline: FUTURE, ...changes,
});

// `as` is an account name from ACCOUNTS.
function send(method, url, { as, token = tokens[as], body } = {}) {
  const req = request(app)[method](url);
  if (token) req.set('Authorization', `Bearer ${token}`);
  return body === undefined ? req : req.send(body);
}

async function call(status, method, url, options) {
  const res = await send(method, url, options);
  assert.equal(res.status, status, `${method.toUpperCase()} ${url} returned ${res.status}: ${JSON.stringify(res.body)}`);
  return res.body;
}

const total = async (sql, params) => (await db.get(sql, params)).total;
const userCount = () => total('SELECT COUNT(*) AS total FROM users');
const credits = (applicationId) => db.all(
  'SELECT student_id, type, amount FROM wallet_transactions WHERE campaign_application_id = ?',
  [applicationId],
);
const wallet = async () => (await call(200, 'get', '/api/wallet', { as: 'student' })).summary;

async function createSubmission() {
  const { campaign } = await call(201, 'post', '/api/campaigns', { as: 'brand', body: campaignInput() });
  const { application } = await call(201, 'post', `/api/campaigns/${campaign.id}/apply`, { as: 'student', body: {} });
  const url = `/api/campaigns/applications/${application.id}`;
  await call(200, 'patch', `${url}/status`, { as: 'brand', body: { status: 'Selected' } });
  await call(200, 'post', `${url}/submit`, { as: 'student', body: SUBMISSION });
  return application.id;
}

before(async () => {
  execFileSync(process.execPath, [path.join(__dirname, '..', 'seed.js')], { stdio: 'pipe' });
  await db.init();
  for (const [name, email] of Object.entries(ACCOUNTS)) {
    tokens[name] = (await call(200, 'post', '/api/auth/login', { body: { email, password: PASSWORD } })).token;
  }
});

after(async () => {
  await db.exec(`DROP SCHEMA IF EXISTS ${testSchema} CASCADE`).catch(() => {});
  await db.close().catch(() => {}); // The database may never have opened if setup failed.
  fs.rmSync(tempDir, { recursive: true, force: true });
});

describe('auth', () => {
  const profiles = {
    student: { city: 'Agra' },
    college: { college_name: 'Test College', city: 'Kanpur', verified: 1, is_active: 0 },
    brand: { company_name: 'Test Brand', industry: 'Retail', verified: 1 },
  };

  for (const [role, profile] of Object.entries(profiles)) {
    it(`registers and logs in a ${role}`, async () => {
      const email = `new.${role}@example.com`;
      const body = { role, name: 'New User', email, password: 'Secret@123', ...profile };
      const registered = await call(201, 'post', '/api/auth/register', { body });
      assert.equal(registered.user.role, role);
      assert.equal(registered.user.password_hash, undefined);
      if (role !== 'student') assert.equal(registered.profile.verified, 0, 'accounts cannot verify themselves');

      const { password_hash: hash } = await db.get('SELECT password_hash FROM users WHERE email = ?', [email]);
      assert.match(hash, /^\$2[aby]\$/);

      const login = await call(200, 'post', '/api/auth/login', { body: { email: email.toUpperCase(), password: body.password } });
      const me = await call(200, 'get', '/api/auth/me', { token: login.token });
      assert.equal(me.user.email, email);
    });
  }

  it('never registers an admin', async () => {
    const users = await userCount();
    const { fields } = await call(400, 'post', '/api/auth/register', {
      body: { role: 'admin', name: 'Intruder', email: 'intruder@example.com', password: 'Secret@123456' },
    });
    assert.ok(fields.role);
    assert.equal(await userCount(), users);
  });

  it('rejects a duplicate email with 409, ignoring case', async () => {
    const users = await userCount();
    const body = {
      role: 'student', name: 'Copy', email: ACCOUNTS.student.toUpperCase(), password: PASSWORD, city: 'Agra',
    };
    const { error } = await call(409, 'post', '/api/auth/register', { body });
    assert.equal(error, 'Email is already registered');
    assert.equal(await userCount(), users);
  });

  it('answers a wrong password and an unknown email identically with 401', async () => {
    const wrong = await call(401, 'post', '/api/auth/login', { body: { email: ACCOUNTS.student, password: 'wrong-password' } });
    const unknown = await call(401, 'post', '/api/auth/login', { body: { email: 'nobody@example.com', password: PASSWORD } });
    assert.deepEqual(wrong, unknown);
    assert.equal(wrong.token, undefined);
  });

  it('rejects missing, malformed, forged, expired and orphaned tokens with 401', async () => {
    const encode = (value) => Buffer.from(JSON.stringify(value)).toString('base64url');
    const invalid = {
      missing: undefined,
      malformed: 'not-a-jwt',
      forged: jwt.sign({}, 'x'.repeat(64), { subject: '1' }),
      unsigned: `${encode({ alg: 'none', typ: 'JWT' })}.${encode({ sub: '1' })}.`,
      expired: jwt.sign({ exp: Math.floor(Date.now() / 1000) - 60 }, process.env.JWT_SECRET, { subject: '1' }),
      orphaned: jwt.sign({}, process.env.JWT_SECRET, { subject: '999999' }),
    };
    for (const [kind, token] of Object.entries(invalid)) {
      const res = await send('get', '/api/auth/me', { token });
      assert.equal(res.status, 401, `${kind} token`);
    }
    await request(app).get('/api/auth/me').set('Authorization', `Basic ${tokens.student}`)
      .then((res) => assert.equal(res.status, 401, 'wrong scheme'));
  });
});

describe('role-based access control', () => {
  it('blocks students from creating admissions and campaigns', async () => {
    const count = () => total('SELECT (SELECT COUNT(*) FROM admission_posts) + (SELECT COUNT(*) FROM campaigns) AS total');
    const rows = await count();
    await call(403, 'post', '/api/admissions', { as: 'student', body: postInput() });
    await call(403, 'post', '/api/campaigns', { as: 'student', body: campaignInput() });
    assert.equal(await count(), rows);
  });

  it('allows only students into the wallet', async () => {
    for (const url of ['/api/wallet', '/api/wallet/transactions']) {
      await call(403, 'get', url, { as: 'brand' });
      await call(403, 'get', url, { as: 'college' });
      await call(401, 'get', url);
      await call(200, 'get', url, { as: 'student' });
    }
  });

  it("blocks a college from changing another college's post or leads", async () => {
    // Post 3 and admission application 2 belong to the Lucknow college.
    const snapshot = async () => ({
      post: await db.get('SELECT * FROM admission_posts WHERE id = 3'),
      lead: await db.get('SELECT * FROM admission_applications WHERE id = 2'),
    });
    const original = await snapshot();
    await call(404, 'patch', '/api/admissions/3', { as: 'college', body: { annual_fee: 1 } });
    await call(404, 'patch', '/api/admissions/applications/2/status', { as: 'college', body: { status: 'Rejected' } });
    assert.deepEqual(await snapshot(), original);
    // The owner can edit it, so the 404 above comes from the ownership check.
    await call(200, 'patch', '/api/admissions/3', { as: 'otherCollege', body: { seats: 121 } });
  });

  it("blocks a brand from acting on another brand's applicants", async () => {
    await call(404, 'patch', '/api/campaigns/applications/4/status', { as: 'otherBrand', body: { status: 'Selected' } });
    await call(404, 'post', '/api/campaigns/applications/3/approve', { as: 'otherBrand' });
    assert.deepEqual(await credits(3), []);
  });
});

describe('campaign flow and wallet integrity', () => {
  it('credits the exact payout once after create, apply, select, submit and approve', async () => {
    const start = await wallet();
    const { campaign } = await call(201, 'post', '/api/campaigns', { as: 'brand', body: campaignInput({ payout: 1250 }) });
    const applied = await call(201, 'post', `/api/campaigns/${campaign.id}/apply`, { as: 'student', body: { pitch: 'Pick me' } });
    assert.equal(applied.application.status, 'Applied');
    const url = `/api/campaigns/applications/${applied.application.id}`;

    await call(409, 'post', `${url}/approve`, { as: 'brand' });
    await call(409, 'post', `${url}/submit`, { as: 'student', body: SUBMISSION });
    const selected = await call(200, 'patch', `${url}/status`, { as: 'brand', body: { status: 'Selected' } });
    assert.equal(selected.application.status, 'Selected');

    await call(400, 'post', `${url}/submit`, { as: 'student', body: { ...SUBMISSION, disclosure_confirmed: false } });
    const submitted = await call(200, 'post', `${url}/submit`, { as: 'student', body: SUBMISSION });
    assert.equal(submitted.application.status, 'Submitted');
    assert.deepEqual(await credits(applied.application.id), [], 'no credit before approval');
    assert.equal((await wallet()).awaiting_approval, start.awaiting_approval + 1250);

    const approved = await call(200, 'post', `${url}/approve`, { as: 'brand' });
    assert.equal(approved.application.status, 'Approved');
    assert.equal(approved.transaction.amount, 1250);

    const end = await wallet();
    assert.equal(end.currency, 'INR');
    assert.equal(end.balance, start.balance + 1250);
    assert.equal(end.total_earned, start.total_earned + 1250);
    assert.equal(end.awaiting_approval, start.awaiting_approval);
    assert.deepEqual(await credits(applied.application.id), [
      { student_id: applied.application.student_id, type: 'credit', amount: 1250 },
    ]);
  });

  it('refuses a second approval without crediting again', async () => {
    const id = await createSubmission();
    const url = `/api/campaigns/applications/${id}/approve`;
    await call(200, 'post', url, { as: 'brand' });
    const { balance } = await wallet();
    const { error } = await call(409, 'post', url, { as: 'brand' });
    assert.equal(error, 'Cannot approve while status is Approved');
    assert.equal((await wallet()).balance, balance);
    assert.equal((await credits(id)).length, 1);
  });

  it('credits once when approvals arrive concurrently', async () => {
    const id = await createSubmission();
    const { balance } = await wallet();
    const responses = await Promise.all(Array.from(
      { length: 5 },
      () => send('post', `/api/campaigns/applications/${id}/approve`, { as: 'brand' }),
    ));
    assert.deepEqual(responses.map((res) => res.status).sort(), [200, 409, 409, 409, 409]);
    assert.equal((await wallet()).balance, balance + 900);
    assert.equal((await credits(id)).length, 1);
  });

  it('rolls back the approval if the wallet credit fails', async (t) => {
    const id = await createSubmission();
    t.mock.method(console, 'error', () => {}); // The expected 500 is logged by the server.
    await db.exec('ALTER TABLE wallet_transactions ADD CONSTRAINT fail_credit CHECK (false) NOT VALID');
    try {
      await call(500, 'post', `/api/campaigns/applications/${id}/approve`, { as: 'brand' });
    } finally {
      await db.exec('ALTER TABLE wallet_transactions DROP CONSTRAINT fail_credit');
    }
    const row = await db.get('SELECT status, approved_at FROM campaign_applications WHERE id = ?', [id]);
    assert.deepEqual({ ...row }, { status: 'Submitted', approved_at: null });
    assert.deepEqual(await credits(id), []);
  });
});

describe('public listings', () => {
  const keys = (value) => Object.keys(value).sort();

  it('returns open admissions without a token', async () => {
    const { posts } = await call(200, 'get', '/api/admissions');
    assert.ok(posts.length > 0);
    for (const field of ['title', 'course_name', 'course_category', 'city', 'college_name', 'annual_fee',
      'benefit_amount', 'benefit_terms', 'last_date', 'seats']) {
      assert.ok(posts.every((post) => post[field] !== undefined), field);
    }
    assert.ok(posts.every((post) => !Object.keys(post).some((key) => /student|email|phone|password/.test(key))));
  });

  it('shows anonymous visitors only allow-listed campaign fields', async () => {
    const { campaigns } = await call(200, 'get', '/api/campaigns');
    assert.ok(campaigns.length > 0);
    for (const campaign of campaigns) {
      assert.deepEqual(keys(campaign), ['asci_disclosure_required', 'brand_name', 'brief', 'category', 'city',
        'deadline', 'deliverable_type', 'id', 'max_creators', 'payout_per_creator', 'title']);
      assert.equal(campaign.asci_disclosure_required, true);
    }
  });

  it('hides full campaigns from visitors but not from signed-in students', async () => {
    const { campaign } = await call(201, 'post', '/api/campaigns', { as: 'brand', body: campaignInput({ creator_slots: 1 }) });
    const listed = async (options) => (await call(200, 'get', '/api/campaigns', options)).campaigns
      .find((item) => item.id === campaign.id);
    assert.ok(await listed());
    const { application } = await call(201, 'post', `/api/campaigns/${campaign.id}/apply`, { as: 'student', body: {} });
    await call(200, 'patch', `/api/campaigns/applications/${application.id}/status`, { as: 'brand', body: { status: 'Selected' } });
    assert.equal(await listed(), undefined);
    const full = await listed({ as: 'student' });
    assert.equal(full.slots_filled, 1);
    assert.ok(full.company_name && full.disclosure_notice && full.payout);
  });

  it('rejects an invalid token instead of silently treating it as anonymous', async () => {
    await call(401, 'get', '/api/campaigns', { token: 'not-a-jwt' });
  });
});

describe('edge cases and security', () => {
  it('blocks a duplicate admission application', async () => {
    await call(201, 'post', '/api/admissions/2/apply', { as: 'student', body: {} });
    const { error } = await call(409, 'post', '/api/admissions/2/apply', { as: 'student', body: {} });
    assert.equal(error, 'You have already applied');
    assert.equal(await total('SELECT COUNT(*) AS total FROM admission_applications WHERE post_id = 2 AND student_id = 1'), 1);
  });

  it('blocks a duplicate campaign application', async () => {
    await call(201, 'post', '/api/campaigns/2/apply', { as: 'student', body: {} });
    const { error } = await call(409, 'post', '/api/campaigns/2/apply', { as: 'student', body: {} });
    assert.equal(error, 'You have already applied');
    assert.equal(await total('SELECT COUNT(*) AS total FROM campaign_applications WHERE campaign_id = 2 AND student_id = 1'), 1);
  });

  it('rejects zero, negative and non-integer payouts', async () => {
    const campaigns = () => total('SELECT COUNT(*) AS total FROM campaigns');
    const rows = await campaigns();
    for (const payout of [0, -1, '-500', 10.5, 'free']) {
      const { fields } = await call(400, 'post', '/api/campaigns', { as: 'brand', body: campaignInput({ payout }) });
      assert.ok(fields.payout, `payout ${payout}`);
    }
    assert.equal(await campaigns(), rows);
    // The schema enforces it too, in case a future route skips validation.
    await assert.rejects(db.run('UPDATE campaigns SET payout = ? WHERE id = ?', [-1, 1]), /check constraint/);
  });

  it('rejects applications to closed and expired posts', async () => {
    const { post } = await call(201, 'post', '/api/admissions', { as: 'college', body: postInput() });
    const apply = () => call(409, 'post', `/api/admissions/${post.id}/apply`, { as: 'student', body: {} });
    await call(200, 'patch', `/api/admissions/${post.id}`, { as: 'college', body: { status: 'Closed' } });
    await apply();
    await db.run("UPDATE admission_posts SET status = 'Open', last_date = '2000-01-01' WHERE id = ?", [post.id]);
    await apply();
    const { posts } = await call(200, 'get', '/api/admissions');
    assert.ok(!posts.some((item) => item.id === post.id));
    assert.equal(await total('SELECT COUNT(*) AS total FROM admission_applications WHERE post_id = ?', [post.id]), 0);
  });

  it('does not let an injection string bypass login', async () => {
    const attempts = [
      [400, { email: INJECTION, password: PASSWORD }],
      [401, { email: "'OR'1'='1'--@example.com", password: PASSWORD }],
      [401, { email: ACCOUNTS.student, password: INJECTION }],
    ];
    for (const [status, body] of attempts) {
      const res = await call(status, 'post', '/api/auth/login', { body });
      assert.equal(res.token, undefined);
    }
  });

  it('treats injection strings in filters and IDs as plain data', async () => {
    const value = encodeURIComponent(INJECTION);
    assert.ok((await call(200, 'get', '/api/admissions')).posts.length > 0);
    assert.ok((await call(200, 'get', '/api/campaigns')).campaigns.length > 0);
    assert.deepEqual((await call(200, 'get', `/api/admissions?q=${value}`)).posts, []);
    assert.deepEqual((await call(200, 'get', `/api/admissions?city=${value}`)).posts, []);
    assert.deepEqual((await call(200, 'get', `/api/campaigns?q=${value}`)).campaigns, []);
    await call(400, 'get', `/api/admissions?category=${value}`);
    await call(400, 'get', `/api/campaigns?min_payout=${value}`);
    await call(404, 'get', `/api/admissions/${encodeURIComponent('1 OR 1=1')}`);
  });

  it('stores injection strings literally', async () => {
    const users = await userCount();
    const body = {
      role: 'student', name: INJECTION, email: 'literal@example.com', password: PASSWORD, city: 'Agra',
    };
    const { user, token } = await call(201, 'post', '/api/auth/register', { body });
    assert.equal(user.name, INJECTION);
    const { application } = await call(201, 'post', '/api/admissions/1/apply', { token, body: { message: INJECTION } });
    assert.equal(application.message, INJECTION);
    assert.equal(await userCount(), users + 1);
  });
});

describe('admin', () => {
  const routes = [
    ['get', '/overview'], ['get', '/system'], ['get', '/accounts'], ['get', '/admissions'], ['get', '/campaigns'],
    ['patch', '/colleges/4/verify'], ['patch', '/brands/7/verify'], ['patch', '/users/1'],
    ['patch', '/admissions/1'], ['patch', '/campaigns/1'], ['get', '/logs?file=access'],
  ];
  const login = (status, email, password = PASSWORD) => call(status, 'post', '/api/auth/login', { body: { email, password } });
  const patch = (status, url, body) => call(status, 'patch', `/api/admin${url}`, { as: 'admin', body });

  it('signs in with a null profile', async () => {
    const session = await login(200, ACCOUNTS.admin);
    assert.equal(session.user.role, 'admin');
    assert.equal(session.profile, null);
    assert.equal((await call(200, 'get', '/api/auth/me', { as: 'admin' })).profile, null);
  });

  it('admits only admins to every admin route', async () => {
    for (const [method, url] of routes) {
      const body = method === 'patch' ? {} : undefined;
      await call(401, method, `/api/admin${url}`, { body });
      for (const as of ['student', 'college', 'brand']) await call(403, method, `/api/admin${url}`, { as, body });
    }
  });

  it('reports totals and system status that match the database', async () => {
    const { overview } = await call(200, 'get', '/api/admin/overview', { as: 'admin' });
    assert.equal(overview.students, await total("SELECT COUNT(*) AS total FROM users WHERE role = 'student'"));
    assert.equal(overview.colleges_verified + overview.colleges_pending, await total('SELECT COUNT(*) AS total FROM college_profiles'));
    assert.equal(overview.total_credited, await total('SELECT SUM(amount) AS total FROM wallet_transactions'));
    const { system } = await call(200, 'get', '/api/admin/system', { as: 'admin' });
    assert.equal(system.node_version, process.version);
    assert.equal(system.node_env, 'test');
    assert.ok(system.database_bytes > 0 && system.uptime_seconds >= 0);
    assert.equal(system.tables.users, await userCount());
    assert.deepEqual(Object.keys(system.tables), ['users', 'admission_posts', 'admission_applications',
      'campaigns', 'campaign_applications', 'wallet_transactions']);
  });

  it('lists non-admin accounts without password hashes', async () => {
    const { accounts } = await call(200, 'get', '/api/admin/accounts', { as: 'admin' });
    assert.equal(accounts.length, await total("SELECT COUNT(*) AS total FROM users WHERE role != 'admin'"));
    assert.ok(accounts.every((account) => account.role !== 'admin' && !('password_hash' in account)));
  });

  it('verifies and unverifies only matching accounts', async () => {
    const flag = (table, id) => total(`SELECT verified AS total FROM ${table} WHERE user_id = ?`, [id]);
    await patch(200, '/brands/9/verify', { verified: 1 });
    assert.equal(await flag('brand_profiles', 9), 1);
    await patch(200, '/colleges/4/verify', { verified: 0 });
    assert.equal(await flag('college_profiles', 4), 0);
    await patch(200, '/colleges/4/verify', { verified: 1 });
    for (const verified of [2, '1', true, undefined]) await patch(400, '/colleges/4/verify', { verified });
    await patch(404, '/colleges/7/verify', { verified: 1 });
  });

  it('edits users and refuses to suspend an admin', async () => {
    const { user } = await patch(200, '/users/2', { name: '  Priya S  ', phone: '', role: 'admin' });
    assert.deepEqual([user.name, user.phone, user.role], ['Priya S', null, 'student']);
    await patch(400, '/users/2', { phone: '123' });
    await patch(400, '/users/2', { role: 'admin' });
    await patch(404, '/users/999999', { name: 'Nobody' });
    const { error } = await patch(409, '/users/10', { is_active: 0 });
    assert.equal(error, 'You cannot suspend your own account');
    await call(200, 'get', '/api/admin/overview', { as: 'admin' });
  });

  it('locks out a suspended account, hides its listings and restores both', async () => {
    const posts = async () => (await call(200, 'get', '/api/admissions')).posts.filter((p) => p.college_id === 5).length;
    const before = await posts();
    assert.ok(before > 0);
    await patch(200, '/users/5', { is_active: 0 });
    await login(403, ACCOUNTS.otherCollege);
    await login(401, ACCOUNTS.otherCollege, 'wrong-password');
    await call(403, 'get', '/api/auth/me', { as: 'otherCollege' });
    await call(403, 'get', '/api/admissions/mine', { as: 'otherCollege' });
    assert.equal(await posts(), 0);
    await call(404, 'get', '/api/admissions/4');
    await call(404, 'post', '/api/admissions/4/apply', { as: 'student', body: {} });
    await patch(200, '/users/5', { is_active: 1 });
    assert.equal(await posts(), before);
    await call(200, 'get', '/api/auth/me', { as: 'otherCollege' });

    await patch(200, '/users/9', { is_active: 0 });
    const { campaigns } = await call(200, 'get', '/api/campaigns');
    assert.ok(!campaigns.some((c) => c.brand_name === 'Agra Petha Co.'));
    await call(404, 'get', '/api/campaigns/4');
    await call(404, 'post', '/api/campaigns/4/apply', { as: 'student', body: {} });
    await patch(200, '/users/9', { is_active: 1 });
  });

  it('edits admission posts without rewriting what students were offered', async () => {
    const snapshot = () => db.get('SELECT benefit_amount, benefit_terms FROM admission_applications WHERE id = 1');
    const offered = { ...await snapshot() };
    const { post } = await patch(200, '/admissions/1', { benefit_amount: 100, benefit_terms: 'Revised terms.', college_id: 5, seats: 1 });
    assert.deepEqual([post.benefit_amount, post.college_id, post.seats], [100, 4, 60]);
    assert.deepEqual({ ...await snapshot() }, offered);
    await patch(400, '/admissions/1', { college_id: 5 });
    await patch(400, '/admissions/1', { annual_fee: -1 });
    await patch(400, '/admissions/1', { last_date: '2000-01-01' });
    await patch(200, '/admissions/1', { status: 'Closed' });
    await db.run("UPDATE admission_posts SET last_date = '2000-01-01' WHERE id = 1");
    await patch(409, '/admissions/1', { status: 'Open' });
    await patch(200, '/admissions/1', { status: 'Open', last_date: FUTURE });
  });

  it('freezes the campaign offer once creators have applied', async () => {
    // Campaign 2 has a submitted and a pending application.
    await patch(409, '/campaigns/2', { payout: 1 });
    await patch(409, '/campaigns/2', { disclosure_tag: '#PaidPartnership' });
    await patch(400, '/campaigns/2', { payout: 0 });
    await patch(200, '/campaigns/2', { payout: 1200, title: 'Renamed' });
    assert.equal(await total('SELECT payout AS total FROM campaigns WHERE id = 2'), 1200);
    const { campaign } = await call(201, 'post', '/api/campaigns', { as: 'brand', body: campaignInput() });
    const edited = await patch(200, `/campaigns/${campaign.id}`, { payout: 1100, disclosure_tag: '#PaidPartnership', status: 'Closed' });
    assert.deepEqual([edited.campaign.payout, edited.campaign.status], [1100, 'Closed']);
    const id = await createSubmission();
    const { campaign_id: submitted } = await db.get('SELECT campaign_id FROM campaign_applications WHERE id = ?', [id]);
    await db.run('INSERT INTO campaign_applications (campaign_id, student_id, status) VALUES (?, 2, ?)', [submitted, 'Selected']);
    await patch(409, `/campaigns/${submitted}`, { creator_slots: 1 });
  });

  it('refuses the published admin password in production', async () => {
    process.env.NODE_ENV = 'production';
    try {
      await login(403, ACCOUNTS.admin);
      await login(200, ACCOUNTS.student);
    } finally {
      process.env.NODE_ENV = 'test';
    }
  });

  it('creates and re-keys an admin from the environment, but never promotes a user', async () => {
    const env = { ADMIN_EMAIL: 'Owner@Example.com', ADMIN_PASSWORD: 'first-long-password' };
    await ensureAdmin(env);
    await ensureAdmin({ ...env, ADMIN_PASSWORD: 'second-long-password' });
    assert.equal((await login(200, 'owner@example.com', 'second-long-password')).user.role, 'admin');
    await login(401, 'owner@example.com', 'first-long-password');
    await assert.rejects(ensureAdmin({ ...env, ADMIN_PASSWORD: 'short' }), /12 to 72/);
    await assert.rejects(ensureAdmin({ ADMIN_PASSWORD: env.ADMIN_PASSWORD }), /ADMIN_EMAIL/);
    await assert.rejects(ensureAdmin({ ...env, ADMIN_EMAIL: ACCOUNTS.student }), /non-admin/);
    await login(200, ACCOUNTS.student);
    await ensureAdmin({});
  });
});

describe('logging', () => {
  // Entries are written asynchronously, so poll until the expected line appears.
  async function find(file, text) {
    for (let attempt = 0; attempt < 40; attempt += 1) {
      const lines = await logger.tail(file, 500);
      const hit = lines.filter((line) => line.includes(text));
      if (hit.length) return hit;
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
    return assert.fail(`${file}.log has no line containing ${text}`);
  }
  const login = (status, email, password = PASSWORD) => call(status, 'post', '/api/auth/login', { body: { email, password } });
  const patch = (status, url, body) => call(status, 'patch', `/api/admin${url}`, { as: 'admin', body });

  it('records requests with status, duration, user and no query string', async () => {
    await call(200, 'get', '/api/auth/me?secret=1', { as: 'student' });
    const [line] = await find('access', 'GET /api/auth/me');
    assert.match(line, /^\[\d{4}-\d\d-\d\dT[\d:.]+Z\] \[INFO\] GET \/api\/auth\/me \| /);
    assert.doesNotMatch(line, /secret/);
    const meta = JSON.parse(line.split(' | ')[1]);
    assert.equal(meta.status, 200);
    assert.equal(meta.role, 'student');
    assert.equal(typeof meta.duration_ms, 'number');
    assert.ok(meta.userId && meta.ip);
  });

  it('logs auth events without passwords or tokens', async () => {
    const wrong = 'Wrong-password-9';
    await login(401, ACCOUNTS.student, wrong);
    await login(401, 'nobody@campuscash.test', wrong);
    const session = await login(200, ACCOUNTS.student);
    const failed = await find('auth', 'login failed');
    assert.ok(failed.some((line) => line.includes(ACCOUNTS.student) && line.includes('wrong_password')));
    assert.ok(failed.some((line) => line.includes('nobody@campuscash.test') && line.includes('unknown_email')));
    await find('auth', 'login success');
    const everything = (await logger.tail('auth', 500)).join('\n') + (await logger.tail('access', 500)).join('\n');
    assert.ok(!everything.includes(wrong));
    assert.ok(!everything.includes(session.token));
  });

  it('logs suspended-account blocks at login and on an existing token', async () => {
    const email = `logs-${Date.now()}@campuscash.test`;
    const input = { role: 'student', name: 'Log Tester', email, password: PASSWORD, city: 'Kanpur' };
    const { token, user } = await call(201, 'post', '/api/auth/register', { body: input });
    await find('auth', `"email":"${email}"`);
    await patch(200, `/users/${user.id}`, { is_active: 0 });
    await login(403, email);
    await call(403, 'get', '/api/auth/me', { token });
    await find('auth', 'login blocked: account suspended');
    await find('auth', 'request blocked: account suspended');
    const [audit] = await find('audit', `"targetUserId":${user.id}`);
    assert.match(audit, /user suspended/);
  });

  it('logs the wallet credit with the approval', async () => {
    const { campaign } = await call(201, 'post', '/api/campaigns', { as: 'brand', body: campaignInput({ payout: 777 }) });
    const { application } = await call(201, 'post', `/api/campaigns/${campaign.id}/apply`, { as: 'student', body: {} });
    await call(200, 'patch', `/api/campaigns/applications/${application.id}/status`, { as: 'brand', body: { status: 'Selected' } });
    await call(200, 'post', `/api/campaigns/applications/${application.id}/submit`, { as: 'student', body: SUBMISSION });
    await call(200, 'post', `/api/campaigns/applications/${application.id}/approve`, { as: 'brand' });
    const meta = JSON.parse((await find('audit', 'wallet credit')).at(-1).split(' | ')[1]);
    assert.equal(meta.amount, 777);
    assert.equal(meta.role, 'brand');
    await find('audit', 'campaign content approved');
  });

  it('does not log a failed change as done', async () => {
    const before = (await logger.tail('audit', 500)).length;
    await call(404, 'post', '/api/campaigns/applications/999999/approve', { as: 'brand' });
    assert.equal((await logger.tail('audit', 500)).length, before);
  });

  it('writes 500 errors with a stack trace to error.log only', async () => {
    const original = db.get;
    db.get = async () => { throw new Error('database exploded'); };
    try {
      await call(500, 'get', '/api/health');
    } finally {
      db.get = original;
    }
    const [line] = await find('error', 'GET /api/health');
    assert.match(line, /database exploded/);
    assert.match(line, /stack/);
    assert.ok(!line.includes('\n'));
    await find('access', '[ERROR] GET /api/health');
  });

  it('serves allow-listed files to admins only', async () => {
    const body = await call(200, 'get', '/api/admin/logs?file=access&lines=3', { as: 'admin' });
    assert.equal(body.file, 'access');
    assert.ok(body.lines.length > 0 && body.lines.length <= 3);
    const unseen = await call(200, 'get', '/api/admin/logs?file=error', { as: 'admin' });
    assert.ok(Array.isArray(unseen.lines));
    await call(401, 'get', '/api/admin/logs?file=access');
    await call(403, 'get', '/api/admin/logs?file=access', { as: 'student' });
  });

  it('rejects anything but the four file names', async () => {
    for (const file of ['../../.env', '..%2F..%2F.env', 'access.log', 'ACCESS', '/etc/passwd', 'access/../auth', '']) {
      await call(400, 'get', `/api/admin/logs?file=${file}`, { as: 'admin' });
    }
    await call(400, 'get', '/api/admin/logs', { as: 'admin' });
    await call(400, 'get', '/api/admin/logs?file=access&lines=0', { as: 'admin' });
    await call(400, 'get', '/api/admin/logs?file=access&lines=501', { as: 'admin' });
    await assert.rejects(logger.tail('../server', 5), RangeError);
  });

  it('returns an empty list when a log file is missing', async () => {
    const file = path.join(tempDir, 'logs', 'audit.log');
    await logger.tail('audit', 1);
    const kept = fs.readFileSync(file);
    fs.rmSync(file);
    try {
      assert.deepEqual((await call(200, 'get', '/api/admin/logs?file=audit', { as: 'admin' })).lines, []);
    } finally {
      fs.writeFileSync(file, kept);
    }
  });
});

describe('notifications', () => {
  const join = async (city = 'Kanpur') => {
    const email = `n-${crypto.randomUUID()}@campuscash.test`;
    const { token, user } = await call(201, 'post', '/api/auth/register', {
      body: { role: 'student', name: 'Notice Tester', email, password: PASSWORD, city },
    });
    return { token, id: user.id };
  };
  const inbox = (token) => call(200, 'get', '/api/notifications', { token });
  const titles = async (token) => (await inbox(token)).notifications.map((n) => n.title);

  it('requires a signed-in user and returns only their own notifications', async () => {
    await call(401, 'get', '/api/notifications');
    const { notifications, unread_count: unread } = await inbox(tokens.student);
    assert.ok(notifications.length <= 30);
    assert.equal(unread, notifications.filter((n) => !n.is_read).length);
    const { notifications: others } = await inbox(tokens.college);
    assert.ok(others.every((n) => !notifications.some((mine) => mine.id === n.id)));
  });

  it('tells students in the same city about a new admission post and campaign, and nobody else', async () => {
    const local = await join('Kanpur');
    const away = await join('Agra');
    await call(201, 'post', '/api/admissions', { as: 'college', body: postInput({ title: 'Fan-out GNM' }) });
    await call(201, 'post', '/api/campaigns', { as: 'brand', body: campaignInput({ city: 'Kanpur', title: 'Fan-out Reel' }) });
    await call(201, 'post', '/api/campaigns', { as: 'brand', body: campaignInput({ title: 'Nationwide Reel' }) });
    const [campaign, admission] = (await inbox(local.token)).notifications;
    assert.equal(admission.type, 'opportunity');
    assert.equal(admission.link, '/student?tab=admissions');
    assert.match(campaign.message, /₹900/);
    assert.equal((await inbox(local.token)).unread_count, 2);
    assert.equal((await inbox(away.token)).notifications.length, 0);
  });

  it('skips suspended students when announcing a listing', async () => {
    const student = await join('Kanpur');
    await call(200, 'patch', `/api/admin/users/${student.id}`, { as: 'admin', body: { is_active: 0 } });
    await call(201, 'post', '/api/admissions', { as: 'college', body: postInput() });
    const row = await db.get('SELECT COUNT(*) AS total FROM notifications WHERE user_id = ?', [student.id]);
    assert.equal(row.total, 0);
  });

  it('notifies the student when a college changes an application status', async () => {
    const student = await join();
    const { post } = await call(201, 'post', '/api/admissions', { as: 'college', body: postInput() });
    const { application } = await call(201, 'post', `/api/admissions/${post.id}/apply`, { token: student.token, body: {} });
    assert.ok((await titles(tokens.college)).includes('New application'));
    await call(200, 'patch', `/api/admissions/applications/${application.id}/status`, { as: 'college', body: { status: 'Contacted' } });
    const [latest] = (await inbox(student.token)).notifications;
    assert.equal(latest.title, 'Application contacted');
    assert.match(latest.message, /updated your application for GNM Admissions to Contacted/);
    assert.doesNotMatch(latest.message, /guarantee|scholarship/i);
    assert.equal(latest.link, '/student/applications');
  });

  it('does not notify when a status change is refused', async () => {
    const student = await join();
    const { post } = await call(201, 'post', '/api/admissions', { as: 'college', body: postInput() });
    const { application } = await call(201, 'post', `/api/admissions/${post.id}/apply`, { token: student.token, body: {} });
    await call(200, 'patch', `/api/admissions/applications/${application.id}/status`, { as: 'college', body: { status: 'Rejected' } });
    const before = (await inbox(student.token)).notifications.length;
    await call(409, 'patch', `/api/admissions/applications/${application.id}/status`, { as: 'college', body: { status: 'Admitted' } });
    assert.equal((await inbox(student.token)).notifications.length, before);
  });

  it('notifies through select, changes requested and approval, crediting the wallet in the same step', async () => {
    const student = await join();
    const { campaign } = await call(201, 'post', '/api/campaigns', { as: 'brand', body: campaignInput({ payout: 1234 }) });
    const { application } = await call(201, 'post', `/api/campaigns/${campaign.id}/apply`, { token: student.token, body: {} });
    const status = (value) => call(200, 'patch', `/api/campaigns/applications/${application.id}/status`, { as: 'brand', body: { status: value } });
    const submit = () => call(200, 'post', `/api/campaigns/applications/${application.id}/submit`, { token: student.token, body: SUBMISSION });

    await status('Selected');
    assert.equal((await inbox(student.token)).notifications[0].title, 'You were selected');
    await submit();
    await status('Selected');
    assert.equal((await inbox(student.token)).notifications[0].title, 'Changes requested');
    await submit();
    await call(200, 'post', `/api/campaigns/applications/${application.id}/approve`, { as: 'brand' });

    const [payout] = (await inbox(student.token)).notifications;
    assert.equal(payout.type, 'wallet');
    assert.equal(payout.message, '₹1,234 was added to your wallet for Test Reel.');
    assert.equal(payout.link, '/student/wallet');
    const brandTitles = await titles(tokens.brand);
    assert.ok(brandTitles.includes('New creator application') && brandTitles.includes('Content submitted'));
    const credits = await db.get('SELECT COUNT(*) AS total FROM wallet_transactions WHERE campaign_application_id = ?', [application.id]);
    assert.equal(credits.total, 1);
  });

  it('notifies when a brand declines a creator', async () => {
    const student = await join();
    const { campaign } = await call(201, 'post', '/api/campaigns', { as: 'brand', body: campaignInput() });
    const { application } = await call(201, 'post', `/api/campaigns/${campaign.id}/apply`, { token: student.token, body: {} });
    await call(200, 'patch', `/api/campaigns/applications/${application.id}/status`, { as: 'brand', body: { status: 'Rejected' } });
    assert.equal((await inbox(student.token)).notifications[0].title, 'Application not selected');
  });

  it('marks one or all notifications read, only for the owner', async () => {
    const student = await join();
    await call(201, 'post', '/api/admissions', { as: 'college', body: postInput() });
    await call(201, 'post', '/api/admissions', { as: 'college', body: postInput() });
    const { notifications, unread_count: unread } = await inbox(student.token);
    assert.equal(unread, 2);
    await call(404, 'patch', '/api/notifications/read', { as: 'college', body: { id: notifications[0].id } });
    assert.equal((await inbox(student.token)).unread_count, 2);
    assert.deepEqual(await call(200, 'patch', '/api/notifications/read', { token: student.token, body: { id: notifications[0].id } }), { unread_count: 1 });
    assert.deepEqual(await call(200, 'patch', '/api/notifications/read', { token: student.token, body: { id: notifications[0].id } }), { unread_count: 1 });
    assert.deepEqual(await call(200, 'patch', '/api/notifications/read', { token: student.token, body: { all: true } }), { unread_count: 0 });
    for (const body of [{}, { id: 'x' }, { id: 0 }, { id: 1.5 }, { all: 'yes' }]) {
      await call(400, 'patch', '/api/notifications/read', { token: student.token, body });
    }
    await call(404, 'patch', '/api/notifications/read', { token: student.token, body: { id: 99999999 } });
    await call(401, 'patch', '/api/notifications/read', { body: { all: true } });
  });

  it('returns the newest 30 first while counting every unread one', async () => {
    const student = await join();
    for (let i = 1; i <= 35; i += 1) {
      await db.run("INSERT INTO notifications (user_id, type, title, message) VALUES (?, 'campaign', ?, 'm')", [student.id, `n${i}`]);
    }
    const { notifications, unread_count: unread } = await inbox(student.token);
    assert.equal(notifications.length, 30);
    assert.equal(notifications[0].title, 'n35');
    assert.equal(unread, 35);
  });

  it('rejects unknown notification types', async () => {
    await assert.rejects(db.run("INSERT INTO notifications (user_id, type, title, message) VALUES (1, 'bogus', 't', 'm')"), /check constraint/);
  });
});

describe('concurrent writes', () => {
  const join = async () => (await call(201, 'post', '/api/auth/register', {
    body: { role: 'student', name: 'Racer', email: `r-${crypto.randomUUID()}@campuscash.test`, password: PASSWORD, city: 'Agra' },
  })).token;

  it('admits only as many students as there are seats when decisions arrive together', async () => {
    const { post } = await call(201, 'post', '/api/admissions', { as: 'college', body: postInput({ seats: 1 }) });
    const applications = [];
    for (let i = 0; i < 4; i += 1) {
      const token = await join();
      applications.push((await call(201, 'post', `/api/admissions/${post.id}/apply`, { token, body: {} })).application.id);
    }
    const results = await Promise.all(applications.map((id) => request(app)
      .patch(`/api/admissions/applications/${id}/status`)
      .set('Authorization', `Bearer ${tokens.college}`)
      .send({ status: 'Admitted' })));
    assert.deepEqual(results.map((r) => r.status).sort(), [200, 409, 409, 409]);
    assert.equal(await total("SELECT COUNT(*) AS total FROM admission_applications WHERE post_id = ? AND status = 'Admitted'", [post.id]), 1);
  });

  it('credits a payout once when the brand approves twice at the same moment', async () => {
    const id = await createSubmission();
    const results = await Promise.all([1, 2].map(() => request(app)
      .post(`/api/campaigns/applications/${id}/approve`)
      .set('Authorization', `Bearer ${tokens.brand}`)));
    assert.deepEqual(results.map((r) => r.status).sort(), [200, 409]);
    assert.equal((await credits(id)).length, 1);
  });
});

describe('apk download', () => {
  const http = require('node:http');
  const apk = Buffer.concat([Buffer.from('PK'), crypto.randomBytes(200_000)]);
  const held = new Set();
  let origin;
  let upstream;
  let web;
  let url;

  before(async () => {
    upstream = http.createServer((req, res) => {
      if (req.url === '/apk') return res.writeHead(302, { Location: '/files/CampusCash.apk' }).end();
      if (req.url === '/files/CampusCash.apk') return res.writeHead(200, { 'Content-Length': apk.length }).end(apk);
      if (req.url === '/hang') { held.add(res); return res.writeHead(200).write('PK'); }
      return res.writeHead(req.url === '/gone' ? 404 : 500).end();
    });
    web = http.createServer(app);
    await Promise.all([upstream, web].map((s) => new Promise((resolve) => s.listen(0, '127.0.0.1', resolve))));
    origin = `http://127.0.0.1:${upstream.address().port}`;
    url = `http://127.0.0.1:${web.address().port}/api/download/apk`;
  });
  after(async () => {
    delete process.env.APK_SOURCE_URL;
    held.forEach((res) => res.destroy());
    await Promise.all([upstream, web].map((s) => { s.closeAllConnections(); return new Promise((resolve) => s.close(resolve)); }));
  });
  const from = (route) => { process.env.APK_SOURCE_URL = `${origin}${route}`; };

  it('streams the file through our domain with download headers, following the upstream redirect', async () => {
    from('/apk');
    const res = await fetch(url, { redirect: 'manual' });
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('content-disposition'), 'attachment; filename="CampusCash.apk"');
    assert.equal(res.headers.get('content-type'), 'application/vnd.android.package-archive');
    assert.equal(res.headers.get('content-length'), String(apk.length));
    assert.equal(res.headers.get('location'), null);
    assert.ok(Buffer.from(await res.arrayBuffer()).equals(apk));
  });

  it('reports a missing or broken release instead of sending an empty file', async () => {
    from('/gone');
    assert.equal((await fetch(url)).status, 404);
    from('/broken');
    assert.equal((await fetch(url)).status, 502);
    process.env.APK_SOURCE_URL = 'http://127.0.0.1:1/apk';
    const res = await fetch(url);
    assert.equal(res.status, 502);
    assert.doesNotMatch(await res.text(), /127\.0\.0\.1|github/);
  });

  it('limits simultaneous downloads and frees the slot when a visitor leaves', async () => {
    from('/hang');
    const clients = await Promise.all(Array.from({ length: 5 }, () => new Promise((resolve) => {
      const req = http.get(url, (res) => { res.once('data', () => resolve(req)); });
    })));
    const blocked = await fetch(url);
    assert.equal(blocked.status, 503);
    assert.ok(blocked.headers.get('retry-after'));
    clients.forEach((req) => req.destroy());
    from('/apk');
    let status;
    for (let attempt = 0; attempt < 40 && status !== 200; attempt += 1) {
      status = (await fetch(url)).status;
      if (status !== 200) await new Promise((resolve) => setTimeout(resolve, 25));
    }
    assert.equal(status, 200);
  });
});

describe('apk download from a private repository', () => {
  const http = require('node:http');
  const TOKEN = 'ghp_test_token_value';
  const apk = Buffer.concat([Buffer.from('PK'), crypto.randomBytes(100_000)]);
  const seen = [];
  let mode = 'ok';
  let github;
  let web;
  let url;

  before(async () => {
    github = http.createServer((req, res) => {
      const origin = `http://127.0.0.1:${github.address().port}`;
      seen.push({ path: req.url, ...req.headers });
      const authorised = req.headers.authorization === `Bearer ${TOKEN}` && req.headers['user-agent'] === 'campuscash-api';
      if (req.url.startsWith('/signed/')) {
        return req.headers.authorization ? res.writeHead(403).end() : res.writeHead(200, { 'Content-Length': apk.length }).end(apk);
      }
      if (!authorised) return res.writeHead(401).end('{"message":"Bad credentials"}');
      if (req.url === '/repos/jeet-5870/campuscash/releases/latest') {
        if (mode === 'no-release') return res.writeHead(404).end();
        if (mode === 'api-down') return res.writeHead(500).end();
        const assets = mode === 'no-asset' ? [{ name: 'other.zip', url: `${origin}/assets/9` }] : [{ name: 'other.zip', url: `${origin}/assets/9` }, { name: 'CampusCash.apk', url: `${origin}/assets/1` }];
        return res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({ assets }));
      }
      if (req.url === '/assets/1' && req.headers.accept === 'application/octet-stream') {
        return mode === 'bad-asset' ? res.writeHead(500).end() : res.writeHead(302, { Location: `${origin}/signed/abc` }).end();
      }
      return res.writeHead(404).end();
    });
    web = http.createServer(app);
    await Promise.all([github, web].map((s) => new Promise((resolve) => s.listen(0, '127.0.0.1', resolve))));
    url = `http://127.0.0.1:${web.address().port}/api/download/apk`;
  });
  beforeEach(() => {
    seen.length = 0;
    mode = 'ok';
    delete process.env.APK_SOURCE_URL;
    process.env.GITHUB_TOKEN = TOKEN;
    process.env.GITHUB_API_URL = `http://127.0.0.1:${github.address().port}`;
  });
  after(async () => {
    delete process.env.GITHUB_TOKEN;
    delete process.env.GITHUB_API_URL;
    await Promise.all([github, web].map((s) => { s.closeAllConnections(); return new Promise((resolve) => s.close(resolve)); }));
  });

  it('looks up the asset with the token, then downloads from the signed link without it', async () => {
    const res = await fetch(url);
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('content-type'), 'application/vnd.android.package-archive');
    assert.equal(res.headers.get('content-disposition'), 'attachment; filename="CampusCash.apk"');
    assert.ok(Buffer.from(await res.arrayBuffer()).equals(apk));
    const [release, asset, signed] = seen;
    assert.equal(release.accept, 'application/vnd.github+json');
    assert.equal(asset.accept, 'application/octet-stream');
    assert.equal(asset.authorization, `Bearer ${TOKEN}`);
    assert.equal(signed.path, '/signed/abc');
    assert.equal(signed.authorization, undefined);
  });

  it('returns 404 when there is no release or no CampusCash.apk asset', async () => {
    mode = 'no-asset';
    assert.equal((await fetch(url)).status, 404);
    mode = 'no-release';
    assert.equal((await fetch(url)).status, 404);
  });

  it('returns 502 without leaking the token or GitHub when GitHub fails', async () => {
    for (const failing of ['api-down', 'bad-asset']) {
      mode = failing;
      const res = await fetch(url);
      assert.equal(res.status, 502);
      assert.doesNotMatch(await res.text(), new RegExp(`${TOKEN}|github|127\\.0\\.0\\.1|Bearer`, 'i'));
    }
    process.env.GITHUB_TOKEN = 'rejected-token';
    const res = await fetch(url);
    assert.equal(res.status, 502);
    assert.doesNotMatch(await res.text(), /rejected-token|Bad credentials/);
    assert.ok(!(await logger.tail('error', 500)).join('\n').includes(TOKEN));
  });

  it('lets APK_SOURCE_URL override the token and never sends it there', async () => {
    process.env.APK_SOURCE_URL = `http://127.0.0.1:${github.address().port}/signed/direct`;
    assert.equal((await fetch(url)).status, 200);
    assert.equal(seen.length, 1);
    assert.equal(seen[0].authorization, undefined);
  });
});
