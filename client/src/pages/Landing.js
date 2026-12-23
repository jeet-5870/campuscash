import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { BadgeIndianRupee, Building2, Check, Clapperboard, GraduationCap, Megaphone, TrendingUp, UserPlus } from 'lucide-react';
import Footer from '../components/Footer';
import DownloadApp from '../components/DownloadApp';
import StickyMobileCta from '../components/StickyMobileCta';
import { HomeBrand, ThemeToggle } from '../components/Layout';
import { Badge, Button, EmptyState, ErrorState, Facts, Field, Options, Segmented, SkeletonCard, Stub } from '../components/ui';
import { useAuth } from '../context/AuthContext';
import usePageMeta from '../hooks/usePageMeta';
import { api } from '../services/api';
import { CITIES, count, formatDate, inr, isNativeApp } from '../utils';

// Keep in step with <title> in public/index.html.
const TITLE = 'College Admissions & Creator Campaigns in UP | CampusCash';
const DESCRIPTION = 'Browse open college admissions with listed ₹ student benefits and paid UGC creator campaigns from brands in Kanpur, Lucknow, Agra and across Uttar Pradesh. Free for students.';
const PAGE_SIZE = 6;
// A sleeping host can outlast one request timeout, so keep trying for about a minute.
const MAX_RETRIES = 3;
const RETRY_MS = 4000;
const SLOW_MS = 4000;

const PROMISES = [
  'The benefit amount is shown in ₹',
  'Terms are listed on the admission post',
  'The amount and terms are saved with your application',
];

const STEPS = [
  [BadgeIndianRupee, 'Get Benefits', 'Find admission openings with the student benefit stated in ₹.',
    'Every opening shows its fee, seats, last date and benefit terms before you apply. Verified colleges carry a badge.'],
  [Clapperboard, 'Earn', 'Apply to paid creator campaigns from brands.',
    'Campaigns cover UGC, Reels and Shorts. Each states its ₹ payout and carries the required paid-collaboration disclosure.'],
  [TrendingUp, 'Grow', 'Track applications and ₹ earnings in one place.',
    'Follow admission status and content approvals in your student account. Approved payouts appear in your Student Wallet.'],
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
  ['agent', UserPlus, 'Partners', 'Register as a partner', [
    'Onboard colleges and brands onto CampusCash',
    'Track the accounts you have referred',
    'Work from one partner dashboard',
  ]],
];

const norm = (value) => String(value || '').trim().toLowerCase();

const TABS = {
  admissions: {
    label: 'College Admissions',
    noun: 'admissions',
    search: 'Search course or college',
    path: '/admissions',
    key: 'posts',
    // Rejects rows the cards cannot show truthfully, such as a missing amount rendering as ₹0.
    isValid: (post) => Number.isFinite(post?.benefit_amount),
    searchable: (post) => [post.title, post.course_name, post.course_category, post.college_name, post.city],
    card: (post) => ({
      title: post.title,
      by: `${post.college_name}, ${post.city}`,
      badge: post.college_verified ? 'Verified college' : 'Unverified',
      facts: [
        ['Course', post.course_name], ['Fee per year', inr(post.annual_fee)],
        ['Seats', count(post.seats)], ['Apply by', formatDate(post.last_date)],
      ],
      amount: post.benefit_amount,
      caption: 'admission benefit',
      terms: <><p>{post.benefit_terms}</p><p className="hint">{post.benefit_notice}</p></>,
    }),
  },
  campaigns: {
    label: 'Brand Campaigns',
    noun: 'campaigns',
    search: 'Search brand or campaign',
    path: '/campaigns',
    key: 'campaigns',
    isValid: (campaign) => Number.isFinite(campaign?.payout_per_creator),
    searchable: (c) => [c.title, c.brand_name, c.category, c.deliverable_type, c.brief, c.city],
    card: (campaign) => ({
      title: campaign.title,
      by: campaign.brand_name,
      badge: campaign.deliverable_type,
      brief: campaign.brief,
      facts: [
        ['Category', campaign.category], ['City', campaign.city || 'Any city'],
        ['Creator slots', count(campaign.max_creators)], ['Submit by', formatDate(campaign.deadline)],
      ],
      amount: campaign.payout_per_creator,
      caption: 'per approved creator',
      terms: campaign.asci_disclosure_required !== false && (
        <p className="disclosure">Paid collaboration: label your content #Ad or #PaidPartnership, as the campaign specifies (ASCI).</p>
      ),
    }),
  },
};

function useListing({ path, key, isValid }) {
  const [state, setState] = useState({ items: null, failed: false });
  const [round, setRound] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    let timer;
    const load = (retries) => api.get(path, { signal: controller.signal, auth: false })
      .then((data) => {
        if (!Array.isArray(data[key]) || !data[key].every(isValid)) throw new Error('Unexpected response');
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
  }, [path, key, isValid, round]);

  return { ...state, retry: () => setRound((n) => n + 1) };
}

function OpportunityCard({ card }) {
  return (
    <article className="card opportunity">
      <div className="card-header">
        <div>
          <h3>{card.title}</h3>
          <p className="muted">{card.by}</p>
        </div>
        <Badge value={card.badge} />
      </div>
      {card.brief && <p className="clamp">{card.brief}</p>}
      <Facts items={card.facts} />
      <Stub amount={card.amount} caption={card.caption}>{card.terms}</Stub>
      <div className="actions">
        <Link className="btn btn-primary" to="/register?role=student" aria-label={`Sign Up to Apply: ${card.title}`}>
          Sign Up to Apply
        </Link>
        <Link className="btn btn-secondary" to="/login" aria-label={`Log In to Apply: ${card.title}`}>
          Log In to Apply
        </Link>
      </div>
    </article>
  );
}

function LiveOpportunities({ lists }) {
  const [tab, setTab] = useState('admissions');
  const [query, setQuery] = useState('');
  const [city, setCity] = useState('');
  const [limit, setLimit] = useState(PAGE_SIZE);
  const [slow, setSlow] = useState(false);

  const { noun, search, searchable, card } = TABS[tab];
  const { items, failed } = lists[tab];
  const pending = Object.values(lists).some((list) => !list.items && !list.failed);

  useEffect(() => {
    if (!pending) return undefined;
    const timer = setTimeout(() => setSlow(true), SLOW_MS);
    return () => clearTimeout(timer);
  }, [pending]);

  const known = new Set(CITIES.map(norm));
  const listed = Object.values(lists).flatMap((list) => list.items || []).map((item) => item.city?.trim());
  const cities = [...CITIES, ...new Set(listed.filter((name) => name && !known.has(norm(name))))];
  // A campaign without a city is open to every city.
  const matches = (items || []).filter((item) => (
    (!city || !item.city || norm(item.city) === norm(city))
    && norm(searchable(item).join(' ')).includes(norm(query))
  ));
  const visible = matches.slice(0, limit);

  const filterBy = (setter) => (event) => {
    setter(event.target.value);
    setLimit(PAGE_SIZE);
  };
  // The search text belongs to one kind of listing; the city applies to both.
  const switchTab = (next) => {
    setTab(next);
    setQuery('');
    setLimit(PAGE_SIZE);
  };
  const clearFilters = () => {
    setQuery('');
    setCity('');
    setLimit(PAGE_SIZE);
  };
  const retry = () => {
    setSlow(false);
    Object.values(lists).filter((list) => list.failed).forEach((list) => list.retry());
    document.getElementById('live-title').focus(); // The retry button is about to unmount.
  };

  let status = '';
  let results;
  if (failed) {
    results = (
      <ErrorState error={{ message: `The server may still be waking up, so ${noun} have not loaded yet.` }} onRetry={retry}>
        <Link className="btn btn-secondary" to="/register">Create an account</Link>
      </ErrorState>
    );
  } else if (!items) {
    status = slow ? 'The server is waking up. This can take about a minute…' : `Loading live ${noun}…`;
    results = <SkeletonCard count={3} label={`Loading live ${noun}`} />;
  } else if (!items.length) {
    results = (
      <EmptyState title={`No open ${noun} right now`}>
        <p>Create an account to check for new ones.</p>
        <Link className="btn btn-secondary" to="/register">Create an account</Link>
      </EmptyState>
    );
  } else if (!matches.length) {
    status = `No ${noun} match`;
    results = (
      <EmptyState title="Nothing matches yet">
        <p>Try another city or search term.</p>
        <Button variant="secondary" onClick={clearFilters}>Clear filters</Button>
      </EmptyState>
    );
  } else {
    status = `Showing ${visible.length} of ${matches.length} ${noun}`;
    results = <div className="grid">{visible.map((item) => <OpportunityCard key={`${tab}-${item.id}`} card={card(item)} />)}</div>;
  }

  return (
    <section id="opportunities" className="band preview" aria-labelledby="live-title">
      <div>
        <h2 id="live-title" tabIndex={-1}>Live Opportunities</h2>
        <p className="muted">Open admissions and paid creator campaigns. Browse without an account.</p>
      </div>
      <div className="live-controls">
        <Segmented
          label="Opportunity type"
          options={Object.entries(TABS).map(([key, { label }]) => [key, label])}
          value={tab}
          onChange={switchTab}
        />
        <Field label={search} type="search" maxLength={100} value={query} onChange={filterBy(setQuery)} />
        <Field label="City" as="select" value={city} onChange={filterBy(setCity)}>
          <Options list={cities} placeholder="All cities" />
        </Field>
      </div>
      <p className="muted" role="status">{status}</p>
      {results}
      {matches.length > visible.length && (
        <Button variant="secondary" onClick={() => setLimit((n) => n + PAGE_SIZE)}>Show more {noun}</Button>
      )}
    </section>
  );
}

function TrustStrip({ lists }) {
  const open = (list) => (list.items ? count(list.items.length) : '…');
  const best = lists.admissions.items?.length ? inr(Math.max(...lists.admissions.items.map((p) => p.benefit_amount))) : '…';
  const items = [
    [open(lists.admissions), 'open admissions'],
    [open(lists.campaigns), 'paid campaigns'],
    [best, 'highest listed benefit'],
    ['#Ad', 'disclosure on paid campaigns'],
  ];
  return (
    <section className="trust" aria-label="CampusCash at a glance">
      <dl>
        {items.map(([value, label]) => (
          <div key={label}><dt>{label}</dt><dd>{value}</dd></div>
        ))}
      </dl>
    </section>
  );
}

function HowItWorks() {
  const [active, setActive] = useState(0);
  const [Icon, , lead, detail] = STEPS[active];
  const onKey = (event) => {
    const move = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[event.key];
    if (!move) return;
    event.preventDefault();
    const next = (active + move + STEPS.length) % STEPS.length;
    setActive(next);
    document.getElementById(`step-tab-${next}`).focus();
  };
  return (
    <section className="band how" aria-labelledby="how-title">
      <h2 id="how-title">How CampusCash works</h2>
      <div className="steps" role="tablist" aria-label="How CampusCash works" onKeyDown={onKey}>
        {STEPS.map(([StepIcon, title], index) => (
          <button
            key={title}
            id={`step-tab-${index}`}
            type="button"
            role="tab"
            aria-selected={index === active}
            aria-controls="step-panel"
            tabIndex={index === active ? 0 : -1}
            onClick={() => setActive(index)}
          >
            <StepIcon size={20} aria-hidden="true" />
            <span>{title}</span>
          </button>
        ))}
      </div>
      <div id="step-panel" role="tabpanel" className="step-panel">
        <Icon size={28} aria-hidden="true" />
        <div>
          <h3>{lead}</h3>
          <p className="muted">{detail}</p>
        </div>
      </div>
    </section>
  );
}

export default function Landing() {
  const lists = { admissions: useListing(TABS.admissions), campaigns: useListing(TABS.campaigns) };
  const { user } = useAuth();
  usePageMeta({ title: TITLE, description: DESCRIPTION });
  useEffect(() => { window.scrollTo(0, 0); }, []);

  return (
    <div className={`landing${user || isNativeApp ? '' : ' with-cta'}`}>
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
            <p className="hero-badge">India's Student Opportunity &amp; Creator Network</p>
            <h1>Your Admission. <br />Your Benefit.</h1>
            <p>Get Benefits • Earn • Grow — Connecting Students, Colleges &amp; Brands across India</p>
            <div className="actions">
              <Link className="btn btn-primary" to="/register?role=student">Join Free</Link>
              <a className="btn btn-secondary" href="#opportunities">Explore Opportunities</a>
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

        <TrustStrip lists={lists} />

        <HowItWorks />

        <LiveOpportunities lists={lists} />

        <DownloadApp />

        <section className="band" aria-labelledby="roles-title">
          <h2 id="roles-title">Built for students, colleges, brands and partners</h2>
          <div className="columns roles">
            {ROLES.map(([role, Icon, title, action, abilities]) => (
              <article key={role} className="card role">
                <h3><Icon size={22} aria-hidden="true" />{title}</h3>
                <ul>{abilities.map((text) => <li key={text}>{text}</li>)}</ul>
                <Link className="btn btn-secondary" to={`/register?role=${role}`}>{action}</Link>
              </article>
            ))}
          </div>
        </section>
      </main>

      <Footer />
      <StickyMobileCta />
    </div>
  );
}
