import { useEffect } from 'react';
import { Link, NavLink, Outlet, useLocation } from 'react-router-dom';
import { Building2, CirclePlus, Clapperboard, ClipboardList, Compass, LayoutDashboard, LogOut, Megaphone, Moon, Server, Sun, Users, Wallet } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useTheme } from '../context/ThemeContext';
import Footer from './Footer';

const NAV = {
  student: [
    ['/student', 'Discover', Compass],
    ['/student/applications', 'Applications', ClipboardList],
    ['/student/submissions', 'Submissions', Clapperboard],
    ['/student/wallet', 'Wallet', Wallet],
  ],
  college: [
    ['/college', 'Posts', Building2],
    ['/college/new', 'New post', CirclePlus],
    ['/college/leads', 'Leads', Users],
  ],
  brand: [
    ['/brand', 'Campaigns', Megaphone],
    ['/brand/new', 'New campaign', CirclePlus],
    ['/brand/applicants', 'Applicants', Users],
  ],
  admin: [
    ['/admin', 'Overview', LayoutDashboard],
    ['/admin/users', 'Users', Users],
    ['/admin/listings', 'Listings', ClipboardList],
    ['/admin/system', 'System', Server],
  ],
};

const Brand = () => <span className="brand">Campus<b>Cash</b></span>;

export const HomeBrand = () => (
  <Link className="brand" to="/" aria-label="CampusCash home">Campus<b>Cash</b></Link>
);

export function ThemeToggle() {
  const { theme, toggleTheme } = useTheme();
  const [Icon, label] = theme === 'dark' ? [Sun, 'Switch to light mode'] : [Moon, 'Switch to dark mode'];
  return (
    <button type="button" className="icon-btn" onClick={toggleTheme} aria-label={label} title={label}>
      <Icon size={20} aria-hidden="true" />
    </button>
  );
}

export default function Layout() {
  const { user, profile, logout } = useAuth();
  const { pathname } = useLocation();
  const name = profile?.college_name || profile?.company_name || user.name;

  useEffect(() => { window.scrollTo(0, 0); }, [pathname]);

  return (
    <div className="shell">
      <a className="skip-link" href="#main">Skip to content</a>
      <header className="topbar">
        <Brand />
        <p className="who"><strong>{name}</strong><span className="muted"> {user.role} account</span></p>
        <ThemeToggle />
        <button type="button" className="btn btn-secondary" onClick={logout}>
          <LogOut size={18} aria-hidden="true" /><span>Log out</span>
        </button>
      </header>
      <div className="sidebar">
        <Brand />
        <nav aria-label="Main">
          {NAV[user.role].map(([to, label, Icon]) => (
            <NavLink key={to} to={to} end={to === `/${user.role}`}>
              <Icon size={22} aria-hidden="true" />
              <span>{label}</span>
            </NavLink>
          ))}
        </nav>
      </div>
      <main id="main" tabIndex={-1}><Outlet /></main>
      <Footer />
    </div>
  );
}

export function AuthLayout({ title, children }) {
  useEffect(() => {
    document.title = `${title} | CampusCash`;
    window.scrollTo(0, 0); // Arriving from far down the landing page would otherwise keep that position.
  }, [title]);
  return (
    <div className="auth">
      <div className="auth-intro">
        <HomeBrand />
        <ThemeToggle />
        <p className="tagline">Your Admission.<br />Your Benefit.</p>
        <p>Get Benefits • Earn • Grow</p>
      </div>
      <main className="auth-panel">
        <h1>{title}</h1>
        {children}
      </main>
    </div>
  );
}
