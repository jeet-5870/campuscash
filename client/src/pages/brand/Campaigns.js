import { Link, useLocation } from 'react-router-dom';
import { Async, Badge, EmptyState, Facts, Notice, PageHeader, SkeletonCard, Stub } from '../../components/ui';
import { useApi } from '../../hooks';
import { formatDate, postState } from '../../utils';

export default function Campaigns() {
  const campaigns = useApi('/campaigns/mine');
  const applications = useApi('/campaigns/applications');
  const notice = useLocation().state?.notice;

  return (
    <>
      <PageHeader title="Your campaigns" meta="Your CampusCash creator campaigns, their payouts, deadlines and how many students have applied.">
        <Link className="btn btn-primary" to="/brand/new">Create campaign</Link>
      </PageHeader>
      <Notice message={notice} />
      <Async resources={[campaigns, applications]} skeleton={<SkeletonCard count={3} />}>
        {({ campaigns: list }, { applications: all }) => (list.length ? (
          <div className="grid">
            {list.map((campaign) => {
              const own = all.filter((a) => a.campaign_id === campaign.id);
              const toReview = own.filter((a) => a.status === 'Submitted').length;
              return (
                <article key={campaign.id} className="card">
                  <div className="card-header">
                    <div>
                      <h2>{campaign.title}</h2>
                      <p className="muted">{campaign.content_type}, disclosed as {campaign.disclosure_tag}</p>
                    </div>
                    <Badge value={postState({ status: campaign.status, last_date: campaign.deadline })} />
                  </div>
                  <Facts items={[
                    ['Slots filled', `${campaign.slots_filled} of ${campaign.creator_slots}`],
                    ['Applicants', own.length], ['To review', toReview], ['Deadline', formatDate(campaign.deadline)],
                  ]}
                  />
                  <Stub amount={campaign.payout} caption="per approved creator" />
                  <Link className={`btn btn-${toReview ? 'primary' : 'secondary'}`} to={`/brand/applicants?campaign=${campaign.id}`}>
                    {toReview ? `Review ${toReview} ${toReview === 1 ? 'submission' : 'submissions'}` : 'View applicants'}
                  </Link>
                </article>
              );
            })}
          </div>
        ) : (
          <EmptyState title="No campaigns yet">
            <p>Create a campaign to receive applications from student creators.</p>
            <Link className="btn btn-primary" to="/brand/new">Create campaign</Link>
          </EmptyState>
        ))}
      </Async>
    </>
  );
}
