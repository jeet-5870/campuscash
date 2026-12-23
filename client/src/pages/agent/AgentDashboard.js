import { useRef, useState } from 'react';
import { Copy, UserPlus } from 'lucide-react';
import { Async, Badge, Button, CityList, EmptyState, Field, FormError, Notice, PageHeader, Segmented, SkeletonGroup, SkeletonKpiGrid, SkeletonRow } from '../../components/ui';
import { useApi, useForm } from '../../hooks';
import { api } from '../../services/api';
import { count, formatDate, lowercase } from '../../utils';
import { ACCOUNT_RULES, PROFILE_FIELDS, profileRules } from '../Register';

const ONBOARD_ROLES = [
  ['student', 'Student', 'Help a student join'],
  ['college', 'College', 'Register an institution'],
  ['brand', 'Brand', 'Register a company'],
];
const FILTERS = [['all', 'All'], ['student', 'Students'], ['college', 'Colleges'], ['brand', 'Brands']];
const TYPE = { student: 'Student', college: 'College', brand: 'Brand' };
const INITIAL = Object.fromEntries([
  ['role', 'student'],
  ...Object.keys(ACCOUNT_RULES).map((key) => [key, '']),
  ...ONBOARD_ROLES.flatMap(([role]) => PROFILE_FIELDS[role]).map(([name]) => [name, '']),
]);

function InviteCard({ code }) {
  const input = useRef(null);
  const [status, setStatus] = useState('');
  const link = `${window.location.origin}/register?ref=${code}`;

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(link);
      setStatus('Invite link copied.');
    } catch {
      // Clipboard access is missing on insecure origins and when the browser denies permission.
      input.current?.select();
      setStatus('Could not copy automatically. The link is selected, so copy it manually.');
    }
  };

  return (
    <section className="card invite" aria-labelledby="invite-title">
      <h2 id="invite-title">Invite &amp; referral</h2>
      <p className="muted">Anyone who registers with your code or link is added to your network.</p>
      <strong className="invite-code" aria-label={`Your referral code is ${code}`}>{code}</strong>
      <div className="invite-link">
        <Field label="Invite link" readOnly ref={input} value={link} onFocus={(event) => event.target.select()} />
        <Button onClick={copy}><Copy size={18} aria-hidden="true" />Copy Invite Link</Button>
      </div>
      <p className="hint" role="status">{status}</p>
    </section>
  );
}

function Summary({ agent, counts }) {
  const verified = Boolean(agent.verified);
  return (
    <dl className="kpis kpis-4">
      {[['Students Joined', counts.students], ['Colleges Onboarded', counts.colleges], ['Brands Onboarded', counts.brands]].map(([label, value]) => (
        <div key={label} className="card"><dt>{label}</dt><dd className="figure">{count(value)}</dd></div>
      ))}
      <div className="card">
        <dt>Verification Status</dt>
        <dd><Badge value={verified ? 'Verified' : 'Pending'} /></dd>
        <dd className="hint">{verified ? 'CampusCash has verified your account.' : 'An admin will verify you. You can keep onboarding meanwhile.'}</dd>
      </div>
    </dl>
  );
}

function OnboardForm({ onDone }) {
  const form = useForm(
    INITIAL,
    ({ role }) => ({ ...ACCOUNT_RULES, ...profileRules(role) }),
    async (values) => {
      const keys = ['role', ...Object.keys(ACCOUNT_RULES), ...Object.keys(profileRules(values.role))];
      const { user } = await api.post('/agent/onboard', Object.fromEntries(keys.map((key) => [key, values[key]])));
      onDone(`${user.name} was added as a ${TYPE[user.role].toLowerCase()}. We emailed ${user.email} a verification link; they can sign in with the password you set after verifying.`);
    },
  );
  const { role } = form.values;
  return (
    <form onSubmit={form.submit} noValidate>
      <fieldset className="choices">
        <legend>Who are you adding?</legend>
        {ONBOARD_ROLES.map(([value, label, hint]) => (
          <label key={value}>
            <input type="radio" {...form.bind('role')} value={value} checked={role === value} />
            <strong>{label}</strong>
            <span>{hint}</span>
          </label>
        ))}
      </fieldset>
      <Field label={role === 'student' ? 'Student name' : 'Contact person'} autoComplete="off" {...form.bind('name')} />
      {PROFILE_FIELDS[role].map(([name, label, , props]) => (
        <Field key={`${role}-${name}`} label={label} {...props} {...form.bind(name)} />
      ))}
      <Field label="Email" type="email" autoComplete="off" {...lowercase(form.bind('email'))} />
      <Field label="Mobile number" type="tel" optional autoComplete="off" {...form.bind('phone')} />
      <Field
        label="Password for them"
        type="text"
        autoComplete="off"
        hint="At least 8 characters. Share it with them. They sign in with it after verifying their email."
        {...form.bind('password')}
      />
      <FormError error={form.error} />
      <CityList />
      <Button type="submit" pending={form.pending} pendingLabel="Adding…"><UserPlus size={18} aria-hidden="true" />Add {TYPE[role].toLowerCase()}</Button>
    </form>
  );
}

function Network({ rows }) {
  const [filter, setFilter] = useState('all');
  const tally = (key) => (key === 'all' ? rows.length : rows.filter((row) => row.role === key).length);
  const visible = filter === 'all' ? rows : rows.filter((row) => row.role === filter);
  return (
    <section className="stack" aria-labelledby="network-title">
      <h2 id="network-title">Onboarded network</h2>
      <Segmented
        label="Filter by type"
        options={FILTERS.map(([key, label]) => [key, `${label} (${tally(key)})`])}
        value={filter}
        onChange={setFilter}
      />
      {visible.length === 0 ? (
        <EmptyState title={rows.length ? `No ${FILTERS.find(([key]) => key === filter)[1].toLowerCase()} yet` : 'No one onboarded yet'}>
          <p className="muted">Share your invite link or add someone with the form above.</p>
        </EmptyState>
      ) : (
        <table className="moderation">
          <thead><tr><th>Name</th><th>Type</th><th>City</th><th>Joined</th><th>Status</th></tr></thead>
          <tbody>
            {visible.map((row) => (
              <tr key={row.id}>
                <td data-label="Name"><div><strong>{row.organisation || row.name}</strong>{row.organisation && <span className="muted">{row.name}</span>}</div></td>
                <td data-label="Type">{TYPE[row.role] || row.role}</td>
                <td data-label="City">{row.city || '—'}</td>
                <td data-label="Joined">{formatDate(row.created_at)}</td>
                <td data-label="Status">{row.role === 'student' ? <span className="muted">—</span> : <Badge value={row.verified ? 'Verified' : 'Pending'} />}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}

export default function AgentDashboard() {
  const overview = useApi('/agent/overview');
  const referrals = useApi('/agent/referrals');
  const [notice, setNotice] = useState('');
  const [formKey, setFormKey] = useState(0);

  const added = (message) => {
    setNotice(message);
    setFormKey((key) => key + 1);
    overview.reload();
    referrals.reload();
  };

  return (
    <>
      <PageHeader title="Partner dashboard" description="Bring students, colleges and brands onto CampusCash and track who has joined." />
      <Async resources={[overview, referrals]} skeleton={<SkeletonGroup><SkeletonKpiGrid count={3} /><SkeletonRow count={3} /></SkeletonGroup>}>
        {({ agent, counts }, { referrals: rows }) => (
          <div className="stack">
            <InviteCard code={agent.referral_code} />
            <Summary agent={agent} counts={counts} />
            <section className="card onboard" aria-labelledby="onboard-title">
              <h2 id="onboard-title">Onboard someone</h2>
              <Notice message={notice} />
              <OnboardForm key={formKey} onDone={added} />
            </section>
            <Network rows={rows} />
          </div>
        )}
      </Async>
    </>
  );
}
