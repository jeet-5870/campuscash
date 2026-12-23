const router = require('express').Router();
const db = require('../db');
const { optionalAuth, requireRole } = require('../middleware/auth');
const v = require('../middleware/validate');
const logger = require('../utils/logger');
const { notify, notifyCity, inr } = require('./notifications');

const CONTENT_TYPES = ['Instagram Reel', 'YouTube Short', 'Story', 'UGC Video'];
const TAGS = ['#Ad', '#PaidPartnership'];

const campaignRules = {
  title: v.text(150),
  brief: v.text(2000),
  content_type: v.oneOf(CONTENT_TYPES),
  deliverables: v.text(1000),
  payout: v.int(1, 1_000_000),
  creator_slots: v.int(1, 1000),
  min_followers: v.optional(v.int(0, 100_000_000), 0),
  city: v.optional(v.text(60)),
  deadline: v.futureDate,
  disclosure_tag: v.optional(v.oneOf(TAGS), '#Ad'),
};

const CAMPAIGN_SELECT = `SELECT c.*, b.company_name, b.industry,
    (SELECT COUNT(*) FROM campaign_applications a
     WHERE a.campaign_id = c.id AND a.status IN ('Selected', 'Submitted', 'Approved')) AS slots_filled
  FROM campaigns c JOIN brand_profiles b ON b.user_id = c.brand_id`;
// A suspended brand's campaigns are hidden from the public and closed to applications.
const ACTIVE_OWNER = 'c.brand_id IN (SELECT id FROM users WHERE is_active = 1)';

const withNotice = (campaign) => ({
  ...campaign,
  disclosure_notice: `Paid collaboration: your content must clearly display ${campaign.disclosure_tag} (ASCI guidelines).`,
});

// Allow-list for anonymous visitors: new columns stay private until they are added here.
const toPublic = (c) => ({
  id: c.id,
  title: c.title,
  brand_name: c.company_name,
  category: c.industry,
  deliverable_type: c.content_type,
  payout_per_creator: c.payout,
  max_creators: c.creator_slots,
  deadline: c.deadline,
  brief: c.brief,
  city: c.city,
  asci_disclosure_required: Boolean(c.disclosure_required),
});

async function findForBrand(tx, applicationId, brandId) {
  const row = await tx.get(
    `SELECT a.*, c.title, c.payout, c.deadline, c.creator_slots FROM campaign_applications a
     JOIN campaigns c ON c.id = a.campaign_id
     WHERE a.id = ? AND c.brand_id = ?`,
    [applicationId, brandId],
  );
  if (!row) throw new v.HttpError(404, 'Application not found');
  return row;
}

const getApplication = (tx, id) => tx.get('SELECT * FROM campaign_applications WHERE id = ?', [id]);

router.get('/', optionalAuth, async (req, res) => {
  const q = v.validate(req.query, {
    city: v.optional(v.text(60)),
    content_type: v.optional(v.oneOf(CONTENT_TYPES)),
    min_payout: v.optional(v.int(0, 1_000_000)),
    q: v.optional(v.text(100)),
  });
  const campaigns = await db.all(
    `${CAMPAIGN_SELECT}
     WHERE c.status = 'Open' AND c.deadline >= ?1 AND ${ACTIVE_OWNER}
       AND (?2::text IS NULL OR c.city IS NULL OR LOWER(c.city) = LOWER(?2))
       AND (?3::text IS NULL OR c.content_type = ?3)
       AND (?4::integer IS NULL OR c.payout >= ?4)
       AND (?5::text IS NULL OR POSITION(LOWER(?5) IN LOWER(c.title || ' ' || c.brief || ' ' || b.company_name)) > 0)
     ORDER BY c.deadline, c.id`,
    [v.today(), q.city, q.content_type, q.min_payout, q.q],
  );
  res.vary('Authorization');
  res.set('Cache-Control', req.user ? 'private, no-store' : 'public, max-age=30, s-maxage=60');
  res.json({
    campaigns: req.user
      ? campaigns.map(withNotice)
      : campaigns.filter((c) => c.slots_filled < c.creator_slots).map(toPublic),
  });
});

router.get('/mine', requireRole('brand'), async (req, res) => {
  const campaigns = await db.all(`${CAMPAIGN_SELECT} WHERE c.brand_id = ? ORDER BY c.id DESC`, [req.user.id]);
  res.json({ campaigns: campaigns.map(withNotice) });
});

router.get('/applications', requireRole('student', 'brand'), async (req, res) => {
  const applications = await db.all(
    `SELECT a.*, c.title AS campaign_title, c.payout, c.deadline, c.deliverables, c.disclosure_tag, b.company_name,
            u.name AS student_name, s.city AS student_city, s.instagram_handle, s.youtube_channel, s.followers_count
     FROM campaign_applications a
     JOIN campaigns c ON c.id = a.campaign_id
     JOIN brand_profiles b ON b.user_id = c.brand_id
     JOIN student_profiles s ON s.user_id = a.student_id
     JOIN users u ON u.id = a.student_id
     WHERE (?1 = 'student' AND a.student_id = ?2) OR (?1 = 'brand' AND c.brand_id = ?2)
     ORDER BY a.id DESC`,
    [req.user.role, req.user.id],
  );
  res.json({ applications });
});

router.get('/:id', async (req, res) => {
  const campaign = await db.get(`${CAMPAIGN_SELECT} WHERE c.id = ? AND ${ACTIVE_OWNER}`, [v.parseId(req.params.id)]);
  if (!campaign) throw new v.HttpError(404, 'Campaign not found');
  res.json({ campaign: withNotice(campaign) });
});

router.post('/', requireRole('brand'), async (req, res) => {
  const data = v.validate(req.body, campaignRules);
  const { lastID } = await db.run(
    `INSERT INTO campaigns (brand_id, title, brief, content_type, deliverables, payout, creator_slots,
       min_followers, city, deadline, disclosure_tag)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [req.user.id, ...Object.keys(campaignRules).map((key) => data[key])],
  );
  const campaign = await db.get(`${CAMPAIGN_SELECT} WHERE c.id = ?`, [lastID]);
  logger.audit(req, 'campaign created', { campaignId: lastID, title: data.title, payout: data.payout });
  await notifyCity(campaign.city, {
    type: 'opportunity',
    title: `New campaign in ${campaign.city}`,
    message: `${campaign.company_name} pays ${inr(campaign.payout)} for ${campaign.title}. Applications are open.`,
    link: '/student?tab=campaigns',
  });
  res.status(201).json({ campaign: withNotice(campaign) });
});

router.post('/:id/apply', requireRole('student'), async (req, res) => {
  const id = v.parseId(req.params.id);
  const { pitch } = v.validate(req.body ?? {}, { pitch: v.optional(v.text(500)) });

  const application = await db.transaction(async (tx) => {
    const campaign = await tx.get(`${CAMPAIGN_SELECT} WHERE c.id = ? AND ${ACTIVE_OWNER}`, [id]);
    if (!campaign) throw new v.HttpError(404, 'Campaign not found');
    if (campaign.status !== 'Open' || campaign.deadline < v.today()) {
      throw new v.HttpError(409, 'This campaign is closed');
    }
    if (campaign.slots_filled >= campaign.creator_slots) throw new v.HttpError(409, 'All creator slots are filled');
    const student = await tx.get('SELECT followers_count FROM student_profiles WHERE user_id = ?', [req.user.id]);
    if (student.followers_count < campaign.min_followers) {
      throw new v.HttpError(403, `This campaign needs at least ${campaign.min_followers} followers`);
    }
    const { lastID } = await tx.run(
      'INSERT INTO campaign_applications (campaign_id, student_id, pitch) VALUES (?, ?, ?)',
      [id, req.user.id, pitch],
    );
    await notify(tx, campaign.brand_id, {
      type: 'campaign', title: 'New creator application', message: `${req.user.name} applied to ${campaign.title}.`, link: '/brand/applicants',
    });
    return getApplication(tx, lastID);
  });
  logger.audit(req, 'campaign application submitted', { applicationId: application.id, campaignId: id });
  res.status(201).json({ application });
});

router.post('/applications/:id/submit', requireRole('student'), async (req, res) => {
  const id = v.parseId(req.params.id);
  const { content_url: contentUrl } = v.validate(req.body, {
    content_url: v.url(['https:']),
    disclosure_confirmed: v.accepted('Confirm that your content shows the paid-collaboration tag'),
  });

  const application = await db.transaction(async (tx) => {
    const row = await tx.get(
      `SELECT a.status, c.deadline, c.brand_id, c.title FROM campaign_applications a
       JOIN campaigns c ON c.id = a.campaign_id
       WHERE a.id = ? AND a.student_id = ?`,
      [id, req.user.id],
    );
    if (!row) throw new v.HttpError(404, 'Application not found');
    if (row.status !== 'Selected') throw new v.HttpError(409, `You can't submit content while your application is ${row.status}.`);
    if (row.deadline < v.today()) throw new v.HttpError(409, 'The submission deadline has passed');
    await tx.run(
      `UPDATE campaign_applications SET status = 'Submitted', content_url = ?, disclosure_confirmed = 1,
         submitted_at = CURRENT_TIMESTAMP WHERE id = ?`,
      [contentUrl, id],
    );
    await notify(tx, row.brand_id, {
      type: 'campaign', title: 'Content submitted', message: `${req.user.name} submitted content for ${row.title}.`, link: '/brand/applicants',
    });
    return getApplication(tx, id);
  });
  logger.audit(req, 'campaign content submitted', { applicationId: id });
  res.json({ application });
});

// Applied -> Selected | Rejected, or Submitted -> Selected (brand requests changes).
router.patch('/applications/:id/status', requireRole('brand'), async (req, res) => {
  const id = v.parseId(req.params.id);
  const { status } = v.validate(req.body, { status: v.oneOf(['Selected', 'Rejected']) });

  const application = await db.transaction(async (tx) => {
    const row = await findForBrand(tx, id, req.user.id);
    const requestingChanges = row.status === 'Submitted' && status === 'Selected';
    if (row.status !== 'Applied' && !requestingChanges) {
      throw new v.HttpError(409, `This application is already ${row.status} and can't be moved to ${status}.`);
    }
    if (status === 'Selected' && row.deadline < v.today()) {
      throw new v.HttpError(409, 'The campaign deadline has passed');
    }
    if (row.status === 'Applied' && status === 'Selected') {
      const { total } = await tx.get(
        `SELECT COUNT(*) AS total FROM campaign_applications
         WHERE campaign_id = ? AND status IN ('Selected', 'Submitted', 'Approved')`,
        [row.campaign_id],
      );
      if (total >= row.creator_slots) throw new v.HttpError(409, 'All creator slots are filled');
    }
    await tx.run('UPDATE campaign_applications SET status = ? WHERE id = ?', [status, id]);
    const notice = {
      Selected: requestingChanges
        ? ['Changes requested', `The brand asked for changes to your content for ${row.title}. Update it and submit again.`]
        : ['You were selected', `You were selected for ${row.title}. Submit your content link before the deadline.`],
      Rejected: ['Application not selected', `Your application for ${row.title} was not selected.`],
    }[status];
    await notify(tx, row.student_id, {
      type: 'campaign', title: notice[0], message: notice[1],
      link: status === 'Selected' ? '/student/submissions' : '/student/applications',
    });
    return getApplication(tx, id);
  });
  logger.audit(req, 'campaign application status changed', { applicationId: id, status });
  res.json({ application });
});

router.post('/applications/:id/approve', requireRole('brand'), async (req, res) => {
  const id = v.parseId(req.params.id);

  // Status change and wallet credit commit together or not at all.
  const result = await db.transaction(async (tx) => {
    const row = await findForBrand(tx, id, req.user.id);
    if (row.status !== 'Submitted') throw new v.HttpError(409, `This submission can't be approved while it is ${row.status}.`);
    await tx.run(
      "UPDATE campaign_applications SET status = 'Approved', approved_at = CURRENT_TIMESTAMP WHERE id = ?",
      [id],
    );
    const { lastID } = await tx.run(
      `INSERT INTO wallet_transactions (student_id, type, amount, description, campaign_application_id)
       VALUES (?, 'credit', ?, ?, ?)`,
      [row.student_id, row.payout, `Payout: ${row.title}`, id],
    );
    await notify(tx, row.student_id, {
      type: 'wallet', title: 'Payout credited', message: `${inr(row.payout)} was added to your wallet for ${row.title}.`, link: '/student/wallet',
    });
    return {
      application: await getApplication(tx, id),
      transaction: await tx.get('SELECT * FROM wallet_transactions WHERE id = ?', [lastID]),
    };
  });
  logger.audit(req, 'campaign content approved', { applicationId: id, studentId: result.transaction.student_id });
  logger.audit(req, 'wallet credit', {
    transactionId: result.transaction.id, studentId: result.transaction.student_id,
    amount: result.transaction.amount, applicationId: id,
  });
  res.json(result);
});

module.exports = Object.assign(router, { campaignRules, TAGS });
