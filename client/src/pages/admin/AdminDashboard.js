import { useEffect, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { RotateCw } from 'lucide-react';
import { Async, Badge, Button, EmptyState, ExportButton, Facts, Field, FormError, Modal, Notice, Options, PageHeader, Segmented, SkeletonGroup, SkeletonKpiGrid, SkeletonRow } from '../../components/ui';
import { useAction, useApi, useForm } from '../../hooks';
import { api } from '../../services/api';
import {
  ROLE_LABELS, TAGS, count, downloadCsv, formatDate, futureDate, inr, isPast, optional, phone, postState, text, whole,
} from '../../utils';

const matches = (query, values) => values.join(' ').toLowerCase().includes(query.trim().toLowerCase());

// A tab choice kept in the URL, so overview links and reloads land on the right list.
function useParamChoice(name, choices) {
  const [params, setParams] = useSearchParams();
  const keys = Object.keys(choices);
  const value = keys.includes(params.get(name)) ? params.get(name) : keys[0];
  return [value, (next) => setParams({ [name]: next }, { replace: true })];
}

// One change at a time, with its status message and edit dialog.
function useModeration(resource) {
  const { pending, error, run } = useAction();
  const [notice, setNotice] = useState('');
  const [editing, setEditing] = useState(null);
  const trigger = useRef(null);

  // Disabling a button drops keyboard focus, so it is restored once the request settles.
  useEffect(() => {
    if (pending || !trigger.current) return;
    trigger.current.focus();
    trigger.current = null;
  }, [pending]);

  return {
    pending,
    error,
    notice,
    editing,
    act(key, event, request, message) {
      trigger.current = event.currentTarget;
      setNotice('');
      run(async () => {
        try {
          await request();
          setNotice(message);
        } finally {
          resource.reload(); // A refused change usually means the row is stale.
        }
      }, key);
    },
    edit(record) {
      setNotice('');
      setEditing(record);
    },
    saved(message) {
      setEditing(null);
      setNotice(message);
      resource.reload();
    },
    close() {
      setEditing(null);
      resource.reload();
    },
  };
}

function EditDialog({ title, record, path, fields, onSaved, onClose }) {
  const initial = Object.fromEntries(fields.map(([name]) => [name, String(record[name] ?? '')]));
  const changed = (values) => Object.entries(values).filter(([name, value]) => value !== initial[name]);
  const form = useForm(
    initial,
    // Only changed fields are checked and sent, so a past date does not block fixing a title.
    (values) => Object.fromEntries(changed(values).map(([name]) => [name, fields.find(([field]) => field === name)[2]])),
    async (values) => {
      const changes = changed(values);
      if (!changes.length) {
        onClose();
        return;
      }
      await api.patch(path, Object.fromEntries(changes));
      onSaved();
    },
  );

  return (
    <Modal title={title} onClose={onClose} busy={form.pending}>
      <form onSubmit={form.submit} noValidate>
        {fields.map(([name, label, , { options, ...props } = {}]) => (
          <Field key={name} label={label} {...props} {...form.bind(name)}>
            {options && <Options list={options} />}
          </Field>
        ))}
        <FormError error={form.error} />
        <div className="actions end">
          <Button variant="secondary" onClick={onClose} disabled={Boolean(form.pending)}>Cancel</Button>
          <Button type="submit" pending={form.pending} pendingLabel="Saving…">Save changes</Button>
        </div>
      </form>
    </Modal>
  );
}

const Toolbar = ({ label, choices, rows, value, onChange, search, query, onQuery }) => (
  <div className="stack">
    <Segmented
      label={label}
      options={Object.entries(choices).map(([key, name]) => [key, rows ? `${name} (${rows(key)})` : name])}
      value={value}
      onChange={onChange}
    />
    <Field label={search} type="search" value={query} onChange={(event) => onQuery(event.target.value)} />
  </div>
);

const Table = ({ label, columns, children }) => (
  <table className="moderation" aria-label={label}>
    <thead><tr>{columns.map((column) => <th key={column} scope="col">{column}</th>)}</tr></thead>
    <tbody>{children}</tbody>
  </table>
);

function Overview() {
  const resource = useApi('/admin/overview');
  return (
    <>
      <PageHeader title="Admin overview" meta="Totals for users, verification queues, listings and applications across CampusCash." />
      <Async resources={[resource]} skeleton={<SkeletonKpiGrid count={6} />}>
        {({ overview: o }) => {
          const review = (verified, pending) => `${count(verified)} verified, ${count(pending)} pending`;
          const cards = [
            ['Total students', count(o.students), 'View students', '/admin/users?group=student'],
            ['Colleges', count(o.colleges_verified + o.colleges_pending), review(o.colleges_verified, o.colleges_pending), '/admin/users?group=college'],
            ['Brands', count(o.brands_verified + o.brands_pending), review(o.brands_verified, o.brands_pending), '/admin/users?group=brand'],
            ['Partners', count(o.agents_verified + o.agents_pending), review(o.agents_verified, o.agents_pending), '/admin/users?group=agent'],
            ['Open posts', count(o.open_posts), 'Moderate admission posts', '/admin/listings?type=admissions'],
            ['Active campaigns', count(o.active_campaigns), 'Moderate campaigns', '/admin/listings?type=campaigns'],
          ];
          return (
            <dl className="kpis">
              <div className="card total">
                <dt>Total ₹ disbursed</dt>
                <dd className="figure money">{inr(o.total_credited)}</dd>
                <dd className="hint">Credited to student wallets. Bank and UPI withdrawals are not available yet.</dd>
              </div>
              {cards.map(([label, value, action, to]) => (
                <div key={label} className="card">
                  <dt>{label}</dt>
                  <dd className="figure">{value}</dd>
                  <dd><Link to={to}>{action}</Link></dd>
                </div>
              ))}
            </dl>
          );
        }}
      </Async>
    </>
  );
}

const GROUPS = { college: 'Colleges', brand: 'Brands', student: 'Students', agent: 'Partners' };

const userFields = (account) => [
  ['name', account.role === 'student' ? 'Full name' : 'Contact person', text(100, 2)],
  ['phone', 'Mobile number', optional(phone), { type: 'tel', optional: true }],
];

function AccountRow({ account, moderation }) {
  const { id, role, name, organisation, verified } = account;
  const title = organisation || name;
  const { pending, act, edit } = moderation;
  const verify = () => api.patch(`/admin/${role}s/${id}/verify`, { verified: verified ? 0 : 1 });
  const suspend = () => api.patch(`/admin/users/${id}`, { is_active: account.is_active ? 0 : 1 });
  const button = (key, label, variant, onClick) => (
    <Button
      variant={variant}
      pending={pending === key}
      pendingLabel="Saving…"
      disabled={Boolean(pending)}
      aria-label={`${label}: ${title}`}
      onClick={onClick}
    >
      {label}
    </Button>
  );

  return (
    <tr>
      <td data-label="Account">
        <div>
          <strong>{title}</strong>
          {organisation && <span className="muted">{name}</span>}
          <span className="muted">{account.city}</span>
        </div>
      </td>
      <td data-label="Contact">
        <div>
          <a href={`mailto:${account.email}`}>{account.email}</a>
          {account.phone && <a href={`tel:+91${account.phone}`}>{account.phone}</a>}
        </div>
      </td>
      <td data-label="Status">
        <div className="actions badges">
          {role !== 'student' && <Badge value={verified ? 'Verified' : 'Pending'} />}
          <Badge value={account.is_active ? 'Active' : 'Suspended'} />
        </div>
      </td>
      <td data-label="Actions">
        <div className="actions">
          {role !== 'student' && button(
            `verify-${id}`, verified ? 'Unverify' : 'Verify', verified ? 'secondary' : 'primary',
            (event) => act(`verify-${id}`, event, verify, `${title} ${verified ? 'unverified' : 'verified'}.`),
          )}
          {button(
            `active-${id}`, account.is_active ? 'Suspend' : 'Activate', account.is_active ? 'danger' : 'secondary',
            (event) => act(`active-${id}`, event, suspend, `${title} ${account.is_active ? 'suspended' : 'activated'}.`),
          )}
          {button(`edit-${id}`, 'Edit', 'secondary', () => edit(account))}
        </div>
      </td>
    </tr>
  );
}

function Accounts() {
  const resource = useApi('/admin/accounts');
  const moderation = useModeration(resource);
  const [group, setGroup] = useParamChoice('group', GROUPS);
  const [query, setQuery] = useState('');
  const { editing } = moderation;

  return (
    <>
      <PageHeader title="Users & verification" description="Suspending an account blocks sign-in and hides its listings." />
      <Notice message={moderation.notice} />
      <FormError error={moderation.error} />
      <Async resources={[resource]} skeleton={<SkeletonRow count={6} />}>
        {({ accounts }) => {
          const inGroup = (key) => accounts.filter((account) => account.role === key);
          const visible = inGroup(group).filter((a) => matches(query, [a.organisation, a.name, a.email, a.phone, a.city]));
          return (
            <div className="stack">
              <Toolbar
                label="Account type"
                choices={GROUPS}
                rows={(key) => inGroup(key).length}
                value={group}
                onChange={(next) => { setQuery(''); setGroup(next); }}
                search="Search name, email, mobile or city"
                query={query}
                onQuery={setQuery}
              />
              {visible.length ? (
                <Table label={GROUPS[group]} columns={['Account', 'Contact', 'Status', 'Actions']}>
                  {visible.map((account) => <AccountRow key={account.id} account={account} moderation={moderation} />)}
                </Table>
              ) : (
                <EmptyState title={query ? 'No accounts match' : `No ${GROUPS[group].toLowerCase()} yet`}>
                  {query && <Button variant="secondary" onClick={() => setQuery('')}>Clear search</Button>}
                </EmptyState>
              )}
            </div>
          );
        }}
      </Async>
      {editing && (
        <EditDialog
          title={`Edit ${editing.organisation || editing.name}`}
          record={editing}
          path={`/admin/users/${editing.id}`}
          fields={userFields(editing)}
          onSaved={() => moderation.saved('Account updated.')}
          onClose={moderation.close}
        />
      )}
    </>
  );
}

const LISTINGS = {
  admissions: {
    label: 'Admission posts',
    path: '/admin/admissions',
    key: 'posts',
    date: 'last_date',
    owner: (post) => `${post.college_name}, ${post.city}`,
    offer: (post) => (
      <>
        <span className="money">Benefit {inr(post.benefit_amount)}</span>
        <span className="muted">Fee {inr(post.annual_fee)} per year</span>
      </>
    ),
    fields: () => [
      ['title', 'Post title', text(150)],
      ['course_name', 'Course name', text(100)],
      ['annual_fee', 'Fee per year (₹)', whole(0, 10000000), { inputMode: 'numeric' }],
      ['benefit_amount', 'Student benefit (₹)', whole(0, 1000000), {
        inputMode: 'numeric', hint: 'Students who already applied keep the benefit and terms they saw.',
      }],
      ['benefit_terms', 'Benefit terms', text(1000), {
        as: 'textarea', hint: 'Do not promise admission or call it a scholarship unless it is one.',
      }],
      ['last_date', 'Last date to apply', futureDate, { type: 'date' }],
    ],
  },
  campaigns: {
    label: 'Brand campaigns',
    path: '/admin/campaigns',
    key: 'campaigns',
    date: 'deadline',
    owner: (campaign) => campaign.company_name,
    offer: (campaign) => (
      <>
        <span className="money">{inr(campaign.payout)} per creator</span>
        <span className="muted">{count(campaign.slots_filled)} of {count(campaign.creator_slots)} slots filled</span>
        <span className="muted">Disclosed as {campaign.disclosure_tag}</span>
      </>
    ),
    fields: (campaign) => {
      // Mirrors the API: the offer is frozen once creators have applied.
      const locked = campaign.applicant_count > 0;
      const lock = locked ? { disabled: true, hint: 'Locked because creators have applied.' } : {};
      return [
        ['title', 'Campaign title', text(150)],
        ['brief', 'Brief', text(2000), { as: 'textarea' }],
        ['payout', 'Payout per creator (₹)', whole(1, 1000000), { inputMode: 'numeric', ...lock }],
        ['creator_slots', 'Creator slots', whole(Math.max(1, campaign.slots_filled), 1000), { inputMode: 'numeric' }],
        ['deadline', 'Submission deadline', futureDate, { type: 'date' }],
        ['disclosure_tag', 'ASCI disclosure tag', text(30), { as: 'select', options: TAGS, ...lock }],
      ];
    },
  },
};

function ListingRow({ type, item, moderation }) {
  const { path, date, owner, offer } = LISTINGS[type];
  const { pending, act, edit } = moderation;
  const closed = item.status === 'Closed';
  const expired = isPast(item[date]);
  const key = `${type}-${item.id}`;
  const toggle = () => api.patch(`${path}/${item.id}`, { status: closed ? 'Open' : 'Closed' });

  return (
    <tr>
      <td data-label="Listing">
        <div>
          <strong>{item.title}</strong>
          <span className="muted">{owner(item)}</span>
        </div>
      </td>
      <td data-label="Offer"><div>{offer(item)}</div></td>
      <td data-label="Deadline">{formatDate(item[date])}</td>
      <td data-label="Status">
        <div className="actions badges">
          <Badge value={postState({ status: item.status, last_date: item[date] })} />
          {!item.owner_active && <Badge value="Owner suspended" />}
        </div>
      </td>
      <td data-label="Actions">
        <div>
          <div className="actions">
            <Button
              variant={closed ? 'secondary' : 'danger'}
              pending={pending === key}
              pendingLabel="Saving…"
              disabled={Boolean(pending) || (closed && expired)}
              aria-label={`${closed ? 'Reopen' : 'Close'}: ${item.title}`}
              onClick={(event) => act(key, event, toggle, `${item.title} ${closed ? 'reopened' : 'closed'}.`)}
            >
              {closed ? 'Reopen' : 'Close'}
            </Button>
            <Button variant="secondary" disabled={Boolean(pending)} aria-label={`Edit: ${item.title}`} onClick={() => edit(item)}>
              Edit
            </Button>
          </div>
          {closed && expired && <span className="hint">Set a new date to reopen.</span>}
        </div>
      </td>
    </tr>
  );
}

function ListingTable({ type, query, onQuery }) {
  const { label, path, key, owner, fields } = LISTINGS[type];
  const resource = useApi(path);
  const moderation = useModeration(resource);
  const { editing } = moderation;

  return (
    <>
      <Notice message={moderation.notice} />
      <FormError error={moderation.error} />
      <Async resources={[resource]} skeleton={<SkeletonRow count={5} />}>
        {(data) => {
          const visible = data[key].filter((item) => matches(query, [item.title, owner(item)]));
          if (visible.length) {
            return (
              <Table label={label} columns={['Listing', 'Offer', 'Deadline', 'Status', 'Actions']}>
                {visible.map((item) => <ListingRow key={item.id} type={type} item={item} moderation={moderation} />)}
              </Table>
            );
          }
          return (
            <EmptyState title={query ? 'No listings match' : `No ${label.toLowerCase()} yet`}>
              {query && <Button variant="secondary" onClick={() => onQuery('')}>Clear search</Button>}
            </EmptyState>
          );
        }}
      </Async>
      {editing && (
        <EditDialog
          title={`Edit ${editing.title}`}
          record={editing}
          path={`${path}/${editing.id}`}
          fields={fields(editing)}
          onSaved={() => moderation.saved('Listing updated.')}
          onClose={moderation.close}
        />
      )}
    </>
  );
}

const LISTING_NAMES = Object.fromEntries(Object.entries(LISTINGS).map(([key, { label }]) => [key, label]));

function Listings() {
  const [type, setType] = useParamChoice('type', LISTING_NAMES);
  const [query, setQuery] = useState('');
  return (
    <>
      <PageHeader title="Posts & campaigns" meta="Review, edit, close or reopen every admission post and brand campaign on CampusCash." />
      <Toolbar
        label="Listing type"
        choices={LISTING_NAMES}
        value={type}
        onChange={(next) => { setQuery(''); setType(next); }}
        search="Search title or owner"
        query={query}
        onQuery={setQuery}
      />
      {/* Keyed so one list's data, messages and dialog never carry over to the other. */}
      <ListingTable key={type} type={type} query={query} onQuery={setQuery} />
    </>
  );
}

function fileSize(bytes) {
  if (bytes === null) return 'Unavailable';
  return bytes < 1048576 ? `${(bytes / 1024).toFixed(1)} KB` : `${(bytes / 1048576).toFixed(1)} MB`;
}

function duration(seconds) {
  const days = Math.floor(seconds / 86400);
  const hours = Math.floor((seconds % 86400) / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  return `${days ? `${days}d ` : ''}${hours}h ${minutes}m ${seconds % 60}s`;
}

// Counts on from the last check without polling, which would keep a free-tier server awake.
function Uptime({ seconds }) {
  const [elapsed, setElapsed] = useState(0);
  useEffect(() => {
    const start = Date.now();
    const timer = setInterval(() => setElapsed(Math.floor((Date.now() - start) / 1000)), 1000);
    return () => clearInterval(timer);
  }, []);
  return duration(seconds + elapsed);
}

const checkedTime = (iso) => new Date(iso).toLocaleTimeString('en-IN', { timeZone: 'Asia/Kolkata' });
const readable = (table) => `${table[0].toUpperCase()}${table.slice(1).replace(/_/g, ' ')}`;

const LOG_FILES = ['access', 'auth', 'audit', 'error'].map((name) => [name, `${name}.log`]);
const LEVEL = /^\[[^\]]+\] \[(\w+)\]/;

function Logs() {
  const [file, setFile] = useState('access');
  const resource = useApi(`/admin/logs?file=${file}&lines=100`);
  return (
    <section className="card stack" aria-labelledby="logs-title">
      <div className="page-header">
        <h2 id="logs-title">Logs</h2>
        <Button onClick={resource.reload} aria-busy={resource.loading}>
          <RotateCw className={resource.loading ? 'spin' : undefined} size={18} aria-hidden="true" />
          Refresh
        </Button>
      </div>
      <Segmented label="Log file" options={LOG_FILES} value={file} onChange={setFile} />
      <Async resources={[resource]} skeleton={<SkeletonGroup><SkeletonKpiGrid count={4} /><SkeletonRow count={3} /></SkeletonGroup>}>
        {({ lines }) => (lines.length ? (
          // Newest first, so the latest entry is visible without scrolling.
          <pre className="log" tabIndex={0} aria-label={`Last ${lines.length} lines of ${file}.log`}>
            {[...lines].reverse().map((line, index) => (
              // eslint-disable-next-line react/no-array-index-key
              <span key={index} className={`log-${(LEVEL.exec(line)?.[1] || 'INFO').toLowerCase()}`}>{line}{'\n'}</span>
            ))}
          </pre>
        ) : (
          <EmptyState title={`${file}.log is empty`}><p className="muted">Entries appear here as the server records activity.</p></EmptyState>
        ))}
      </Async>
    </section>
  );
}

function System() {
  const resource = useApi('/admin/system');
  return (
    <>
      <PageHeader title="System & server" meta="Server health, database size and recent logs for the CampusCash platform.">
        {/* Not disabled while loading, so it keeps keyboard focus. */}
        <Button onClick={resource.reload} aria-busy={resource.loading}>
          <RotateCw className={resource.loading ? 'spin' : undefined} size={18} aria-hidden="true" />
          Refresh status
        </Button>
      </PageHeader>
      <Async resources={[resource]} skeleton={<SkeletonGroup><SkeletonKpiGrid count={4} /><SkeletonRow count={3} /></SkeletonGroup>}>
        {({ system }) => (
          <div className="stack">
            <p className="muted" role="status">Server responded at {checkedTime(system.checked_at)} IST</p>
            <div className="columns">
              <section className="card" aria-labelledby="server-title">
                <h2 id="server-title">Server</h2>
                <Facts items={[
                  ['Uptime', <Uptime key={system.checked_at} seconds={system.uptime_seconds} />],
                  ['Node.js', system.node_version],
                  ['NODE_ENV', system.node_env || 'Not set'],
                  ['Database size', fileSize(system.database_bytes)],
                ]}
                />
              </section>
              <section className="card" aria-labelledby="tables-title">
                <h2 id="tables-title">Table rows</h2>
                <Facts items={Object.entries(system.tables).map(([table, rows]) => [readable(table), count(rows)])} />
              </section>
            </div>
            <Logs />
          </div>
        )}
      </Async>
    </>
  );
}

const monthLabel = (month) => new Date(`${month}-01T00:00:00Z`).toLocaleDateString('en-IN', { month: 'short', year: 'numeric', timeZone: 'UTC' });

// Months as rows (newest first), one column per category.
function Breakdown({ caption, rows, money }) {
  const columns = [...new Set(rows.map((row) => row.key))];
  const months = [...new Set(rows.map((row) => row.month))].reverse();
  if (!months.length) return <EmptyState title={`No ${caption.toLowerCase()} yet`} />;
  const cell = (month, key) => rows.find((row) => row.month === month && row.key === key)?.value || 0;
  const show = (value) => (money ? inr(value) : count(value));
  return (
    <table aria-label={caption}>
      <thead>
        <tr><th scope="col">Month</th>{columns.map((key) => <th key={key} scope="col">{key}</th>)}</tr>
      </thead>
      <tbody>
        {months.map((month) => (
          <tr key={month}>
            <th scope="row" data-label="Month">{monthLabel(month)}</th>
            {columns.map((key) => <td key={key} data-label={key}>{show(cell(month, key))}</td>)}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

const PROOF_HEADERS = ['Campaign', 'Brand', 'Student', 'City', 'Instagram', 'Content URL', 'Payout (INR)', 'Disclosure', 'Approved at'];

function Analytics() {
  const resource = useApi('/admin/analytics');
  const users = useAction();
  const [notice, setNotice] = useState('');

  const exportUsers = () => users.run(async () => {
    const { accounts } = await api.get('/admin/accounts');
    downloadCsv(
      'users.csv',
      ['Name', 'Role', 'Organisation', 'Email', 'Phone', 'City', 'Verified', 'Status', 'Joined'],
      accounts.map((a) => [a.name, ROLE_LABELS[a.role] || a.role, a.organisation, a.email, a.phone, a.city, a.role === 'student' ? '' : (a.verified ? 'Yes' : 'No'), a.is_active ? 'Active' : 'Suspended', a.created_at]),
    );
    setNotice(`Exported ${count(accounts.length)} users.`);
  });

  return (
    <>
      <PageHeader title="Analytics & proof" meta="Monthly signups, applications, submissions and payouts, plus approved content proof you can export." />
      <Notice message={notice} />
      <FormError error={users.error} />
      <Async resources={[resource]} skeleton={<SkeletonKpiGrid count={4} />}>
        {({ totals, signups, admissions, submissions, credited, proof }) => (
          <div className="stack">
            <dl className="kpis kpis-4">
              {[
                ['Users', count(totals.users)],
                ['Admission applications', count(totals.admission_applications)],
                ['Content submissions', count(totals.submissions)],
                ['Total ₹ credited', inr(totals.total_credited)],
              ].map(([label, value]) => (
                <div key={label} className="card">
                  <dt>{label}</dt>
                  <dd className={`figure${label.startsWith('Total') ? ' money' : ''}`}>{value}</dd>
                </div>
              ))}
            </dl>
            <div className="actions">
              <ExportButton
                label="Export Content Proof (CSV)"
                disabled={!proof.length}
                onExport={() => downloadCsv(
                  'content-proof.csv',
                  PROOF_HEADERS,
                  proof.map((p) => [p.campaign_title, p.brand_name, p.student_name, p.city, p.instagram_handle, p.content_url, p.payout, p.disclosure_tag, p.approved_at]),
                )}
              />
              <ExportButton label="Export Users (CSV)" disabled={users.pending} onExport={exportUsers} />
            </div>
            <section aria-labelledby="signups-h"><h2 id="signups-h">Signups by role</h2><Breakdown caption="Signups" rows={signups.map((r) => ({ month: r.month, key: GROUPS[r.role] || r.role, value: r.count }))} /></section>
            <section aria-labelledby="adm-h"><h2 id="adm-h">Admission applications by status</h2><Breakdown caption="Admission applications" rows={admissions.map((r) => ({ month: r.month, key: r.status, value: r.count }))} /></section>
            <section aria-labelledby="sub-h"><h2 id="sub-h">Campaign submissions by status</h2><Breakdown caption="Campaign submissions" rows={submissions.map((r) => ({ month: r.month, key: r.status, value: r.count }))} /></section>
            <section aria-labelledby="cr-h"><h2 id="cr-h">₹ credited to wallets</h2><Breakdown caption="Credits" money rows={credited.map((r) => ({ month: r.month, key: 'Credited', value: r.amount }))} /></section>
            <section aria-labelledby="proof-h">
              <h2 id="proof-h">Content proof ({count(proof.length)})</h2>
              {proof.length ? (
                <table aria-label="Approved content proof">
                  <thead><tr>{['Campaign', 'Student', 'Content', 'Payout', 'Disclosure', 'Approved'].map((h) => <th key={h} scope="col">{h}</th>)}</tr></thead>
                  <tbody>
                    {proof.map((p) => (
                      <tr key={`${p.content_url}-${p.approved_at}`}>
                        <td data-label="Campaign"><div><strong>{p.campaign_title}</strong><span className="muted">{p.brand_name}</span></div></td>
                        <td data-label="Student"><div>{p.student_name}<span className="muted">{p.city}{p.instagram_handle ? ` · ${p.instagram_handle}` : ''}</span></div></td>
                        <td data-label="Content">{p.content_url?.startsWith('https://') ? <a href={p.content_url} target="_blank" rel="noopener noreferrer">Open content</a> : <span className="muted">No valid link</span>}</td>
                        <td data-label="Payout">{inr(p.payout)}</td>
                        <td data-label="Disclosure">{p.disclosure_tag}</td>
                        <td data-label="Approved">{p.approved_at ? formatDate(p.approved_at) : ''}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              ) : <EmptyState title="No approved content yet"><p>Approved submissions appear here with their disclosure tag.</p></EmptyState>}
            </section>
          </div>
        )}
      </Async>
    </>
  );
}

const TABS = { overview: Overview, users: Accounts, listings: Listings, analytics: Analytics, system: System };

// The sidebar and bottom nav are the tabs: each has its own URL under /admin.
export default function AdminDashboard({ tab }) {
  const Tab = TABS[tab];
  return <Tab />;
}
