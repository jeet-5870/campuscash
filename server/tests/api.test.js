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
const mailer = require('../utils/mailer');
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
  agent: 'agent@campuscash.test',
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

// Mail is sent after the response, so wait for it to land in the in-memory mailbox.
async function mailTo(email, after = 0) {
  for (let i = 0; i < 100; i += 1) {
    const found = mailer.outbox.slice(after).filter((mail) => mail.to === email.trim().toLowerCase()).pop();
    if (found) return found;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  throw new Error(`No email arrived for ${email}`);
}
const tokenIn = (mail) => new URL(mail.link).searchParams.get('token');
const verifyToken = (token) => call(200, 'post', '/api/auth/verify-email', { body: { token } });
// Registers, then follows the emailed link. Returns { token, user, profile } like a login.
async function signUp(body) {
  const mark = mailer.outbox.length;
  await call(201, 'post', '/api/auth/register', { body });
  return verifyToken(tokenIn(await mailTo(body.email, mark)));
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
    it(`registers a ${role}, then signs in after verifying the email`, async () => {
      const email = `new.${role}@example.com`;
      const body = { role, name: 'New User', email, password: 'Secret@123', ...profile };
      const registered = await call(201, 'post', '/api/auth/register', { body });
      assert.deepEqual(registered, { message: 'Verification link sent to your email.' });

      const { password_hash: hash, email_verified: verified } = await db.get('SELECT password_hash, email_verified FROM users WHERE email = ?', [email]);
      assert.match(hash, /^\$2[aby]\$/);
      assert.equal(verified, false);
      const login = { email: email.toUpperCase(), password: body.password };
      assert.deepEqual(await call(403, 'post', '/api/auth/login', { body: login }), {
        error: 'Please verify your email before logging in.', needsVerification: true,
      });

      const session = await verifyToken(tokenIn(await mailTo(email)));
      assert.equal(session.user.role, role);
      assert.equal(session.user.password_hash, undefined);
      if (role !== 'student') assert.equal(session.profile.verified, 0, 'accounts cannot verify themselves');
      assert.equal((await call(200, 'post', '/api/auth/login', { body: login })).user.email, email);
      assert.equal((await call(200, 'get', '/api/auth/me', { token: session.token })).user.email, email);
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
    assert.equal(error, "This submission can't be approved while it is Approved.");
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
    const { user, token } = await signUp(body);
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
      for (const as of ['student', 'college', 'brand', 'agent']) await call(403, method, `/api/admin${url}`, { as, body });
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
    const { token, user } = await signUp(input);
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
    const { token, user } = await signUp({ role: 'student', name: 'Notice Tester', email, password: PASSWORD, city });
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
  const join = async () => (await signUp({
    role: 'student', name: 'Racer', email: `r-${crypto.randomUUID()}@campuscash.test`, password: PASSWORD, city: 'Agra',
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

describe('app version', () => {
  const KEYS = ['LATEST_APP_VERSION', 'MIN_APP_VERSION', 'APP_RELEASE_NOTES', 'MAINTENANCE_MODE'];
  const reset = () => KEYS.forEach((key) => delete process.env[key]);
  beforeEach(reset);
  after(reset);

  it('defaults to 1.0.0 with no release notes', async () => {
    assert.deepEqual(await call(200, 'get', '/api/version'), {
      latestVersion: '1.0.0', minVersion: '1.0.0', releaseNotes: '', downloadUrl: '/api/download/apk',
    });
  });

  it('reads the environment, ignores blank values and stays reachable in maintenance', async () => {
    process.env.LATEST_APP_VERSION = ' 1.4.0 ';
    process.env.MIN_APP_VERSION = '   ';
    process.env.APP_RELEASE_NOTES = 'Faster wallet.';
    process.env.MAINTENANCE_MODE = 'true';
    const body = await call(200, 'get', '/api/version');
    assert.equal(body.latestVersion, '1.4.0');
    assert.equal(body.minVersion, '1.0.0');
    assert.equal(body.releaseNotes, 'Faster wallet.');
  });
});

describe('maintenance mode', () => {
  const MESSAGE = "CampusCash is undergoing scheduled maintenance. We'll be back shortly.";
  const on = (message) => {
    process.env.MAINTENANCE_MODE = 'true';
    if (message) process.env.MAINTENANCE_MESSAGE = message;
  };
  beforeEach(() => { delete process.env.MAINTENANCE_MODE; delete process.env.MAINTENANCE_MESSAGE; });
  after(() => { delete process.env.MAINTENANCE_MODE; delete process.env.MAINTENANCE_MESSAGE; });

  it('changes nothing when the flag is off or not exactly "true"', async () => {
    assert.deepEqual(await call(200, 'get', '/api/health'), { status: 'ok' });
    process.env.MAINTENANCE_MODE = 'TRUE';
    assert.deepEqual(await call(200, 'get', '/api/health'), { status: 'ok' });
    await call(200, 'get', '/api/admissions');
  });

  it('reports maintenance on /api/health with HTTP 200 and the default or custom message', async () => {
    on();
    assert.deepEqual(await call(200, 'get', '/api/health'), { status: 'maintenance', maintenance: true, message: MESSAGE });
    on('Back at 6 pm IST.');
    assert.equal((await call(200, 'get', '/api/health')).message, 'Back at 6 pm IST.');
  });

  it('answers every other API route with 503 and the message', async () => {
    on('Back at 6 pm IST.');
    const expected = { error: 'Back at 6 pm IST.', maintenance: true };
    assert.deepEqual(await call(503, 'get', '/api/admissions'), expected);
    assert.deepEqual(await call(503, 'get', '/api/campaigns', { as: 'student' }), expected);
    assert.deepEqual(await call(503, 'get', '/api/wallet', { as: 'student' }), expected);
    assert.deepEqual(await call(503, 'get', '/api/agent/overview', { as: 'agent' }), expected);
    assert.deepEqual(await call(503, 'post', '/api/auth/register', { body: { role: 'student' } }), expected);
    const web = require('node:http').createServer(app);
    await new Promise((resolve) => web.listen(0, '127.0.0.1', resolve));
    try {
      const res = await fetch(`http://127.0.0.1:${web.address().port}/api/admissions`);
      assert.equal(res.headers.get('retry-after'), '300');
    } finally {
      web.close();
    }
  });

  it('keeps login, session restore and admin routes working', async () => {
    on();
    const admin = await call(200, 'post', '/api/auth/login', { body: { email: ACCOUNTS.admin, password: PASSWORD } });
    assert.equal(admin.user.role, 'admin');
    assert.equal((await call(200, 'get', '/api/auth/me', { token: admin.token })).user.role, 'admin');
    await call(200, 'get', '/api/admin/overview', { token: admin.token });
    await call(200, 'patch', '/api/admin/colleges/4/verify', { token: admin.token, body: { verified: 1 } });
    await call(401, 'post', '/api/auth/login', { body: { email: ACCOUNTS.admin, password: 'wrong-password' } });
  });

  it('still refuses non-admins on admin routes and lets them sign in to see the notice', async () => {
    on();
    await call(401, 'get', '/api/admin/overview');
    await call(403, 'get', '/api/admin/overview', { as: 'student' });
    const student = await call(200, 'post', '/api/auth/login', { body: { email: ACCOUNTS.student, password: PASSWORD } });
    assert.equal((await call(200, 'get', '/api/auth/me', { token: student.token })).user.role, 'student');
  });

  it('does not match look-alike paths', async () => {
    on();
    await call(503, 'get', '/api/administrators');
    await call(503, 'post', '/api/auth/login/extra', { body: {} });
    await call(503, 'get', '/api/auth/me/extra');
  });

  it('serves normally again once the flag is removed', async () => {
    on();
    await call(503, 'get', '/api/admissions');
    delete process.env.MAINTENANCE_MODE;
    await call(200, 'get', '/api/admissions');
  });
});

describe('agent role', () => {
  const register = (status, changes) => {
    const body = { name: 'Field Agent', email: `agent.${crypto.randomBytes(4).toString('hex')}@example.com`, password: 'Secret@123', ...changes };
    return status === 201 ? signUp(body) : call(status, 'post', '/api/auth/register', { body });
  };
  const agentInput = (changes) => ({ role: 'agent', city: 'Kanpur', ...changes });
  const studentInput = (changes) => ({ role: 'student', city: 'Agra', ...changes });
  const referredBy = (id) => total('SELECT referred_by_agent_id AS total FROM users WHERE id = ?', [id]);
  const onboard = (status, body, as = 'agent') => call(status, 'post', '/api/agent/onboard', {
    as, body: { name: 'Onboarded Person', email: `onboard.${crypto.randomBytes(4).toString('hex')}@example.com`, password: 'Secret@123', ...body },
  });

  it('seeds a verified agent with the demo code', async () => {
    const session = await call(200, 'post', '/api/auth/login', { body: { email: ACCOUNTS.agent, password: PASSWORD } });
    assert.equal(session.user.role, 'agent');
    assert.deepEqual([session.profile.referral_code, session.profile.verified, session.profile.city], ['CC-AGENT-01', 1, 'Kanpur']);
  });

  it('registers an unverified agent with a unique generated code', async () => {
    const first = await register(201, agentInput());
    const second = await register(201, agentInput({ state: 'Uttar Pradesh' }));
    for (const { user, profile } of [first, second]) {
      assert.equal(user.role, 'agent');
      assert.equal(profile.verified, 0, 'agents cannot verify themselves');
      assert.match(profile.referral_code, /^CC-[A-HJ-NP-Z2-9]{6}$/);
      assert.equal(profile.state, 'Uttar Pradesh');
    }
    assert.notEqual(first.profile.referral_code, second.profile.referral_code);
    assert.equal((await call(200, 'get', '/api/auth/me', { token: first.token })).profile.referral_code, first.profile.referral_code);
  });

  it('requires a city and rejects a referral code on an agent', async () => {
    const users = await userCount();
    assert.ok((await register(400, { role: 'agent' })).fields.city);
    assert.ok((await register(400, agentInput({ referral_code: 'CC-AGENT-01' }))).fields.referral_code);
    assert.equal(await userCount(), users);
  });

  it('links a new account to the agent whose code it used, ignoring case and spaces', async () => {
    const { user } = await register(201, studentInput({ referral_code: ' cc-agent-01 ' }));
    assert.equal(await referredBy(user.id), 11);
    const plain = await register(201, studentInput());
    assert.equal(await referredBy(plain.user.id), null);
    const blank = await register(201, studentInput({ referral_code: '  ' }));
    assert.equal(await referredBy(blank.user.id), null);
  });

  it('rejects an unknown or suspended agent code without creating the account', async () => {
    const users = await userCount();
    assert.equal((await register(400, studentInput({ referral_code: 'CC-NOPE-99' }))).fields.referral_code, 'This referral code is not valid');
    assert.equal((await register(400, studentInput({ referral_code: "CC-AGENT-01' OR 1=1 --" }))).fields.referral_code, 'This referral code is not valid');
    await call(200, 'patch', '/api/admin/users/11', { as: 'admin', body: { is_active: 0 } });
    try {
      assert.ok((await register(400, studentInput({ referral_code: 'CC-AGENT-01' }))).fields.referral_code);
    } finally {
      await call(200, 'patch', '/api/admin/users/11', { as: 'admin', body: { is_active: 1 } });
    }
    assert.equal(await userCount(), users);
  });

  it('summarises the agent with counts and a shareable link', async () => {
    const before = (await call(200, 'get', '/api/agent/overview', { as: 'agent' })).counts;
    await register(201, studentInput({ referral_code: 'CC-AGENT-01' }));
    await register(201, { role: 'brand', company_name: 'Ref Brand', industry: 'Retail', referral_code: 'CC-AGENT-01' });
    const { agent, counts, referral_url: url } = await call(200, 'get', '/api/agent/overview', { as: 'agent' });
    assert.deepEqual([agent.referral_code, agent.verified], ['CC-AGENT-01', 1]);
    assert.deepEqual([counts.students, counts.brands, counts.colleges], [before.students + 1, before.brands + 1, before.colleges]);
    assert.match(url, /\/register\?ref=CC-AGENT-01$/);
  });

  it('lists only the agent\'s own referrals, with verification for colleges and brands', async () => {
    const mine = await register(201, { role: 'college', college_name: 'Ref College', city: 'Agra', referral_code: 'CC-AGENT-01' });
    const other = await register(201, agentInput());
    const { referrals } = await call(200, 'get', '/api/agent/referrals', { as: 'agent' });
    const college = referrals.find((row) => row.id === mine.user.id);
    assert.deepEqual([college.role, college.organisation, college.city, college.verified], ['college', 'Ref College', 'Agra', 0]);
    assert.ok(college.created_at && college.name);
    assert.ok(referrals.every((row) => !('email' in row) && !('password_hash' in row)));
    assert.equal(referrals.length, await total('SELECT COUNT(*) AS total FROM users WHERE referred_by_agent_id = 11'));
    assert.deepEqual((await call(200, 'get', '/api/agent/referrals', { token: other.token })).referrals, []);
  });

  it('onboards a student, college and brand who can sign in once they verify their email', async () => {
    const created = [
      await onboard(201, { role: 'student', city: 'Lucknow', phone: '9111111111' }),
      await onboard(201, { role: 'college', college_name: 'Onboarded College', city: 'Kanpur' }),
      await onboard(201, { role: 'brand', company_name: 'Onboarded Brand', industry: 'Food' }),
    ];
    for (const { user } of created) {
      assert.equal(await referredBy(user.id), 11);
      assert.equal(user.password_hash, undefined);
      const credentials = { email: user.email, password: 'Secret@123' };
      assert.equal((await call(403, 'post', '/api/auth/login', { body: credentials })).needsVerification, true);
      await verifyToken(tokenIn(await mailTo(user.email)));
      const login = await call(200, 'post', '/api/auth/login', { body: credentials });
      assert.equal(login.user.role, user.role);
      if (user.role !== 'student') assert.equal(login.profile.verified, 0);
    }
    const { counts } = await call(200, 'get', '/api/agent/overview', { as: 'agent' });
    assert.equal(counts.students, await total("SELECT COUNT(*) AS total FROM users WHERE referred_by_agent_id = 11 AND role = 'student'"));
  });

  it('validates onboarding input and refuses duplicates or other roles', async () => {
    const users = await userCount();
    for (const role of ['admin', 'agent', 'nobody', undefined]) assert.ok((await onboard(400, { role })).fields.role);
    assert.ok((await onboard(400, { role: 'college' })).fields.college_name);
    assert.ok((await onboard(400, { role: 'student', city: 'Agra', password: 'short' })).fields.password);
    assert.ok((await onboard(400, { role: 'student', city: 'Agra', email: 'not-an-email' })).fields.email);
    await onboard(409, { role: 'student', city: 'Agra', email: ACCOUNTS.student.toUpperCase() });
    assert.equal(await userCount(), users);
  });

  it('rolls back the user when the profile insert fails', async () => {
    const users = await userCount();
    await db.exec('ALTER TABLE college_profiles ADD CONSTRAINT onboard_fail CHECK (false) NOT VALID');
    try {
      await onboard(500, { role: 'college', college_name: 'Doomed College', city: 'Agra' });
    } finally {
      await db.exec('ALTER TABLE college_profiles DROP CONSTRAINT onboard_fail');
    }
    assert.equal(await userCount(), users);
  });

  it('keeps agent routes to agents and agents out of other roles\' routes', async () => {
    for (const [method, url] of [['get', '/overview'], ['get', '/referrals'], ['post', '/onboard']]) {
      const body = method === 'post' ? {} : undefined;
      await call(401, method, `/api/agent${url}`, { body });
      for (const as of ['student', 'college', 'brand', 'admin']) await call(403, method, `/api/agent${url}`, { as, body });
    }
    await call(403, 'get', '/api/wallet', { as: 'agent' });
    await call(403, 'post', '/api/admissions', { as: 'agent', body: postInput() });
    await call(403, 'post', '/api/campaigns', { as: 'agent', body: campaignInput() });
    await call(403, 'get', '/api/admin/accounts', { as: 'agent' });
  });

  it('lets an admin verify and unverify agents, and lists them with city and status', async () => {
    const { user } = await register(201, agentInput({ city: 'Agra' }));
    const find = async () => (await call(200, 'get', '/api/admin/accounts', { as: 'admin' })).accounts.find((a) => a.id === user.id);
    assert.deepEqual([(await find()).role, (await find()).city, (await find()).verified], ['agent', 'Agra', 0]);
    await call(200, 'patch', `/api/admin/agents/${user.id}/verify`, { as: 'admin', body: { verified: 1 } });
    assert.equal((await find()).verified, 1);
    assert.equal((await call(200, 'get', '/api/agent/overview', { token: tokens.agent })).agent.verified, 1);
    await call(200, 'patch', `/api/admin/agents/${user.id}/verify`, { as: 'admin', body: { verified: 0 } });
    assert.equal((await find()).verified, 0);
    await call(400, 'patch', `/api/admin/agents/${user.id}/verify`, { as: 'admin', body: { verified: 2 } });
    await call(404, 'patch', '/api/admin/agents/1/verify', { as: 'admin', body: { verified: 1 } });
    const { overview } = await call(200, 'get', '/api/admin/overview', { as: 'admin' });
    assert.equal(overview.agents_verified + overview.agents_pending, await total('SELECT COUNT(*) AS total FROM agent_profiles'));
  });

  it('suspends an agent like any other account', async () => {
    const { user, token } = await register(201, agentInput());
    await call(200, 'patch', `/api/admin/users/${user.id}`, { as: 'admin', body: { is_active: 0 } });
    await call(403, 'get', '/api/agent/overview', { token });
  });
});

describe('email verification and magic links', () => {
  const newEmail = () => `v-${crypto.randomBytes(5).toString('hex')}@example.com`;
  const input = (email, changes) => ({ role: 'student', name: 'Verify Me', email, password: 'Secret@123', city: 'Agra', ...changes });
  const post = (status, url, body) => call(status, 'post', `/api/auth/${url}`, { body });
  const tokenRow = (email, purpose) => db.get(
    `SELECT t.* FROM auth_tokens t JOIN users u ON u.id = t.user_id WHERE u.email = ? AND t.purpose = ? ORDER BY t.id DESC LIMIT 1`,
    [email, purpose],
  );
  const ageTokens = (email, interval) => db.exec(
    `UPDATE auth_tokens SET created_at = created_at - INTERVAL '${interval}' WHERE user_id = (SELECT id FROM users WHERE email = '${email}')`,
  );
  const mark = () => mailer.outbox.length;
  const verified = async (changes) => {
    const email = newEmail();
    await signUp(input(email, changes));
    return email;
  };

  it('lowercases and trims emails everywhere they are accepted', async () => {
    const email = newEmail();
    await call(201, 'post', '/api/auth/register', { body: input(`  ${email.toUpperCase()} `) });
    assert.ok(await db.get('SELECT 1 FROM users WHERE email = ?', [email]));
    await verifyToken(tokenIn(await mailTo(email)));
    await post(200, 'login', { email: ` ${email.toUpperCase()}`, password: 'Secret@123' });
    const before = mark();
    await post(200, 'magic-link', { email: `${email.toUpperCase()} ` });
    assert.match((await mailTo(email, before)).link, /\/magic-login\?token=/);
  });

  it('keeps every seeded account verified and verifies the environment admin', async () => {
    assert.equal(await total('SELECT COUNT(*) AS total FROM users WHERE id <= 11 AND NOT email_verified'), 0);
    await ensureAdmin({ ADMIN_EMAIL: 'Env.Admin@example.com', ADMIN_PASSWORD: 'a-long-admin-pass' });
    assert.equal((await post(200, 'login', { email: 'env.admin@example.com', password: 'a-long-admin-pass' })).user.role, 'admin');
  });

  it('stores only a hash of a 24-hour, single-purpose verification token', async () => {
    const email = newEmail();
    await call(201, 'post', '/api/auth/register', { body: input(email) });
    const mail = await mailTo(email);
    assert.match(mail.link, /^http:\/\/localhost:3000\/verify-email\?token=[\w-]{43}$/);
    const row = await tokenRow(email, 'verify_email');
    assert.match(row.token_hash, /^[0-9a-f]{64}$/);
    assert.notEqual(row.token_hash, tokenIn(mail));
    assert.equal(row.used_at, null);
    const hours = (await db.get(
      'SELECT EXTRACT(EPOCH FROM (expires_at - created_at)) / 3600 AS hours FROM auth_tokens WHERE id = ?', [row.id],
    )).hours;
    assert.equal(Math.round(hours), 24);
    assert.match(mail.html, /Verify email/);
  });

  it('escapes the name in emails', async () => {
    const email = newEmail();
    await call(201, 'post', '/api/auth/register', { body: input(email, { name: '<img src=x onerror=alert(1)>' }) });
    const { html } = await mailTo(email);
    assert.ok(!html.includes('<img'));
    assert.ok(html.includes('&lt;img'));
  });

  it('does not reveal verification state to someone with the wrong password', async () => {
    const email = newEmail();
    await call(201, 'post', '/api/auth/register', { body: input(email) });
    assert.equal((await post(401, 'login', { email, password: 'Wrong@12345' })).needsVerification, undefined);
  });

  it('verifies once, signs the person in and rejects reuse', async () => {
    const email = newEmail();
    await call(201, 'post', '/api/auth/register', { body: input(email) });
    const token = tokenIn(await mailTo(email));
    const session = await verifyToken(token);
    assert.equal(session.user.email, email);
    assert.equal(session.profile.city, 'Agra');
    assert.equal((await tokenRow(email, 'verify_email')).used_at !== null, true);
    assert.equal((await db.get('SELECT email_verified FROM users WHERE email = ?', [email])).email_verified, true);
    assert.match((await post(400, 'verify-email', { token })).error, /invalid or has expired/);
  });

  it('rejects missing, unknown, expired and wrong-purpose tokens without verifying anyone', async () => {
    assert.ok((await post(400, 'verify-email', {})).fields.token);
    await post(400, 'verify-email', { token: 'not-a-real-token' });
    await post(400, 'verify-email', { token: "' OR 1=1 --" });
    const email = newEmail();
    await call(201, 'post', '/api/auth/register', { body: input(email) });
    const token = tokenIn(await mailTo(email));
    await db.exec(`UPDATE auth_tokens SET expires_at = CURRENT_TIMESTAMP - INTERVAL '1 second' WHERE user_id = (SELECT id FROM users WHERE email = '${email}')`);
    await post(400, 'verify-email', { token });
    await post(400, 'magic-login', { token });
    assert.equal((await db.get('SELECT email_verified FROM users WHERE email = ?', [email])).email_verified, false);
  });

  it('lets only one of two simultaneous requests use a token', async () => {
    const email = newEmail();
    await call(201, 'post', '/api/auth/register', { body: input(email) });
    const token = tokenIn(await mailTo(email));
    const results = await Promise.all([1, 2, 3].map(() => send('post', '/api/auth/verify-email', { body: { token } })));
    assert.deepEqual(results.map((res) => res.status).sort(), [200, 400, 400]);
  });

  it('refuses to sign in a suspended account that verifies', async () => {
    const email = newEmail();
    await call(201, 'post', '/api/auth/register', { body: input(email) });
    const token = tokenIn(await mailTo(email));
    const { id } = await db.get('SELECT id FROM users WHERE email = ?', [email]);
    await call(200, 'patch', `/api/admin/users/${id}`, { as: 'admin', body: { is_active: 0 } });
    await post(403, 'verify-email', { token });
  });

  it('resends verification with the same answer for every email, once a minute, newest link only', async () => {
    const email = newEmail();
    await call(201, 'post', '/api/auth/register', { body: input(email) });
    const first = await mailTo(email);
    const generic = await post(200, 'resend-verification', { email });
    assert.deepEqual(await post(200, 'resend-verification', { email: newEmail() }), generic);
    await post(400, 'resend-verification', { email: 'not-an-email' });
    await new Promise((resolve) => setTimeout(resolve, 100));
    assert.equal(mailer.outbox.filter((mail) => mail.to === email).length, 1, 'cooldown blocks a second email');

    await ageTokens(email, '2 minutes');
    const before = mark();
    await post(200, 'resend-verification', { email: email.toUpperCase() });
    const second = await mailTo(email, before);
    assert.notEqual(tokenIn(second), tokenIn(first));
    await post(400, 'verify-email', { token: tokenIn(first) });
    assert.equal((await verifyToken(tokenIn(second))).user.email, email);

    const afterVerify = mark();
    await ageTokens(email, '2 minutes');
    await post(200, 'resend-verification', { email });
    await new Promise((resolve) => setTimeout(resolve, 100));
    assert.equal(mailer.outbox.length, afterVerify, 'nothing is sent to a verified account');
  });

  it('emails a one-time, 15-minute sign-in link to verified, active accounts only', async () => {
    const email = await verified();
    const before = mark();
    const generic = await post(200, 'magic-link', { email });
    const mail = await mailTo(email, before);
    assert.match(mail.link, /^http:\/\/localhost:3000\/magic-login\?token=[\w-]{43}$/);
    const row = await tokenRow(email, 'magic_login');
    const minutes = (await db.get('SELECT EXTRACT(EPOCH FROM (expires_at - created_at)) / 60 AS minutes FROM auth_tokens WHERE id = ?', [row.id])).minutes;
    assert.equal(Math.round(minutes), 15);

    const unverified = newEmail();
    await call(201, 'post', '/api/auth/register', { body: input(unverified) });
    const suspended = await verified();
    await call(200, 'patch', `/api/admin/users/${(await db.get('SELECT id FROM users WHERE email = ?', [suspended])).id}`, { as: 'admin', body: { is_active: 0 } });
    const quiet = mark();
    for (const target of [newEmail(), unverified, suspended]) assert.deepEqual(await post(200, 'magic-link', { email: target }), generic);
    await post(400, 'magic-link', {});
    await new Promise((resolve) => setTimeout(resolve, 100));
    assert.equal(mailer.outbox.slice(quiet).filter((m) => /magic-login/.test(m.link)).length, 0);
  });

  it('signs in with a magic link once, and not with an expired or reused one', async () => {
    const email = await verified();
    const before = mark();
    await post(200, 'magic-link', { email });
    const token = tokenIn(await mailTo(email, before));
    const session = await post(200, 'magic-login', { token });
    assert.equal(session.user.email, email);
    assert.equal((await call(200, 'get', '/api/auth/me', { token: session.token })).user.email, email);
    await post(400, 'magic-login', { token });
    await post(400, 'verify-email', { token });

    await ageTokens(email, '2 minutes');
    const again = mark();
    await post(200, 'magic-link', { email });
    const expiring = tokenIn(await mailTo(email, again));
    await db.exec(`UPDATE auth_tokens SET expires_at = CURRENT_TIMESTAMP - INTERVAL '1 second' WHERE user_id = (SELECT id FROM users WHERE email = '${email}') AND used_at IS NULL`);
    await post(400, 'magic-login', { token: expiring });
  });

  it('limits magic links to one per minute and blocks a link once the account is suspended', async () => {
    const email = await verified();
    const before = mark();
    await post(200, 'magic-link', { email });
    const token = tokenIn(await mailTo(email, before));
    await post(200, 'magic-link', { email });
    await new Promise((resolve) => setTimeout(resolve, 100));
    assert.equal(mailer.outbox.slice(before).filter((m) => m.to === email).length, 1);
    await call(200, 'patch', `/api/admin/users/${(await db.get('SELECT id FROM users WHERE email = ?', [email])).id}`, { as: 'admin', body: { is_active: 0 } });
    await post(403, 'magic-login', { token });
  });

  it('logs verification and magic-link events without the token', async () => {
    const email = await verified();
    const before = mark();
    await post(200, 'magic-link', { email });
    const token = tokenIn(await mailTo(email, before));
    await post(200, 'magic-login', { token });
    await post(400, 'magic-login', { token });
    const lines = (await logger.tail('auth', 500)).join('\n');
    assert.match(lines, /email verified/);
    assert.match(lines, /magic login success/);
    assert.match(lines, /magic_login failed: invalid or expired token/);
    assert.ok(!lines.includes(token));
  });
});

describe('password reset and profile editing', () => {
  const newEmail = () => `r-${crypto.randomBytes(5).toString('hex')}@example.com`;
  const post = (status, url, body, token) => call(status, 'post', `/api/auth/${url}`, { body, token });
  const patch = (status, url, body, token) => call(status, 'patch', `/api/auth/${url}`, { body, token });
  const account = async (changes) => {
    const email = newEmail();
    const session = await signUp({ role: 'student', name: 'Reset Me', email, password: 'Secret@123', city: 'Agra', ...changes });
    return { email, ...session };
  };
  const requestReset = async (email) => {
    const mark = mailer.outbox.length;
    await post(200, 'forgot-password', { email });
    return tokenIn(await mailTo(email, mark));
  };
  const login = (status, email, password) => post(status, 'login', { email, password });

  it('emails a single-use link, stores only its hash and answers generically', async () => {
    const { email } = await account();
    const mark = mailer.outbox.length;
    const body = await post(200, 'forgot-password', { email: ` ${email.toUpperCase()} ` });
    const mail = await mailTo(email, mark);
    assert.match(mail.link, /^http:\/\/localhost:3000\/reset-password\?token=[\w-]{43}$/);
    const row = await db.get(
      `SELECT t.token_hash, t.expires_at > now() AS live FROM auth_tokens t JOIN users u ON u.id = t.user_id WHERE u.email = ? AND t.purpose = 'reset_password'`,
      [email],
    );
    assert.equal(row.token_hash, crypto.createHash('sha256').update(tokenIn(mail)).digest('hex'));
    assert.ok(row.live);
    const unknown = await post(200, 'forgot-password', { email: 'nobody-here@example.com' });
    assert.deepEqual(unknown, body);
    assert.equal(mailer.outbox.filter((m) => m.to === 'nobody-here@example.com').length, 0);
    await post(400, 'forgot-password', { email: 'not-an-email' });
  });

  it('resets the password once and rejects the link afterwards', async () => {
    const { email } = await account();
    const token = await requestReset(email);
    await post(400, 'reset-password', { token, password: 'short' });
    await post(200, 'reset-password', { token, password: 'Brand-new-1' });
    await login(401, email, 'Secret@123');
    await login(200, email, 'Brand-new-1');
    const again = await send('post', '/api/auth/reset-password', { body: { token, password: 'Another-pass-2' } });
    assert.equal(again.status, 400);
    await login(200, email, 'Brand-new-1');
  });

  it('rejects expired, unknown and wrong-purpose tokens', async () => {
    const { email } = await account();
    const token = await requestReset(email);
    await db.exec(`UPDATE auth_tokens SET expires_at = now() - INTERVAL '1 minute' WHERE user_id = (SELECT id FROM users WHERE email = '${email}') AND purpose = 'reset_password'`);
    await post(400, 'reset-password', { token, password: 'Brand-new-1' });
    await post(400, 'reset-password', { token: 'x'.repeat(43), password: 'Brand-new-1' });
    const magic = mailer.outbox.length;
    await post(200, 'magic-link', { email });
    const magicToken = tokenIn(await mailTo(email, magic));
    await post(400, 'reset-password', { token: magicToken, password: 'Brand-new-1' });
    await login(200, email, 'Secret@123');
  });

  it('lets only one of two concurrent resets win', async () => {
    const { email } = await account();
    const token = await requestReset(email);
    const results = await Promise.all(['First-pass-1', 'Second-pass-2'].map((password) => send('post', '/api/auth/reset-password', { body: { token, password } })));
    assert.deepEqual(results.map((r) => r.status).sort(), [200, 400]);
  });

  it('sends nothing to unverified or suspended accounts and blocks a suspended reset', async () => {
    const unverified = newEmail();
    await call(201, 'post', '/api/auth/register', { body: { role: 'student', name: 'Pending', email: unverified, password: 'Secret@123', city: 'Agra' } });
    const mark = mailer.outbox.length;
    await post(200, 'forgot-password', { email: unverified });
    const suspended = await account();
    const token = await requestReset(suspended.email);
    await db.run('UPDATE users SET is_active = 0 WHERE email = ?', [suspended.email]);
    await post(200, 'forgot-password', { email: suspended.email });
    await new Promise((resolve) => setTimeout(resolve, 150));
    assert.equal(mailer.outbox.slice(mark).filter((m) => m.to === unverified && /reset/.test(m.link)).length, 0);
    await post(403, 'reset-password', { token, password: 'Brand-new-1' });
  });

  it('keeps tokens out of the auth log', async () => {
    const { email } = await account();
    const token = await requestReset(email);
    await post(200, 'reset-password', { token, password: 'Brand-new-1' });
    const lines = (await logger.tail('auth', 500)).join('\n');
    assert.match(lines, /password reset requested/);
    assert.ok(!lines.includes(token));
  });

  it('changes the password with field errors instead of a 401', async () => {
    const { email, token } = await account();
    const wrong = await send('patch', '/api/auth/password', { token, body: { current_password: 'Nope-nope-1', new_password: 'Brand-new-1' } });
    assert.equal(wrong.status, 400);
    assert.ok(wrong.body.fields.current_password);
    const same = await send('patch', '/api/auth/password', { token, body: { current_password: 'Secret@123', new_password: 'Secret@123' } });
    assert.equal(same.status, 400);
    assert.ok(same.body.fields.new_password);
    await patch(400, 'password', { current_password: 'Secret@123', new_password: 'short' }, token);
    await call(401, 'patch', '/api/auth/password', { body: { current_password: 'a', new_password: 'Brand-new-1' } });
    await patch(200, 'password', { current_password: 'Secret@123', new_password: 'Brand-new-1' }, token);
    await login(200, email, 'Brand-new-1');
  });

  it('edits role-specific profile fields and ignores privileged ones', async () => {
    const { token, user } = await account();
    const body = await patch(200, 'profile', {
      name: 'New Name', phone: '9876543210', city: 'Lucknow', education_level: '12th', instagram_handle: 'new_handle', followers_count: 1200,
      role: 'admin', email: 'evil@example.com', email_verified: 0, is_active: 0, verified: 1, college_name: 'Hacked',
    }, token);
    assert.equal(body.user.name, 'New Name');
    assert.equal(body.user.phone, '9876543210');
    assert.equal(body.user.role, 'student');
    assert.equal(body.user.email, user.email);
    assert.equal(body.profile.city, 'Lucknow');
    assert.equal(body.profile.followers_count, 1200);
    const row = await db.get('SELECT role, email_verified, is_active FROM users WHERE id = ?', [user.id]);
    assert.deepEqual({ ...row }, { role: 'student', email_verified: true, is_active: 1 });
    const partial = await patch(200, 'profile', { city: 'Kanpur' }, token);
    assert.equal(partial.user.name, 'New Name');
    assert.equal(partial.profile.instagram_handle, 'new_handle');
    assert.equal(partial.profile.city, 'Kanpur');
  });

  it('validates profile input and rejects empty edits', async () => {
    const { token } = await account();
    const res = await send('patch', '/api/auth/profile', { token, body: { phone: '123', followers_count: -4 } });
    assert.equal(res.status, 400);
    assert.ok(res.body.fields.phone && res.body.fields.followers_count);
    await patch(400, 'profile', {}, token);
    await call(401, 'patch', '/api/auth/profile', { body: { name: 'Anon' } });
  });

  it('edits college, brand and agent profiles but never their verification', async () => {
    const edited = await call(200, 'patch', '/api/auth/profile', { as: 'college', body: { college_name: 'Renamed College', verified: 0, city: 'Agra' } });
    assert.equal(edited.profile.college_name, 'Renamed College');
    assert.equal(edited.profile.verified, 1);
    const brand = await call(200, 'patch', '/api/auth/profile', { as: 'brand', body: { company_name: 'Renamed Brand', industry: 'Retail' } });
    assert.equal(brand.profile.company_name, 'Renamed Brand');
    const agent = await call(200, 'patch', '/api/auth/profile', { as: 'agent', body: { city: 'Agra', followers_count: 9 } });
    assert.equal(agent.profile.city, 'Agra');
    assert.equal(agent.profile.followers_count, undefined);
    const admin = await call(200, 'patch', '/api/auth/profile', { as: 'admin', body: { name: 'Site Admin' } });
    assert.equal(admin.user.name, 'Site Admin');
  });
});

describe('rate limiting and caching', () => {
  const http = require('node:http');
  let server;
  let base;
  const fire = (url, options) => fetch(`${base}${url}`, options);
  const resetLimiters = () => {
    for (const limiter of Object.values(app.locals.limiters)) {
      ['::ffff:127.0.0.1', '127.0.0.1', '::1', undefined].forEach((ip) => limiter.resetKey(ip));
    }
  };
  before(async () => {
    server = http.createServer(app);
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    base = `http://127.0.0.1:${server.address().port}`;
  });
  after(() => new Promise((resolve) => server.close(resolve)));
  beforeEach(() => { delete process.env.RATE_LIMIT_TEST; resetLimiters(); });
  after(() => { delete process.env.RATE_LIMIT_TEST; resetLimiters(); });

  const login = (body = { email: ACCOUNTS.student, password: 'wrong-password' }) => fire('/api/auth/login', {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
  });

  it('is off under NODE_ENV=test unless enabled explicitly', async () => {
    for (let i = 0; i < 15; i += 1) assert.notEqual((await login()).status, 429);
  });

  it('answers the 11th auth attempt in 15 minutes with 429 JSON', async () => {
    process.env.RATE_LIMIT_TEST = 'true';
    for (let i = 0; i < 10; i += 1) assert.equal((await login()).status, 401);
    const blocked = await login();
    assert.equal(blocked.status, 429);
    assert.deepEqual(await blocked.json(), { error: 'Too many tries. Please wait a minute and try again.' });
  });

  it('shares the auth budget across endpoints but ignores GET requests', async () => {
    process.env.RATE_LIMIT_TEST = 'true';
    const forgot = () => fire('/api/auth/forgot-password', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: 'nobody@example.com' }) });
    for (let i = 0; i < 10; i += 1) assert.equal((await forgot()).status, 200);
    assert.equal((await forgot()).status, 429);
    assert.equal((await login()).status, 429);
    assert.notEqual((await fire('/api/admissions')).status, 429);
  });

  it('caps general API traffic at 120 requests a minute but never health checks', async () => {
    process.env.RATE_LIMIT_TEST = 'true';
    for (let i = 0; i < 120; i += 1) assert.equal((await fire('/api/version')).status, 200);
    assert.equal((await fire('/api/version')).status, 429);
    assert.equal((await fire('/api/health')).status, 200);
  });

  it('caches anonymous listings briefly and never caches signed-in ones', async () => {
    for (const url of ['/api/admissions', '/api/campaigns']) {
      const anon = await fire(url);
      assert.equal(anon.status, 200);
      assert.equal(anon.headers.get('cache-control'), 'public, max-age=30, s-maxage=60');
      assert.match(anon.headers.get('vary'), /Authorization/i);
      const signed = await fire(url, { headers: { Authorization: `Bearer ${tokens.student}` } });
      assert.equal(signed.status, 200);
      assert.equal(signed.headers.get('cache-control'), 'private, no-store');
    }
  });
});

describe('admin analytics', () => {
  it('is admin-only', async () => {
    await call(401, 'get', '/api/admin/analytics');
    for (const as of ['student', 'college', 'brand', 'agent']) await call(403, 'get', '/api/admin/analytics', { as });
  });

  it('reports breakdowns and the content proof list', async () => {
    await call(200, 'post', `/api/campaigns/applications/${await createSubmission()}/approve`, { as: 'brand' });
    const data = await call(200, 'get', '/api/admin/analytics', { as: 'admin' });
    assert.ok(data.totals.users > 0);
    for (const key of ['signups', 'admissions', 'submissions', 'credited', 'proof']) assert.ok(Array.isArray(data[key]), key);
    assert.ok(data.signups.every((row) => /^\d{4}-\d{2}$/.test(row.month) && row.role !== 'admin'));
    assert.equal(data.totals.total_credited, data.credited.reduce((sum, row) => sum + row.amount, 0));
    for (const row of data.proof) {
      for (const key of ['campaign_title', 'brand_name', 'student_name', 'city', 'instagram_handle', 'content_url', 'payout', 'disclosure_tag', 'approved_at']) assert.ok(key in row, key);
      assert.match(row.disclosure_tag, /^#(Ad|PaidPartnership)$/);
    }
    assert.equal(data.proof.length, data.totals.approved);
  });
});

describe('account deletion with undo', () => {
  const jwt = require('jsonwebtoken');
  const fresh = async () => {
    const email = `del-${crypto.randomBytes(5).toString('hex')}@example.com`;
    const session = await signUp({ role: 'student', name: 'Delete Me', email, password: 'Secret@123', city: 'Agra' });
    return { email, ...session };
  };
  const remove = (status, token) => call(status, 'delete', '/api/auth/account', { token });
  const restore = (status, undoToken) => call(status, 'post', '/api/auth/account/restore', { body: { undoToken } });
  const state = (id) => db.get('SELECT is_active, deleted_at FROM users WHERE id = ?', [id]);

  it('soft-deletes the account, ends access and audits it', async () => {
    const { email, token, user } = await fresh();
    const body = await remove(200, token);
    assert.equal(body.message, 'Your account has been deleted.');
    assert.ok(body.undoToken);
    const row = await state(user.id);
    assert.equal(row.is_active, 0);
    assert.ok(row.deleted_at);
    assert.equal((await send('get', '/api/auth/me', { token })).status, 403);
    const login = await send('post', '/api/auth/login', { body: { email, password: 'Secret@123' } });
    assert.equal(login.status, 403);
    assert.equal(login.body.error, 'This account has been deleted.');
    assert.equal((await send('post', '/api/auth/login', { body: { email, password: 'wrong-pass-1' } })).status, 401);
    assert.match((await logger.tail('audit', 200)).join('\n'), /account deleted by owner/);
    const mark = mailer.outbox.length;
    await call(200, 'post', '/api/auth/magic-link', { body: { email } });
    await call(200, 'post', '/api/auth/forgot-password', { body: { email } });
    await new Promise((resolve) => setTimeout(resolve, 150));
    assert.equal(mailer.outbox.length, mark);
    await remove(401, undefined);
  });

  it('restores with the undo token and signs the user straight back in', async () => {
    const { token, user } = await fresh();
    const { undoToken } = await remove(200, token);
    const back = await restore(200, undoToken);
    assert.equal(back.user.id, user.id);
    assert.equal((await call(200, 'get', '/api/auth/me', { token: back.token })).user.id, user.id);
    const row = await state(user.id);
    assert.equal(row.is_active, 1);
    assert.equal(row.deleted_at, null);
    assert.match((await logger.tail('audit', 200)).join('\n'), /account restored by owner/);
    await restore(400, undoToken);
  });

  it('rejects invalid, expired, wrong-purpose and stale undo tokens', async () => {
    const { token, user } = await fresh();
    const { undoToken } = await remove(200, token);
    const sign = (claims, options) => jwt.sign(claims, process.env.JWT_SECRET, { algorithm: 'HS256', subject: String(user.id), ...options });
    const message = "The undo period has ended, so this account can't be restored.";
    for (const bad of ['garbage', sign({ purpose: 'undo_delete' }, { expiresIn: -10 }), sign({}, { expiresIn: '1h' }), jwt.sign({ purpose: 'undo_delete' }, 'x'.repeat(40), { subject: String(user.id) })]) {
      const res = await send('post', '/api/auth/account/restore', { body: { undoToken: bad } });
      assert.equal(res.status, 400);
      assert.equal(res.body.error, message);
    }
    await call(400, 'post', '/api/auth/account/restore', { body: {} });
    await db.run("UPDATE users SET deleted_at = now() + INTERVAL '1 minute' WHERE id = ?", [user.id]);
    await restore(400, undoToken);
    assert.equal((await state(user.id)).is_active, 0);
  });

  it('never lets an undo token act as a session', async () => {
    const { token } = await fresh();
    const { undoToken } = await remove(200, token);
    const res = await send('get', '/api/auth/me', { token: undoToken });
    assert.equal(res.status, 401);
    assert.equal(res.body.error, 'Your session ended. Please sign in again.');
  });

  it('keeps admins undeletable and deleted accounts unreactivatable by admins', async () => {
    await call(403, 'delete', '/api/auth/account', { as: 'admin' });
    const { token, user } = await fresh();
    await remove(200, token);
    await call(409, 'patch', `/api/admin/users/${user.id}`, { as: 'admin', body: { is_active: 1 } });
    assert.equal((await state(user.id)).is_active, 0);
  });
});

describe('friendly error messages', () => {
  const http = require('node:http');
  let server;
  let base;
  const raw = (url, options) => fetch(`${base}${url}`, options);
  before(async () => {
    server = http.createServer(app);
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    base = `http://127.0.0.1:${server.address().port}`;
  });
  after(() => new Promise((resolve) => server.close(resolve)));

  it('answers unknown routes in plain words', async () => {
    const res = await raw('/api/no-such-thing');
    assert.equal(res.status, 404);
    assert.deepEqual(await res.json(), { error: "We couldn't find what you're looking for." });
  });

  it('hides parser details for malformed JSON and logs them', async () => {
    const res = await raw('/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"email": ' });
    assert.equal(res.status, 400);
    const body = await res.json();
    assert.equal(body.error, 'Something went wrong on our side. Please try again in a moment.');
    assert.ok(!/json|token|position/i.test(body.error));
    assert.match((await logger.tail('error', 50)).join('\n'), /entity\.parse\.failed|JSON/);
  });

  it('uses session and access wording for 401 and 403', async () => {
    const anon = await send('get', '/api/wallet');
    assert.equal(anon.status, 401);
    assert.equal(anon.body.error, 'Your session ended. Please sign in again.');
    const bad = await send('get', '/api/wallet', { token: 'not-a-token' });
    assert.equal(bad.body.error, 'Your session ended. Please sign in again.');
    const denied = await send('get', '/api/admin/analytics', { as: 'student' });
    assert.equal(denied.status, 403);
    assert.equal(denied.body.error, "You don't have access to this page.");
  });

  it('phrases validation errors simply', async () => {
    const res = await send('post', '/api/auth/register', { body: { role: 'student', name: 'A', email: 'nope', password: 'x', city: 'Agra' } });
    assert.equal(res.status, 400);
    assert.equal(res.body.error, 'Please check the highlighted fields.');
    assert.equal(res.body.fields.email, 'Enter a valid email address');
    assert.equal(res.body.fields.name, 'Enter 2 to 100 characters');
    assert.match(res.body.fields.password, /^Password must be at least 8 characters$/);
    assert.ok(Object.values(res.body.fields).every((m) => !/regex|schema|must be \d/i.test(m)));
  });

  it('keeps database detail out of 500 responses', async () => {
    const original = db.get;
    db.get = async () => { const err = new Error('relation "users" does not exist'); err.code = '42P01'; throw err; };
    try {
      const res = await raw('/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: 'a@b.co', password: 'password1' }) });
      assert.equal(res.status, 500);
      assert.deepEqual(await res.json(), { error: 'Something went wrong on our side. Please try again in a moment.' });
    } finally {
      db.get = original;
    }
    assert.match((await logger.tail('error', 50)).join('\n'), /42P01|does not exist/);
  });
});
