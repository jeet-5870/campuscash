import { useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { Async, Badge, Button, Check, EmptyState, Facts, Field, FormError, Modal, Options, PageHeader, Segmented, SkeletonCard, Stub } from '../../components/ui';
import { useAuth } from '../../context/AuthContext';
import { useApi, useDebounced, useForm } from '../../hooks';
import { api } from '../../services/api';
import { CATEGORIES, CITIES, CONTENT_TYPES, count, formatDate, inr, optional, text, withQuery } from '../../utils';

function AdmissionCard({ item, applied, onApply }) {
  return (
    <article className="card">
      <div className="card-header">
        <div>
          <h2>{item.title}</h2>
          <p className="muted">{item.college_name}, {item.city}</p>
        </div>
        <Badge value={item.college_verified ? 'Verified college' : 'Unverified'} />
      </div>
      <Facts items={[
        ['Course', item.course_name], ['Fee per year', inr(item.annual_fee)],
        ['Seats', count(item.seats)], ['Apply by', formatDate(item.last_date)],
      ]}
      />
      <p><strong>Eligibility:</strong> {item.eligibility}</p>
      <Stub amount={item.benefit_amount} caption="admission benefit">
        <p>{item.benefit_terms}</p>
        <p className="hint">{item.benefit_notice}</p>
      </Stub>
      <Button disabled={applied} onClick={onApply}>{applied ? 'Applied' : 'Apply for admission'}</Button>
    </article>
  );
}

function CampaignCard({ item, applied, onApply }) {
  const followers = useAuth().profile?.followers_count || 0;
  const slotsLeft = Math.max(item.creator_slots - item.slots_filled, 0);
  const blocked = (applied && 'Applied')
    || (!slotsLeft && 'All slots filled')
    || (followers < item.min_followers && `Needs ${count(item.min_followers)} followers`);
  return (
    <article className="card">
      <div className="card-header">
        <div>
          <h2>{item.title}</h2>
          <p className="muted">{item.company_name}</p>
        </div>
        <Badge value={item.content_type} />
      </div>
      <p>{item.brief}</p>
      <p><strong>Deliverables:</strong> {item.deliverables}</p>
      <Facts items={[
        ['Submit by', formatDate(item.deadline)], ['Slots left', `${slotsLeft} of ${item.creator_slots}`],
        ['Minimum followers', count(item.min_followers)], ['City', item.city || 'Any city'],
      ]}
      />
      <Stub amount={item.payout} caption="per approved creator">
        <p className="disclosure">{item.disclosure_notice}</p>
      </Stub>
      <Button disabled={Boolean(blocked)} onClick={onApply}>{blocked || 'Apply to campaign'}</Button>
    </article>
  );
}

const cityFilter = ['city', 'City', CITIES, 'All cities'];

const FEEDS = {
  admissions: {
    path: '/admissions', listKey: 'posts', matchKey: 'post_id', Card: AdmissionCard,
    search: 'Search course or college',
    filters: [
      cityFilter,
      ['category', 'Course type', CATEGORIES, 'All courses'],
      ['max_fee', 'Yearly fee', [['40000', 'Up to ₹40,000'], ['60000', 'Up to ₹60,000'], ['100000', 'Up to ₹1,00,000']], 'Any fee'],
    ],
    verifiedToggle: true,
    noteName: 'message', noteLabel: 'Message to the college', submit: 'Send application',
    summary: (item) => (
      <Stub amount={item.benefit_amount} caption="admission benefit">
        <p>{item.benefit_terms}</p>
        <p className="hint">{item.benefit_notice} The college will see your name, email, phone number, city and education.</p>
      </Stub>
    ),
  },
  campaigns: {
    path: '/campaigns', listKey: 'campaigns', matchKey: 'campaign_id', Card: CampaignCard,
    search: 'Search campaign or brand',
    filters: [
      cityFilter,
      ['content_type', 'Content type', CONTENT_TYPES, 'All types'],
      ['min_payout', 'Payout', [['500', '₹500 or more'], ['1000', '₹1,000 or more'], ['1500', '₹1,500 or more']], 'Any payout'],
    ],
    noteName: 'pitch', noteLabel: 'Why you are a good fit', submit: 'Send application',
    summary: (item) => (
      <Stub amount={item.payout} caption="paid after the brand approves your content">
        <p>{item.deliverables}</p>
        <p className="disclosure">{item.disclosure_notice}</p>
      </Stub>
    ),
  },
};

function ApplyDialog({ feed, item, onClose }) {
  const { noteName } = feed;
  const navigate = useNavigate();
  const form = useForm({ [noteName]: '' }, { [noteName]: optional(text(500)) }, async (values) => {
    await api.post(`${feed.path}/${item.id}/apply`, values);
    navigate('/thank-you', {
      state: {
        title: 'Application sent',
        message: feed.path === '/admissions'
          ? `Your application for ${item.title} went to the college. They will contact you using the details on your account.`
          : `Your application for ${item.title} went to the brand. You can submit content once they select you.`,
        primaryLabel: 'View my applications',
        primaryTo: '/student/applications',
        secondaryLabel: 'Keep exploring',
        secondaryTo: '/student',
      },
    });
  });
  return (
    <Modal title={item.title} onClose={onClose} busy={form.pending}>
      {feed.summary(item)}
      <form onSubmit={form.submit} noValidate>
        <Field label={feed.noteLabel} optional as="textarea" maxLength={500} {...form.bind(noteName)} />
        <FormError error={form.error} />
        <Button type="submit" pending={form.pending} pendingLabel="Submitting…">{feed.submit}</Button>
      </form>
    </Modal>
  );
}

function Feed({ feed }) {
  const [filters, setFilters] = useState({});
  const [selected, setSelected] = useState(null);
  const search = useDebounced(filters.q?.trim());
  const list = useApi(withQuery(feed.path, { ...filters, q: search }));
  const mine = useApi(`${feed.path}/applications`);
  const bind = (name) => ({
    value: filters[name] || '',
    onChange: (event) => setFilters((current) => ({ ...current, [name]: event.target.value })),
  });
  const reload = () => { list.reload(); mine.reload(); };

  return (
    <div className="stack">
      <div className="filters" role="search">
        <div className="wide">
          <Field label={feed.search} type="search" maxLength={100} {...bind('q')} />
        </div>
        {feed.filters.map(([name, label, options, placeholder]) => (
          <Field key={name} label={label} as="select" {...bind(name)}>
            <Options list={options} placeholder={placeholder} />
          </Field>
        ))}
        {feed.verifiedToggle && (
          <Check
            label="Verified colleges only"
            checked={Boolean(filters.verified)}
            onChange={(event) => setFilters((current) => ({ ...current, verified: event.target.checked ? 'true' : '' }))}
          />
        )}
      </div>
      <Async resources={[list, mine]} skeleton={<SkeletonCard count={3} />}>
        {(listData, mineData) => {
          const applied = new Set(mineData.applications.map((a) => a[feed.matchKey]));
          const items = listData[feed.listKey];
          if (!items.length) {
            return (
              <EmptyState title="Nothing matches yet">
                <p>Try a different search or remove a filter.</p>
                <Button variant="secondary" onClick={() => setFilters({})}>Clear filters</Button>
              </EmptyState>
            );
          }
          return (
            <div className="grid">
              {items.map((item) => (
                <feed.Card
                  key={item.id}
                  item={item}
                  applied={applied.has(item.id)}
                  onApply={() => setSelected(item)}
                />
              ))}
            </div>
          );
        }}
      </Async>
      {selected && (
        <ApplyDialog
          feed={feed}
          item={selected}
          // Reload even on cancel: a failed apply usually means the listing changed.
          onClose={() => { setSelected(null); reload(); }}
        />
      )}
    </div>
  );
}

export default function Discover() {
  const [params, setParams] = useSearchParams();
  const tab = params.get('tab') === 'campaigns' ? 'campaigns' : 'admissions';
  return (
    <>
      <PageHeader title="Discover" description="College admissions with listed benefits, and paid creator campaigns." />
      <Segmented
        label="Opportunity type"
        options={[['admissions', 'Admissions'], ['campaigns', 'Campaigns']]}
        value={tab}
        onChange={(value) => setParams({ tab: value }, { replace: true })}
      />
      <Feed key={tab} feed={FEEDS[tab]} />
    </>
  );
}
