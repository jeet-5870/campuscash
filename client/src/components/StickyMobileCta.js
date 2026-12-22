import { useEffect } from 'react';
import { Link } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { isNativeApp } from '../utils';

export default function StickyMobileCta() {
  const { user } = useAuth();
  const visible = !user && !isNativeApp;

  // The cookie banner and footer read this class to stay clear of the bar.
  useEffect(() => {
    if (!visible) return undefined;
    document.body.classList.add('has-sticky-cta');
    return () => document.body.classList.remove('has-sticky-cta');
  }, [visible]);

  if (!visible) return null;
  return (
    <nav className="sticky-cta" aria-label="Join CampusCash">
      <Link className="btn btn-primary" to="/register">Join Free</Link>
      <Link className="btn btn-secondary" to="/login">Sign In</Link>
    </nav>
  );
}
