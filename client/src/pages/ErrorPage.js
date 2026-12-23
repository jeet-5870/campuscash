import { useEffect, useRef } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { ArrowLeft, House, LayoutDashboard, LockKeyhole, RotateCw, SearchX, TriangleAlert } from 'lucide-react';
import { Button } from '../components/ui';
import usePageMeta from '../hooks/usePageMeta';
import { ROLE_LABELS } from '../utils';

const SCREENS = {
  403: {
    Icon: LockKeyhole,
    title: 'Access restricted',
    message: ({ area, role }) => `You don't have access to this page. It is for ${ROLE_LABELS[area].toLowerCase()} accounts, and you are signed in with ${role === 'admin' ? 'an' : 'a'} ${ROLE_LABELS[role].toLowerCase()} account.`,
  },
  404: {
    Icon: SearchX,
    title: 'Page not found',
    message: () => "We couldn't find what you're looking for. The address may be mistyped, or the page may have moved.",
  },
  500: {
    Icon: TriangleAlert,
    title: 'Something went wrong',
    message: () => 'Something went wrong on our side. Please try again in a moment.',
  },
};

const DESCRIPTIONS = {
  403: 'This CampusCash page is for a different type of account.',
  404: 'The CampusCash page you are looking for was not found. Go home or go back to where you were.',
  500: 'CampusCash ran into an unexpected problem. Reload the app to continue.',
};

// Kept separate because the 500 screen renders outside the router, where router hooks throw.
function RouteActions({ code, home }) {
  const navigate = useNavigate();
  let [Icon, label] = [House, 'Go Home'];
  if (code === 403) [Icon, label] = [LayoutDashboard, 'Go to my dashboard'];

  return (
    <>
      <Link className="btn btn-primary" to={home}><Icon size={18} aria-hidden="true" />{label}</Link>
      {/* React Router stores the entry index here. At 0, Back would leave the app, so Home is the fallback. */}
      <Button variant="secondary" onClick={() => (window.history.state?.idx > 0 ? navigate(-1) : navigate(home))}>
        <ArrowLeft size={18} aria-hidden="true" />Go Back
      </Button>
    </>
  );
}

// A full page load discards the broken state, and Home escapes a page that crashes on every reload.
const CrashActions = () => (
  <>
    <Button onClick={() => window.location.reload()}><RotateCw size={18} aria-hidden="true" />Reload App</Button>
    <Button variant="secondary" onClick={() => window.location.assign('/')}>
      <House size={18} aria-hidden="true" />Go Home
    </Button>
  </>
);

export default function ErrorPage({ code, home, area, role }) {
  const { Icon, title, message } = SCREENS[code];
  const ref = useRef(null);

  usePageMeta({ title: `${title} | CampusCash`, description: DESCRIPTIONS[code] });
  useEffect(() => {
    ref.current.focus(); // Screen readers announce the new screen.
  }, [title]);

  return (
    <div className={`error-page error-${code}`}>
      <header><span className="brand"><img src="/logo.jpeg" alt="" className="brand-logo" /><span className="brand-name">Campus<b>Cash</b></span></span></header>
      <main ref={ref} tabIndex={-1} aria-labelledby="error-title">
        <div className="error-code" aria-hidden="true">
          <Icon size={40} />
          <span>{code}</span>
        </div>
        <div className="error-body">
          <h1 id="error-title">{title}</h1>
          <p className="muted">{message({ area, role })}</p>
          <div className="actions">
            {code === 500 ? <CrashActions /> : <RouteActions code={code} home={home} />}
          </div>
        </div>
      </main>
    </div>
  );
}
