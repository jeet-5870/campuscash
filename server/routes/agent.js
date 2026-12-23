const router = require('express').Router();
const bcrypt = require('bcryptjs');
const db = require('../db');
const { requireRole } = require('../middleware/auth');
const v = require('../middleware/validate');
const logger = require('../utils/logger');
const { accountRules, createAccount, sendVerification } = require('./auth');

const ONBOARDABLE = ['student', 'college', 'brand'];

router.use(requireRole('agent'));

router.get('/overview', async (req, res) => {
  const agent = await db.get('SELECT city, state, referral_code, verified FROM agent_profiles WHERE user_id = ?', [req.user.id]);
  if (!agent) throw new v.HttpError(404, 'Partner profile not found');
  const counts = await db.get(
    `SELECT COUNT(*) FILTER (WHERE role = 'student') AS students,
            COUNT(*) FILTER (WHERE role = 'college') AS colleges,
            COUNT(*) FILTER (WHERE role = 'brand') AS brands
     FROM users WHERE referred_by_agent_id = ?`,
    [req.user.id],
  );
  const origin = (process.env.CLIENT_ORIGIN || 'http://localhost:3000').split(',')[0].trim().replace(/\/$/, '');
  res.json({ agent, counts, referral_url: `${origin}/register?ref=${agent.referral_code}` });
});

router.get('/referrals', async (req, res) => {
  const referrals = await db.all(
    `SELECT u.id, u.name, u.role, u.created_at,
            COALESCE(s.city, c.city, b.city) AS city,
            COALESCE(c.college_name, b.company_name) AS organisation,
            COALESCE(c.verified, b.verified) AS verified
     FROM users u
     LEFT JOIN student_profiles s ON s.user_id = u.id
     LEFT JOIN college_profiles c ON c.user_id = u.id
     LEFT JOIN brand_profiles b ON b.user_id = u.id
     WHERE u.referred_by_agent_id = ? ORDER BY u.id DESC`,
    [req.user.id],
  );
  res.json({ referrals });
});

// The agent sets the first password and shares it with the person. They sign in after verifying their email.
router.post('/onboard', async (req, res) => {
  const { role } = v.validate(req.body, { role: v.oneOf(ONBOARDABLE) });
  const data = v.validate(req.body, accountRules(role));
  const hash = await bcrypt.hash(data.password, 10);
  const userId = await db.transaction((tx) => createAccount(tx, role, data, hash, req.user.id));
  logger.audit(req, 'agent onboarded account', { targetUserId: userId, role });
  sendVerification({ id: userId, name: data.name, email: data.email });
  res.status(201).json({ user: { id: userId, name: data.name, email: data.email, role } });
});

module.exports = router;
