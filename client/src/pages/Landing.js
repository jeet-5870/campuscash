import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { BadgeIndianRupee, Building2, Check, Clapperboard, GraduationCap, Megaphone, TrendingUp } from 'lucide-react';
import { HomeBrand, ThemeToggle } from '../components/Layout';
import { Badge, Button, EmptyState, Facts, Loading, Stub } from '../components/ui';
import { api } from '../services/api';
import { formatDate, inr } from '../utils';

// Keep in step with <title> in public/index.html.
const TITLE = 'College Admissions & Creator Campaigns in UP | CampusCash';
const SAMPLE_SIZE = 3;
// A sleeping host can outlast one request timeout, so keep trying for about a minute.
const MAX_RETRIES = 3;
const RETRY_MS = 4000;
const SLOW_MS = 4000;

const PROMISES = [
  'The benefit amount is shown in ₹',
  'Terms are listed on the admission post',
  'The amount and terms are saved with your application',
];

const PILLARS = [
  [BadgeIndianRupee, 'Get Benefits', 'College admission openings with transparent ₹ student benefits. Verified colleges carry a badge.'],
  [Clapperboard, 'Earn', 'Paid UGC, Reels and Shorts campaigns for brands, each with a required paid-collaboration disclosure.'],
  [TrendingUp, 'Grow', 'Track applications and submissions in your student account, and ₹ earnings in your Student Wallet.'],
];

const ROLES = [
  ['student', GraduationCap, 'Students', 'Register as a student', [
    'Search admissions by city, course and yearly fee',
    'Apply to creator campaigns and submit your content',
    'See approved payouts in your wallet. Bank and UPI withdrawals are not available yet',
  ]],
  ['college', Building2, 'Colleges', 'Register as a college', [
    'Post openings with fees, seats and eligibility',
    'State the student benefit and its terms',
    'Review leads and update admission status',
  ]],
  ['brand', Megaphone, 'Brands', 'Register as a brand', [
    'Post campaigns with a brief, deadline and ₹ payout',
    'Select student creators',
    'Approve content or request changes',
  ]],
];

const admissionCard = (post) => ({
  key: `post-${post.id}`,
  title: post.title,
  by: `${post.college_name}, ${post.city}`,
  badge: post.college_verified ? 'Verified college' : 'Unverified',
  facts: [['Course', post.course_name], ['Fee per year', inr(post.annual_fee)], ['Apply by', formatDate(post.last_date)]],
  amount: post.benefit_amount,
  caption: 'admission benefit',
  terms: <><p>{post.benefit_terms}</p><p className="hint">{post.benefit_notice}</p></>,
});

const campaignCard = (campaign) => ({
  key: `campaign-${campaign.id}`,
  title: campaign.title,
  by: campaign.company_name,
  badge: campaign.content_type,
  facts: [['Submit by', formatDate(campaign.deadline)], ['City', campaign.city || 'Any city']],
  amount: campaign.payout,
  caption: 'per approved creator',
  terms: <p className="disclosure">{campaign.disclosure_notice}</p>,
});

function useListing(path, key) {
  const [state, setState] = useState({ items: null, failed: false });
  const [round, setRound] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    let timer;
    const load = (retries) => api.get(path, { signal: controller.signal })
      .then((data) => {
        if (!Array.isArray(data[key])) throw new Error('Unexpected response');
        if (!controller.signal.aborted) setState({ items: data[key], failed: false });
      })
      .catch(() => {
        if (controller.signal.aborted) return;
        if (retries) timer = setTimeout(load, RETRY_MS, retries - 1);
        else setState({ items: null, failed: true });
      });
    setState({ items: null, failed: false });
    load(MAX_RETRIES);
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [path, key, round]);

  return { ...state, retry: () => setRound((n) => n + 1) };
}

function SampleCard({ card }) {
  return (
    <article className="card">
      <div className="card-header">
        <div>
          <h3>{card.title}</h3>
          <p className="muted">{card.by}</p>
        </div>
        <Badge value={card.badge} />
      </div>
      <Facts items={card.facts} />
      <Stub amount={card.amount} caption={card.caption}>{card.terms}</Stub>
      <Link className="btn btn-primary" to="/register?role=student" aria-label={`Sign up to apply: ${card.title}`}>
        Sign up to apply
      </Link>
    </article>
  );
}

function Preview() {
  const admissions = useListing('/admissions', 'posts');
  const campaigns = useListing('/campaigns', 'campaigns');
  const [slow, setSlow] = useState(false);

  const posts = (admissions.items || []).map(admissionCard);
  const paid = (campaigns.items || []).filter((c) => c.slots_filled < c.creator_slots).map(campaignCard);
  // Alternates the two kinds, and fills from one when the other has too few.
  const cards = Array.from({ length: SAMPLE_SIZE }, (_, i) => [posts[i], paid[i]]).flat().filter(Boolean).slice(0, SAMPLE_SIZE);
  const pending = [admissions, campaigns].some((list) => !list.items && !list.failed);
  const failed = admissions.failed || campaigns.failed;

  useEffect(() => {
    if (!pending) return undefined;
    const timer = setTimeout(() => setSlow(true), SLOW_MS);
    return () => clearTimeout(timer);
  }, [pending]);

  const retry = () => {
    setSlow(false);
    [admissions, campaigns].filter((list) => list.failed).forEach((list) => list.retry());
  };

  if (cards.length) return <div className="grid">{cards.map((card) => <SampleCard key={card.key} card={card} />)}</div>;
  if (pending) {
    return <Loading label={slow ? 'The server is waking up. This can take about a minute' : 'Loading open listings'} />;
  }
  return (
    <EmptyState title={failed ? 'Listings could not load' : 'No open listings right now'}>
      <p>{failed ? 'Try again shortly, or create your account now.' : 'Create an account to check for new ones.'}</p>
      <div className="actions">
        {failed && <Button onClick={retry}>Try again</Button>}
        <Link className="btn btn-secondary" to="/register">Create an account</Link>
      </div>
    </EmptyState>
  );
}

export default function Landing() {
  useEffect(() => {
    document.title = TITLE;
    window.scrollTo(0, 0);
  }, []);

  return (
    <div className="landing">
      <a className="skip-link" href="#main">Skip to content</a>
      <header className="landing-header">
        <HomeBrand />
        <ThemeToggle />
        <nav aria-label="Account">
          <Link className="btn btn-secondary" to="/login">Sign In</Link>
          <Link className="btn btn-primary" to="/register">Get Started</Link>
        </nav>
      </header>

      <main id="main" tabIndex={-1}>
        <section className="hero">
          <div className="hero-copy">
            <h1>Your Admission. <br />Your Benefit.</h1>
            <p>Get Benefits • Earn • Grow — Connecting Students, Colleges &amp; Brands across India</p>
            <div className="actions">
              <Link className="btn btn-primary" to="/register?role=student">Join as Student</Link>
              <Link className="btn btn-secondary" to="/register?role=college">Partner as College / Brand</Link>
            </div>
          </div>
          <aside className="ticket" aria-labelledby="ticket-title">
            <h2 id="ticket-title">Know your benefit before you apply</h2>
            <ul>
              {PROMISES.map((text) => <li key={text}><Check size={20} aria-hidden="true" />{text}</li>)}
            </ul>
            <p className="hint">A benefit does not guarantee admission and is not a government scholarship unless its terms say so.</p>
          </aside>
        </section>

        <section className="band pillars" aria-label="Get Benefits, Earn, Grow">
          {PILLARS.map(([Icon, title, text]) => (
            <div key={title}>
              <Icon size={28} aria-hidden="true" />
              <h2>{title}</h2>
              <p className="muted">{text}</p>
            </div>
          ))}
        </section>

        <section className="band" aria-labelledby="roles-title">
          <h2 id="roles-title">For students, colleges and brands</h2>
          <div className="columns">
            {ROLES.map(([role, Icon, title, action, abilities]) => (
              <article key={role} className="card role">
                <h3><Icon size={22} aria-hidden="true" />{title}</h3>
                <ul>{abilities.map((text) => <li key={text}>{text}</li>)}</ul>
                <Link className="btn btn-secondary" to={`/register?role=${role}`}>{action}</Link>
              </article>
            ))}
          </div>
        </section>

        <section className="band preview" aria-labelledby="preview-title">
          <div>
            <h2 id="preview-title">Open now</h2>
            <p className="muted">A sample of current admissions and paid campaigns.</p>
          </div>
          <Preview />
        </section>
      </main>

      <footer className="landing-footer">
        <p><strong>CampusCash</strong> <span className="muted">Your Admission. Your Benefit.</span></p>
        <nav aria-label="Footer">
          <Link to="/login">Sign In</Link>
          <Link to="/register">Get Started</Link>
        </nav>
      </footer>
    </div>
  );
}
