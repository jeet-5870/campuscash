import { useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Async, Badge, Button, ConfirmDialog, EmptyState, ExportButton, Field, Notice, Options, PageHeader, SkeletonRow } from '../../components/ui';
import { useApi } from '../../hooks';
import { api } from '../../services/api';
import { downloadCsv, formatDate, inr } from '../../utils';

const exportLeads = (leads) => downloadCsv(
  'student-leads.csv',
  ['Student', 'Email', 'Phone', 'Admission post', 'Course', 'Status', 'Message', 'Benefit (INR)', 'Applied on'],
  leads.map((l) => [l.student_name, l.student_email, l.student_phone, l.post_title, l.course_name, l.status, l.message, l.benefit_amount, l.created_at]),
);
const STATUSES = ['Applied', 'Contacted', 'Admitted', 'Rejected'];
const ADMIT = ['Admitted', 'Admit', 'primary'];
const REJECT = ['Rejected', 'Reject', 'danger'];
// Mirrors the transitions the API allows.
const ACTIONS = {
  Applied: [['Contacted', 'Mark contacted', 'secondary'], ADMIT, REJECT],
  Contacted: [ADMIT, REJECT],
};

function LeadRow({ lead, onAction }) {
  return (
    <tr>
      <td data-label="Student">
        <div>
          <strong>{lead.student_name}</strong>
          <span className="muted">{lead.student_city}</span>
          <span className="muted">{lead.education_level}</span>
        </div>
      </td>
      <td data-label="Contact">
        <div>
          <a href={`mailto:${lead.student_email}`}>{lead.student_email}</a>
          {lead.student_phone && <a href={`tel:+91${lead.student_phone}`}>{lead.student_phone}</a>}
        </div>
      </td>
      <td data-label="Applied for">
        <div>
          {lead.post_title}
          <span className="muted">{formatDate(lead.created_at)}</span>
          <span className="money" title={lead.benefit_terms}>Benefit {inr(lead.benefit_amount)}</span>
        </div>
      </td>
      <td data-label="Message">{lead.message || <span className="muted">No message</span>}</td>
      <td data-label="Status"><div><Badge value={lead.status} /></div></td>
      <td data-label="Update">
        {ACTIONS[lead.status] ? (
          <div className="actions">
            {ACTIONS[lead.status].map((action) => (
              <Button
                key={action[0]}
                variant={action[2]}
                aria-label={`${action[1]}: ${lead.student_name}`}
                onClick={() => onAction(lead, action)}
              >
                {action[1]}
              </Button>
            ))}
          </div>
        ) : <span className="muted">Final</span>}
      </td>
    </tr>
  );
}

export default function Leads() {
  const resource = useApi('/admissions/applications');
  const [params, setParams] = useSearchParams();
  const [notice, setNotice] = useState('');
  const [pending, setPending] = useState(null);
  const post = params.get('post') || '';
  const status = params.get('status') || '';

  const filter = (name) => (event) => {
    const next = new URLSearchParams(params);
    if (event.target.value) next.set(name, event.target.value);
    else next.delete(name);
    setParams(next, { replace: true });
  };

  const update = async () => {
    const { lead, next } = pending;
    await api.patch(`/admissions/applications/${lead.id}/status`, { status: next });
    setNotice(`${lead.student_name} marked ${next.toLowerCase()}.`);
    setPending(null);
    resource.reload();
  };

  return (
    <>
      <PageHeader title="Student leads" meta="Students who applied to your admission posts. Filter by post or status and mark them contacted or admitted." />
      <Notice message={notice} />
      <Async resources={[resource]} skeleton={<SkeletonRow count={5} />}>
        {({ applications }) => {
          const posts = [...new Map(applications.map((a) => [String(a.post_id), a.post_title]))];
          // A post with no applications still needs an option, or the select would show "All posts".
          if (post && !posts.some(([id]) => id === post)) posts.push([post, 'Selected post']);
          const visible = applications.filter((a) => (!post || String(a.post_id) === post) && (!status || a.status === status));
          return (
            <div className="stack">
              <div className="filters">
                <Field label="Admission post" as="select" value={post} onChange={filter('post')}>
                  <Options list={posts} placeholder="All posts" />
                </Field>
                <Field label="Status" as="select" value={status} onChange={filter('status')}>
                  <Options list={STATUSES} placeholder="All statuses" />
                </Field>
                <ExportButton label="Export Leads (CSV)" disabled={!visible.length} onExport={() => exportLeads(visible)} />
              </div>
              {visible.length ? (
                <table aria-label="Student applications">
                  <thead>
                    <tr>
                      {['Student', 'Contact', 'Applied for', 'Message', 'Status', 'Update'].map((h) => <th key={h} scope="col">{h}</th>)}
                    </tr>
                  </thead>
                  <tbody>
                    {visible.map((lead) => (
                      <LeadRow
                        key={lead.id}
                        lead={lead}
                        onAction={(item, [next, label, variant]) => { setNotice(''); setPending({ lead: item, next, label, variant }); }}
                      />
                    ))}
                  </tbody>
                </table>
              ) : (
                <EmptyState title={applications.length ? 'No leads match these filters' : 'No student leads yet'}>
                  {applications.length
                    ? <Button variant="secondary" onClick={() => setParams({}, { replace: true })}>Clear filters</Button>
                    : <p>Applications appear here when students apply to your posts.</p>}
                </EmptyState>
              )}
            </div>
          );
        }}
      </Async>
      {pending && (
        <ConfirmDialog
          title={`${pending.label}: ${pending.lead.student_name}?`}
          confirmLabel={pending.label}
          variant={pending.variant}
          onConfirm={update}
          onClose={() => { setPending(null); resource.reload(); }}
        >
          <p>
            {pending.next === 'Contacted'
              ? 'The student will see that you have contacted them. You cannot move them back to Applied.'
              : 'This is final. The status cannot be changed afterwards.'}
          </p>
        </ConfirmDialog>
      )}
    </>
  );
}
