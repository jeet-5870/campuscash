-- Fictional demo data. Every account uses the password: Campus@123
-- Dates are relative to the day of seeding so listings never start out expired.
BEGIN TRANSACTION;

INSERT INTO users (id, name, email, phone, password_hash, role, email_verified) VALUES
  (1,  'Aman Verma',       'student@campuscash.test',          '9000000001', '$2b$10$vYs9/S0RYWOb4XH.BD.MJO8LlfySC7jCOo0BuCbPJphWnrbyKhbeG', 'student', TRUE),
  (2,  'Priya Singh',      'priya@campuscash.test',            '9000000002', '$2b$10$vYs9/S0RYWOb4XH.BD.MJO8LlfySC7jCOo0BuCbPJphWnrbyKhbeG', 'student', TRUE),
  (3,  'Mohd Faizan',      'faizan@campuscash.test',           '9000000003', '$2b$10$vYs9/S0RYWOb4XH.BD.MJO8LlfySC7jCOo0BuCbPJphWnrbyKhbeG', 'student', TRUE),
  (4,  'Dr. Neha Mishra',  'college@campuscash.test',          '9000000004', '$2b$10$vYs9/S0RYWOb4XH.BD.MJO8LlfySC7jCOo0BuCbPJphWnrbyKhbeG', 'college', TRUE),
  (5,  'Rakesh Tiwari',    'lucknow.college@campuscash.test',  '9000000005', '$2b$10$vYs9/S0RYWOb4XH.BD.MJO8LlfySC7jCOo0BuCbPJphWnrbyKhbeG', 'college', TRUE),
  (6,  'Sunita Agarwal',   'agra.college@campuscash.test',     '9000000006', '$2b$10$vYs9/S0RYWOb4XH.BD.MJO8LlfySC7jCOo0BuCbPJphWnrbyKhbeG', 'college', TRUE),
  (7,  'Karan Mehrotra',   'brand@campuscash.test',            '9000000007', '$2b$10$vYs9/S0RYWOb4XH.BD.MJO8LlfySC7jCOo0BuCbPJphWnrbyKhbeG', 'brand', TRUE),
  (8,  'Ananya Saxena',    'studynest@campuscash.test',        '9000000008', '$2b$10$vYs9/S0RYWOb4XH.BD.MJO8LlfySC7jCOo0BuCbPJphWnrbyKhbeG', 'brand', TRUE),
  (9,  'Imran Qureshi',    'petha.co@campuscash.test',         '9000000009', '$2b$10$vYs9/S0RYWOb4XH.BD.MJO8LlfySC7jCOo0BuCbPJphWnrbyKhbeG', 'brand', TRUE),
  -- Local and demo use only: the API refuses this password when NODE_ENV=production.
  (10, 'CampusCash Admin', 'admin@campuscash.test',            NULL,         '$2b$10$vYs9/S0RYWOb4XH.BD.MJO8LlfySC7jCOo0BuCbPJphWnrbyKhbeG', 'admin', TRUE),
  (11, 'Rohit Dubey',      'agent@campuscash.test',            '9000000011', '$2b$10$vYs9/S0RYWOb4XH.BD.MJO8LlfySC7jCOo0BuCbPJphWnrbyKhbeG', 'agent', TRUE)
ON CONFLICT DO NOTHING;

INSERT INTO student_profiles (user_id, city, education_level, instagram_handle, youtube_channel, followers_count) VALUES
  (1, 'Kanpur',  'Class 12 (PCB)',   '@aman.kanpur',   NULL,                  2400),
  (2, 'Lucknow', 'Class 12 (Commerce)', '@priya.lko',  'Priya From Lucknow',  5800),
  (3, 'Agra',    'Class 10',         '@faizan.agra',   NULL,                  1100)
ON CONFLICT DO NOTHING;

INSERT INTO college_profiles (user_id, college_name, city, address, website, verified) VALUES
  (4, 'Gangetic Institute of Pharmacy',            'Kanpur',  'Kalyanpur, GT Road, Kanpur',     'https://gip.example.com', 1),
  (5, 'Awadh College of Management & Technology',  'Lucknow', 'Gomti Nagar, Lucknow',           'https://acmt.example.com', 1),
  (6, 'Taj City Polytechnic',                      'Agra',    'Sikandra, Mathura Road, Agra',   'https://tcp.example.com', 1)
ON CONFLICT DO NOTHING;

INSERT INTO agent_profiles (user_id, city, referral_code, verified) VALUES
  (11, 'Kanpur', 'CC-AGENT-01', 1)
ON CONFLICT DO NOTHING;

INSERT INTO brand_profiles (user_id, company_name, industry, city, website, verified) VALUES
  (7, 'Chai Junction',   'Food & Beverage', 'Kanpur',  'https://chaijunction.example.com', 1),
  (8, 'StudyNest',       'EdTech',          'Lucknow', 'https://studynest.example.com',    1),
  (9, 'Agra Petha Co.',  'Packaged Foods',  'Agra',    'https://pethaco.example.com',      0)
ON CONFLICT DO NOTHING;

INSERT INTO admission_posts
  (id, college_id, title, course_name, course_category, eligibility, annual_fee, seats, benefit_amount, benefit_terms, last_date) VALUES
  (1, 4, 'D.Pharm Admissions 2027', 'D.Pharm', 'Pharmacy', '10+2 with Physics, Chemistry and Biology or Maths', 75000, 60, 5000,
   '₹5,000 adjusted against first-year tuition after fee payment and document verification. Not a scholarship; admission is not guaranteed.', (CURRENT_DATE + 60)),
  (2, 4, 'B.Pharm Admissions 2027', 'B.Pharm', 'Pharmacy', '10+2 with PCB/PCM, minimum 45% marks', 95000, 60, 7500,
   '₹7,500 off the second fee instalment for students who complete enrolment through CampusCash. Not a scholarship; admission is not guaranteed.', (CURRENT_DATE + 75)),
  (3, 5, 'BBA Admissions 2027', 'BBA', 'BBA', '10+2 in any stream, minimum 45% marks', 48000, 120, 3000,
   '₹3,000 tuition adjustment in semester 1 after enrolment. Forfeited if admission is withdrawn.', (CURRENT_DATE + 50)),
  (4, 5, 'BCA Admissions 2027', 'BCA', 'BCA', '10+2 with Maths or Computer Science, minimum 45% marks', 52000, 90, 4000,
   '₹4,000 tuition adjustment in semester 1 after enrolment. Forfeited if admission is withdrawn.', (CURRENT_DATE + 50)),
  (5, 6, 'Polytechnic Diploma in Mechanical Engineering', 'Diploma in Mechanical Engineering', 'Polytechnic', 'Class 10 pass with Maths and Science, minimum 35% marks', 32000, 60, 2000,
   '₹2,000 study-kit credit issued by the college after fee payment.', (CURRENT_DATE + 40)),
  (6, 6, 'Polytechnic Diploma in Computer Science', 'Diploma in Computer Science', 'Polytechnic', 'Class 10 pass with Maths and Science, minimum 35% marks', 36000, 60, 2500,
   '₹2,500 tuition adjustment in semester 1 after fee payment.', (CURRENT_DATE + 40))
ON CONFLICT DO NOTHING;

INSERT INTO admission_applications (id, post_id, student_id, message, status, benefit_amount, benefit_terms)
SELECT 1, id, 1, 'I would like details on hostel facilities.', 'Applied',   benefit_amount, benefit_terms FROM admission_posts WHERE id = 1
UNION ALL
SELECT 2, id, 2, 'Please share the fee instalment schedule.',  'Contacted', benefit_amount, benefit_terms FROM admission_posts WHERE id = 3
UNION ALL
SELECT 3, id, 3, NULL,                                         'Applied',   benefit_amount, benefit_terms FROM admission_posts WHERE id = 5
UNION ALL
SELECT 4, id, 2, 'Interested in B.Pharm as a second option.',  'Applied',   benefit_amount, benefit_terms FROM admission_posts WHERE id = 2
ON CONFLICT DO NOTHING;

INSERT INTO campaigns
  (id, brand_id, title, brief, content_type, deliverables, payout, creator_slots, min_followers, city, deadline, disclosure_tag) VALUES
  (1, 7, 'My Chai Break Reel', 'Show your study-break routine at a Chai Junction outlet in Kanpur.', 'Instagram Reel',
   'One 30-45 second Reel, outlet tagged, #Ad in the first line of the caption', 700, 10, 1000, 'Kanpur', (CURRENT_DATE + 21), '#Ad'),
  (2, 7, 'Kulhad Chai UGC Video', 'Honest first-taste video of the new kulhad chai.', 'UGC Video',
   'One vertical 30 second video shared as a public link, #Ad on screen', 1200, 5, 500, NULL, (CURRENT_DATE + 30), '#Ad'),
  (3, 8, 'Exam Prep With StudyNest', 'Show how you plan a revision day using the StudyNest app.', 'YouTube Short',
   'One Short under 60 seconds, app screen shown, paid partnership disclosed', 1500, 8, 1000, NULL, (CURRENT_DATE + 25), '#PaidPartnership'),
  (4, 9, 'Taste of Agra Story', 'Share an unboxing of the festive petha box.', 'Story',
   'Two consecutive Stories with #Ad visible; keep a Highlight link', 500, 15, 500, 'Agra', (CURRENT_DATE + 14), '#Ad')
ON CONFLICT DO NOTHING;

INSERT INTO campaign_applications
  (id, campaign_id, student_id, pitch, status, content_url, disclosure_confirmed, submitted_at, approved_at) VALUES
  (1, 3, 1, 'I post weekly study vlogs.',           'Approved',  'https://www.youtube.com/shorts/demo-aman-01', 1, (CURRENT_TIMESTAMP - INTERVAL '3 days'), (CURRENT_TIMESTAMP - INTERVAL '2 days')),
  (2, 1, 1, 'Your Kalyanpur outlet is my regular.', 'Selected',  NULL, 0, NULL, NULL),
  (3, 2, 2, 'I shoot food videos around Lucknow.',  'Submitted', 'https://www.instagram.com/reel/demo-priya-01/', 1, (CURRENT_TIMESTAMP - INTERVAL '1 day'), NULL),
  (4, 2, 3, 'I would love to try this.',            'Applied',   NULL, 0, NULL, NULL)
ON CONFLICT DO NOTHING;

INSERT INTO wallet_transactions (student_id, type, amount, description, campaign_application_id, created_at) VALUES
  (1, 'credit', 1500, 'Payout: Exam Prep With StudyNest', 1, (CURRENT_TIMESTAMP - INTERVAL '2 days'))
ON CONFLICT DO NOTHING;

INSERT INTO notifications (user_id, type, title, message, link, is_read, created_at) VALUES
  (1, 'wallet',      'Payout credited', '₹1,500 was added to your wallet for Exam Prep With StudyNest.', '/student/wallet', 1, (CURRENT_TIMESTAMP - INTERVAL '2 days')),
  (1, 'campaign',    'You were selected', 'Chai Junction selected you for My Chai Break Reel. Submit your content before the deadline.', '/student/submissions', 0, (CURRENT_TIMESTAMP - INTERVAL '1 day')),
  (1, 'opportunity', 'New campaign in Kanpur', 'My Chai Break Reel pays ₹700. Applications are open.', '/student?tab=campaigns', 0, (CURRENT_TIMESTAMP - INTERVAL '3 hours'))
ON CONFLICT DO NOTHING;

-- Rows above have explicit ids, so move each sequence past them.
SELECT setval(pg_get_serial_sequence('users', 'id'), COALESCE(MAX(id), 0) + 1, false) FROM users;
SELECT setval(pg_get_serial_sequence('admission_posts', 'id'), COALESCE(MAX(id), 0) + 1, false) FROM admission_posts;
SELECT setval(pg_get_serial_sequence('admission_applications', 'id'), COALESCE(MAX(id), 0) + 1, false) FROM admission_applications;
SELECT setval(pg_get_serial_sequence('campaigns', 'id'), COALESCE(MAX(id), 0) + 1, false) FROM campaigns;
SELECT setval(pg_get_serial_sequence('campaign_applications', 'id'), COALESCE(MAX(id), 0) + 1, false) FROM campaign_applications;
SELECT setval(pg_get_serial_sequence('wallet_transactions', 'id'), COALESCE(MAX(id), 0) + 1, false) FROM wallet_transactions;
SELECT setval(pg_get_serial_sequence('notifications', 'id'), COALESCE(MAX(id), 0) + 1, false) FROM notifications;

COMMIT;
