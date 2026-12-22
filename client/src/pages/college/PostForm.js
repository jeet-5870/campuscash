import { Link, useNavigate, useParams } from 'react-router-dom';
import { Async, Button, EmptyState, Field, FormError, Options, PageHeader, SkeletonCard } from '../../components/ui';
import { useAuth } from '../../context/AuthContext';
import { useApi, useForm } from '../../hooks';
import { api } from '../../services/api';
import { CATEGORIES, futureDate, required, text, today, whole } from '../../utils';

const RULES = {
  title: text(150),
  course_name: text(100),
  course_category: required,
  eligibility: text(500),
  annual_fee: whole(0, 10000000),
  seats: whole(1, 10000),
  benefit_amount: whole(0, 1000000),
  benefit_terms: text(1000),
  last_date: futureDate,
};

function Editor({ post }) {
  const navigate = useNavigate();
  const done = (notice) => navigate('/college', { state: { notice } });
  const form = useForm(
    Object.fromEntries(Object.keys(RULES).map((key) => [key, String(post?.[key] ?? '')])),
    // An unchanged past date must not block edits to other fields.
    (values) => (post && values.last_date === post.last_date ? { ...RULES, last_date: required } : RULES),
    async (values) => {
      if (!post) {
        await api.post('/admissions', values);
        navigate('/thank-you', {
          state: {
            title: 'Admission post published',
            message: `${values.title} is now open to students. Applications will appear under Leads.`,
            primaryLabel: 'View my posts',
            primaryTo: '/college',
            secondaryLabel: 'Create another post',
            secondaryTo: '/college/new',
          },
        });
        return;
      }
      const changes = Object.fromEntries(Object.entries(values).filter(([key, value]) => value !== String(post[key])));
      if (Object.keys(changes).length) await api.patch(`/admissions/${post.id}`, changes);
      done(Object.keys(changes).length ? 'Changes saved.' : 'No changes to save.');
    },
  );

  return (
    <form className="panel" onSubmit={form.submit} noValidate>
      <Field label="Post title" placeholder="D.Pharm Admissions 2027" {...form.bind('title')} />
      <div className="columns">
        <Field label="Course name" {...form.bind('course_name')} />
        <Field label="Course type" as="select" {...form.bind('course_category')}>
          <Options list={CATEGORIES} placeholder="Choose a type" />
        </Field>
      </div>
      <Field label="Eligibility" as="textarea" {...form.bind('eligibility')} />
      <div className="columns">
        <Field label="Fee per year (₹)" inputMode="numeric" {...form.bind('annual_fee')} />
        <Field label="Seats" inputMode="numeric" {...form.bind('seats')} />
        <Field label="Last date to apply" type="date" min={today()} {...form.bind('last_date')} />
      </div>
      <Field label="Student benefit (₹)" inputMode="numeric" hint="Enter 0 if there is no benefit." {...form.bind('benefit_amount')} />
      <Field
        label="Benefit terms"
        as="textarea"
        hint="State when and how the benefit is given. Do not promise admission or call it a scholarship unless it is one."
        {...form.bind('benefit_terms')}
      />
      {post && <p className="hint">Students who already applied keep the benefit and terms they saw.</p>}
      <FormError error={form.error} />
      <div className="actions">
        <Button type="submit" pending={form.pending} pendingLabel={post ? 'Saving…' : 'Publishing…'}>{post ? 'Save changes' : 'Publish post'}</Button>
        <Link className="btn btn-secondary" to="/college">Cancel</Link>
      </div>
    </form>
  );
}

function ExistingPost({ id }) {
  const { user } = useAuth();
  const resource = useApi(`/admissions/${encodeURIComponent(id)}`);
  return (
    <Async resources={[resource]} skeleton={<SkeletonCard />}>
      {({ post }) => (post.college_id === user.id
        ? <Editor post={post} />
        : <EmptyState title="Post not found"><Link to="/college">Back to your posts</Link></EmptyState>)}
    </Async>
  );
}

export default function PostForm() {
  const { id } = useParams();
  return (
    <>
      <PageHeader title={id ? 'Edit admission post' : 'New admission post'} meta="Publish an admission opening with fees, seats, eligibility and a transparent ₹ student benefit." />
      {id ? <ExistingPost key={id} id={id} /> : <Editor key="new" />}
    </>
  );
}
