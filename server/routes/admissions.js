const router = require('express').Router();
const db = require('../db');
const { optionalAuth, requireRole } = require('../middleware/auth');
const v = require('../middleware/validate');
const logger = require('../utils/logger');
const { notify, notifyCity } = require('./notifications');

const CATEGORIES = ['Pharmacy', 'Nursing/Paramedical', 'BBA', 'BCA', 'Polytechnic', 'Diploma', 'UG'];
const BENEFIT_NOTICE = 'Benefits are offered by the college under the listed terms. '
  + 'They do not guarantee admission and are not a government scholarship unless the terms say so.';
const TRANSITIONS = { Applied: ['Contacted', 'Admitted', 'Rejected'], Contacted: ['Admitted', 'Rejected'] };

const postRules = {
  title: v.text(150),
  course_name: v.text(100),
  course_category: v.oneOf(CATEGORIES),
  eligibility: v.text(500),
  annual_fee: v.int(0, 10_000_000),
  seats: v.int(1, 10_000),
  benefit_amount: v.int(0, 1_000_000),
  benefit_terms: v.text(1000),
  last_date: v.futureDate,
};

const POST_SELECT = `SELECT p.*, c.college_name, c.city, c.verified AS college_verified
  FROM admission_posts p JOIN college_profiles c ON c.user_id = p.college_id`;
// A suspended college's posts are hidden from the public and closed to applications.
const ACTIVE_OWNER = 'p.college_id IN (SELECT id FROM users WHERE is_active = 1)';

const withNotice = (post) => ({ ...post, benefit_notice: BENEFIT_NOTICE });
const countAdmitted = async (tx, postId) => (await tx.get(
  "SELECT COUNT(*) AS total FROM admission_applications WHERE post_id = ? AND status = 'Admitted'",
  [postId],
)).total;

router.get('/', optionalAuth, async (req, res) => {
  const q = v.validate(req.query, {
    city: v.optional(v.text(60)),
    category: v.optional(v.oneOf(CATEGORIES)),
    q: v.optional(v.text(100)),
    max_fee: v.optional(v.int(0, 10_000_000)),
    verified: v.optional(v.oneOf(['true'])),
  });
  const posts = await db.all(
    `${POST_SELECT}
     WHERE p.status = 'Open' AND p.last_date >= ?1 AND ${ACTIVE_OWNER}
       AND (?2::text IS NULL OR LOWER(c.city) = LOWER(?2))
       AND (?3::text IS NULL OR p.course_category = ?3)
       AND (?4::text IS NULL OR POSITION(LOWER(?4) IN LOWER(p.title || ' ' || p.course_name || ' ' || c.college_name)) > 0)
       AND (?5::integer IS NULL OR p.annual_fee <= ?5)
       AND (?6::text IS NULL OR c.verified = 1)
     ORDER BY p.last_date, p.id`,
    [v.today(), q.city, q.category, q.q, q.max_fee, q.verified],
  );
  res.vary('Authorization');
  res.set('Cache-Control', req.user ? 'private, no-store' : 'public, max-age=30, s-maxage=60');
  res.json({ posts: posts.map(withNotice) });
});

router.get('/mine', requireRole('college'), async (req, res) => {
  const posts = await db.all(
    `SELECT p.*, COUNT(a.id) AS application_count
     FROM admission_posts p LEFT JOIN admission_applications a ON a.post_id = p.id
     WHERE p.college_id = ? GROUP BY p.id ORDER BY p.id DESC`,
    [req.user.id],
  );
  res.json({ posts });
});

router.get('/applications', requireRole('student', 'college'), async (req, res) => {
  const applications = await db.all(
    `SELECT a.*, p.title AS post_title, p.course_name, c.college_name, c.city AS college_city,
            u.name AS student_name, u.email AS student_email, u.phone AS student_phone,
            s.city AS student_city, s.education_level
     FROM admission_applications a
     JOIN admission_posts p ON p.id = a.post_id
     JOIN college_profiles c ON c.user_id = p.college_id
     JOIN student_profiles s ON s.user_id = a.student_id
     JOIN users u ON u.id = a.student_id
     WHERE (?1 = 'student' AND a.student_id = ?2) OR (?1 = 'college' AND p.college_id = ?2)
     ORDER BY a.id DESC`,
    [req.user.role, req.user.id],
  );
  res.json({ applications });
});

router.get('/:id', async (req, res) => {
  const post = await db.get(`${POST_SELECT} WHERE p.id = ? AND ${ACTIVE_OWNER}`, [v.parseId(req.params.id)]);
  if (!post) throw new v.HttpError(404, 'Admission post not found');
  res.json({ post: withNotice(post) });
});

router.post('/', requireRole('college'), async (req, res) => {
  const data = v.validate(req.body, postRules);
  const { lastID } = await db.run(
    `INSERT INTO admission_posts (college_id, title, course_name, course_category, eligibility,
       annual_fee, seats, benefit_amount, benefit_terms, last_date)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [req.user.id, ...Object.keys(postRules).map((key) => data[key])],
  );
  const post = await db.get(`${POST_SELECT} WHERE p.id = ?`, [lastID]);
  logger.audit(req, 'admission post created', { postId: lastID, title: data.title });
  await notifyCity(post.city, {
    type: 'opportunity',
    title: `New admissions in ${post.city}`,
    message: `${post.college_name} is accepting applications for ${post.course_name}. Read the benefit terms before you apply.`,
    link: '/student?tab=admissions',
  });
  res.status(201).json({ post: withNotice(post) });
});

router.patch('/:id', requireRole('college'), async (req, res) => {
  const id = v.parseId(req.params.id);
  const changes = v.validate(req.body, { ...postRules, status: v.oneOf(['Open', 'Closed']) }, { partial: true });
  if (!Object.keys(changes).length) throw new v.HttpError(400, 'Nothing to save yet. Change a field and try again.');

  const post = await db.transaction(async (tx) => {
    const current = await tx.get('SELECT * FROM admission_posts WHERE id = ? AND college_id = ?', [id, req.user.id]);
    if (!current) throw new v.HttpError(404, 'Admission post not found');
    const next = { ...current, ...changes };
    if (next.seats < await countAdmitted(tx, id)) {
      throw new v.HttpError(409, 'Seats cannot be lower than the number of admitted students');
    }
    await tx.run(
      `UPDATE admission_posts SET title = ?, course_name = ?, course_category = ?, eligibility = ?,
         annual_fee = ?, seats = ?, benefit_amount = ?, benefit_terms = ?, last_date = ?, status = ?,
         updated_at = CURRENT_TIMESTAMP
       WHERE id = ?`,
      [...Object.keys(postRules).map((key) => next[key]), next.status, id],
    );
    return tx.get(`${POST_SELECT} WHERE p.id = ?`, [id]);
  });
  logger.audit(req, 'admission post updated', { postId: id, fields: Object.keys(changes) });
  res.json({ post: withNotice(post) });
});

router.post('/:id/apply', requireRole('student'), async (req, res) => {
  const id = v.parseId(req.params.id);
  const { message } = v.validate(req.body ?? {}, { message: v.optional(v.text(500)) });

  const application = await db.transaction(async (tx) => {
    const post = await tx.get(`SELECT * FROM admission_posts p WHERE p.id = ? AND ${ACTIVE_OWNER}`, [id]);
    if (!post) throw new v.HttpError(404, 'Admission post not found');
    if (post.status !== 'Open' || post.last_date < v.today()) {
      throw new v.HttpError(409, 'Applications are closed for this post');
    }
    const { lastID } = await tx.run(
      `INSERT INTO admission_applications (post_id, student_id, message, benefit_amount, benefit_terms)
       VALUES (?, ?, ?, ?, ?)`,
      [id, req.user.id, message, post.benefit_amount, post.benefit_terms],
    );
    await notify(tx, post.college_id, {
      type: 'admission', title: 'New application', message: `${req.user.name} applied for ${post.title}.`, link: '/college/leads',
    });
    return tx.get('SELECT * FROM admission_applications WHERE id = ?', [lastID]);
  });
  logger.audit(req, 'admission application submitted', { applicationId: application.id, postId: id });
  res.status(201).json({ application });
});

router.patch('/applications/:id/status', requireRole('college'), async (req, res) => {
  const id = v.parseId(req.params.id);
  const { status } = v.validate(req.body, { status: v.oneOf(['Contacted', 'Admitted', 'Rejected']) });

  const application = await db.transaction(async (tx) => {
    const row = await tx.get(
      `SELECT a.status, a.post_id, a.student_id, p.seats, p.title, c.college_name FROM admission_applications a
       JOIN admission_posts p ON p.id = a.post_id
       JOIN college_profiles c ON c.user_id = p.college_id
       WHERE a.id = ? AND p.college_id = ?`,
      [id, req.user.id],
    );
    if (!row) throw new v.HttpError(404, 'Application not found');
    if (!TRANSITIONS[row.status]?.includes(status)) {
      throw new v.HttpError(409, `This application is already ${row.status} and can't be moved to ${status}.`);
    }
    if (status === 'Admitted' && await countAdmitted(tx, row.post_id) >= row.seats) {
      throw new v.HttpError(409, 'All seats are filled');
    }
    await tx.run(
      'UPDATE admission_applications SET status = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?',
      [status, id],
    );
    await notify(tx, row.student_id, {
      type: 'admission',
      title: `Application ${status.toLowerCase()}`,
      message: `${row.college_name} updated your application for ${row.title} to ${status}.`,
      link: '/student/applications',
    });
    return tx.get('SELECT * FROM admission_applications WHERE id = ?', [id]);
  });
  logger.audit(req, 'admission application status changed', { applicationId: id, postId: application.post_id, status });
  res.json({ application });
});

module.exports = Object.assign(router, { postRules });
