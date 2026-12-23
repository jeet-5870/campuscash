import { useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { ExternalLink } from 'lucide-react';
import { Async, Badge, Button, Check, ConfirmDialog, EmptyState, ExportButton, Facts, Field, FormError, Modal, Notice, Options, PageHeader, Segmented, SkeletonRow, Stub } from '../../components/ui';
import { useAction, useApi } from '../../hooks';
import { api } from '../../services/api';
import { applicationState, count, downloadCsv, formatDate, inr, isPast } from '../../utils';

// Listed in the order a brand needs to act on them.
const FILTERS = [
  ['', 'All'], ['Submitted', 'To review'], ['Applied', 'New'],
  ['Selected', 'Selected'], ['Approved', 'Approved'], ['Rejected', 'Rejected'],
];
const exportApproved = (applications) => downloadCsv(
  'approved-submissions.csv',
  ['Campaign', 'Student', 'City', 'Instagram', 'Content URL', 'Payout (INR)', 'Disclosure', 'Approved at'],
  applications.map((a) => [a.campaign_title, a.student_name, a.student_city, a.instagram_handle, a.content_url, a.payout, a.disclosure_tag, a.approved_at]),
);
const rank = (status) => FILTERS.findIndex(([key]) => key === status);

const ContentLink = ({ url }) => (url?.startsWith('https://') ? (
  <a href={url} target="_blank" rel="noopener noreferrer">
    Open submitted content <ExternalLink size={16} aria-label="(opens in a new tab)" />
  </a>
) : <span className="muted">No valid link</span>);

function ReviewDialog({ application, onClose, onDone }) {
  const [checked, setChecked] = useState(false);
  const { pending, error, run } = useAction();
  const { id, payout, student_name: name, disclosure_tag: tag } = application;
  const expired = isPast(application.deadline);

  const approve = () => run(async () => {
    await api.post(`/campaigns/applications/${id}/approve`);
    onDone(`${inr(payout)} credited to ${name}'s wallet.`);
  }, 'approve');
  const requestChanges = () => run(async () => {
    await api.patch(`/campaigns/applications/${id}/status`, { status: 'Selected' });
    onDone(`Changes requested from ${name}.`);
  }, 'changes');

  return (
    <Modal title={`Review content from ${name}`} onClose={onClose} busy={pending}>
      <p className="muted">{application.campaign_title}, submitted {formatDate(application.submitted_at)}</p>
      <p><strong>Deliverables:</strong> {application.deliverables}</p>
      <p><ContentLink url={application.content_url} /></p>
      <p className="disclosure">The creator confirmed that the content shows {tag}. Check it yourself before approving.</p>
      <Check
        label={`I opened the content, it meets the deliverables and ${tag} is clearly visible.`}
        checked={checked}
        disabled={Boolean(pending)}
        onChange={(event) => setChecked(event.target.checked)}
      />
      <Stub amount={payout} caption="will be credited">
        <p>Approval is final.</p>
      </Stub>
      {expired
        ? <p className="hint">The deadline has passed, so changes can no longer be requested.</p>
        : <p className="hint">Requesting changes does not send a note. Contact the creator with details.</p>}
      <FormError error={error} />
      <div className="actions end">
        <Button variant="secondary" pending={pending === 'changes'} pendingLabel="Sending…" disabled={expired || Boolean(pending)} onClick={requestChanges}>
          Request changes
        </Button>
        <Button variant="success" pending={pending === 'approve'} pendingLabel="Approving…" disabled={!checked || Boolean(pending)} onClick={approve}>
          Approve and credit {inr(payout)}
        </Button>
      </div>
    </Modal>
  );
}

function Applicant({ application, onReview, onDecide }) {
  const { status, student_name: name } = application;
  const handle = application.instagram_handle?.replace(/^@/, '');
  return (
    <article className="card">
      <div className="card-header">
        <div>
          <h2>{name}</h2>
          <p className="muted">{application.campaign_title}</p>
        </div>
        <Badge value={applicationState(application)} />
      </div>
      <Facts items={[
        ['City', application.student_city],
        ['Followers (self-reported)', count(application.followers_count)],
        ['Instagram', handle
          ? <a href={`https://www.instagram.com/${encodeURIComponent(handle)}/`} target="_blank" rel="noopener noreferrer">@{handle}</a>
          : 'Not added'],
        ['YouTube', application.youtube_channel || 'Not added'],
      ]}
      />
      {application.pitch && <p><strong>Pitch:</strong> {application.pitch}</p>}
      {status === 'Applied' && (
        <div className="actions">
          <Button
            disabled={isPast(application.deadline)}
            aria-label={`Select ${name}`}
            onClick={() => onDecide(application, 'Selected')}
          >
            Select creator
          </Button>
          <Button variant="danger" aria-label={`Reject ${name}`} onClick={() => onDecide(application, 'Rejected')}>Reject</Button>
          {isPast(application.deadline) && <p className="hint">The deadline has passed.</p>}
        </div>
      )}
      {status === 'Selected' && <p className="muted">Waiting for content, due {formatDate(application.deadline)}.</p>}
      {status === 'Submitted' && <Button aria-label={`Review content from ${name}`} onClick={() => onReview(application)}>Review content</Button>}
      {status === 'Approved' && (
        <>
          <p><strong className="money">{inr(application.payout)} credited</strong> on {formatDate(application.approved_at)}</p>
          <p><ContentLink url={application.content_url} /></p>
        </>
      )}
    </article>
  );
}

export default function Applicants() {
  const applications = useApi('/campaigns/applications');
  const campaigns = useApi('/campaigns/mine');
  const [params, setParams] = useSearchParams();
  const [status, setStatus] = useState('');
  const [notice, setNotice] = useState('');
  const [review, setReview] = useState(null);
  const [decision, setDecision] = useState(null);
  const campaignId = params.get('campaign') || '';

  const open = (setter) => (value) => { setNotice(''); setter(value); };
  const close = () => { setReview(null); setDecision(null); applications.reload(); };
  const done = (message) => { setNotice(message); close(); };
  const selecting = decision?.next === 'Selected';

  const decide = async () => {
    const { application, next } = decision;
    await api.patch(`/campaigns/applications/${application.id}/status`, { status: next });
    done(`${application.student_name} ${next.toLowerCase()}.`);
  };

  return (
    <>
      <PageHeader title="Applicants and content review" meta="Select student creators, then approve or request changes on the content they submit to your campaigns." />
      <Notice message={notice} />
      <Async resources={[applications, campaigns]} skeleton={<SkeletonRow count={4} />}>
        {({ applications: all }, { campaigns: list }) => {
          const inCampaign = all.filter((a) => !campaignId || String(a.campaign_id) === campaignId);
          const visible = inCampaign
            .filter((a) => !status || a.status === status)
            .sort((a, b) => rank(a.status) - rank(b.status));
          return (
            <div className="stack">
              <div className="filters">
                <Field
                  label="Campaign"
                  as="select"
                  value={campaignId}
                  onChange={(event) => setParams(event.target.value ? { campaign: event.target.value } : {}, { replace: true })}
                >
                  <Options list={list.map((c) => [String(c.id), c.title])} placeholder="All campaigns" />
                </Field>
                <ExportButton
                  label="Export Approved Submissions (CSV)"
                  disabled={!inCampaign.some((a) => a.status === 'Approved')}
                  onExport={() => exportApproved(inCampaign.filter((a) => a.status === 'Approved'))}
                />
              </div>
              <Segmented
                label="Application status"
                value={status}
                onChange={setStatus}
                options={FILTERS.map(([key, label]) => (
                  [key, `${label} (${inCampaign.filter((a) => !key || a.status === key).length})`]
                ))}
              />
              {visible.length ? (
                <div className="grid">
                  {visible.map((application) => (
                    <Applicant
                      key={application.id}
                      application={application}
                      onReview={open(setReview)}
                      onDecide={(item, next) => open(setDecision)({ application: item, next })}
                    />
                  ))}
                </div>
              ) : (
                <EmptyState title="No applicants here">
                  <p>Choose another campaign or status.</p>
                </EmptyState>
              )}
            </div>
          );
        }}
      </Async>
      {review && <ReviewDialog application={review} onClose={close} onDone={done} />}
      {decision && (
        <ConfirmDialog
          title={`${selecting ? 'Select' : 'Reject'} ${decision.application.student_name}?`}
          confirmLabel={selecting ? 'Select creator' : 'Reject'}
          variant={selecting ? 'primary' : 'danger'}
          onConfirm={decide}
          onClose={close}
        >
          <p>
            {selecting
              ? `This uses one creator slot and cannot be undone. The payout is ${inr(decision.application.payout)} once you approve their content.`
              : 'This cannot be undone.'}
          </p>
        </ConfirmDialog>
      )}
    </>
  );
}
