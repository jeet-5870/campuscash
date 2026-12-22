import { useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { Async, Badge, Button, ConfirmDialog, EmptyState, Facts, Notice, PageHeader, SkeletonCard } from '../../components/ui';
import { useApi } from '../../hooks';
import { api } from '../../services/api';
import { count, formatDate, inr, isPast, postState } from '../../utils';

export default function Posts() {
  const resource = useApi('/admissions/mine');
  const [notice, setNotice] = useState(useLocation().state?.notice || '');
  const [target, setTarget] = useState(null);
  const closing = target?.status === 'Open';

  const toggle = async () => {
    await api.patch(`/admissions/${target.id}`, { status: closing ? 'Closed' : 'Open' });
    setNotice(`${target.title} ${closing ? 'closed' : 'reopened'}.`);
    setTarget(null);
    resource.reload();
  };

  return (
    <>
      <PageHeader title="Admission posts" meta="Your admission openings on CampusCash with fees, seats, benefits and the number of applications.">
        <Link className="btn btn-primary" to="/college/new">Post an opening</Link>
      </PageHeader>
      <Notice message={notice} />
      <Async resources={[resource]} skeleton={<SkeletonCard count={3} />}>
        {({ posts }) => (posts.length ? (
          <div className="grid">
            {posts.map((post) => {
              const expired = isPast(post.last_date);
              return (
                <article key={post.id} className="card">
                  <div className="card-header">
                    <div>
                      <h2>{post.title}</h2>
                      <p className="muted">{post.course_name}, {post.course_category}</p>
                    </div>
                    <Badge value={postState(post)} />
                  </div>
                  <Facts items={[
                    ['Fee per year', inr(post.annual_fee)], ['Benefit', inr(post.benefit_amount)],
                    ['Seats', count(post.seats)], ['Apply by', formatDate(post.last_date)],
                  ]}
                  />
                  <Link to={`/college/leads?post=${post.id}`}>
                    {count(post.application_count)} {post.application_count === 1 ? 'application' : 'applications'}
                  </Link>
                  {post.status === 'Closed' && expired && <p className="hint">Set a new last date before reopening.</p>}
                  <div className="actions">
                    <Link className="btn btn-secondary" to={`/college/posts/${post.id}/edit`}>Edit post</Link>
                    <Button
                      variant={post.status === 'Open' ? 'danger' : 'secondary'}
                      disabled={post.status === 'Closed' && expired}
                      onClick={() => { setNotice(''); setTarget(post); }}
                    >
                      {post.status === 'Open' ? 'Close post' : 'Reopen post'}
                    </Button>
                  </div>
                </article>
              );
            })}
          </div>
        ) : (
          <EmptyState title="No admission posts yet">
            <p>Post an opening to start receiving student leads.</p>
            <Link className="btn btn-primary" to="/college/new">Post an opening</Link>
          </EmptyState>
        ))}
      </Async>
      {target && (
        <ConfirmDialog
          title={closing ? 'Close this post?' : 'Reopen this post?'}
          confirmLabel={closing ? 'Close post' : 'Reopen post'}
          variant={closing ? 'danger' : 'primary'}
          onConfirm={toggle}
          onClose={() => { setTarget(null); resource.reload(); }}
        >
          <p>
            {closing
              ? `Students will no longer be able to apply to ${target.title}. Existing applications stay.`
              : `Students will be able to apply to ${target.title} again.`}
          </p>
        </ConfirmDialog>
      )}
    </>
  );
}
