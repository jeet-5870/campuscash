import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Mail, MapPin } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import DownloadApp from './DownloadApp';
import { Modal } from './ui';

// No default address: a guessed one could send people's mail to a stranger.
const SUPPORT_EMAIL = (process.env.REACT_APP_SUPPORT_EMAIL || '').trim();
const HAS_SUPPORT_EMAIL = /^[^\s@?&]+@[^\s@?&]+\.[^\s@?&]+$/.test(SUPPORT_EMAIL);
const COPYRIGHT_YEAR = Math.max(2026, new Date().getFullYear());
const ASCI_URL = 'https://www.ascionline.in/social/wp-content/uploads/2025/04/ASCI-Influencer-Guidelines.pdf';

const GUEST_LINKS = [
  ['/login', 'Discover Admissions'],
  ['/login', 'Brand Campaigns'],
  ['/register', 'Create Account'],
  ['/login', 'Sign In'],
];
// Login and register only bounce a signed-in user back, so each role gets its own pages.
const ROLE_LINKS = {
  student: [
    ['/student', 'Discover Admissions'],
    ['/student?tab=campaigns', 'Brand Campaigns'],
    ['/student/applications', 'My Applications'],
    ['/student/wallet', 'My Wallet'],
  ],
  college: [['/college', 'Admission Posts'], ['/college/new', 'Create Post'], ['/college/leads', 'Student Leads']],
  brand: [['/brand', 'My Campaigns'], ['/brand/new', 'Create Campaign'], ['/brand/applicants', 'Creator Applicants']],
  admin: [
    ['/admin', 'Admin Overview'], ['/admin/users', 'Users & Verification'],
    ['/admin/listings', 'Posts & Campaigns'], ['/admin/system', 'System & Server'],
  ],
};
const PARTNER_LINKS = [
  ['/register?role=college', 'For Colleges & Institutes'],
  ['/register?role=brand', 'For Brands & Creators'],
];

// These describe what the app does today. They are not a substitute for reviewed legal documents.
const INFO = {
  asci: {
    title: 'ASCI paid-collaboration disclosure',
    points: [
      'Every campaign specifies #Ad or #PaidPartnership. Students confirm their content shows it before submitting.',
      '#Ad is on ASCI’s list of accepted disclosure labels. Check the guidelines for wording, placement and duration.',
      'Creators and brands are responsible for following ASCI guidelines. CampusCash does not certify content as compliant.',
    ],
    link: [ASCI_URL, 'Read the ASCI influencer guidelines (PDF, opens in a new tab)'],
  },
  benefits: {
    title: 'Admission benefit terms',
    points: [
      'Each admission post shows its benefit amount in ₹ and the terms. The amount can be ₹0.',
      'The college offers the benefit. It is not credited to your CampusCash wallet.',
      'A benefit does not guarantee admission and is not a government scholarship unless the terms say so.',
      'The amount and terms shown when you apply are saved with your application.',
      'Only verified colleges carry the Verified college badge. Confirm fees and terms with the college before paying.',
    ],
  },
  terms: {
    title: 'Terms',
    intro: 'Full Terms of Use are not published yet. This is how the service currently works.',
    points: [
      'Accounts are for students, colleges or brands, and each type has its own features.',
      'Colleges set admission fees, eligibility and benefit terms. Brands set campaign briefs and payouts.',
      'An approved submission records the campaign payout in the student’s wallet.',
      'Bank and UPI withdrawals are not available yet.',
    ],
  },
  privacy: {
    title: 'Privacy Policy',
    intro: 'The full Privacy Policy is not published yet. This is how the app currently handles data.',
    points: [
      'Accounts store your name, email, optional mobile number, a hashed password and your profile details.',
      'A college you apply to sees your name, email, mobile number, city, education and message.',
      'A brand you apply to sees your name, city, social handles, follower count, pitch and submitted content link.',
      'Admission posts and campaigns, including college and brand names, are publicly accessible.',
      'CampusCash administrators can see account contact details, edit accounts and listings, and suspend accounts.',
      'Your browser stores a sign-in token and your theme choice.',
      'Fonts load from Google Fonts, so Google receives standard request data such as your IP address.',
      'The app does not yet let you edit your profile or delete your account.',
    ],
  },
};

const BOTTOM_LINKS = [['terms', 'Terms'], ['privacy', 'Privacy Policy'], ['asci', 'ASCI Guidelines']];

// Footer links sit at the bottom of the page, and a link to the current path would not scroll by itself.
const toTop = () => window.scrollTo(0, 0);

const RouteLinks = ({ links }) => links.map(([to, label]) => (
  <li key={label}><Link to={to} onClick={toTop}>{label}</Link></li>
));

export default function Footer() {
  const { user } = useAuth();
  const [open, setOpen] = useState(null);
  const info = INFO[open];
  const infoButton = (key, label) => (
    <li key={key}>
      <button type="button" aria-haspopup="dialog" onClick={() => setOpen(key)}>{label}</button>
    </li>
  );

  return (
    <>
      <footer className="site-footer">
        <div className="footer-columns">
          <div>
            <Link className="brand" to="/" onClick={toTop} aria-label="CampusCash home"><img src="/logo.png" alt="" className="brand-logo" />Campus<b>Cash</b></Link>
            <p><strong>Your Admission. Your Benefit. — Get Benefits • Earn • Grow</strong></p>
            <p className="muted">Connecting students, colleges, and brands across Uttar Pradesh &amp; India</p>
            <DownloadApp variant="footer" />
          </div>
          <nav aria-labelledby="footer-platform">
            <h2 id="footer-platform">Platform</h2>
            <ul><RouteLinks links={user ? ROLE_LINKS[user.role] : GUEST_LINKS} /></ul>
          </nav>
          <nav aria-labelledby="footer-partners">
            <h2 id="footer-partners">For Partners</h2>
            <ul>
              {!user && <RouteLinks links={PARTNER_LINKS} />}
              {infoButton('asci', 'ASCI Paid-Collaboration Compliance')}
              {infoButton('benefits', 'Transparent Admission Benefit Terms')}
            </ul>
          </nav>
          <div>
            <h2>Location &amp; Contact</h2>
            <address>
              <p><MapPin size={18} aria-hidden="true" />Kanpur, Uttar Pradesh, India</p>
              {HAS_SUPPORT_EMAIL
                ? <a href={`mailto:${SUPPORT_EMAIL}`}><Mail size={18} aria-hidden="true" />{SUPPORT_EMAIL}</a>
                : <p><Mail size={18} aria-hidden="true" />Support email coming soon</p>}
            </address>
          </div>
        </div>
        <div className="footer-bottom">
          <p>© {COPYRIGHT_YEAR} CampusCash. All rights reserved.</p>
          <ul aria-label="Legal">{BOTTOM_LINKS.map(([key, label]) => infoButton(key, label))}</ul>
        </div>
      </footer>
      {info && (
        <Modal title={info.title} onClose={() => setOpen(null)}>
          {info.intro && <p className="disclosure">{info.intro}</p>}
          <ul className="info-list">{info.points.map((point) => <li key={point}>{point}</li>)}</ul>
          {info.link && <a href={info.link[0]} target="_blank" rel="noopener noreferrer">{info.link[1]}</a>}
        </Modal>
      )}
    </>
  );
}
