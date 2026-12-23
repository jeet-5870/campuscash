import { useState } from 'react';
import { Button, CityList, ConfirmDialog, Field, FormError, Notice, PageHeader } from '../components/ui';
import { useAuth } from '../context/AuthContext';
import { useForm } from '../hooks';
import { api } from '../services/api';
import { newPassword, phone, optional, required, text } from '../utils';
import { PROFILE_FIELDS, profileRules } from './Register';

const show = (value) => (value === null || value === undefined ? '' : String(value));

function ProfileForm() {
  const { user, profile, updateSession } = useAuth();
  const [saved, setSaved] = useState('');
  const fields = PROFILE_FIELDS[user.role] || [];
  const form = useForm(
    { name: user.name, phone: show(user.phone), ...Object.fromEntries(fields.map(([key]) => [key, show(profile?.[key])])) },
    { name: text(100, 2), phone: optional(phone), ...(profile ? profileRules(user.role) : {}) },
    async (values) => {
      setSaved('');
      const next = await api.patch('/auth/profile', values);
      updateSession(next.user, next.profile);
      setSaved('Profile saved.');
    },
  );
  const edit = (name) => {
    const bound = form.bind(name);
    return { ...bound, onChange: (event) => { setSaved(''); bound.onChange(event); } };
  };

  return (
    <form className="panel profile-form" onSubmit={form.submit} noValidate aria-labelledby="profile-heading">
      <h2 id="profile-heading">Edit profile</h2>
      <Field label="Name" autoComplete="name" {...edit('name')} />
      <Field label="Email" type="email" value={user.email} readOnly hint="Your email is your login and cannot be changed here." />
      <Field label="Phone" optional type="tel" inputMode="numeric" autoComplete="tel" {...edit('phone')} />
      {fields.map(([name, label, , props = {}]) => (
        <Field key={name} label={label} {...props} {...edit(name)} />
      ))}
      <CityList />
      <FormError error={form.error} />
      <Notice message={saved} />
      <Button type="submit" pending={form.pending} pendingLabel="Saving…">Save changes</Button>
    </form>
  );
}

function PasswordForm() {
  const [saved, setSaved] = useState('');
  const form = useForm(
    { current_password: '', new_password: '', confirm: '' },
    {
      current_password: required,
      new_password: newPassword,
      confirm: (value) => (value === form.values.new_password ? undefined : 'Passwords do not match'),
    },
    async ({ current_password, new_password }) => {
      setSaved('');
      const { message } = await api.patch('/auth/password', { current_password, new_password });
      setSaved(message);
      ['current_password', 'new_password', 'confirm'].forEach((name) => form.bind(name).onChange({ target: { value: '' } }));
    },
  );
  return (
    <form className="panel profile-form" onSubmit={form.submit} noValidate aria-labelledby="password-heading">
      <h2 id="password-heading">Change password</h2>
      <Field label="Current password" type="password" autoComplete="current-password" {...form.bind('current_password')} />
      <Field label="New password" type="password" autoComplete="new-password" hint="At least 8 characters." {...form.bind('new_password')} />
      <Field label="Confirm new password" type="password" autoComplete="new-password" {...form.bind('confirm')} />
      <FormError error={form.error} />
      <Notice message={saved} />
      <Button type="submit" pending={form.pending} pendingLabel="Updating…">Update password</Button>
    </form>
  );
}

function DeleteAccount() {
  const { user, deleteAccount } = useAuth();
  const [open, setOpen] = useState(false);
  if (user.role === 'admin') return null;
  return (
    <section className="panel profile-form danger-zone" aria-labelledby="delete-heading">
      <h2 id="delete-heading">Delete account</h2>
      <p className="muted">Your account will be signed out and hidden straight away. You can undo this for 24 hours.</p>
      <Button variant="danger" onClick={() => setOpen(true)}>Delete account</Button>
      {open && (
        <ConfirmDialog
          title="Delete your account?"
          confirmLabel="Delete account"
          pendingLabel="Deleting…"
          variant="danger"
          onConfirm={deleteAccount}
          onClose={() => setOpen(false)}
        >
          <p>You will be signed out and your listings and applications will be hidden. You will see an Undo Delete button for 24 hours.</p>
        </ConfirmDialog>
      )}
    </section>
  );
}

export default function Profile() {
  return (
    <>
      <PageHeader title="Your profile" meta="Update your CampusCash profile details and change your password." />
      <div className="profile-grid">
        <ProfileForm />
        <PasswordForm />
        <DeleteAccount />
      </div>
    </>
  );
}
