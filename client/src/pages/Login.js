import { useRef, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { AuthLayout } from '../components/Layout';
import { Button, Field, FormError, Notice, ResendVerification } from '../components/ui';
import { useAuth } from '../context/AuthContext';
import { useCooldown, useForm } from '../hooks';
import { api } from '../services/api';
import { email, lowercase, required } from '../utils';

const TABS = [['password', 'Password'], ['link', 'Email Login Link']];

function PasswordForm({ onForgot }) {
  const { login } = useAuth();
  const form = useForm({ email: '', password: '' }, { email, password: required }, login);
  return (
    <form onSubmit={form.submit} noValidate>
      <Field label="Email" type="email" autoComplete="email" {...lowercase(form.bind('email'))} />
      <Field label="Password" type="password" autoComplete="current-password" {...form.bind('password')} />
      <button type="button" className="link-btn forgot" onClick={() => onForgot(form.values.email)}>Forgot password?</button>
      <FormError error={form.error} />
      {form.error?.needsVerification && <ResendVerification email={form.values.email} />}
      <Button type="submit" pending={form.pending} pendingLabel="Signing in…">Log in</Button>
    </form>
  );
}

function LinkForm({ endpoint = '/auth/magic-link', initial = '', hint, action = 'Email me a login link' }) {
  const [wait, setWait] = useCooldown();
  const [message, setMessage] = useState('');
  const form = useForm({ email: initial }, { email }, async ({ email: address }) => {
    setMessage((await api.post(endpoint, { email: address })).message);
    setWait(60);
  });
  return (
    <form onSubmit={form.submit} noValidate>
      <Field
        label="Email"
        type="email"
        autoComplete="email"
        hint={hint}
        {...lowercase(form.bind('email'))}
      />
      <FormError error={form.error} />
      <Notice message={message} />
      <Button type="submit" pending={form.pending} pendingLabel="Sending…" disabled={wait > 0}>
        {wait > 0 ? `Send again in ${wait}s` : action}
      </Button>
    </form>
  );
}

export default function Login() {
  const [tab, setTab] = useState('password');
  const [forgot, setForgot] = useState(null);
  const notice = useLocation().state?.notice;
  const refs = useRef({});

  const onKeyDown = (event) => {
    const step = { ArrowRight: 1, ArrowLeft: -1 }[event.key];
    if (!step) return;
    event.preventDefault();
    const next = TABS[(TABS.findIndex(([key]) => key === tab) + step + TABS.length) % TABS.length][0];
    setTab(next);
    refs.current[next]?.focus();
  };

  return (
    <AuthLayout title="Log in" description="Sign in to CampusCash with your password or a one-time email link to manage admissions, campaigns and your wallet.">
      <div className="segmented" role="tablist" aria-label="Log in method" onKeyDown={onKeyDown}>
        {TABS.map(([key, label]) => (
          <button
            key={key}
            ref={(node) => { refs.current[key] = node; }}
            type="button"
            role="tab"
            id={`login-tab-${key}`}
            aria-selected={tab === key}
            aria-controls="login-panel"
            tabIndex={tab === key ? 0 : -1}
            onClick={() => setTab(key)}
          >
            {label}
          </button>
        ))}
      </div>
      <Notice message={notice} />
      <div id="login-panel" role="tabpanel">
        {tab === 'link' && (
          <LinkForm hint="We email you a one-time link that signs you in. It works for 15 minutes." />
        )}
        {tab === 'password' && forgot === null && <PasswordForm onForgot={setForgot} />}
        {tab === 'password' && forgot !== null && (
          <>
            <LinkForm
              endpoint="/auth/forgot-password"
              initial={forgot}
              action="Email me a reset link"
              hint="We email a link to choose a new password. It works for 30 minutes."
            />
            <button type="button" className="link-btn" onClick={() => setForgot(null)}>Back to password log in</button>
          </>
        )}
      </div>
      <p>New to CampusCash? <Link to="/register">Create an account</Link></p>
    </AuthLayout>
  );
}
