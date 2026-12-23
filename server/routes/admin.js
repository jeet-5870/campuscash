const router = require('express').Router();
const db = require('../db');
const { requireRole } = require('../middleware/auth');
const v = require('../middleware/validate');
const logger = require('../utils/logger');
const { postRules } = require('./admissions');
const { campaignRules, TAGS } = require('./campaigns');

const pick = (source, keys) => Object.fromEntries(keys.map((key) => [key, source[key]]));
const POST_EDITS = {
  ...pick(postRules, ['title', 'course_name', 'annual_fee', 'benefit_amount', 'benefit_terms', 'last_date']),
  status: v.oneOf(['Open', 'Closed']),
};
const CAMPAIGN_EDITS = {
  ...pick(campaignRules, ['title', 'brief', 'payout', 'creator_slots', 'deadline']),
  disclosure_tag: v.oneOf(TAGS),
  status: v.oneOf(['Open', 'Closed']),
};
const USER_EDITS = { name: v.text(100, 2), phone: v.optional(v.phone), is_active: v.oneOf([0, 1]) };

const VERIFY_SQL = {
  colleges: 'UPDATE college_profiles SET verified = ? WHERE user_id = ?',
  brands: 'UPDATE brand_profiles SET verified = ? WHERE user_id = ?',
  agents: 'UPDATE agent_profiles SET verified = ? WHERE user_id = ?',
};

const POST_SELECT = `SELECT p.*, c.college_name, c.city, u.is_active AS owner_active
  FROM admission_posts p
  JOIN college_profiles c ON c.user_id = p.college_id
  JOIN users u ON u.id = p.college_id`;

const CAMPAIGN_SELECT = `SELECT c.*, b.company_name, u.is_active AS owner_active,
    (SELECT COUNT(*) FROM campaign_applications a
     WHERE a.campaign_id = c.id AND a.status != 'Rejected') AS applicant_count,
    (SELECT COUNT(*) FROM campaign_applications a
     WHERE a.campaign_id = c.id AND a.status IN ('Selected', 'Submitted', 'Approved')) AS slots_filled
  FROM campaigns c
  JOIN brand_profiles b ON b.user_id = c.brand_id
  JOIN users u ON u.id = c.brand_id`;

function readChanges(body, rules) {
  const changes = v.validate(body, rules, { partial: true });
  if (!Object.keys(changes).length) throw new v.HttpError(400, 'Nothing to save yet. Change a field and try again.');
  return changes;
}

// An open listing with a past date would still be closed to students, so reopening needs a new date.
function assertReopenable(current, next, dateColumn) {
  if (current.status !== 'Open' && next.status === 'Open' && next[dateColumn] < v.today()) {
    throw new v.HttpError(409, 'Set a new date before reopening');
  }
}

router.use(requireRole('admin'));

router.get('/overview', async (req, res) => {
  const overview = await db.get(
    `SELECT
       (SELECT COUNT(*) FROM users WHERE role = 'student') AS students,
       (SELECT COUNT(*) FROM college_profiles WHERE verified = 1) AS colleges_verified,
       (SELECT COUNT(*) FROM college_profiles WHERE verified = 0) AS colleges_pending,
       (SELECT COUNT(*) FROM brand_profiles WHERE verified = 1) AS brands_verified,
       (SELECT COUNT(*) FROM brand_profiles WHERE verified = 0) AS brands_pending,
       (SELECT COUNT(*) FROM agent_profiles WHERE verified = 1) AS agents_verified,
       (SELECT COUNT(*) FROM agent_profiles WHERE verified = 0) AS agents_pending,
       (SELECT COUNT(*) FROM admission_posts p JOIN users u ON u.id = p.college_id
        WHERE p.status = 'Open' AND p.last_date >= ?1 AND u.is_active = 1) AS open_posts,
       (SELECT COUNT(*) FROM campaigns c JOIN users u ON u.id = c.brand_id
        WHERE c.status = 'Open' AND c.deadline >= ?1 AND u.is_active = 1) AS active_campaigns,
       (SELECT COALESCE(SUM(amount), 0) FROM wallet_transactions WHERE type = 'credit') AS total_credited`,
    [v.today()],
  );
  res.json({ overview });
});

const MONTH = (column) => `to_char(date_trunc('month', ${column} AT TIME ZONE 'Asia/Kolkata'), 'YYYY-MM')`;

router.get('/analytics', async (req, res) => {
  const [signups, admissions, submissions, credited, proof, totals] = await Promise.all([
    db.all(`SELECT ${MONTH('created_at')} AS month, role, COUNT(*) AS count
            FROM users WHERE role != 'admin' GROUP BY 1, 2 ORDER BY 1, 2`),
    db.all(`SELECT ${MONTH('created_at')} AS month, status, COUNT(*) AS count
            FROM admission_applications GROUP BY 1, 2 ORDER BY 1, 2`),
    db.all(`SELECT ${MONTH('applied_at')} AS month, status, COUNT(*) AS count
            FROM campaign_applications WHERE status IN ('Submitted', 'Approved', 'Rejected')
            GROUP BY 1, 2 ORDER BY 1, 2`),
    db.all(`SELECT ${MONTH('created_at')} AS month, SUM(amount) AS amount
            FROM wallet_transactions WHERE type = 'credit' GROUP BY 1 ORDER BY 1`),
    db.all(`SELECT c.title AS campaign_title, b.company_name AS brand_name, u.name AS student_name,
              s.city, s.instagram_handle, a.content_url, c.payout, c.disclosure_tag, a.approved_at
            FROM campaign_applications a
            JOIN campaigns c ON c.id = a.campaign_id
            JOIN brand_profiles b ON b.user_id = c.brand_id
            JOIN student_profiles s ON s.user_id = a.student_id
            JOIN users u ON u.id = a.student_id
            WHERE a.status = 'Approved'
            ORDER BY a.approved_at DESC NULLS LAST, a.id DESC`),
    db.get(`SELECT
              (SELECT COUNT(*) FROM users WHERE role != 'admin') AS users,
              (SELECT COUNT(*) FROM admission_applications) AS admission_applications,
              (SELECT COUNT(*) FROM campaign_applications WHERE status IN ('Submitted', 'Approved')) AS submissions,
              (SELECT COUNT(*) FROM campaign_applications WHERE status = 'Approved') AS approved,
              (SELECT COALESCE(SUM(amount), 0) FROM wallet_transactions WHERE type = 'credit') AS total_credited`),
  ]);
  res.json({ totals, signups, admissions, submissions, credited, proof });
});

router.get('/system', async (req, res) => {
  const tables = await db.get(
    `SELECT
       (SELECT COUNT(*) FROM users) AS users,
       (SELECT COUNT(*) FROM admission_posts) AS admission_posts,
       (SELECT COUNT(*) FROM admission_applications) AS admission_applications,
       (SELECT COUNT(*) FROM campaigns) AS campaigns,
       (SELECT COUNT(*) FROM campaign_applications) AS campaign_applications,
       (SELECT COUNT(*) FROM wallet_transactions) AS wallet_transactions`,
  );
  const { bytes } = await db.get('SELECT pg_database_size(current_database()) AS bytes');
  res.json({
    system: {
      uptime_seconds: Math.floor(process.uptime()),
      node_env: process.env.NODE_ENV || null,
      node_version: process.version,
      database_bytes: bytes,
      tables,
      checked_at: new Date().toISOString(),
    },
  });
});

router.get('/logs', async (req, res) => {
  const { file, lines } = v.validate(req.query, {
    file: v.oneOf(logger.FILES),
    lines: v.optional(v.int(1, 500), 100),
  });
  res.json({ file, lines: await logger.tail(file, lines) });
});

router.get('/accounts', async (req, res) => {
  const accounts = await db.all(
    `SELECT u.id, u.name, u.email, u.phone, u.role, u.is_active, u.created_at,
            COALESCE(c.college_name, b.company_name) AS organisation,
            COALESCE(c.city, b.city, s.city, a.city) AS city,
            COALESCE(c.verified, b.verified, a.verified) AS verified
     FROM users u
     LEFT JOIN student_profiles s ON s.user_id = u.id
     LEFT JOIN college_profiles c ON c.user_id = u.id
     LEFT JOIN brand_profiles b ON b.user_id = u.id
     LEFT JOIN agent_profiles a ON a.user_id = u.id
     WHERE u.role != 'admin' ORDER BY u.id DESC`,
  );
  res.json({ accounts });
});

for (const [kind, sql] of Object.entries(VERIFY_SQL)) {
  router.patch(`/${kind}/:userId/verify`, async (req, res) => {
    const userId = v.parseId(req.params.userId);
    const { verified } = v.validate(req.body, { verified: v.oneOf([0, 1]) });
    const { changes } = await db.run(sql, [verified, userId]);
    if (!changes) throw new v.HttpError(404, 'Account not found');
    logger.audit(req, `${kind.slice(0, -1)} ${verified ? 'verified' : 'unverified'}`, { targetUserId: userId });
    res.json({ user_id: userId, verified });
  });
}

router.patch('/users/:id', async (req, res) => {
  const id = v.parseId(req.params.id);
  const changes = readChanges(req.body, USER_EDITS);
  if (changes.is_active === 0 && id === req.user.id) {
    throw new v.HttpError(409, 'You cannot suspend your own account');
  }
  const user = await db.transaction(async (tx) => {
    const current = await tx.get('SELECT * FROM users WHERE id = ?', [id]);
    if (!current) throw new v.HttpError(404, 'Account not found');
    // Reactivating a deleted account would bypass the owner's undo window.
    if (changes.is_active !== undefined && current.deleted_at) throw new v.HttpError(409, 'This account was deleted by its owner');
    // Two admins suspending each other could otherwise leave nobody able to sign in.
    if (changes.is_active === 0 && current.role === 'admin') {
      throw new v.HttpError(409, 'Admin accounts cannot be suspended');
    }
    const next = { ...current, ...changes };
    await tx.run('UPDATE users SET name = ?, phone = ?, is_active = ? WHERE id = ?', [next.name, next.phone, next.is_active, id]);
    return tx.get('SELECT id, name, email, phone, role, is_active FROM users WHERE id = ?', [id]);
  });
  const action = changes.is_active === 0 ? 'user suspended' : changes.is_active === 1 ? 'user reactivated' : 'user edited';
  logger.audit(req, action, { targetUserId: id, fields: Object.keys(changes) });
  res.json({ user });
});

router.get('/admissions', async (req, res) => {
  res.json({ posts: await db.all(`${POST_SELECT} ORDER BY p.id DESC`) });
});

router.patch('/admissions/:id', async (req, res) => {
  const id = v.parseId(req.params.id);
  const changes = readChanges(req.body, POST_EDITS);
  const post = await db.transaction(async (tx) => {
    const current = await tx.get('SELECT * FROM admission_posts WHERE id = ?', [id]);
    if (!current) throw new v.HttpError(404, 'Admission post not found');
    const next = { ...current, ...changes };
    assertReopenable(current, next, 'last_date');
    await tx.run(
      `UPDATE admission_posts SET title = ?, course_name = ?, annual_fee = ?, benefit_amount = ?,
         benefit_terms = ?, last_date = ?, status = ?, updated_at = CURRENT_TIMESTAMP
       WHERE id = ?`,
      [...Object.keys(POST_EDITS).map((key) => next[key]), id],
    );
    return tx.get(`${POST_SELECT} WHERE p.id = ?`, [id]);
  });
  logger.audit(req, 'admission post edited by admin', { postId: id, fields: Object.keys(changes) });
  res.json({ post });
});

router.get('/campaigns', async (req, res) => {
  res.json({ campaigns: await db.all(`${CAMPAIGN_SELECT} ORDER BY c.id DESC`) });
});

router.patch('/campaigns/:id', async (req, res) => {
  const id = v.parseId(req.params.id);
  const changes = readChanges(req.body, CAMPAIGN_EDITS);
  const campaign = await db.transaction(async (tx) => {
    const current = await tx.get(`${CAMPAIGN_SELECT} WHERE c.id = ?`, [id]);
    if (!current) throw new v.HttpError(404, 'Campaign not found');
    const next = { ...current, ...changes };
    // Approval pays the campaign's current payout, so the offer is frozen once a creator has applied.
    const offerChanged = next.payout !== current.payout || next.disclosure_tag !== current.disclosure_tag;
    if (current.applicant_count && offerChanged) {
      throw new v.HttpError(409, 'Payout and disclosure tag are locked once creators have applied');
    }
    if (next.creator_slots < current.slots_filled) {
      throw new v.HttpError(409, 'Creator slots cannot be lower than the number of selected creators');
    }
    assertReopenable(current, next, 'deadline');
    await tx.run(
      `UPDATE campaigns SET title = ?, brief = ?, payout = ?, creator_slots = ?, deadline = ?,
         disclosure_tag = ?, status = ?
       WHERE id = ?`,
      [...Object.keys(CAMPAIGN_EDITS).map((key) => next[key]), id],
    );
    return tx.get(`${CAMPAIGN_SELECT} WHERE c.id = ?`, [id]);
  });
  logger.audit(req, 'campaign edited by admin', { campaignId: id, fields: Object.keys(changes) });
  res.json({ campaign });
});

module.exports = router;
