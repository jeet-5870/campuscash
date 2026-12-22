import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { Cookie } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { isNativeApp } from '../utils';

export const CONSENT_KEY = 'campuscash_cookie_consent';

function stored() {
  try {
    return localStorage.getItem(CONSENT_KEY);
  } catch {
    return null; // Blocked storage: show the notice, and it simply returns next visit.
  }
}

export default function CookieBanner() {
  const { user } = useAuth();
  const [answered, setAnswered] = useState(() => isNativeApp || Boolean(stored()));
  const ref = useRef(null);

  // Reserves room at the page end so the banner never hides the last lines of content.
  useEffect(() => {
    const root = document.documentElement;
    if (answered || !ref.current) {
      root.style.removeProperty('--cookie-h');
      return undefined;
    }
    const observer = new ResizeObserver(([entry]) => {
      root.style.setProperty('--cookie-h', `${Math.ceil(entry.borderBoxSize?.[0]?.blockSize ?? entry.target.offsetHeight)}px`);
    });
    observer.observe(ref.current);
    return () => {
      observer.disconnect();
      root.style.removeProperty('--cookie-h');
    };
  }, [answered]);

  if (answered) return null;
  const choose = (value) => {
    try {
      localStorage.setItem(CONSENT_KEY, value);
    } catch {
      // The choice only lasts for this visit.
    }
    setAnswered(true);
  };

  return (
    <section ref={ref} className={`cookie-banner${user ? ' above-nav' : ''}`} aria-label="Cookie and local storage notice">
      <Cookie size={20} aria-hidden="true" />
      <p>
        CampusCash stores a sign-in token and your theme choice in your browser. See our <Link to="/privacy">Privacy Policy</Link>.
      </p>
      <div className="actions">
        <button type="button" className="btn btn-secondary" onClick={() => choose('essential')}>Essential only</button>
        <button type="button" className="btn btn-primary" onClick={() => choose('accepted')}>Accept</button>
      </div>
    </section>
  );
}
