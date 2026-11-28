const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

// Set before the app loads: dotenv never overrides these, so server/.env cannot point tests at real data.
const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'campuscash-test-'));
Object.assign(process.env, {
  NODE_ENV: 'test',
  DB_PATH: path.join(tempDir, 'test.db'),
  JWT_SECRET: crypto.randomBytes(32).toString('hex'),
  JWT_EXPIRES_IN: '1h',
});

const request = require('supertest');
const jwt = require('jsonwebtoken');
const app = require('../server');
const db = require('../db');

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
  await db.close().catch(() => {}); // The database may never have opened if setup failed.
  fs.rmSync(tempDir, { recursive: true, force: true });
});

describe('auth', () => {
  const profiles = {
    student: { city: 'Agra' },
    college: { college_name: 'Test College', city: 'Kanpur', is_verified: 1 },
    brand: { company_name: 'Test Brand', industry: 'Retail' },
  };

  for (const [role, profile] of Object.entries(profiles)) {
    it(`registers and logs in a ${role}`, async () => {
      const email = `new.${role}@example.com`;
      const body = { role, name: 'New User', email, password: 'Secret@123', ...profile };
      const registered = await call(201, 'post', '/api/auth/register', { body });
      assert.equal(registered.user.role, role);
      assert.equal(registered.user.password_hash, undefined);
      if (role === 'college') assert.equal(registered.profile.is_verified, 0, 'colleges cannot verify themselves');

      const { password_hash: hash } = await db.get('SELECT password_hash FROM users WHERE email = ?', [email]);
      assert.match(hash, /^\$2[aby]\$/);

      const login = await call(200, 'post', '/api/auth/login', { body: { email: email.toUpperCase(), password: body.password } });
      const me = await call(200, 'get', '/api/auth/me', { token: login.token });
      assert.equal(me.user.email, email);
    });
  }

  it('rejects an unknown role', async () => {
    await call(400, 'post', '/api/auth/register', { body: { role: 'admin' } });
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
    await db.exec(`CREATE TRIGGER fail_credit BEFORE INSERT ON wallet_transactions
      BEGIN SELECT RAISE(ABORT, 'forced failure'); END`);
    try {
      await call(500, 'post', `/api/campaigns/applications/${id}/approve`, { as: 'brand' });
    } finally {
      await db.exec('DROP TRIGGER fail_credit');
    }
    const row = await db.get('SELECT status, approved_at FROM campaign_applications WHERE id = ?', [id]);
    assert.deepEqual({ ...row }, { status: 'Submitted', approved_at: null });
    assert.deepEqual(await credits(id), []);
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
    await assert.rejects(db.run('UPDATE campaigns SET payout = ? WHERE id = ?', [-1, 1]), /CHECK constraint/);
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
