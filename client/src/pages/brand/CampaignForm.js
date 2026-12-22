import { Link, useNavigate } from 'react-router-dom';
import { Button, Check, CityList, Field, FormError, Options, PageHeader, Stub } from '../../components/ui';
import { useForm } from '../../hooks';
import { api } from '../../services/api';
import { CONTENT_TYPES, TAGS, futureDate, optional, required, text, today, whole } from '../../utils';

const RULES = {
  title: text(150),
  content_type: required,
  brief: text(2000),
  deliverables: text(1000),
  payout: whole(1, 1000000),
  creator_slots: whole(1, 1000),
  min_followers: optional(whole(0, 100000000)),
  city: optional(text(60)),
  deadline: futureDate,
  disclosure_accepted: (value) => (value ? undefined : 'Paid campaigns must require a disclosure'),
};

export default function CampaignForm() {
  const navigate = useNavigate();
  const form = useForm(
    {
      title: '', content_type: '', brief: '', deliverables: '', payout: '', creator_slots: '',
      min_followers: '', city: '', deadline: '', disclosure_tag: TAGS[0], disclosure_accepted: false,
    },
    RULES,
    async ({ disclosure_accepted: accepted, ...campaign }) => {
      await api.post('/campaigns', campaign);
      navigate('/thank-you', {
        state: {
          title: 'Campaign published',
          message: `${campaign.title} is now open to student creators. Applicants will appear under Applicants.`,
          primaryLabel: 'View my campaigns',
          primaryTo: '/brand',
          secondaryLabel: 'Create another campaign',
          secondaryTo: '/brand/new',
        },
      });
    },
  );
  const { payout, creator_slots: slots, disclosure_tag: tag } = form.values;
  const budget = Number(payout) * Number(slots);

  return (
    <>
      <PageHeader title="Create campaign" meta="Publish a paid creator campaign with a brief, deliverables, a ₹ payout per creator and an ASCI disclosure." />
      <form className="panel" onSubmit={form.submit} noValidate>
        <Field label="Campaign title" {...form.bind('title')} />
        <Field label="Content type" as="select" {...form.bind('content_type')}>
          <Options list={CONTENT_TYPES} placeholder="Choose a type" />
        </Field>
        <Field label="Brief" as="textarea" hint="What should creators show or say?" {...form.bind('brief')} />
        <Field label="Deliverables" as="textarea" hint="Length, number of posts, tags and links." {...form.bind('deliverables')} />
        <div className="columns">
          <Field label="Payout per creator (₹)" inputMode="numeric" {...form.bind('payout')} />
          <Field label="Creator slots" inputMode="numeric" {...form.bind('creator_slots')} />
        </div>
        {Number.isSafeInteger(budget) && budget > 0 && (
          <Stub amount={budget} caption="maximum total payout">
            <p>CampusCash does not collect or hold this money yet.</p>
          </Stub>
        )}
        <div className="columns">
          <Field label="Minimum followers" optional inputMode="numeric" {...form.bind('min_followers')} />
          <Field label="City" optional list="cities" hint="Leave empty for any city." {...form.bind('city')} />
          <Field label="Deadline" type="date" min={today()} {...form.bind('deadline')} />
        </div>
        <CityList />
        <fieldset className="stack">
          <legend>ASCI paid-collaboration disclosure</legend>
          <div className="choices tags">
            {TAGS.map((value) => (
              <label key={value}>
                <input type="radio" {...form.bind('disclosure_tag')} value={value} checked={tag === value} />
                <strong>{value}</strong>
              </label>
            ))}
          </div>
          <Check
            role="switch"
            label={`Require every creator to show ${tag} clearly on their content`}
            {...form.bindCheck('disclosure_accepted')}
          />
          <p className="disclosure">Disclosure is mandatory on all paid campaigns and cannot be removed.</p>
        </fieldset>
        <FormError error={form.error} />
        <div className="actions">
          <Button type="submit" pending={form.pending} pendingLabel="Publishing…">Publish campaign</Button>
          <Link className="btn btn-secondary" to="/brand">Cancel</Link>
        </div>
      </form>
    </>
  );
}
