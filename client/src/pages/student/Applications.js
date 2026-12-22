import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Async, Badge, EmptyState, Facts, PageHeader, Segmented, SkeletonCard, Stub } from '../../components/ui';
import { useApi } from '../../hooks';
import { applicationState, formatDate, inr } from '../../utils';

const AdmissionItem = ({ application }) => (
  <article className="card">
    <div className="card-header">
      <div>
        <h2>{application.post_title}</h2>
        <p className="muted">{application.college_name}, {application.college_city}</p>
      </div>
      <Badge value={application.status} />
    </div>
    <Facts items={[['Course', application.course_name], ['Applied on', formatDate(application.created_at)]]} />
    <Stub amount={application.benefit_amount} caption="benefit listed when you applied">
      <p>{application.benefit_terms}</p>
    </Stub>
  </article>
);

function CampaignItem({ application }) {
  const state = applicationState(application);
  return (
    <article className="card">
      <div className="card-header">
        <div>
          <h2>{application.campaign_title}</h2>
          <p className="muted">{application.company_name}</p>
        </div>
        <Badge value={state} />
      </div>
      <Facts items={[
        ['Payout', inr(application.payout)], ['Applied on', formatDate(application.applied_at)],
        ['Submit by', formatDate(application.deadline)],
      ]}
      />
      {application.status === 'Selected' && <Link className="btn btn-primary" to="/student/submissions">Submit content</Link>}
    </article>
  );
}

const VIEWS = {
  admissions: { path: '/admissions/applications', Item: AdmissionItem, label: 'admission', link: '/student?tab=admissions' },
  campaigns: { path: '/campaigns/applications', Item: CampaignItem, label: 'campaign', link: '/student?tab=campaigns' },
};

function List({ view }) {
  const resource = useApi(view.path);
  return (
    <Async resources={[resource]} skeleton={<SkeletonCard count={3} />}>
      {({ applications }) => (applications.length ? (
        <div className="grid">{applications.map((a) => <view.Item key={a.id} application={a} />)}</div>
      ) : (
        <EmptyState title={`No ${view.label} applications yet`}>
          <Link className="btn btn-primary" to={view.link}>Browse {view.label}s</Link>
        </EmptyState>
      ))}
    </Async>
  );
}

export default function Applications() {
  const [tab, setTab] = useState('admissions');
  return (
    <>
      <PageHeader title="My applications" meta="Track your college admission and creator campaign applications and their status." />
      <Segmented
        label="Application type"
        options={[['admissions', 'Admissions'], ['campaigns', 'Campaigns']]}
        value={tab}
        onChange={setTab}
      />
      <List key={tab} view={VIEWS[tab]} />
    </>
  );
}
