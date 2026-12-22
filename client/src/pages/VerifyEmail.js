import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { AuthLayout } from '../components/Layout';
import { Loading } from '../components/ui';
import { useAuth } from '../context/AuthContext';

// Shared with MagicLogin. A token works once, so the call must not run twice (React StrictMode runs effects twice in development).
export function TokenSignIn({ title, working, failure, call, children }) {
  const [params] = useSearchParams();
  const token = params.get('token');
  const navigate = useNavigate();
  const [error, setError] = useState(null);
  const started = useRef(false);

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    if (!token) {
      setError(new Error('This link is incomplete. Open the link from your email again.'));
      return;
    }
    call(token).then((user) => navigate(`/${user.role}`, { replace: true }), setError);
  }, [token, call, navigate]);

  return (
    <AuthLayout title={error ? failure : title}>
      {error ? (
        <>
          <p className="alert" role="alert">{error.message}</p>
          {children}
        </>
      ) : <Loading label={working} />}
    </AuthLayout>
  );
}

export default function VerifyEmail() {
  const { verifyEmail } = useAuth();
  return (
    <TokenSignIn title="Verifying your email" working="Verifying your email" failure="Link not valid" call={verifyEmail}>
      <p>Already verified? <Link to="/login">Log in</Link>. If not, log in with your password to get a new verification link.</p>
    </TokenSignIn>
  );
}
