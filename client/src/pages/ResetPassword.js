import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { AuthLayout } from '../components/Layout';
import { Button, Field, FormError } from '../components/ui';
import { useForm } from '../hooks';
import { api } from '../services/api';
import { newPassword } from '../utils';

export default function ResetPassword() {
  const token = useSearchParams()[0].get('token');
  const navigate = useNavigate();
  const form = useForm(
    { password: '', confirm: '' },
    { password: newPassword, confirm: (value) => (value === form.values.password ? undefined : 'Passwords do not match') },
    async ({ password }) => {
      const { message } = await api.post('/auth/reset-password', { token, password });
      navigate('/login', { replace: true, state: { notice: message } });
    },
  );

  return (
    <AuthLayout title="Set a new password" description="Choose a new password for your CampusCash account.">
      {token ? (
        <form onSubmit={form.submit} noValidate>
          <Field label="New password" type="password" autoComplete="new-password" hint="At least 8 characters." {...form.bind('password')} />
          <Field label="Confirm new password" type="password" autoComplete="new-password" {...form.bind('confirm')} />
          <FormError error={form.error} />
          <Button type="submit" pending={form.pending} pendingLabel="Updating…">Update password</Button>
        </form>
      ) : (
        <p className="alert" role="alert">This link is incomplete. Open the link from your email again, or <Link to="/login">request a new one</Link>.</p>
      )}
      <p><Link to="/login">Back to log in</Link></p>
    </AuthLayout>
  );
}
